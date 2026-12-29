/**
 * EdgeOne Blob driver (default storage).
 *
 * Files live in a Blob namespace under an optional key prefix ("files").
 * Blob's list() only returns key + etag, so sizes / mtimes / mime types are
 * kept in a small JSON index document (`_meta/index/<mountId>.json`) inside
 * the same namespace. Direct uploads (createUploadUrl) call finishUpload()
 * afterwards to fill the index.
 */

import { getStore } from "@edgeone/pages-blob";
import { ApiError, errors } from "../lib/http.js";
import { guessMime } from "../lib/mime.js";
import { baseName, joinPath, normalizePath, parentPath } from "../lib/paths.js";

const INDEX_PREFIX = "_meta/index/";
const storeCache = new Map();
const indexLocks = new Map();

/** Serialize index read-modify-write cycles inside this isolate (parallel uploads finish at once). */
async function withIndexLock(key, fn) {
  const prev = indexLocks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const chained = prev.then(() => gate);
  indexLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (indexLocks.get(key) === chained) indexLocks.delete(key);
  }
}

function storeFor(namespace) {
  const name = namespace || "eo-pan";
  if (!storeCache.has(name)) storeCache.set(name, getStore({ name, consistency: "strong" }));
  return storeCache.get(name);
}

function parseRange(header, total) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(String(header || "").trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === "" && b === "") return null;
  let start;
  let end;
  if (a === "") {
    const suffix = Number(b);
    if (!suffix) return null;
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(a);
    end = b === "" ? total - 1 : Math.min(Number(b), total - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) return null;
  return { start, end };
}

export function createBlobDriver({ config = {}, mountId, env }) {
  const store = storeFor(config.namespace || env?.EO_PAN_NAMESPACE || "eo-pan");
  const prefix = String(config.prefix ?? "files").replace(/^\/+|\/+$/g, "");
  const indexKey = INDEX_PREFIX + (mountId || "default") + ".json";

  /** Blob key for a file at rel path. */
  const keyOf = (rel) => {
    const p = normalizePath(rel);
    const tail = p === "/" ? "" : p.slice(1);
    return prefix ? (tail ? `${prefix}/${tail}` : prefix) : tail;
  };

  /** Blob key prefix (ending with "/") for listing a directory. */
  const prefixOfDir = (rel) => {
    const k = keyOf(rel);
    if (!k) return "";
    return k.endsWith("/") ? k : `${k}/`;
  };

  async function readIndex() {
    try {
      const idx = await store.get(indexKey, { type: "json", consistency: "strong" });
      return {
        files: idx?.files && typeof idx.files === "object" ? idx.files : {},
        dirs: idx?.dirs && typeof idx.dirs === "object" ? idx.dirs : {},
      };
    } catch {
      return { files: {}, dirs: {} };
    }
  }

  async function writeIndex(idx) {
    await store.setJSON(indexKey, idx);
  }

  function ensureDirs(idx, relDir) {
    let p = normalizePath(relDir);
    const chain = [];
    while (p !== "/") {
      chain.push(p);
      p = parentPath(p);
    }
    const now = Date.now();
    for (const d of chain.reverse()) {
      if (!idx.dirs[d]) idx.dirs[d] = { mtime: now };
    }
  }

  async function list(rel) {
    const dirRel = normalizePath(rel);
    const pfx = prefixOfDir(dirRel);
    let res;
    try {
      res = await store.list({ prefix: pfx, directories: true, consistency: "strong" });
    } catch (err) {
      throw new ApiError("STORAGE_ERROR", `Blob 列举失败: ${err?.message || err}`, 502);
    }
    const idx = await readIndex();
    const dirs = new Map();
    const files = new Map();

    const addDir = (name) => {
      if (!name || name.includes("/")) return;
      const p = joinPath(dirRel, name);
      if (!dirs.has(name)) {
        dirs.set(name, { name, isDir: true, size: 0, modified: idx.dirs[p]?.mtime || 0 });
      }
    };

    for (const d of res?.directories || []) {
      let s = String(typeof d === "string" ? d : d?.key || d?.prefix || "").trim();
      if (pfx && s.startsWith(pfx)) s = s.slice(pfx.length);
      s = s.replace(/^\/+|\/+$/g, "");
      if (!s) continue;
      addDir(s.split("/")[0]);
    }

    for (const b of res?.blobs || []) {
      const key = typeof b === "string" ? b : b?.key;
      if (!key) continue;
      let rest;
      if (pfx) {
        if (!key.startsWith(pfx)) continue;
        rest = key.slice(pfx.length);
      } else {
        rest = key;
      }
      if (!rest || rest.endsWith("/")) continue;
      if (rest.includes("/")) {
        addDir(rest.split("/")[0]);
        continue;
      }
      const p = joinPath(dirRel, rest);
      const meta = idx.files[p];
      files.set(rest, {
        name: rest,
        isDir: false,
        size: meta?.size ?? 0,
        modified: meta?.mtime ?? 0,
        mime: meta?.mime || guessMime(rest),
      });
    }

    // Folders that exist only in the index (empty folders created via mkdir)
    for (const d of Object.keys(idx.dirs)) {
      if (d !== dirRel && d !== "/" && parentPath(d) === dirRel) addDir(baseName(d));
    }

    return [...dirs.values(), ...files.values()];
  }

  async function stat(rel) {
    const p = normalizePath(rel);
    if (p === "/") return { name: "", isDir: true, size: 0, modified: 0 };
    const parent = parentPath(p);
    const name = baseName(p);
    const items = await list(parent);
    return items.find((it) => it.name === name) || null;
  }

  async function get(rel, { range, method } = {}) {
    const p = normalizePath(rel);
    const key = keyOf(p);
    const idx = await readIndex();
    const meta = idx.files[p] || {};
    const mime = meta.mime || guessMime(p);
    const mtime = meta.mtime || Date.now();
    const etag = `"${(meta.mtime || 0).toString(36)}-${meta.size || 0}"`;
    const baseHeaders = {
      "Content-Type": mime,
      "Accept-Ranges": "bytes",
      ETag: etag,
      "Last-Modified": new Date(mtime).toUTCString(),
    };

    if (range) {
      const buf = await store.get(key, { type: "arrayBuffer", consistency: "strong" });
      if (buf === null || buf === undefined) throw errors.notFound();
      const total = buf.byteLength;
      const r = parseRange(range, total);
      if (!r) {
        return new Response(null, {
          status: 416,
          headers: { ...baseHeaders, "Content-Range": `bytes */${total}` },
        });
      }
      const slice = buf.slice(r.start, r.end + 1);
      return new Response(method === "HEAD" ? null : slice, {
        status: 206,
        headers: {
          ...baseHeaders,
          "Content-Length": String(slice.byteLength),
          "Content-Range": `bytes ${r.start}-${r.end}/${total}`,
        },
      });
    }

    const stream = await store.get(key, { type: "stream", consistency: "strong" });
    if (stream === null || stream === undefined) throw errors.notFound();

    const headers = { ...baseHeaders };
    if (typeof meta.size === "number") headers["Content-Length"] = String(meta.size);

    if (method === "HEAD") {
      try {
        await stream.cancel?.();
      } catch {
        /* ignore */
      }
      return new Response(null, { status: 200, headers });
    }
    return new Response(stream, { status: 200, headers });
  }

  async function put(rel, body, { mime } = {}) {
    const p = normalizePath(rel);
    if (p === "/") throw errors.badRequest("不能写入挂载根目录");
    let buf;
    if (body instanceof ArrayBuffer) buf = body;
    else if (body instanceof Uint8Array) buf = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
    else buf = await new Response(body).arrayBuffer();
    try {
      await store.set(keyOf(p), buf);
    } catch (err) {
      throw new ApiError("STORAGE_ERROR", `Blob 写入失败: ${err?.message || err}`, 502);
    }
    const entry = { size: buf.byteLength, mtime: Date.now(), mime: mime || guessMime(p) };
    await withIndexLock(indexKey, async () => {
      const idx = await readIndex();
      idx.files[p] = entry;
      ensureDirs(idx, parentPath(p));
      await writeIndex(idx);
    });
    return entry;
  }

  async function mkdir(rel) {
    const p = normalizePath(rel);
    if (p === "/") return;
    await withIndexLock(indexKey, async () => {
      const idx = await readIndex();
      ensureDirs(idx, p);
      await writeIndex(idx);
    });
  }

  async function remove(rel, { isDir } = {}) {
    const p = normalizePath(rel);
    if (p === "/") throw errors.forbidden("不能删除挂载根目录");
    if (isDir) {
      const pfx = prefixOfDir(p);
      const all = await store.list({ prefix: pfx, consistency: "strong" });
      for (const b of all?.blobs || []) {
        const key = typeof b === "string" ? b : b?.key;
        if (key) await store.delete(key);
      }
      await withIndexLock(indexKey, async () => {
        const idx = await readIndex();
        for (const f of Object.keys(idx.files)) {
          if (f === p || f.startsWith(p + "/")) delete idx.files[f];
        }
        for (const d of Object.keys(idx.dirs)) {
          if (d === p || d.startsWith(p + "/")) delete idx.dirs[d];
        }
        await writeIndex(idx);
      });
    } else {
      await store.delete(keyOf(p));
      await withIndexLock(indexKey, async () => {
        const idx = await readIndex();
        delete idx.files[p];
        await writeIndex(idx);
      });
    }
  }

  async function createUploadUrl(rel, { mime, expireSeconds } = {}) {
    const p = normalizePath(rel);
    const contentType = mime || guessMime(p) || "application/octet-stream";
    try {
      const { url, expiresAt } = await store.createUploadUrl(keyOf(p), {
        expireSeconds: expireSeconds || 900,
        contentType,
      });
      return { url, expiresAt, headers: { "Content-Type": contentType } };
    } catch (err) {
      throw new ApiError("STORAGE_ERROR", `无法生成直传地址: ${err?.message || err}`, 502);
    }
  }

  async function finishUpload(rel, { size, mime } = {}) {
    const p = normalizePath(rel);
    return withIndexLock(indexKey, async () => {
      const idx = await readIndex();
      const prev = idx.files[p] || {};
      idx.files[p] = {
        size: Number.isFinite(Number(size)) ? Number(size) : prev.size ?? 0,
        mtime: Date.now(),
        mime: mime || prev.mime || guessMime(p),
      };
      ensureDirs(idx, parentPath(p));
      await writeIndex(idx);
      return idx.files[p];
    });
  }

  async function test() {
    const res = await store.list({ prefix: prefixOfDir("/"), directories: true, paginate: false, consistency: "strong" });
    const count = (res?.blobs || []).length;
    const dirs = (res?.directories || []).length;
    return { ok: true, info: `命名空间 ${config.namespace || env?.EO_PAN_NAMESPACE || "eo-pan"} 可用（根目录 ${count} 个文件 / ${dirs} 个子目录）` };
  }

  return { list, stat, get, put, mkdir, remove, createUploadUrl, finishUpload, test };
}

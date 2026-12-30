/**
 * cf-pan plugin host for eo-pan.
 *
 * cf-pan drivers are object-oriented (`list(dir: Obj)`, `link(file: Obj, args)`,
 * `put(dir: Obj, file: FileStream)`, …) and are loaded from bundled plugins via
 * `ctx.state` / `ctx.saveConfig` / `ctx.fs`. eo-pan drivers are path-oriented
 * (`list(rel)`, `get(rel, { range })`, `put(rel, body)`).
 *
 * This module bridges the two:
 *   - builds the plugin registry from the vendored cf-pan plugins,
 *   - creates a cf-pan `DriverContext` per mount (state in Blob, saveConfig in
 *     the mounts table, HostFS on top of eo-pan's VFS, R2 bindings on EdgeOne Blob),
 *   - resolves mount-relative paths to cf-pan `Obj`s (with short-lived caches),
 *   - exposes each plugin as a path-oriented eo-pan driver.
 */

import "./shims/runtime.js";
import { DriverError, basename, dirname, joinPath, mimeFromName, normalizePath } from "./sdk/index.ts";
import { bundledPlugins } from "./plugins.gen.js";
import { ApiError, errors } from "../lib/http.js";
import { blobStore, mutateMounts, withKeyLock } from "../lib/meta.js";
import { guessMime } from "../lib/mime.js";
import { createBlobR2Bucket } from "./shims/r2-bucket.js";

/* -------------------------------- registry -------------------------------- */

const REGISTRY = new Map();
for (const plugin of bundledPlugins) {
  const m = plugin?.manifest;
  if (!m?.name || typeof plugin.create !== "function") continue;
  if (REGISTRY.has(m.name)) {
    console.warn(`[eo-pan] duplicate cf-pan driver "${m.name}" ignored`);
    continue;
  }
  REGISTRY.set(m.name, plugin);
}

export const CFP_DRIVER_NAMES = [...REGISTRY.keys()];

const CAP_KEYS = ["mkdir", "rename", "move", "copy", "remove", "upload", "range"];

function capabilitiesOf(manifest) {
  const c = manifest.capabilities || {};
  const out = {};
  for (const k of CAP_KEYS) out[k] = c[k] === true;
  out.directUpload = false;
  return out;
}

/** cf-pan plugin manifests translated to eo-pan's manifest shape (for the admin UI). */
export function cfpManifests() {
  return [...REGISTRY.values()].map((plugin) => {
    const m = plugin.manifest;
    return {
      name: m.name,
      displayName: m.displayName || m.name,
      badge: Array.isArray(m.openlist) && m.openlist.length ? m.openlist.join(", ") : m.name,
      group: "内置驱动",
      mode: "native",
      description: m.description || "",
      author: m.author || "cf-pan",
      homepage: m.homepage || "https://github.com/ymxkiss/cf-pan",
      icon: m.name,
      version: m.version || "1.0.0",
      defaultDownloadMode: m.defaultDownloadMode === "redirect" ? "redirect" : "proxy",
      capabilities: capabilitiesOf(m),
      config: (m.config || []).map((f) => ({
        key: f.key,
        label: f.label || f.key,
        type: f.type || "string",
        required: !!f.required,
        default: f.default,
        placeholder: f.placeholder,
        help: f.help,
        secret: f.type === "password" || !!f.secret,
        options: Array.isArray(f.options)
          ? f.options.map((o) => ({ label: o.label ?? String(o.value), value: String(o.value) }))
          : undefined,
      })),
    };
  });
}

/* ---------------------------- config normalisation ---------------------------- */

function applyDefaults(fields, config) {
  const out = { ...(config || {}) };
  for (const f of fields || []) {
    if (out[f.key] === undefined || out[f.key] === null || out[f.key] === "") {
      if (f.default !== undefined) out[f.key] = f.default;
    }
    if (f.type === "number" && typeof out[f.key] === "string" && out[f.key] !== "") out[f.key] = Number(out[f.key]);
    if (f.type === "boolean" && typeof out[f.key] === "string") out[f.key] = out[f.key] === "true";
  }
  return out;
}

function validateConfig(fields, config) {
  for (const f of fields || []) {
    const v = config[f.key];
    if (f.required && (v === undefined || v === null || v === "")) {
      throw new ApiError("INVALID_CONFIG", `请填写「${f.label || f.key}」`, 400);
    }
    if (f.type === "select" && v !== undefined && v !== "" && f.options && !f.options.some((o) => o.value === v)) {
      throw new ApiError("INVALID_CONFIG", `「${f.label || f.key}」的取值无效`, 400);
    }
  }
}

/* ------------------------------ error mapping ------------------------------ */

function toApiError(err) {
  if (err instanceof ApiError) return err;
  const de = DriverError.from(err);
  return new ApiError(de.code, de.detail || de.message, de.status || 502);
}

/* ------------------------------ instance cache ------------------------------ */

const instances = new Map();

export function dropCfpInstance(mountId) {
  const entry = instances.get(mountId);
  instances.delete(mountId);
  entry?.promise
    .then((inst) => inst.driver?.drop?.())
    .catch(() => {});
}

function signatureOf(mount) {
  return `${mount.updatedAt ?? 0}:${JSON.stringify(mount.config || {})}`;
}

async function getInstance(mount, env) {
  const sig = signatureOf(mount);
  const cached = instances.get(mount.id);
  if (cached && cached.sig === sig) {
    const inst = await cached.promise;
    Object.assign(inst.ctx.config, applyDefaults(inst.manifest.config, mount.config));
    return inst;
  }
  if (cached) dropCfpInstance(mount.id);
  const promise = createInstance(mount, env);
  instances.set(mount.id, { sig, promise });
  try {
    return await promise;
  } catch (err) {
    if (instances.get(mount.id)?.promise === promise) instances.delete(mount.id);
    throw err;
  }
}

async function createInstance(mount, env) {
  const plugin = REGISTRY.get(mount.driver);
  if (!plugin) throw new ApiError("BAD_DRIVER", `未知的存储驱动: ${mount.driver}`, 400);
  const manifest = plugin.manifest;
  const config = applyDefaults(manifest.config, mount.config);
  validateConfig(manifest.config, config);
  const ctx = makeContext(env || {}, mount, config);
  let driver;
  try {
    driver = await plugin.create(ctx);
    await driver.init?.();
  } catch (err) {
    throw toApiError(err);
  }
  const inst = {
    mount,
    manifest,
    driver,
    ctx,
    config,
    env: env || {},
    cache: { lists: new Map(), objs: new Map() },
  };
  return inst;
}

/* -------------------------------- context -------------------------------- */

const memState = new Map();

function stateStore(env, mountId) {
  const key = `_meta/cfp-state/${mountId}.json`;
  const memKey = (k) => `${mountId}\u0000${k}`;
  const read = async () => {
    try {
      const data = await blobStore(env).get(key, { type: "json", consistency: "strong" });
      return data && typeof data === "object" ? data : {};
    } catch {
      return {};
    }
  };
  const write = async (data) => {
    await blobStore(env).setJSON(key, data);
  };
  return {
    async get(k) {
      const hit = memState.get(memKey(k));
      if (hit && hit.exp > Date.now()) return hit.value;
      const data = await read();
      const entry = data[k];
      if (!entry) return null;
      if (entry.exp && entry.exp <= Date.now()) return null;
      const exp = entry.exp ? Math.min(entry.exp, Date.now() + 60_000) : Date.now() + 60_000;
      memState.set(memKey(k), { value: entry.v, exp });
      return entry.v;
    },
    async set(k, value, ttl) {
      const exp = ttl ? Date.now() + ttl * 1000 : null;
      memState.set(memKey(k), { value, exp: exp ? Math.min(exp, Date.now() + 60_000) : Date.now() + 60_000 });
      await withKeyLock(key, async () => {
        const data = await read();
        data[k] = { v: value, exp };
        await write(data);
      });
    },
    async delete(k) {
      memState.delete(memKey(k));
      await withKeyLock(key, async () => {
        const data = await read();
        delete data[k];
        await write(data);
      });
    },
  };
}

const SYSTEM_USER = { id: "__cfp__", username: "__cfp__", role: "admin", basePath: "/", perms: { write: true, delete: true } };

let vfsPromise = null;
function vfs() {
  vfsPromise ??= import("../vfs.js");
  return vfsPromise;
}

/** Whole-VFS access for wrapper drivers (alias / crypt / chunk / strm), like cf-pan's HostFS. */
function hostFS(env, mount) {
  const guard = (p) => {
    const n = normalizePath(p);
    if (mount.path === "/" || n === mount.path || n.startsWith(mount.path + "/")) {
      throw new ApiError("FORBIDDEN", `驱动不能访问自身挂载 (${mount.path})`, 403);
    }
    return n;
  };
  return {
    async list(p) {
      const mod = await vfs();
      const { items } = await mod.listDir(env, SYSTEM_USER, guard(p));
      return items.map((it) => ({
        name: it.name,
        path: it.path,
        size: it.size,
        isDir: it.isDir,
        modified: it.modified || undefined,
        mime: it.mime,
      }));
    },
    async stat(p) {
      const mod = await vfs();
      const it = await mod.statPath(env, SYSTEM_USER, guard(p));
      return {
        name: it.name,
        path: it.path,
        size: it.size,
        isDir: it.isDir,
        modified: it.modified || undefined,
        mime: it.mime,
      };
    },
    async link(p, args = {}) {
      const mod = await vfs();
      const q = guard(p);
      let range;
      if (args.range) {
        const start = args.range.offset;
        const end = args.range.length !== undefined ? start + args.range.length - 1 : "";
        range = `bytes=${start}-${end}`;
      }
      let res = await mod.openFile(env, SYSTEM_USER, q, { range, method: "GET" });
      if (res.status === 302) {
        const loc = res.headers.get("location");
        res = await fetch(loc, { headers: range ? { range } : {} });
      }
      if (!res.ok && res.status !== 206) {
        throw new ApiError("UPSTREAM", `读取源文件失败: HTTP ${res.status}`, 502);
      }
      return {
        body: res.body,
        size: Number(res.headers.get("content-length")) || undefined,
        contentType: res.headers.get("content-type") || undefined,
      };
    },
    async put(p, file) {
      const mod = await vfs();
      const q = guard(p);
      const buf = file.stream ? await new Response(file.stream).arrayBuffer() : new ArrayBuffer(0);
      await mod.putFile(env, SYSTEM_USER, q, buf, file.mime || guessMime(q));
    },
    async mkdir(p) {
      const mod = await vfs();
      await mod.mkdirPath(env, SYSTEM_USER, guard(p));
    },
    async rename(p, newName) {
      const mod = await vfs();
      await mod.renamePath(env, SYSTEM_USER, guard(p), newName);
    },
    async move(p, dstDir) {
      const mod = await vfs();
      const q = guard(p);
      const d = guard(dstDir);
      await mod.moveTo(env, SYSTEM_USER, q, joinPath(d, basename(q)));
    },
    async copy(p, dstDir) {
      const mod = await vfs();
      const q = guard(p);
      const d = guard(dstDir);
      await mod.copyTo(env, SYSTEM_USER, q, joinPath(d, basename(q)));
    },
    async remove(p) {
      const mod = await vfs();
      await mod.removePaths(env, SYSTEM_USER, [guard(p)]);
    },
  };
}

function makeContext(env, mount, config) {
  const tag = `[cfp ${mount.path || "?"} (${mount.driver})]`;
  return {
    config,
    mount: { id: mount.id, path: mount.path || "/" },
    state: stateStore(env, mount.id),
    async saveConfig(patch) {
      Object.assign(config, patch);
      if (mount.config) Object.assign(mount.config, patch);
      await mutateMounts(env, (mounts) => {
        const m = mounts.find((x) => x.id === mount.id);
        if (m) m.config = { ...(m.config || {}), ...patch };
        return true;
      });
    },
    fetch: (input, init) => fetch(input, init),
    binding(name) {
      if (env && env[name] !== undefined) return env[name];
      if (env && env[name] === undefined && /bucket|r2|blob/i.test(String(name))) {
        return createBlobR2Bucket(env, String(name || "BUCKET"));
      }
      return undefined;
    },
    log: {
      debug: (...a) => console.debug(tag, ...a),
      info: (...a) => console.info(tag, ...a),
      warn: (...a) => console.warn(tag, ...a),
      error: (...a) => console.error(tag, ...a),
    },
    waitUntil(promise) {
      Promise.resolve(promise).catch(() => {});
    },
    fs: hostFS(env, mount),
  };
}

/* --------------------------- path ↔ Obj resolution --------------------------- */

const LIST_TTL = 15_000;

function invalidate(inst, rel, subtree = false) {
  const key = normalizePath(rel);
  for (const cache of [inst.cache.lists, inst.cache.objs]) {
    cache.delete(key);
    if (subtree) {
      for (const k of cache.keys()) {
        if (k.startsWith(key === "/" ? "/" : key + "/")) cache.delete(k);
      }
    }
  }
}

async function rootObj(inst) {
  const o = (await inst.driver.root?.()) || {
    id: String(inst.config.rootId ?? ""),
    name: "",
    size: 0,
    isDir: true,
  };
  o.path = "/";
  return o;
}

async function children(inst, dir, fresh = false) {
  const key = dir.path || "/";
  const hit = inst.cache.lists.get(key);
  if (!fresh && hit && Date.now() - hit.at < LIST_TTL) return hit.items;
  let items;
  try {
    items = (await inst.driver.list(dir)) || [];
  } catch (err) {
    throw toApiError(err);
  }
  const now = Date.now();
  for (const o of items) {
    if (!o || typeof o.name !== "string") continue;
    o.path = joinPath(key, o.name);
    inst.cache.objs.set(o.path, { at: now, obj: o });
  }
  inst.cache.lists.set(key, { at: now, items });
  return items;
}

async function resolve(inst, rel, fresh = false) {
  const key = normalizePath(rel);
  if (key === "/") return rootObj(inst);
  const hit = inst.cache.objs.get(key);
  if (!fresh && hit && Date.now() - hit.at < LIST_TTL) return hit.obj;

  let obj = null;
  try {
    if (inst.driver.get) {
      obj = await inst.driver.get(key);
    } else {
      const parent = await resolve(inst, dirname(key), fresh);
      if (!parent.isDir) throw errors.notFound();
      const items = await children(inst, parent, fresh);
      obj = items.find((o) => o.name === basename(key)) || null;
    }
  } catch (err) {
    const api = toApiError(err);
    if (api.status === 404) throw api;
    throw api;
  }
  if (!obj) throw new ApiError("NOT_FOUND", `${key} 不存在`, 404);
  obj.path = key;
  inst.cache.objs.set(key, { at: Date.now(), obj });
  return obj;
}

/* --------------------------------- reads --------------------------------- */

function parseRangeHeader(header, total) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(String(header || "").trim());
  if (!m) return undefined;
  const [, a, b] = m;
  if (a === "" && b === "") return undefined;
  if (a === "") {
    const suffix = Number(b);
    if (!suffix) return undefined;
    const offset = Math.max(0, (Number(total) || 0) - suffix);
    const length = Number(total) ? Number(total) - offset : suffix;
    return { offset, length };
  }
  const offset = Number(a);
  if (!Number.isFinite(offset)) return undefined;
  if (b === "") return { offset };
  const end = Number(b);
  if (!Number.isFinite(end) || end < offset) return undefined;
  return { offset, length: end - offset + 1 };
}

async function linkToResponse(inst, obj, link, range, method, rel) {
  const mime = obj.mime || mimeFromName(obj.name || basename(rel));

  if ("url" in link) {
    const headers = new Headers(link.headers || {});
    if (range) {
      const end = range.length !== undefined ? range.offset + range.length - 1 : "";
      headers.set("range", `bytes=${range.offset}-${end}`);
    }
    let res;
    try {
      res = await fetch(link.url, { method: method === "HEAD" ? "HEAD" : "GET", headers, redirect: "follow" });
    } catch (err) {
      throw new ApiError("UPSTREAM", `上游下载失败: ${err?.message || err}`, 502);
    }
    if (!res.ok && res.status !== 206) {
      throw new ApiError("UPSTREAM", `上游返回 HTTP ${res.status}`, res.status >= 500 ? 502 : res.status === 404 ? 404 : 502);
    }
    const out = new Headers();
    out.set("Content-Type", res.headers.get("content-type") || mime);
    const len = res.headers.get("content-length");
    if (len) out.set("Content-Length", len);
    out.set("Accept-Ranges", "bytes");
    const cr = res.headers.get("content-range");
    if (cr) out.set("Content-Range", cr);
    const etag = res.headers.get("etag");
    if (etag) out.set("ETag", etag);
    const lm = res.headers.get("last-modified");
    if (lm) out.set("Last-Modified", lm);
    return new Response(method === "HEAD" ? null : res.body, { status: res.status, headers: out });
  }

  const headers = new Headers();
  headers.set("Content-Type", link.contentType || mime);
  headers.set("Accept-Ranges", "bytes");
  if (link.etag) headers.set("ETag", link.etag);
  let status = 200;
  if (link.range) {
    const start = link.range.offset;
    const end = start + link.range.length - 1;
    headers.set("Content-Length", String(link.range.length));
    headers.set("Content-Range", `bytes ${start}-${end}/${link.range.total}`);
    status = 206;
  } else if (link.size !== undefined) {
    headers.set("Content-Length", String(link.size));
  }
  if (method === "HEAD") {
    try {
      await link.body.cancel();
    } catch {
      /* ignore */
    }
    return new Response(null, { status, headers });
  }
  return new Response(link.body, { status, headers });
}

async function listRel(inst, rel) {
  const dir = await resolve(inst, rel, true);
  if (!dir.isDir) throw new ApiError("NOT_FOUND", `${normalizePath(rel)} 不是目录`, 404);
  const items = await children(inst, dir, true);
  return items.map((o) => ({
    name: o.name,
    isDir: !!o.isDir,
    size: Number(o.size) || 0,
    modified: Number(o.modified) || 0,
    mime: o.isDir ? undefined : o.mime || mimeFromName(o.name),
  }));
}

async function statRel(inst, rel) {
  const key = normalizePath(rel);
  if (key === "/") return { name: "", isDir: true, size: 0, modified: 0 };
  try {
    const o = await resolve(inst, key);
    return {
      name: o.name || basename(key),
      isDir: !!o.isDir,
      size: Number(o.size) || 0,
      modified: Number(o.modified) || 0,
      mime: o.isDir ? undefined : o.mime || mimeFromName(o.name || basename(key)),
    };
  } catch (err) {
    const api = toApiError(err);
    if (api.status === 404) return null;
    throw api;
  }
}

async function getRel(inst, rel, opts = {}) {
  const key = normalizePath(rel);
  const obj = await resolve(inst, key);
  if (obj.isDir) throw new ApiError("NOT_FOUND", `${key} 是目录`, 404);
  const range = parseRangeHeader(opts.range, obj.size);
  let link;
  try {
    link = await inst.driver.link(obj, { range });
  } catch (err) {
    throw toApiError(err);
  }
  return linkToResponse(inst, obj, link, range, opts.method || "GET", key);
}

async function linkRel(inst, rel) {
  const key = normalizePath(rel);
  const obj = await resolve(inst, key);
  if (obj.isDir) throw new ApiError("NOT_FOUND", `${key} 是目录`, 404);
  let link;
  try {
    link = await inst.driver.link(obj, {});
  } catch (err) {
    throw toApiError(err);
  }
  // Links that carry headers cannot be handed to the browser as a 302; let the caller proxy instead.
  if ("url" in link && !link.headers) return { url: link.url };
  return {};
}

/* --------------------------------- writes --------------------------------- */

async function putRel(inst, rel, body, opts = {}) {
  const key = normalizePath(rel);
  const dir = await resolve(inst, dirname(key));
  if (!dir.isDir) throw new ApiError("NOT_FOUND", `${dirname(key)} 不是目录`, 404);

  let bytes;
  if (body instanceof ArrayBuffer) bytes = new Uint8Array(body);
  else if (ArrayBuffer.isView(body)) bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  else if (typeof body === "string") bytes = new TextEncoder().encode(body);
  else if (body && typeof body.arrayBuffer === "function") bytes = new Uint8Array(await body.arrayBuffer());
  else bytes = new Uint8Array(await new Response(body).arrayBuffer());

  const name = basename(key);
  const mime = opts.mime || guessMime(name) || mimeFromName(name);
  let res;
  try {
    res = await inst.driver.put(dir, {
      name,
      size: bytes.byteLength,
      mime,
      stream: new Response(bytes).body,
    });
  } catch (err) {
    throw toApiError(err);
  }
  invalidate(inst, dirname(key));
  invalidate(inst, key);
  return {
    size: Number(res?.size) || bytes.byteLength,
    mime: res?.mime || mime,
    mtime: Number(res?.modified) || Date.now(),
  };
}

async function mkdirRel(inst, rel) {
  const key = normalizePath(rel);
  const parent = await resolve(inst, dirname(key));
  if (!parent.isDir) throw new ApiError("NOT_FOUND", `${dirname(key)} 不是目录`, 404);
  try {
    await inst.driver.mkdir(parent, basename(key));
  } catch (err) {
    throw toApiError(err);
  }
  invalidate(inst, key, true);
  invalidate(inst, dirname(key));
}

async function removeRel(inst, rel, opts = {}) {
  const key = normalizePath(rel);
  const obj = await resolve(inst, key);
  try {
    await inst.driver.remove(obj);
  } catch (err) {
    throw toApiError(err);
  }
  invalidate(inst, key, true);
  invalidate(inst, dirname(key));
}

async function renameRel(inst, rel, newName) {
  const key = normalizePath(rel);
  const obj = await resolve(inst, key);
  try {
    await inst.driver.rename(obj, newName);
  } catch (err) {
    throw toApiError(err);
  }
  invalidate(inst, key, true);
  invalidate(inst, dirname(key));
  invalidate(inst, joinPath(dirname(key), newName), true);
}

async function moveRel(inst, rel, dstRel) {
  const key = normalizePath(rel);
  const dst = normalizePath(dstRel);
  const obj = await resolve(inst, key);
  const dstDir = await resolve(inst, dirname(dst));
  if (!dstDir.isDir) throw new ApiError("NOT_FOUND", `${dirname(dst)} 不是目录`, 404);
  try {
    await inst.driver.move(obj, dstDir);
  } catch (err) {
    throw toApiError(err);
  }
  invalidate(inst, key, true);
  invalidate(inst, dirname(key));
  invalidate(inst, dst, true);
  invalidate(inst, dirname(dst));
}

async function copyRel(inst, rel, dstRel) {
  const key = normalizePath(rel);
  const dst = normalizePath(dstRel);
  const obj = await resolve(inst, key);
  const dstDir = await resolve(inst, dirname(dst));
  if (!dstDir.isDir) throw new ApiError("NOT_FOUND", `${dirname(dst)} 不是目录`, 404);
  try {
    await inst.driver.copy(obj, dstDir);
  } catch (err) {
    throw toApiError(err);
  }
  invalidate(inst, dst, true);
  invalidate(inst, dirname(dst));
}

const TEST_TIMEOUT = 25_000;

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ApiError("TIMEOUT", message, 504)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function testRel(inst, mount, env) {
  dropCfpInstance(mount.id);
  const timeoutMsg = `连接超时（${TEST_TIMEOUT / 1000} 秒无响应）：请检查地址与端口是否正确、TLS 模式是否与服务器一致、账号密码是否可登录，以及服务器防火墙是否放行被动模式（EPSV/PASV）数据端口`;
  const fresh = await withTimeout(getInstance(mount, env), TEST_TIMEOUT, timeoutMsg);
  try {
    const root = await rootObj(fresh);
    const items = await withTimeout(fresh.driver.list(root), TEST_TIMEOUT, timeoutMsg);
    return { ok: true, info: `${fresh.manifest.displayName} 连接成功（根目录 ${items.length} 项）` };
  } catch (err) {
    throw toApiError(err);
  }
}

/* ------------------------------ eo-pan driver ------------------------------ */

/** Wrap a cf-pan plugin as an eo-pan path-oriented driver for one mount. */
export function createCfpDriver(mount, env) {
  if (!REGISTRY.has(mount?.driver)) {
    throw new ApiError("BAD_DRIVER", `未知的存储驱动: ${mount?.driver}`, 400);
  }
  const wrap = (fn) => async (...args) => {
    try {
      const inst = await getInstance(mount, env || {});
      return await fn(inst, ...args);
    } catch (err) {
      throw toApiError(err);
    }
  };
  return {
    list: wrap((inst, rel) => listRel(inst, rel)),
    stat: wrap((inst, rel) => statRel(inst, rel)),
    get: wrap((inst, rel, opts) => getRel(inst, rel, opts)),
    put: wrap((inst, rel, body, opts) => putRel(inst, rel, body, opts)),
    mkdir: wrap((inst, rel) => mkdirRel(inst, rel)),
    remove: wrap((inst, rel, opts) => removeRel(inst, rel, opts)),
    rename: wrap((inst, rel, newName) => renameRel(inst, rel, newName)),
    move: wrap((inst, rel, dstRel) => moveRel(inst, rel, dstRel)),
    copy: wrap((inst, rel, dstRel) => copyRel(inst, rel, dstRel)),
    link: wrap((inst, rel) => linkRel(inst, rel)),
    test: wrap((inst) => testRel(inst, mount, env || {})),
  };
}

/**
 * Local development stand-in for `@edgeone/pages-blob`.
 *
 * Implements the subset of the Blob SDK used by eo-pan (get / set / setJSON /
 * delete / list / createUploadUrl / getWithHeaders) on top of the local file
 * system under `.dev/blob/`, so the whole app can run with `npm run dev`
 * without any cloud credentials. Not used in production.
 */

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.env.DEV_BLOB_DIR || path.resolve(process.cwd(), ".dev/blob");
const API_PORT = process.env.API_PORT || "8787";
const UPLOAD_SECRET = "eo-pan-dev-upload-secret";

function nsDir(name) {
  return path.join(ROOT, encodeURIComponent(name));
}

function objectId(key) {
  return crypto.createHash("sha256").update(key).digest("hex");
}

async function toBuffer(value) {
  if (value === null || value === undefined) return Buffer.alloc(0);
  if (typeof value === "string") return Buffer.from(value, "utf8");
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value.arrayBuffer === "function") return Buffer.from(await value.arrayBuffer());
  if (typeof value.getReader === "function") {
    const chunks = [];
    const reader = value.getReader();
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  return Buffer.from(String(value), "utf8");
}

function signUpload(key, exp, ct) {
  return crypto.createHmac("sha256", UPLOAD_SECRET).update(`${key}|${exp}|${ct}`).digest("hex");
}

class MockStore {
  constructor(name) {
    this.name = name;
    this.dir = nsDir(name);
  }

  async _ensure() {
    await fs.mkdir(this.dir, { recursive: true });
  }

  async _put(key, buf, contentType = "application/octet-stream") {
    await this._ensure();
    const id = objectId(key);
    const meta = { key, size: buf.length, mtime: Date.now(), contentType };
    await fs.writeFile(path.join(this.dir, `${id}.bin`), buf);
    await fs.writeFile(path.join(this.dir, `${id}.json`), JSON.stringify(meta));
  }

  async set(key, value) {
    const buf = await toBuffer(value);
    await this._put(key, buf, typeof value === "string" ? "text/plain; charset=utf-8" : "application/octet-stream");
  }

  async setJSON(key, value) {
    const buf = Buffer.from(JSON.stringify(value), "utf8");
    await this._put(key, buf, "application/json");
  }

  async _readMeta(key) {
    try {
      return JSON.parse(await fs.readFile(path.join(this.dir, `${objectId(key)}.json`), "utf8"));
    } catch {
      return null;
    }
  }

  async get(key, options = {}) {
    const meta = await this._readMeta(key);
    if (!meta) return null;
    let buf;
    try {
      buf = await fs.readFile(path.join(this.dir, `${objectId(key)}.bin`));
    } catch {
      return null;
    }
    const type = options.type || "text";
    if (type === "json") return JSON.parse(buf.toString("utf8"));
    if (type === "arrayBuffer") return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    if (type === "blob") return new Blob([buf], { type: meta.contentType });
    if (type === "stream") {
      return new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(buf));
          controller.close();
        },
      });
    }
    return buf.toString("utf8");
  }

  async getWithHeaders(key) {
    const meta = await this._readMeta(key);
    if (!meta) return null;
    const body = await fs.readFile(path.join(this.dir, `${objectId(key)}.bin`), "utf8");
    return {
      body,
      headers: {
        "content-type": meta.contentType,
        "content-length": String(meta.size),
        etag: `"${objectId(key).slice(0, 16)}"`,
      },
    };
  }

  async delete(key) {
    const id = objectId(key);
    await fs.rm(path.join(this.dir, `${id}.bin`), { force: true });
    await fs.rm(path.join(this.dir, `${id}.json`), { force: true });
  }

  async list(options = {}) {
    const prefix = options.prefix || "";
    let entries = [];
    try {
      entries = await fs.readdir(this.dir);
    } catch {
      return options.directories ? { blobs: [], directories: [] } : { blobs: [] };
    }
    const metas = [];
    for (const f of entries) {
      if (!f.endsWith(".json")) continue;
      try {
        const meta = JSON.parse(await fs.readFile(path.join(this.dir, f), "utf8"));
        if (typeof meta.key === "string" && meta.key.startsWith(prefix)) metas.push(meta);
      } catch {
        /* ignore corrupt entries */
      }
    }
    metas.sort((a, b) => (a.key < b.key ? -1 : 1));
    if (!options.directories) {
      return { blobs: metas.map((m) => ({ key: m.key, etag: `"${objectId(m.key).slice(0, 16)}"` })) };
    }
    const blobs = [];
    const dirs = new Set();
    for (const m of metas) {
      const rest = m.key.slice(prefix.length);
      if (!rest) continue;
      const slash = rest.indexOf("/");
      if (slash === -1) {
        blobs.push({ key: m.key, etag: `"${objectId(m.key).slice(0, 16)}"` });
      } else {
        dirs.add(prefix + rest.slice(0, slash + 1));
      }
    }
    return { blobs, directories: [...dirs].sort() };
  }

  async createUploadUrl(key, options = {}) {
    const expireSeconds = options.expireSeconds || 3600;
    const ct = options.contentType || "application/octet-stream";
    const expiresAt = Math.floor(Date.now() / 1000) + expireSeconds;
    const sig = signUpload(key, expiresAt, ct);
    const qs = new URLSearchParams({ ns: this.name, key, exp: String(expiresAt), ct, sig });
    return {
      url: `http://127.0.0.1:${API_PORT}/__dev_blob_upload?${qs.toString()}`,
      key,
      expiresAt,
    };
  }
}

export function getStore(nameOrOptions) {
  const name = typeof nameOrOptions === "string" ? nameOrOptions : nameOrOptions?.name;
  if (!name) throw new Error("getStore: name is required");
  return new MockStore(name);
}

export async function listStores() {
  let entries = [];
  try {
    entries = await fs.readdir(ROOT);
  } catch {
    /* empty */
  }
  return { stores: entries.map((name) => ({ name: decodeURIComponent(name) })) };
}

/** Handle a presigned direct upload on the dev server. */
export async function handleDevUpload(url, body) {
  const ns = url.searchParams.get("ns") || "eo-pan";
  const key = url.searchParams.get("key") || "";
  const exp = Number(url.searchParams.get("exp") || 0);
  const ct = url.searchParams.get("ct") || "application/octet-stream";
  const sig = url.searchParams.get("sig") || "";
  if (!key || exp < Math.floor(Date.now() / 1000)) return { status: 403, body: "expired" };
  if (signUpload(key, exp, ct) !== sig) return { status: 403, body: "bad signature" };
  const store = getStore(ns);
  await store._put(key, body, ct);
  return { status: 200, body: "ok" };
}

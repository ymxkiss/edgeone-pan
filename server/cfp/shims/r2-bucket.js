/**
 * Minimal R2Bucket API backed by EdgeOne Blob.
 *
 * cf-pan's `r2` driver talks to a Workers R2 binding through `ctx.binding(name)`.
 * EdgeOne Makers has no R2 bindings, so the host maps every binding request to a
 * Blob namespace instead: objects live under `r2/<binding>/<key>` in the same
 * namespace eo-pan uses for its metadata, and a JSON index keeps sizes, mtimes
 * and HTTP metadata (Blob's list() only returns keys).
 *
 * Supported: list / head / get(range) / put / delete.
 * Multipart uploads are not supported (eo-pan never drives multipart).
 */

import { createHash } from "node:crypto";
import { blobStore, withKeyLock } from "../../lib/meta.js";

function toBytes(body) {
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (typeof body === "string") return new TextEncoder().encode(body);
  return null;
}

export function createBlobR2Bucket(env, bindingName = "BUCKET") {
  const store = blobStore(env);
  const base = `r2/${bindingName}`;
  const indexKey = `_meta/r2/${bindingName}.json`;
  const objKey = (key) => `${base}/${key}`;
  const lockKey = `r2:${bindingName}`;

  async function readIndex() {
    try {
      const idx = await store.get(indexKey, { type: "json", consistency: "strong" });
      return idx && typeof idx.files === "object" && idx.files ? idx.files : {};
    } catch {
      return {};
    }
  }

  async function writeIndex(files) {
    await store.setJSON(indexKey, { files });
  }

  const etagOf = (meta) => `"${Number(meta.uploaded || 0).toString(36)}-${Number(meta.size || 0).toString(36)}"`;

  function toObject(key, meta) {
    return {
      key,
      size: Number(meta.size) || 0,
      etag: etagOf(meta),
      httpEtag: etagOf(meta),
      uploaded: new Date(Number(meta.uploaded) || 0),
      httpMetadata: meta.httpMetadata || {},
      customMetadata: meta.customMetadata || {},
      checksums: meta.md5 ? { md5: Uint8Array.from(Buffer.from(meta.md5, "hex")).buffer } : {},
    };
  }

  return {
    async list({ prefix = "", delimiter, cursor, limit, include } = {}) {
      const files = await readIndex();
      const all = Object.keys(files)
        .filter((k) => k.startsWith(prefix))
        .sort();
      const objects = [];
      const prefixSet = new Set();
      for (const key of all) {
        const rest = key.slice(prefix.length);
        if (!rest) {
          // The key equal to the prefix itself (e.g. a `<dir>/` marker) is a regular object in R2.
          objects.push(toObject(key, files[key]));
          continue;
        }
        if (delimiter) {
          const i = rest.indexOf(delimiter);
          if (i >= 0) {
            prefixSet.add(prefix + rest.slice(0, i + delimiter.length));
            continue;
          }
        }
        objects.push(toObject(key, files[key]));
      }
      const start = cursor ? Number(String(cursor).replace(/^cursor:/, "")) || 0 : 0;
      const max = Number(limit) > 0 ? Number(limit) : 1000;
      const page = objects.slice(start, start + max);
      const truncated = start + max < objects.length;
      return {
        objects: page,
        delimitedPrefixes: [...prefixSet].sort(),
        truncated,
        cursor: truncated ? `cursor:${start + max}` : undefined,
        include,
      };
    },

    async head(key) {
      const files = await readIndex();
      const meta = files[key];
      return meta ? toObject(key, meta) : null;
    },

    async get(key, options = {}) {
      const files = await readIndex();
      const meta = files[key];
      if (!meta) return null;
      const obj = toObject(key, meta);
      if (options.range) {
        const buf = await store.get(objKey(key), { type: "arrayBuffer", consistency: "strong" });
        if (buf === null || buf === undefined) return null;
        const total = buf.byteLength;
        const offset = Math.max(0, Number(options.range.offset) || 0);
        const length =
          options.range.length !== undefined
            ? Math.max(0, Math.min(Number(options.range.length) || 0, total - offset))
            : total - offset;
        const slice = buf.slice(offset, offset + length);
        return { ...obj, body: new Response(slice).body, range: { offset, length } };
      }
      const stream = await store.get(objKey(key), { type: "stream", consistency: "strong" });
      if (stream === null || stream === undefined) return null;
      return { ...obj, body: stream };
    },

    async put(key, body, options = {}) {
      let bytes = toBytes(body);
      if (!bytes) bytes = new Uint8Array(await new Response(body).arrayBuffer());
      const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await store.set(objKey(key), copy);
      const md5 = createHash("md5").update(bytes).digest("hex");
      const meta = {
        size: copy.byteLength,
        uploaded: Date.now(),
        httpMetadata: options.httpMetadata || {},
        customMetadata: options.customMetadata || {},
        md5,
      };
      await withKeyLock(lockKey, async () => {
        const files = await readIndex();
        files[key] = meta;
        await writeIndex(files);
      });
      return toObject(key, meta);
    },

    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      if (!list.length) return;
      for (const key of list) {
        try {
          await store.delete(objKey(key));
        } catch {
          /* deleting a missing object is a no-op in R2 */
        }
      }
      await withKeyLock(lockKey, async () => {
        const files = await readIndex();
        for (const key of list) delete files[key];
        await writeIndex(files);
      });
    },

    createMultipartUpload() {
      throw new Error("multipart upload is not supported by the EdgeOne Blob R2 bridge");
    },
    resumeMultipartUpload() {
      throw new Error("multipart upload is not supported by the EdgeOne Blob R2 bridge");
    },
  };
}

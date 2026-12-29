/**
 * S3-compatible driver (AWS S3, MinIO, Cloudflare R2, OSS, COS, B2, ...).
 * Implements SigV4 with Web Crypto; path-style addressing by default.
 */

import { ApiError, errors, pickBlocks, pickTag, proxyResponse } from "../lib/http.js";
import { guessMime } from "../lib/mime.js";
import { baseName, joinPath, normalizePath, parentPath } from "../lib/paths.js";
import { encodeRfc3986, signV4 } from "./sigv4.js";

export function createS3Driver({ config = {} }) {
  const endpoint = String(config.endpoint || "").trim().replace(/\/+$/, "");
  if (!endpoint) throw new ApiError("BAD_CONFIG", "S3 Endpoint 不能为空");
  const region = String(config.region || "us-east-1").trim() || "us-east-1";
  const bucket = String(config.bucket || "").trim();
  if (!bucket) throw new ApiError("BAD_CONFIG", "Bucket 不能为空");
  const accessKeyId = String(config.accessKeyId || "").trim();
  const secretAccessKey = String(config.secretAccessKey || "").trim();
  if (!accessKeyId || !secretAccessKey) throw new ApiError("BAD_CONFIG", "Access Key ID 与 Secret Access Key 不能为空");
  const prefix = String(config.prefix ?? "").replace(/^\/+|\/+$/g, "");
  const forcePathStyle = config.forcePathStyle !== false;

  const encodeKey = (key) =>
    String(key)
      .split("/")
      .map((seg) => encodeRfc3986(seg))
      .join("/");

  function buildUrl(key, query) {
    const base = new URL(endpoint);
    const basePath = base.pathname.replace(/\/+$/, "");
    let host = base.host;
    let pathname;
    if (forcePathStyle) {
      pathname = `${basePath}/${encodeRfc3986(bucket)}/${encodeKey(key)}`;
    } else {
      host = `${bucket}.${base.host}`;
      pathname = `${basePath}/${encodeKey(key)}`;
    }
    pathname = pathname.replace(/\/{2,}/g, "/");
    let qs = "";
    if (query) {
      qs = Object.keys(query)
        .filter((k) => query[k] !== undefined && query[k] !== null)
        .sort()
        .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(String(query[k]))}`)
        .join("&");
    }
    return `${base.protocol}//${host}${pathname}${qs ? "?" + qs : ""}`;
  }

  async function s3Fetch(method, key, { query, headers = {}, body } = {}) {
    const url = buildUrl(key, query);
    const signed = await signV4({ method, url, region, accessKeyId, secretAccessKey, headers, body });
    try {
      return await fetch(url, { method, headers: signed.headers, body });
    } catch (err) {
      throw new ApiError("UPSTREAM_ERROR", `无法连接 S3 服务: ${err?.message || err}`, 502);
    }
  }

  async function s3Error(res, action) {
    const text = await res.text().catch(() => "");
    const code = pickTag(text, "Code") || `HTTP_${res.status}`;
    const message = pickTag(text, "Message") || text.slice(0, 200);
    return new ApiError("UPSTREAM_ERROR", `S3 ${action}失败: ${code}${message ? ` - ${message}` : ""}`, 502);
  }

  const keyOf = (rel) => {
    const p = normalizePath(rel);
    const tail = p === "/" ? "" : p.slice(1);
    return [prefix, tail].filter(Boolean).join("/");
  };

  const dirPrefixOf = (rel) => {
    const k = keyOf(rel);
    if (!k) return "";
    return k.endsWith("/") ? k : `${k}/`;
  };

  async function list(rel) {
    const dirRel = normalizePath(rel);
    const keyPrefix = dirPrefixOf(dirRel);
    const dirs = new Map();
    const files = new Map();
    const addDir = (name) => {
      if (name && !dirs.has(name)) dirs.set(name, { name, isDir: true, size: 0, modified: 0 });
    };
    let token;
    let guard = 0;
    do {
      if (++guard > 50) break;
      const query = { "list-type": "2", delimiter: "/", prefix: keyPrefix, "max-keys": "1000" };
      if (token) query["continuation-token"] = token;
      const res = await s3Fetch("GET", "", { query });
      if (!res.ok) throw await s3Error(res, "列举");
      const xml = await res.text();
      for (const block of pickBlocks(xml, "Contents")) {
        const key = pickTag(block, "Key");
        if (!key || key === keyPrefix) continue;
        let rest = keyPrefix && key.startsWith(keyPrefix) ? key.slice(keyPrefix.length) : key;
        if (!rest) continue;
        if (rest.endsWith("/")) {
          addDir(rest.replace(/\/+$/, "").split("/")[0]);
          continue;
        }
        if (rest.includes("/")) {
          addDir(rest.split("/")[0]);
          continue;
        }
        files.set(rest, {
          name: rest,
          isDir: false,
          size: Number(pickTag(block, "Size")) || 0,
          modified: Date.parse(pickTag(block, "LastModified")) || 0,
          mime: guessMime(rest),
        });
      }
      for (const block of pickBlocks(xml, "CommonPrefixes")) {
        const p = pickTag(block, "Prefix");
        if (!p) continue;
        let rest = keyPrefix && p.startsWith(keyPrefix) ? p.slice(keyPrefix.length) : p;
        rest = rest.replace(/\/+$/, "");
        if (rest) addDir(rest.split("/")[0]);
      }
      const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
      token = truncated ? pickTag(xml, "NextContinuationToken") : "";
    } while (token);
    return [...dirs.values(), ...files.values()];
  }

  async function stat(rel) {
    const p = normalizePath(rel);
    if (p === "/") return { name: "", isDir: true, size: 0, modified: 0 };
    const items = await list(parentPath(p));
    return items.find((it) => it.name === baseName(p)) || null;
  }

  async function get(rel, { range, method } = {}) {
    const headers = {};
    if (range) headers.Range = range;
    const res = await s3Fetch(method === "HEAD" ? "HEAD" : "GET", keyOf(rel), { headers });
    if (res.status === 404) throw errors.notFound();
    if (!res.ok && res.status !== 206) throw await s3Error(res, "下载");
    return proxyResponse(res, { dropBody: method === "HEAD" });
  }

  async function put(rel, body, { mime } = {}) {
    const buf = body instanceof ArrayBuffer ? body : body instanceof Uint8Array ? body : await new Response(body).arrayBuffer();
    const res = await s3Fetch("PUT", keyOf(rel), {
      headers: { "Content-Type": mime || guessMime(rel) },
      body: buf,
    });
    if (!res.ok) throw await s3Error(res, "上传");
    return { size: buf.byteLength, mime: mime || guessMime(rel), mtime: Date.now() };
  }

  async function mkdir(rel) {
    const res = await s3Fetch("PUT", `${keyOf(rel)}/`, { body: new Uint8Array(0) });
    if (!res.ok) throw await s3Error(res, "创建目录");
  }

  async function listAllKeys(keyPrefix) {
    const keys = [];
    let token;
    let guard = 0;
    do {
      if (++guard > 200) break;
      const query = { "list-type": "2", prefix: keyPrefix, "max-keys": "1000" };
      if (token) query["continuation-token"] = token;
      const res = await s3Fetch("GET", "", { query });
      if (!res.ok) throw await s3Error(res, "列举");
      const xml = await res.text();
      for (const block of pickBlocks(xml, "Contents")) {
        const key = pickTag(block, "Key");
        if (key) keys.push(key);
      }
      token = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml) ? pickTag(xml, "NextContinuationToken") : "";
    } while (token);
    return keys;
  }

  async function deleteKey(key) {
    const res = await s3Fetch("DELETE", key);
    if (!res.ok && res.status !== 404) throw await s3Error(res, "删除");
  }

  async function remove(rel, { isDir } = {}) {
    if (isDir) {
      const pfx = dirPrefixOf(rel);
      const keys = await listAllKeys(pfx);
      if (!keys.length) {
        // remove the folder marker itself if any
        await deleteKey(`${keyOf(rel)}/`).catch(() => {});
      }
      for (const k of keys) await deleteKey(k);
    } else {
      await deleteKey(keyOf(rel));
    }
  }

  async function copyObject(srcKey, dstKey) {
    const res = await s3Fetch("PUT", dstKey, {
      headers: { "x-amz-copy-source": `/${encodeRfc3986(bucket)}/${encodeKey(srcKey)}` },
    });
    const text = await res.text().catch(() => "");
    if (!res.ok || /<Error>/i.test(text)) {
      const code = pickTag(text, "Code") || `HTTP_${res.status}`;
      const message = pickTag(text, "Message") || text.slice(0, 160);
      throw new ApiError("UPSTREAM_ERROR", `S3 复制失败: ${code}${message ? ` - ${message}` : ""}`, 502);
    }
  }

  async function copy(rel, dstRel, { isDir } = {}) {
    if (isDir) {
      const srcPfx = dirPrefixOf(rel);
      const dstPfx = dirPrefixOf(dstRel);
      const keys = await listAllKeys(srcPfx);
      if (!keys.length) {
        await s3Fetch("PUT", dstPfx, { body: new Uint8Array(0) });
        return;
      }
      for (const k of keys) {
        const dstKey = dstPfx + k.slice(srcPfx.length);
        await copyObject(k, dstKey);
      }
    } else {
      await copyObject(keyOf(rel), keyOf(dstRel));
    }
  }

  async function move(rel, dstRel, { isDir } = {}) {
    await copy(rel, dstRel, { isDir });
    await remove(rel, { isDir });
  }

  async function rename(rel, newName, { isDir } = {}) {
    const dstRel = joinPath(parentPath(rel), newName);
    await move(rel, dstRel, { isDir: !!isDir });
  }

  async function test() {
    const query = { "list-type": "2", prefix: dirPrefixOf("/"), "max-keys": "1" };
    const res = await s3Fetch("GET", "", { query });
    if (!res.ok) throw await s3Error(res, "连接测试");
    return { ok: true, info: `Bucket ${bucket} 连接成功` };
  }

  return { list, stat, get, put, mkdir, remove, move, copy, rename, test };
}

/**
 * OpenList / AList driver. Talks to a remote OpenList (or AList v3) server so
 * that 115, 123, 阿里云盘, 夸克, 百度网盘, ... become mountable in eo-pan.
 */

import { ApiError, errors, proxyResponse } from "../lib/http.js";
import { guessMime } from "../lib/mime.js";
import { baseName, joinPath, normalizePath, parentPath } from "../lib/paths.js";

const tokenCache = new Map();

export function createOpenlistDriver({ config = {}, label = "OpenList" }) {
  const base = String(config.url || "").trim().replace(/\/+$/, "");
  if (!base) throw new ApiError("BAD_CONFIG", "OpenList 服务地址不能为空");
  const basePath = normalizePath(config.basePath || "/");
  const cacheKey = `${base}|${config.username || ""}|${config.password || ""}|${config.token || ""}`;

  const fullPath = (rel) => joinPath(basePath, rel);

  async function login() {
    if (config.token) return String(config.token);
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: config.username || "", password: config.password || "" }),
    }).catch((err) => {
      throw new ApiError("UPSTREAM_ERROR", `无法连接 OpenList: ${err?.message || err}`, 502);
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || json?.code !== 200 || !json?.data?.token) {
      throw new ApiError("UPSTREAM_ERROR", `OpenList 登录失败: ${json?.message || `HTTP ${res.status}`}`, 502);
    }
    tokenCache.set(cacheKey, json.data.token);
    return json.data.token;
  }

  async function getToken(force = false) {
    if (config.token) return String(config.token);
    if (!force && tokenCache.has(cacheKey)) return tokenCache.get(cacheKey);
    return login();
  }

  async function call(path, body, retry = true) {
    const token = await getToken();
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: token },
      body: JSON.stringify(body || {}),
    }).catch((err) => {
      throw new ApiError("UPSTREAM_ERROR", `无法连接 OpenList: ${err?.message || err}`, 502);
    });
    const json = await res.json().catch(() => null);
    if (json?.code === 401 && retry && !config.token) {
      tokenCache.delete(cacheKey);
      await getToken(true);
      return call(path, body, false);
    }
    if (!res.ok || json?.code !== 200) {
      throw new ApiError("UPSTREAM_ERROR", `OpenList 错误: ${json?.message || `HTTP ${res.status}`}`, 502);
    }
    return json.data;
  }

  async function list(rel) {
    const data = await call("/api/fs/list", {
      path: fullPath(rel),
      password: "",
      page: 1,
      per_page: 0,
      refresh: false,
    });
    const content = Array.isArray(data?.content) ? data.content : [];
    const items = [];
    for (const it of content) {
      if (!it?.name) continue;
      items.push({
        name: it.name,
        isDir: !!it.is_dir,
        size: it.is_dir ? 0 : Number(it.size) || 0,
        modified: it.modified ? Date.parse(it.modified) || 0 : 0,
        mime: it.is_dir ? undefined : it.type === "text" ? "text/plain; charset=utf-8" : guessMime(it.name),
      });
    }
    return items;
  }

  async function stat(rel) {
    const p = normalizePath(rel);
    if (p === "/") return { name: "", isDir: true, size: 0, modified: 0 };
    const items = await list(parentPath(p));
    return items.find((it) => it.name === baseName(p)) || null;
  }

  async function link(rel) {
    const data = await call("/api/fs/get", { path: fullPath(rel), password: "" });
    const url = data?.raw_url || data?.url;
    if (!url) throw new ApiError("UPSTREAM_ERROR", "OpenList 未返回下载地址", 502);
    return { url };
  }

  async function get(rel, { range, method } = {}) {
    const { url } = await link(rel);
    const headers = {};
    if (range) headers.Range = range;
    let res;
    try {
      res = await fetch(url, { method: method === "HEAD" ? "HEAD" : "GET", headers });
    } catch (err) {
      throw new ApiError("UPSTREAM_ERROR", `下载失败: ${err?.message || err}`, 502);
    }
    if (res.status === 404) throw errors.notFound();
    if (!res.ok && res.status !== 206) {
      throw new ApiError("UPSTREAM_ERROR", `OpenList 下载失败: HTTP ${res.status}`, 502);
    }
    return proxyResponse(res, { dropBody: method === "HEAD" });
  }

  async function put(rel, body, { mime } = {}) {
    const buf = body instanceof ArrayBuffer ? body : body instanceof Uint8Array ? body : await new Response(body).arrayBuffer();
    const token = await getToken();
    const res = await fetch(`${base}/api/fs/put`, {
      method: "PUT",
      headers: {
        Authorization: token,
        "File-Path": encodeURIComponent(fullPath(rel)),
        "Content-Type": mime || guessMime(rel),
        "As-Task": "false",
      },
      body: buf,
    }).catch((err) => {
      throw new ApiError("UPSTREAM_ERROR", `无法连接 OpenList: ${err?.message || err}`, 502);
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || json?.code !== 200) {
      throw new ApiError("UPSTREAM_ERROR", `OpenList 上传失败: ${json?.message || `HTTP ${res.status}`}`, 502);
    }
    return { size: buf.byteLength, mime: mime || guessMime(rel), mtime: Date.now() };
  }

  async function mkdir(rel) {
    await call("/api/fs/mkdir", { path: fullPath(rel) });
  }

  async function remove(rel, { isDir } = {}) {
    void isDir;
    const p = normalizePath(rel);
    await call("/api/fs/remove", { dir: fullPath(parentPath(p)), names: [baseName(p)] });
  }

  async function rename(rel, newName) {
    const p = normalizePath(rel);
    await call("/api/fs/rename", { path: fullPath(p), name: newName });
  }

  async function move(rel, dstRel) {
    const p = normalizePath(rel);
    const d = normalizePath(dstRel);
    await call("/api/fs/move", {
      src_dir: fullPath(parentPath(p)),
      dst_dir: fullPath(parentPath(d)),
      names: [baseName(p)],
    });
  }

  async function copy(rel, dstRel) {
    const p = normalizePath(rel);
    const d = normalizePath(dstRel);
    await call("/api/fs/copy", {
      src_dir: fullPath(parentPath(p)),
      dst_dir: fullPath(parentPath(d)),
      names: [baseName(p)],
    });
  }

  async function test() {
    await call("/api/fs/list", { path: basePath, password: "", page: 1, per_page: 1, refresh: false });
    return { ok: true, info: `OpenList 连接成功（${label} · 根目录 ${basePath}）` };
  }

  return { list, stat, get, put, mkdir, remove, move, copy, rename, link, test };
}

/**
 * Remote WebDAV driver: mount any WebDAV server (Nextcloud, AList, another
 * eo-pan instance's /dav/, Infuse shares, ...) into the virtual tree.
 */

import { ApiError, errors, pickTag, proxyResponse } from "../lib/http.js";
import { basicAuthHeader } from "../lib/crypto.js";
import { guessMime } from "../lib/mime.js";
import { baseName, joinPath, normalizePath, parentPath } from "../lib/paths.js";

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<d:propfind xmlns:d="DAV:"><d:allprop/></d:propfind>';

function parseMultistatus(xml, baseUrl) {
  const blocks = xml.match(/<(?:[\w.-]+:)?response\b[\s\S]*?<\/(?:[\w.-]+:)?response>/gi) || [];
  const out = [];
  for (const block of blocks) {
    const href = pickTag(block, "href");
    if (!href) continue;
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(href, baseUrl).pathname);
    } catch {
      pathname = href;
    }
    pathname = pathname.replace(/\/+$/, "") || "/";
    const isDir = /<(?:[\w.-]+:)?collection\b/i.test(block);
    const sizeRaw = pickTag(block, "getcontentlength");
    const lm = pickTag(block, "getlastmodified");
    const modified = lm ? Date.parse(lm) || 0 : 0;
    const mime = pickTag(block, "getcontenttype");
    out.push({ path: pathname, isDir, size: Number(sizeRaw) || 0, modified, mime });
  }
  return out;
}

export function createWebdavDriver({ config = {} }) {
  const base = String(config.url || "").trim().replace(/\/+$/, "");
  if (!base) throw new ApiError("BAD_CONFIG", "WebDAV 服务地址不能为空");
  const rootPath = normalizePath(config.basePath || "/");
  const authHeader =
    config.username || config.password ? basicAuthHeader(config.username || "", config.password || "") : null;

  const urlFor = (rel) => {
    const full = joinPath(rootPath, rel);
    const encoded = full
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    return base + (encoded.startsWith("/") ? encoded : "/" + encoded);
  };

  async function req(method, rel, { headers = {}, body, depth } = {}) {
    const h = { ...headers };
    if (authHeader) h.Authorization = authHeader;
    if (depth !== undefined) h.Depth = String(depth);
    let res;
    try {
      res = await fetch(urlFor(rel), { method, headers: h, body, redirect: "manual" });
    } catch (err) {
      throw new ApiError("UPSTREAM_ERROR", `无法连接 WebDAV 服务器: ${err?.message || err}`, 502);
    }
    return res;
  }

  async function expectOk(res, action) {
    if (res.ok || res.status === 207) return res;
    const text = await res.text().catch(() => "");
    throw new ApiError("UPSTREAM_ERROR", `WebDAV ${action}失败: HTTP ${res.status}${text ? ` ${text.slice(0, 160)}` : ""}`, 502);
  }

  async function list(rel) {
    const target = new URL(urlFor(rel));
    const res = await req("PROPFIND", rel, {
      depth: 1,
      headers: { "Content-Type": "application/xml; charset=utf-8" },
      body: PROPFIND_BODY,
    });
    if (res.status === 404) throw errors.notFound("远程目录不存在");
    await expectOk(res, "PROPFIND ");
    const xml = await res.text();
    const entries = parseMultistatus(xml, target);
    const selfPath = decodeURIComponent(target.pathname).replace(/\/+$/, "") || "/";
    const items = [];
    for (const e of entries) {
      const p = e.path.replace(/\/+$/, "") || "/";
      if (p === selfPath) continue;
      const name = p.slice(p.lastIndexOf("/") + 1);
      if (!name) continue;
      items.push({
        name,
        isDir: e.isDir,
        size: e.isDir ? 0 : e.size,
        modified: e.modified,
        mime: e.isDir ? undefined : e.mime || guessMime(name),
      });
    }
    return items;
  }

  async function stat(rel) {
    const target = new URL(urlFor(rel));
    const res = await req("PROPFIND", rel, {
      depth: 0,
      headers: { "Content-Type": "application/xml; charset=utf-8" },
      body: PROPFIND_BODY,
    });
    if (res.status === 404) return null;
    await expectOk(res, "PROPFIND ");
    const xml = await res.text();
    const entries = parseMultistatus(xml, target);
    const selfPath = decodeURIComponent(target.pathname).replace(/\/+$/, "") || "/";
    const e = entries.find((x) => (x.path.replace(/\/+$/, "") || "/") === selfPath) || entries[0];
    if (!e) return null;
    return {
      name: baseName(rel) || "/",
      isDir: e.isDir,
      size: e.isDir ? 0 : e.size,
      modified: e.modified,
      mime: e.isDir ? undefined : e.mime || guessMime(rel),
    };
  }

  async function get(rel, { range, method } = {}) {
    const headers = {};
    if (range) headers.Range = range;
    const res = await req(method === "HEAD" ? "HEAD" : "GET", rel, { headers });
    if (res.status === 404) throw errors.notFound();
    if (!res.ok && res.status !== 206) {
      throw new ApiError("UPSTREAM_ERROR", `WebDAV 下载失败: HTTP ${res.status}`, 502);
    }
    return proxyResponse(res, { dropBody: method === "HEAD" });
  }

  async function put(rel, body, { mime } = {}) {
    const buf = body instanceof ArrayBuffer ? body : body instanceof Uint8Array ? body : await new Response(body).arrayBuffer();
    const res = await req("PUT", rel, {
      headers: { "Content-Type": mime || guessMime(rel) },
      body: buf,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ApiError("UPSTREAM_ERROR", `WebDAV 上传失败: HTTP ${res.status}${text ? ` ${text.slice(0, 160)}` : ""}`, 502);
    }
    return { size: buf.byteLength, mime: mime || guessMime(rel), mtime: Date.now() };
  }

  async function mkdir(rel) {
    const res = await req("MKCOL", rel);
    // 405 = already exists on most servers
    if (!res.ok && res.status !== 405) {
      throw new ApiError("UPSTREAM_ERROR", `WebDAV 创建目录失败: HTTP ${res.status}`, 502);
    }
  }

  async function remove(rel, { isDir } = {}) {
    void isDir;
    const res = await req("DELETE", rel);
    if (res.status === 404) throw errors.notFound();
    if (!res.ok && res.status !== 204) {
      throw new ApiError("UPSTREAM_ERROR", `WebDAV 删除失败: HTTP ${res.status}`, 502);
    }
  }

  async function move(rel, dstRel) {
    const res = await req("MOVE", rel, {
      headers: { Destination: urlFor(dstRel), Overwrite: "T" },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ApiError("UPSTREAM_ERROR", `WebDAV 移动失败: HTTP ${res.status}${text ? ` ${text.slice(0, 160)}` : ""}`, 502);
    }
  }

  async function copy(rel, dstRel) {
    const res = await req("COPY", rel, {
      headers: { Destination: urlFor(dstRel), Overwrite: "T", Depth: "infinity" },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ApiError("UPSTREAM_ERROR", `WebDAV 复制失败: HTTP ${res.status}${text ? ` ${text.slice(0, 160)}` : ""}`, 502);
    }
  }

  async function rename(rel, newName) {
    const dstRel = joinPath(parentPath(rel), newName);
    await move(rel, dstRel);
  }

  async function test() {
    const res = await req("PROPFIND", "/", {
      depth: 0,
      headers: { "Content-Type": "application/xml; charset=utf-8" },
      body: PROPFIND_BODY,
    });
    if (res.status === 401 || res.status === 403) throw new ApiError("UPSTREAM_ERROR", "认证失败，请检查用户名和密码", 502);
    if (!res.ok && res.status !== 207) throw new ApiError("UPSTREAM_ERROR", `服务器返回 HTTP ${res.status}`, 502);
    const xml = await res.text();
    return { ok: true, info: `WebDAV 连接成功（${(xml.match(/response/gi) || []).length > 0 ? "可访问" : "已响应"}）` };
  }

  return { list, stat, get, put, mkdir, remove, move, copy, rename, test };
}

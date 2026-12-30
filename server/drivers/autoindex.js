/**
 * AutoIndex driver (read-only): browses nginx / Apache style HTML directory indexes.
 */

import { ApiError, errors, proxyResponse } from "../lib/http.js";
import { guessMime } from "../lib/mime.js";
import { normalizePath, parentPath, baseName } from "../lib/paths.js";

export function createAutoindexDriver({ config = {} }) {
  const raw = String(config.url || "").trim();
  if (!raw) throw new ApiError("BAD_CONFIG", "AutoIndex 地址不能为空");
  let rootUrl;
  try {
    rootUrl = new URL(raw.endsWith("/") ? raw : `${raw}/`);
  } catch {
    throw new ApiError("BAD_CONFIG", "AutoIndex 地址格式不正确");
  }
  const auth = config.username
    ? `Basic ${Buffer.from(`${config.username}:${config.password || ""}`).toString("base64")}`
    : "";

  function urlFor(rel, isDir) {
    const p = normalizePath(rel);
    if (p === "/") return rootUrl.href;
    const encoded = p
      .split("/")
      .filter(Boolean)
      .map(encodeURIComponent)
      .join("/");
    return new URL(encoded + (isDir ? "/" : ""), rootUrl.href).href;
  }

  async function fetchUrl(url, { method = "GET", range } = {}) {
    const headers = {};
    if (auth) headers.Authorization = auth;
    if (range) headers.Range = range;
    try {
      return await fetch(url, { method, headers });
    } catch (err) {
      throw new ApiError("UPSTREAM_ERROR", `无法连接 AutoIndex: ${err?.message || err}`, 502);
    }
  }

  function parseLinks(html, pageUrl) {
    const items = [];
    const seen = new Set();
    const re = /<a\s+[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html))) {
      const href = m[1].trim();
      if (!href || href.startsWith("#") || href.startsWith("?") || href.startsWith("../") || href === "./") continue;
      let target;
      try {
        target = new URL(href, pageUrl);
      } catch {
        continue;
      }
      if (target.origin !== rootUrl.origin || !target.pathname.startsWith(rootUrl.pathname)) continue;
      if (target.pathname === rootUrl.pathname) continue;
      const isDir = href.endsWith("/");
      const clean = target.pathname.replace(/\/+$/, "");
      let name;
      try {
        name = decodeURIComponent(clean.slice(clean.lastIndexOf("/") + 1));
      } catch {
        name = clean.slice(clean.lastIndexOf("/") + 1);
      }
      if (!name || name === "." || name === ".." || seen.has(name)) continue;
      seen.add(name);
      items.push({
        name,
        isDir,
        size: 0,
        modified: 0,
        mime: isDir ? undefined : guessMime(name),
        href: target.href,
      });
    }
    return items;
  }

  async function list(rel) {
    const url = urlFor(rel, true);
    const res = await fetchUrl(url);
    if (res.status === 404) throw errors.notFound();
    if (!res.ok) throw new ApiError("UPSTREAM_ERROR", `AutoIndex 返回 HTTP ${res.status}`, 502);
    const html = await res.text();
    return parseLinks(html, url).map(({ href, ...item }) => item);
  }

  async function stat(rel) {
    const p = normalizePath(rel);
    if (p === "/") return { name: "/", isDir: true, size: 0, modified: 0 };
    const items = await list(parentPath(p));
    return items.find((it) => it.name === baseName(p)) || null;
  }

  async function link(rel) {
    const st = await stat(rel);
    if (!st) throw errors.notFound();
    return { url: urlFor(rel, !!st.isDir) };
  }

  async function get(rel, { range, method } = {}) {
    const url = urlFor(rel, false);
    const res = await fetchUrl(url, { method: method === "HEAD" ? "HEAD" : "GET", range });
    if (res.status === 404) throw errors.notFound();
    if (!res.ok && res.status !== 206) {
      throw new ApiError("UPSTREAM_ERROR", `AutoIndex 下载失败: HTTP ${res.status}`, 502);
    }
    return proxyResponse(res, { dropBody: method === "HEAD" });
  }

  async function test() {
    const res = await fetchUrl(rootUrl.href);
    if (!res.ok) throw new ApiError("UPSTREAM_ERROR", `AutoIndex 返回 HTTP ${res.status}`, 502);
    const html = await res.text();
    const count = parseLinks(html, rootUrl.href).length;
    return { ok: true, info: `AutoIndex 连接成功（${rootUrl.href}，发现 ${count} 个条目）` };
  }

  return { list, stat, get, link, test };
}

/**
 * GitHub Releases driver (read-only): each release tag is a folder, its assets are files.
 */

import { ApiError, errors, proxyResponse } from "../lib/http.js";
import { guessMime } from "../lib/mime.js";
import { normalizePath } from "../lib/paths.js";

const API = "https://api.github.com";

export function createGithubReleasesDriver({ config = {} }) {
  const repo = String(config.repo || "").trim().replace(/^\/+|\/+$/g, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ApiError("BAD_CONFIG", "GitHub 仓库格式应为 owner/repo，例如 octocat/Hello-World");
  const token = String(config.token || "").trim();
  const includePre = config.includePrerelease === true || config.includePrerelease === "true";

  let cache = null;

  async function api(path) {
    const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "eo-pan" };
    if (token) headers.Authorization = `Bearer ${token}`;
    let res;
    try {
      res = await fetch(`${API}${path}`, { headers });
    } catch (err) {
      throw new ApiError("UPSTREAM_ERROR", `无法连接 GitHub: ${err?.message || err}`, 502);
    }
    if (res.status === 404) return null;
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError("UPSTREAM_ERROR", `GitHub 错误: ${json?.message || `HTTP ${res.status}`}`, 502);
    return json;
  }

  const tagDir = (tag) => String(tag || "").replace(/\//g, "_");

  async function releases(force = false) {
    if (!force && cache && Date.now() - cache.at < 60_000) return cache.list;
    const all = [];
    for (let page = 1; page <= 3; page += 1) {
      const batch = await api(`/repos/${repo}/releases?per_page=100&page=${page}`);
      if (!Array.isArray(batch) || batch.length === 0) break;
      all.push(...batch);
      if (batch.length < 100) break;
    }
    const list = all.filter((r) => !r.draft && (includePre || !r.prerelease));
    cache = { at: Date.now(), list };
    return list;
  }

  function releaseByName(list, name) {
    return list.find((r) => tagDir(r.tag_name) === name) || null;
  }

  function assetItem(a) {
    return {
      name: a.name,
      isDir: false,
      size: Number(a.size) || 0,
      modified: a.updated_at ? Date.parse(a.updated_at) || 0 : 0,
      mime: guessMime(a.name),
    };
  }

  async function list(rel) {
    const p = normalizePath(rel);
    const rs = await releases();
    if (p === "/") {
      return rs.map((r) => ({
        name: tagDir(r.tag_name),
        isDir: true,
        size: 0,
        modified: r.published_at ? Date.parse(r.published_at) || 0 : 0,
      }));
    }
    const segs = p.split("/").filter(Boolean);
    if (segs.length === 1) {
      const r = releaseByName(rs, segs[0]);
      if (!r) throw errors.notFound();
      return (r.assets || []).map(assetItem);
    }
    throw errors.notFound();
  }

  async function findAsset(rel) {
    const segs = normalizePath(rel).split("/").filter(Boolean);
    if (segs.length !== 2) return null;
    const r = releaseByName(await releases(), segs[0]);
    if (!r) return null;
    const asset = (r.assets || []).find((a) => a.name === segs[1]);
    return asset ? { release: r, asset } : null;
  }

  async function stat(rel) {
    const p = normalizePath(rel);
    if (p === "/") return { name: "/", isDir: true, size: 0, modified: 0 };
    const segs = p.split("/").filter(Boolean);
    if (segs.length === 1) {
      const r = releaseByName(await releases(), segs[0]);
      if (!r) return null;
      return { name: segs[0], isDir: true, size: 0, modified: r.published_at ? Date.parse(r.published_at) || 0 : 0 };
    }
    const found = await findAsset(p);
    if (!found) return null;
    return { ...assetItem(found.asset), name: found.asset.name };
  }

  async function link(rel) {
    const found = await findAsset(rel);
    if (!found) throw errors.notFound();
    if (token) return null; // private assets need the authenticated API
    return { url: found.asset.browser_download_url };
  }

  async function get(rel, { range, method } = {}) {
    const found = await findAsset(rel);
    if (!found) throw errors.notFound();
    const headers = {};
    if (range) headers.Range = range;
    let url;
    if (token) {
      url = `${API}/repos/${repo}/releases/assets/${found.asset.id}`;
      headers.Accept = "application/octet-stream";
      headers.Authorization = `Bearer ${token}`;
      headers["X-GitHub-Api-Version"] = "2022-11-28";
      headers["User-Agent"] = "eo-pan";
    } else {
      url = found.asset.browser_download_url;
      headers["User-Agent"] = "eo-pan";
    }
    let res;
    try {
      res = await fetch(url, { method: method === "HEAD" ? "HEAD" : "GET", headers });
    } catch (err) {
      throw new ApiError("UPSTREAM_ERROR", `GitHub Releases 下载失败: ${err?.message || err}`, 502);
    }
    if (res.status === 404) throw errors.notFound();
    if (!res.ok && res.status !== 206) {
      throw new ApiError("UPSTREAM_ERROR", `GitHub Releases 下载失败: HTTP ${res.status}`, 502);
    }
    return proxyResponse(res, { dropBody: method === "HEAD" });
  }

  async function test() {
    const info = await api(`/repos/${repo}`);
    if (!info) throw new ApiError("UPSTREAM_ERROR", `GitHub 仓库 ${repo} 不存在或无权访问`, 404);
    const rs = await releases(true);
    return { ok: true, info: `GitHub Releases 连接成功（${info.full_name || repo}，共 ${rs.length} 个发布）` };
  }

  return { list, stat, get, link, test };
}

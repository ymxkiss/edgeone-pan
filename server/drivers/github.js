/**
 * GitHub repository driver — reads and writes files through the GitHub Contents API.
 * Files live in a branch of a repository; each upload / delete creates a commit.
 * GitHub cannot store empty directories, so `mkdir` is not supported (see manifest).
 */

import { ApiError, errors, proxyResponse } from "../lib/http.js";
import { guessMime } from "../lib/mime.js";
import { baseName, joinPath, normalizePath } from "../lib/paths.js";

const API = "https://api.github.com";

function encodeSegments(p) {
  return p.split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

function toBytes(body) {
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return new Response(body).arrayBuffer().then((b) => new Uint8Array(b));
}

export function createGithubDriver({ config = {} }) {
  const repo = String(config.repo || "").trim().replace(/^\/+|\/+$/g, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ApiError("BAD_CONFIG", "GitHub 仓库格式应为 owner/repo，例如 octocat/Hello-World");
  const token = String(config.token || "").trim();
  const ref = String(config.ref || "").trim();
  const rootPath = normalizePath(config.path || "/");
  let defaultBranch = ref;

  async function api(path, { method = "GET", body, headers = {} } = {}) {
    const h = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "eo-pan",
      ...headers,
    };
    if (token) h.Authorization = `Bearer ${token}`;
    if (body !== undefined) h["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch(`${API}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (err) {
      throw new ApiError("UPSTREAM_ERROR", `无法连接 GitHub: ${err?.message || err}`, 502);
    }
    if (res.status === 404) return null;
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      throw new ApiError("UPSTREAM_ERROR", `GitHub 错误: ${json?.message || `HTTP ${res.status}`}`, 502);
    }
    return json;
  }

  async function branch() {
    if (defaultBranch) return defaultBranch;
    const info = await api(`/repos/${repo}`);
    if (!info) throw new ApiError("UPSTREAM_ERROR", `GitHub 仓库 ${repo} 不存在或无权访问`, 404);
    defaultBranch = info.default_branch || "main";
    return defaultBranch;
  }

  const fullPath = (rel) => {
    const p = normalizePath(rel);
    return rootPath === "/" ? p : joinPath(rootPath, p);
  };

  async function contentsPath(rel) {
    const encoded = encodeSegments(fullPath(rel));
    return `/repos/${repo}/contents${encoded ? `/${encoded}` : ""}?ref=${encodeURIComponent(await branch())}`;
  }

  function toItem(entry, name) {
    const isDir = entry.type === "dir";
    return {
      name: name || entry.name,
      isDir,
      size: isDir ? 0 : Number(entry.size) || 0,
      modified: 0,
      mime: isDir ? undefined : guessMime(name || entry.name),
    };
  }

  async function list(rel) {
    const data = await api(await contentsPath(rel));
    if (!data) throw errors.notFound();
    if (!Array.isArray(data)) throw new ApiError("NOT_A_DIRECTORY", "不是文件夹", 400);
    return data.map((e) => toItem(e));
  }

  async function stat(rel) {
    const p = normalizePath(rel);
    if (p === "/") return { name: "/", isDir: true, size: 0, modified: 0 };
    const data = await api(await contentsPath(p));
    if (!data) return null;
    if (Array.isArray(data)) return { name: baseName(p), isDir: true, size: 0, modified: 0 };
    return toItem(data, baseName(p));
  }

  async function link(rel) {
    // Private repos need the authenticated Contents API; let the caller proxy instead.
    if (token) return null;
    const data = await api(await contentsPath(rel));
    if (!data || Array.isArray(data) || !data.download_url) return null;
    return { url: data.download_url };
  }

  async function get(rel, { range, method } = {}) {
    const headers = {};
    if (range) headers.Range = range;
    const full = fullPath(rel);
    let url;
    if (token) {
      url = `${API}/repos/${repo}/contents/${encodeSegments(full)}?ref=${encodeURIComponent(await branch())}`;
      headers.Accept = "application/vnd.github.raw+json";
      headers.Authorization = `Bearer ${token}`;
      headers["X-GitHub-Api-Version"] = "2022-11-28";
      headers["User-Agent"] = "eo-pan";
    } else {
      url = `https://raw.githubusercontent.com/${repo}/${encodeSegments(await branch())}/${encodeSegments(full)}`;
      headers["User-Agent"] = "eo-pan";
    }
    let res;
    try {
      res = await fetch(url, { method: method === "HEAD" ? "HEAD" : "GET", headers });
    } catch (err) {
      throw new ApiError("UPSTREAM_ERROR", `GitHub 下载失败: ${err?.message || err}`, 502);
    }
    if (res.status === 404) throw errors.notFound();
    if (!res.ok && res.status !== 206) {
      throw new ApiError("UPSTREAM_ERROR", `GitHub 下载失败: HTTP ${res.status}`, 502);
    }
    return proxyResponse(res, { dropBody: method === "HEAD" });
  }

  async function put(rel, body, { mime } = {}) {
    const full = fullPath(rel);
    const buf = await toBytes(body);
    const existing = await api(await contentsPath(rel));
    const payload = {
      message: `Upload ${baseName(rel)} via eo-pan`,
      content: Buffer.from(buf).toString("base64"),
      branch: await branch(),
    };
    if (existing && !Array.isArray(existing) && existing.sha) payload.sha = existing.sha;
    const json = await api(`/repos/${repo}/contents/${encodeSegments(full)}`, { method: "PUT", body: payload });
    if (!json) throw new ApiError("UPSTREAM_ERROR", "GitHub 上传失败", 502);
    return { size: buf.byteLength, mime: mime || guessMime(rel), mtime: Date.now() };
  }

  async function remove(rel, { isDir } = {}) {
    const full = fullPath(rel);
    if (isDir) {
      const children = await list(rel);
      for (const child of children) {
        await remove(joinPath(rel, child.name), { isDir: child.isDir });
      }
      return;
    }
    const existing = await api(await contentsPath(rel));
    if (!existing || Array.isArray(existing)) throw errors.notFound();
    const json = await api(`/repos/${repo}/contents/${encodeSegments(full)}`, {
      method: "DELETE",
      body: { message: `Delete ${baseName(rel)} via eo-pan`, sha: existing.sha, branch: await branch() },
    });
    if (!json) throw new ApiError("UPSTREAM_ERROR", "GitHub 删除失败", 502);
  }

  async function test() {
    const info = await api(`/repos/${repo}`);
    if (!info) throw new ApiError("UPSTREAM_ERROR", `GitHub 仓库 ${repo} 不存在或无权访问`, 404);
    defaultBranch = ref || info.default_branch || defaultBranch;
    return {
      ok: true,
      info: `GitHub 仓库 ${info.full_name || repo} 连接成功（分支 ${defaultBranch}${info.private ? "，私有" : ""}）`,
    };
  }

  return { list, stat, get, put, remove, link, test };
}

const TOKEN_KEY = "eo-pan-token";

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage may be unavailable */
  }
}

export class ApiError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export function errorMessage(e) {
  return e?.message || "操作失败，请稍后重试";
}

async function request(method, url, { body, headers = {}, raw = false } = {}) {
  const h = { ...headers };
  const token = getToken();
  if (token) h.Authorization = `Bearer ${token}`;
  let payload = body;
  if (
    body !== undefined &&
    !(body instanceof Blob) &&
    !(body instanceof ArrayBuffer) &&
    !(body instanceof Uint8Array) &&
    typeof body !== "string"
  ) {
    h["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, { method, headers: h, body: payload });
  } catch {
    throw new ApiError("NETWORK_ERROR", "网络错误，请检查连接后重试", 0);
  }
  if (raw) return res;
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* not json */
  }
  if (!res.ok) {
    throw new ApiError(json?.error?.code || "ERROR", json?.error?.message || `请求失败 (${res.status})`, res.status);
  }
  if (!json || typeof json !== "object" || !Object.prototype.hasOwnProperty.call(json, "data")) {
    const isHtml = /text\/html/i.test(res.headers.get("content-type") || "");
    const hint = isHtml
      ? "接口返回了网页而非 JSON，通常是云函数未生效、路由未命中或预览链接访问门禁拦截"
      : "服务端未返回有效数据";
    throw new ApiError("BAD_RESPONSE", `${hint} (HTTP ${res.status})，请检查部署状态`, res.status);
  }
  return json.data;
}

export const api = {
  publicInfo: () => request("GET", "/api/public/info"),
  auth: {
    setup: (username, password) => request("POST", "/api/auth/setup", { body: { username, password } }),
    login: (username, password) => request("POST", "/api/auth/login", { body: { username, password } }),
    me: () => request("GET", "/api/auth/me"),
    password: (oldPassword, newPassword) =>
      request("POST", "/api/auth/password", { body: { oldPassword, newPassword } }),
  },
  fs: {
    list: (path) => request("GET", `/api/fs/list?path=${encodeURIComponent(path)}`),
    get: (path) => request("GET", `/api/fs/get?path=${encodeURIComponent(path)}`),
    mkdir: (path) => request("POST", "/api/fs/mkdir", { body: { path } }),
    rename: (path, name) => request("POST", "/api/fs/rename", { body: { path, name } }),
    move: (paths, dst) => request("POST", "/api/fs/move", { body: { paths, dst } }),
    copy: (paths, dst) => request("POST", "/api/fs/copy", { body: { paths, dst } }),
    remove: (paths) => request("POST", "/api/fs/remove", { body: { paths } }),
    uploadUrl: (path, size, mime) => request("POST", "/api/fs/upload-url", { body: { path, size, mime } }),
    finishUpload: (path, size, mime) =>
      request("POST", "/api/fs/finish-upload", { body: { path, size, mime } }),
  },
  admin: {
    drivers: () => request("GET", "/api/admin/drivers"),
    mounts: () => request("GET", "/api/admin/mounts"),
    createMount: (data) => request("POST", "/api/admin/mounts", { body: data }),
    updateMount: (id, data) => request("PUT", `/api/admin/mounts/${id}`, { body: data }),
    deleteMount: (id) => request("DELETE", `/api/admin/mounts/${id}`),
    testMount: (id) => request("POST", `/api/admin/mounts/${id}/test`),
    users: () => request("GET", "/api/admin/users"),
    createUser: (data) => request("POST", "/api/admin/users", { body: data }),
    updateUser: (id, data) => request("PUT", `/api/admin/users/${id}`, { body: data }),
    deleteUser: (id) => request("DELETE", `/api/admin/users/${id}`),
    settings: () => request("GET", "/api/admin/settings"),
    saveSettings: (data) => request("PUT", "/api/admin/settings", { body: data }),
  },
};

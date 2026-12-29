/** HTTP helpers shared by routes and drivers. */

export class ApiError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export const errors = {
  badRequest: (message = "请求参数错误") => new ApiError("BAD_REQUEST", message, 400),
  unauthorized: (message = "请先登录") => new ApiError("UNAUTHORIZED", message, 401),
  forbidden: (message = "没有权限执行此操作") => new ApiError("FORBIDDEN", message, 403),
  notFound: (message = "文件或目录不存在") => new ApiError("NOT_FOUND", message, 404),
  conflict: (message = "资源已存在") => new ApiError("CONFLICT", message, 409),
  upstream: (message = "上游存储服务错误") => new ApiError("UPSTREAM_ERROR", message, 502),
};

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

/** Wrap a successful payload as `{ data }`. */
export function ok(data, status = 200, headers = {}) {
  return json({ data }, status, headers);
}

export function errorResponse(err) {
  if (err instanceof ApiError) {
    return json({ error: { code: err.code, message: err.message } }, err.status);
  }
  console.error("[eo-pan] unhandled error:", err);
  return json({ error: { code: "INTERNAL_ERROR", message: err?.message || "服务器内部错误" } }, 500);
}

export function xmlEscape(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function xmlDecode(s) {
  return String(s ?? "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Pick the text content of the first `<tag>` (optionally namespace-prefixed) in a block. */
export function pickTag(block, tag) {
  const re = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}>`, "i");
  const m = re.exec(block);
  return m ? xmlDecode(m[1].trim()) : "";
}

/** Find all `<tag>...</tag>` blocks (optionally namespace-prefixed). */
export function pickBlocks(xml, tag) {
  const re = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}>`, "gi");
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

/**
 * Build a fresh Response from an upstream fetch Response, keeping only the
 * headers that are safe to forward (fetch already decoded the body).
 */
export function proxyResponse(upstream, { dropBody = false } = {}) {
  const headers = new Headers();
  const keep = ["content-type", "content-range", "accept-ranges", "etag", "last-modified", "cache-control", "content-disposition"];
  for (const k of keep) {
    const v = upstream.headers.get(k);
    if (v) headers.set(k, v);
  }
  if (!upstream.headers.get("content-encoding")) {
    const len = upstream.headers.get("content-length");
    if (len) headers.set("content-length", len);
  }
  return new Response(dropBody ? null : upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
}

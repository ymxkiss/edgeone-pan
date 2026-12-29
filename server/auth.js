/** Authentication helpers shared by JSON API routes and the WebDAV handler. */

import { ApiError } from "./lib/http.js";
import { getSettings, getSecret, getUsers } from "./lib/meta.js";
import { parseBasicAuth, sha256Hex, timingSafeEqualStr, verifyJwt, verifyPassword } from "./lib/crypto.js";

export function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    basePath: u.basePath || "/",
    perms: u.perms || { write: false, delete: false, share: false },
    disabled: !!u.disabled,
    createdAt: u.createdAt || 0,
  };
}

export function guestUser(settings) {
  return {
    id: 0,
    username: "guest",
    role: "guest",
    basePath: settings?.guestBasePath || "/",
    perms: { write: false, delete: false, share: false },
  };
}

/**
 * Resolve the caller from `Authorization: Bearer <jwt>`.
 * Falls back to the read-only guest account when guest mode is enabled.
 */
export async function currentUser(c, { allowGuest = false } = {}) {
  const env = c.env || {};
  const settings = await getSettings(env);
  const header = c.req.header("Authorization") || "";
  if (header.startsWith("Bearer ")) {
    const token = header.slice(7).trim();
    const secret = await getSecret(env);
    const payload = await verifyJwt(token, secret);
    if (payload) {
      const users = await getUsers(env);
      const u = users.find((x) => x.id === payload.sub);
      if (u && !u.disabled && (u.tokenVersion || 0) === (payload.tv || 0)) return publicUser(u);
    }
    if (!allowGuest) throw new ApiError("UNAUTHORIZED", "登录已过期，请重新登录", 401);
  }
  if (allowGuest && settings.guestEnabled) return guestUser(settings);
  throw new ApiError("UNAUTHORIZED", "请先登录", 401);
}

export async function requireAdmin(c) {
  const user = await currentUser(c);
  if (user.role !== "admin") throw new ApiError("FORBIDDEN", "需要管理员权限", 403);
  return user;
}

/* ------------------------------ WebDAV auth -------------------------------- */

// sha256(username:password) -> { userId, tokenVersion, exp }
const davCache = new Map();
const DAV_CACHE_TTL = 5 * 60 * 1000;

/**
 * Authenticate a WebDAV request using HTTP Basic auth.
 * Returns a user, or null when credentials are missing/invalid.
 */
export async function davUser(request, env, settings) {
  const header = request.headers.get("Authorization") || "";
  if (!header) {
    return settings.guestEnabled ? guestUser(settings) : null;
  }
  const creds = parseBasicAuth(header);
  if (!creds) return null;
  const cacheKey = await sha256Hex(`${creds.username}:${creds.password}`);
  const cached = davCache.get(cacheKey);
  const users = await getUsers(env);

  if (cached && cached.exp > Date.now()) {
    const u = users.find((x) => x.id === cached.userId);
    if (u && !u.disabled && (u.tokenVersion || 0) === cached.tokenVersion) return publicUser(u);
    davCache.delete(cacheKey);
  }

  const u = users.find((x) => x.username === creds.username);
  if (!u || u.disabled) return null;
  const valid = await verifyPassword(creds.password, u.passwordHash);
  if (!valid) return null;
  if (davCache.size > 500) davCache.clear();
  davCache.set(cacheKey, { userId: u.id, tokenVersion: u.tokenVersion || 0, exp: Date.now() + DAV_CACHE_TTL });
  return publicUser(u);
}

export function invalidateDavCache() {
  davCache.clear();
}

/** Compare two strings without leaking timing information (used by share checks if any). */
export function safeEqual(a, b) {
  return timingSafeEqualStr(String(a), String(b));
}

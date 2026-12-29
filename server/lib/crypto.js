/** Web Crypto based helpers that work both in Node 20+ and edge runtimes. */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function utf8(s) {
  return encoder.encode(String(s));
}

export function toBase64(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function fromBase64(s) {
  const bin = atob(String(s));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toBase64Url(input) {
  const bytes = typeof input === "string" ? utf8(input) : input instanceof Uint8Array ? input : new Uint8Array(input);
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(s) {
  let str = String(s).replace(/-/g, "+").replace(/_/g, "/");
  while (str.length % 4) str += "=";
  return fromBase64(str);
}

export function randomBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export function randomId(bytes = 12) {
  return toBase64Url(randomBytes(bytes));
}

export function hex(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export async function sha256Hex(data) {
  const buf = typeof data === "string" ? utf8(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
  return hex(await crypto.subtle.digest("SHA-256", buf));
}

export async function hmacSha256(key, data) {
  const k = typeof key === "string" ? utf8(key) : key;
  const d = typeof data === "string" ? utf8(data) : data;
  const cryptoKey = await crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, d));
}

export async function hmacHex(key, data) {
  return hex(await hmacSha256(key, data));
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i];
  return r === 0;
}

export function timingSafeEqualStr(a, b) {
  const x = utf8(a);
  const y = utf8(b);
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

/* ------------------------------- Passwords ------------------------------- */

const PBKDF2_ITERATIONS = 100000;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await crypto.subtle.importKey("raw", utf8(password), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" }, key, 256),
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toBase64(salt)}$${toBase64(bits)}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, iterStr, saltB64, hashB64] = String(stored || "").split("$");
    if (scheme !== "pbkdf2") return false;
    const iterations = Number(iterStr) || PBKDF2_ITERATIONS;
    const salt = fromBase64(saltB64);
    const expected = fromBase64(hashB64);
    const key = await crypto.subtle.importKey("raw", utf8(password), "PBKDF2", false, ["deriveBits"]);
    const bits = new Uint8Array(
      await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, expected.length * 8),
    );
    return timingSafeEqual(bits, expected);
  } catch {
    return false;
  }
}

/* --------------------------------- JWT ----------------------------------- */

export async function signJwt(payload, secret, ttlSeconds = 7 * 86400) {
  const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const body = toBase64Url(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds }));
  const sig = toBase64Url(await hmacSha256(secret, `${header}.${body}`));
  return `${header}.${body}.${sig}`;
}

export async function verifyJwt(token, secret) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = toBase64Url(await hmacSha256(secret, `${header}.${body}`));
    if (!timingSafeEqualStr(sig, expected)) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(body)));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Build an HTTP Basic Authorization header value with UTF-8 credentials. */
export function basicAuthHeader(username, password) {
  return `Basic ${toBase64(utf8(`${username || ""}:${password || ""}`))}`;
}

export function parseBasicAuth(header) {
  const m = /^Basic\s+(.+)$/i.exec(String(header || "").trim());
  if (!m) return null;
  try {
    const raw = decoder.decode(fromBase64(m[1].trim()));
    const idx = raw.indexOf(":");
    if (idx < 0) return null;
    return { username: raw.slice(0, idx), password: raw.slice(idx + 1) };
  } catch {
    return null;
  }
}

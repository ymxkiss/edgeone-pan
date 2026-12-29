/**
 * Metadata layer backed by EdgeOne Blob.
 *
 * Everything that used to live in D1 for cf-pan lives here as a handful of
 * JSON documents in a Blob namespace (`eo-pan` by default):
 *
 *   _meta/settings.json   site settings
 *   _meta/users.json      user accounts (PBKDF2 password hashes)
 *   _meta/mounts.json     storage mount table
 *   _meta/secret.json     auto-generated JWT secret
 *   _meta/index/*.json    per-mount file metadata index (maintained by the Blob driver)
 *
 * Strong consistency is used for every read so that a write is visible to the
 * next request regardless of which edge node serves it.
 */

import { getStore } from "@edgeone/pages-blob";
import { randomId } from "./crypto.js";

export const META_KEYS = {
  settings: "_meta/settings.json",
  users: "_meta/users.json",
  mounts: "_meta/mounts.json",
  secret: "_meta/secret.json",
};

export const DEFAULT_SETTINGS = {
  siteTitle: "eo-pan",
  guestEnabled: false,
  guestBasePath: "/",
  linkExpiry: 3600,
  webdavEnabled: true,
  webdavRedirect: false,
};

const storeCache = new Map();

/** Get a strongly-consistent store handle for a Blob namespace. */
export function blobStore(env, namespace) {
  const name = namespace || env?.EO_PAN_NAMESPACE || "eo-pan";
  if (!storeCache.has(name)) {
    storeCache.set(name, getStore({ name, consistency: "strong" }));
  }
  return storeCache.get(name);
}

export function metaNamespace(env) {
  return env?.EO_PAN_NAMESPACE || "eo-pan";
}

/* ------------------------------ in-isolate locks ------------------------------ */

const locks = new Map();

/**
 * Serialize async read-modify-write cycles on the same key inside one isolate.
 * (Blob has no transactions, so this only guards concurrent requests that hit
 * the same function instance. Good enough for personal / small-team use.)
 */
export async function withKeyLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const chained = prev.then(() => gate);
  locks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === chained) locks.delete(key);
  }
}

/* --------------------------------- read/write -------------------------------- */

export async function readMeta(env, key, fallback) {
  try {
    const value = await blobStore(env).get(key, { type: "json", consistency: "strong" });
    return value === null || value === undefined ? fallback : value;
  } catch (err) {
    console.warn(`[eo-pan] failed to read ${key}:`, err?.message || err);
    return fallback;
  }
}

export async function writeMeta(env, key, value) {
  await blobStore(env).setJSON(key, value);
}

/** Atomic-ish read-modify-write. `fn(current)` mutates `current` in place. */
export async function mutateMeta(env, key, fallback, fn) {
  return withKeyLock(key, async () => {
    const current = await readMeta(env, key, structuredClone(fallback));
    const result = await fn(current);
    await writeMeta(env, key, current);
    return result;
  });
}

/* --------------------------------- accessors --------------------------------- */

export async function getSettings(env) {
  const stored = await readMeta(env, META_KEYS.settings, {});
  return { ...DEFAULT_SETTINGS, ...(stored || {}) };
}

export async function saveSettings(env, patch) {
  return mutateMeta(env, META_KEYS.settings, DEFAULT_SETTINGS, (cur) => {
    Object.assign(cur, patch);
    return { ...DEFAULT_SETTINGS, ...cur };
  });
}

export async function getUsers(env) {
  const users = await readMeta(env, META_KEYS.users, []);
  return Array.isArray(users) ? users : [];
}

export async function mutateUsers(env, fn) {
  return mutateMeta(env, META_KEYS.users, [], (users) => {
    if (!Array.isArray(users)) users = [];
    return fn(users);
  });
}

export async function getMounts(env) {
  const mounts = await readMeta(env, META_KEYS.mounts, []);
  return Array.isArray(mounts) ? mounts : [];
}

export async function mutateMounts(env, fn) {
  return mutateMeta(env, META_KEYS.mounts, [], (mounts) => {
    if (!Array.isArray(mounts)) mounts = [];
    return fn(mounts);
  });
}

export async function getSecret(env) {
  if (env?.JWT_SECRET) return String(env.JWT_SECRET);
  const stored = await readMeta(env, META_KEYS.secret, null);
  if (stored?.jwtSecret) return stored.jwtSecret;
  const fresh = { jwtSecret: randomId(32) };
  await writeMeta(env, META_KEYS.secret, fresh);
  return fresh.jwtSecret;
}

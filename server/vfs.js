/**
 * Virtual file system: merges every enabled mount into one directory tree,
 * enforces the per-user basePath jail, and dispatches operations to drivers.
 */

import { ApiError, errors } from "./lib/http.js";
import { getSettings, getMounts, getSecret } from "./lib/meta.js";
import { hmacHex, timingSafeEqualStr } from "./lib/crypto.js";
import { guessMime } from "./lib/mime.js";
import { baseName, encodePath, isUnder, joinPath, normalizePath, parentPath, validateName } from "./lib/paths.js";
import { createDriver, driverCapabilities, getManifest } from "./drivers/index.js";

/* ------------------------------- path helpers ------------------------------- */

export function visibleToReal(user, p) {
  return joinPath(user?.basePath || "/", p || "/");
}

export function realToVisible(user, real) {
  const base = normalizePath(user?.basePath || "/");
  const r = normalizePath(real);
  if (base === "/") return r;
  if (!isUnder(base, r)) return null;
  return normalizePath(r.slice(base.length) || "/");
}

export function canWrite(user) {
  return user?.role === "admin" || !!user?.perms?.write;
}

export function canDelete(user) {
  return user?.role === "admin" || !!user?.perms?.delete;
}

const CAP_LABELS = { mkdir: "新建文件夹", upload: "上传", remove: "删除", rename: "重命名", move: "移动", copy: "复制" };

function assertCapability(mount, cap) {
  const caps = driverCapabilities(mount.driver);
  if (caps[cap] === false) {
    throw new ApiError("READ_ONLY", `当前挂载为只读存储，不支持${CAP_LABELS[cap] || "此操作"}`, 403);
  }
}

/* --------------------------------- mounts ---------------------------------- */

export async function enabledMounts(env) {
  const mounts = await getMounts(env);
  return mounts.filter((m) => !m.disabled).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function matchMount(mounts, realPath) {
  let best = null;
  for (const m of mounts) {
    if (m.path === "/" || realPath === m.path || realPath.startsWith(m.path + "/")) {
      if (!best || m.path.length > best.path.length) best = m;
    }
  }
  return best;
}

function isMountPoint(mounts, realPath) {
  return mounts.some((m) => m.path === realPath);
}

function relOf(mount, realPath) {
  if (mount.path === "/") return normalizePath(realPath);
  return normalizePath(realPath.slice(mount.path.length) || "/");
}

/* ------------------------------ signed links ------------------------------- */

export async function signUrl(env, user, path) {
  const settings = await getSettings(env);
  const secret = await getSecret(env);
  const now = Math.floor(Date.now() / 1000);
  const exp = settings.linkExpiry > 0 ? now + Number(settings.linkExpiry) : now + 10 * 365 * 86400;
  const sig = await hmacHex(secret, `${user.id}:${path}:${exp}`);
  return `/d${encodePath(path)}?u=${user.id}&exp=${exp}&sign=${sig}`;
}

export async function verifySignedUrl(env, { uid, exp, sign, path }) {
  const secret = await getSecret(env);
  const expected = await hmacHex(secret, `${uid}:${path}:${exp}`);
  if (!timingSafeEqualStr(String(sign), expected)) return false;
  return Number(exp) >= Math.floor(Date.now() / 1000);
}

/* --------------------------------- reading --------------------------------- */

export async function listDir(env, user, userPath) {
  const real = visibleToReal(user, userPath);
  const mounts = await enabledMounts(env);
  const mount = matchMount(mounts, real);
  if (!mount) throw new ApiError("NO_MOUNT", "当前位置没有挂载存储，请联系管理员在「存储挂载」中添加", 404);

  const driver = createDriver(mount, env);
  const rel = relOf(mount, real);
  let raw;
  try {
    raw = await driver.list(rel);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError("STORAGE_ERROR", `列举目录失败: ${err?.message || err}`, 502);
  }

  const items = [];
  for (const it of raw || []) {
    if (!it?.name) continue;
    const path = joinPath(userPath, it.name);
    items.push({
      name: it.name,
      path,
      size: it.isDir ? 0 : Number(it.size) || 0,
      isDir: !!it.isDir,
      modified: Number(it.modified) || 0,
      mime: it.mime || undefined,
      url: it.isDir ? undefined : await signUrl(env, user, path),
    });
  }

  // Child mounts appear as virtual folders directly under this directory.
  for (const m of mounts) {
    if (m.path === "/" || parentPath(m.path) !== real) continue;
    const visible = realToVisible(user, m.path);
    if (!visible) continue;
    const name = baseName(m.path);
    const path = joinPath(userPath, name);
    const existing = items.find((i) => i.name === name);
    if (existing) {
      existing.isDir = true;
      existing.size = 0;
      existing.url = undefined;
      existing.mountPoint = true;
    } else {
      items.push({ name, path, size: 0, isDir: true, modified: m.updatedAt || 0, mountPoint: true });
    }
  }

  const manifest = getManifest(mount.driver);
  const capabilities = { ...driverCapabilities(mount.driver) };
  if (user.role === "guest") {
    for (const k of ["mkdir", "rename", "move", "copy", "remove", "upload", "directUpload"]) capabilities[k] = false;
  }

  return {
    path: userPath,
    items,
    capabilities,
    mount: {
      driver: mount.driver,
      driverName: manifest?.displayName || mount.driver,
      path: realToVisible(user, mount.path) || "/",
    },
  };
}

export async function statPath(env, user, userPath) {
  const real = visibleToReal(user, userPath);
  const mounts = await enabledMounts(env);
  if (isMountPoint(mounts, real)) {
    return { name: baseName(real) || "/", path: userPath, size: 0, isDir: true, modified: 0, mountPoint: true };
  }
  const mount = matchMount(mounts, real);
  if (!mount) throw new ApiError("NO_MOUNT", "当前位置没有挂载存储", 404);
  const rel = relOf(mount, real);
  if (rel === "/") {
    return { name: baseName(real) || "/", path: userPath, size: 0, isDir: true, modified: 0, mountPoint: true };
  }
  const driver = createDriver(mount, env);
  let it = null;
  try {
    it = await driver.stat(rel);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) it = null;
    else if (err instanceof ApiError) throw err;
    else throw new ApiError("STORAGE_ERROR", `获取文件信息失败: ${err?.message || err}`, 502);
  }
  if (!it) throw errors.notFound();
  const item = {
    name: it.name || baseName(real),
    path: userPath,
    size: it.isDir ? 0 : Number(it.size) || 0,
    isDir: !!it.isDir,
    modified: Number(it.modified) || 0,
    mime: it.mime || undefined,
  };
  if (!item.isDir) item.url = await signUrl(env, user, userPath);
  return item;
}

/* --------------------------------- writing --------------------------------- */

async function resolveForWrite(env, user, userPath) {
  const real = visibleToReal(user, userPath);
  const mounts = await enabledMounts(env);
  if (real !== "/" && isMountPoint(mounts, real)) {
    throw new ApiError("MOUNT_POINT", "挂载点本身不能修改，请进入挂载目录后操作", 400);
  }
  const mount = matchMount(mounts, real);
  if (!mount) throw new ApiError("NO_MOUNT", "当前位置没有挂载存储", 404);
  const rel = relOf(mount, real);
  if (rel === "/") throw new ApiError("ROOT_READONLY", "不能修改挂载根目录", 400);
  return { real, mount, driver: createDriver(mount, env), rel };
}

export async function mkdirPath(env, user, userPath) {
  const t = await resolveForWrite(env, user, userPath);
  assertCapability(t.mount, "mkdir");
  await t.driver.mkdir(t.rel);
}

export async function putFile(env, user, userPath, body, mime) {
  const t = await resolveForWrite(env, user, userPath);
  assertCapability(t.mount, "upload");
  const meta = await t.driver.put(t.rel, body, { mime: mime || guessMime(t.rel) });
  return {
    name: baseName(userPath),
    path: normalizePath(userPath),
    size: meta?.size ?? 0,
    isDir: false,
    modified: meta?.mtime || Date.now(),
    mime: meta?.mime || mime,
  };
}

export async function removePaths(env, user, paths) {
  for (const p of paths || []) {
    const t = await resolveForWrite(env, user, p);
    assertCapability(t.mount, "remove");
    const st = await t.driver.stat(t.rel);
    if (!st) throw errors.notFound(`「${baseName(p)}」不存在`);
    await t.driver.remove(t.rel, { isDir: !!st.isDir });
  }
}

export async function renamePath(env, user, userPath, newName) {
  const nameError = validateName(newName);
  if (nameError) throw errors.badRequest(nameError);
  const t = await resolveForWrite(env, user, userPath);
  assertCapability(t.mount, "rename");
  if (baseName(userPath) === newName) return;
  const st = await t.driver.stat(t.rel);
  if (!st) throw errors.notFound();
  if (typeof t.driver.rename === "function") {
    await t.driver.rename(t.rel, newName, { isDir: !!st.isDir });
    return;
  }
  const dstPath = joinPath(parentPath(userPath), newName);
  await moveTo(env, user, userPath, dstPath);
}

async function copyTree(src, srcRel, dst, dstRel, isDir) {
  if (isDir) {
    try {
      await dst.driver.mkdir(dstRel);
    } catch {
      /* destination folder may already exist */
    }
    const children = await src.driver.list(srcRel);
    for (const child of children) {
      if (!child?.name) continue;
      await copyTree(src, joinPath(srcRel, child.name), dst, joinPath(dstRel, child.name), !!child.isDir);
    }
    return;
  }
  const res = await src.driver.get(srcRel, {});
  if (!res.ok && res.status !== 206) {
    throw new ApiError("COPY_FAILED", "读取源文件失败", 502);
  }
  const buf = await res.arrayBuffer();
  const mime = res.headers.get("content-type") || guessMime(srcRel);
  await dst.driver.put(dstRel, buf, { mime });
}

export async function moveTo(env, user, srcPath, dstPath) {
  const src = await resolveForWrite(env, user, srcPath);
  const dst = await resolveForWrite(env, user, dstPath);
  assertCapability(src.mount, "move");
  assertCapability(dst.mount, "upload");
  if (src.real === dst.real) return;
  if (isUnder(src.real, dst.real)) throw new ApiError("INVALID_TARGET", "不能移动到自身或其子目录中", 400);
  const st = await src.driver.stat(src.rel);
  if (!st) throw errors.notFound();
  if (src.mount.id === dst.mount.id && typeof src.driver.move === "function") {
    await src.driver.move(src.rel, dst.rel, { isDir: !!st.isDir });
    return;
  }
  await copyTree(src, src.rel, dst, dst.rel, !!st.isDir);
  await src.driver.remove(src.rel, { isDir: !!st.isDir });
}

export async function copyTo(env, user, srcPath, dstPath) {
  const src = await resolveForWrite(env, user, srcPath);
  const dst = await resolveForWrite(env, user, dstPath);
  assertCapability(src.mount, "copy");
  assertCapability(dst.mount, "upload");
  if (src.real === dst.real) throw new ApiError("INVALID_TARGET", "源路径和目标路径相同", 400);
  if (isUnder(src.real, dst.real)) throw new ApiError("INVALID_TARGET", "不能复制到自身或其子目录中", 400);
  const st = await src.driver.stat(src.rel);
  if (!st) throw errors.notFound();
  if (src.mount.id === dst.mount.id && typeof src.driver.copy === "function") {
    await src.driver.copy(src.rel, dst.rel, { isDir: !!st.isDir });
    return;
  }
  await copyTree(src, src.rel, dst, dst.rel, !!st.isDir);
}

export async function movePaths(env, user, paths, dstDir) {
  for (const p of paths || []) {
    await moveTo(env, user, p, joinPath(dstDir, baseName(p)));
  }
}

export async function copyPaths(env, user, paths, dstDir) {
  for (const p of paths || []) {
    await copyTo(env, user, p, joinPath(dstDir, baseName(p)));
  }
}

/* --------------------------------- opening --------------------------------- */

export async function openFile(env, user, userPath, { range, method } = {}) {
  const real = visibleToReal(user, userPath);
  const mounts = await enabledMounts(env);
  if (isMountPoint(mounts, real)) throw errors.notFound();
  const mount = matchMount(mounts, real);
  if (!mount) throw new ApiError("NO_MOUNT", "当前位置没有挂载存储", 404);
  const driver = createDriver(mount, env);
  const rel = relOf(mount, real);
  const manifest = getManifest(mount.driver);
  const mode = mount.downloadMode || manifest?.defaultDownloadMode || "proxy";
  if (mode === "redirect" && typeof driver.link === "function") {
    try {
      const link = await driver.link(rel);
      if (link?.url) return new Response(null, { status: 302, headers: { Location: link.url, "Cache-Control": "no-store" } });
    } catch (err) {
      // Fall back to proxying when the driver cannot produce a direct link.
      console.warn("[eo-pan] redirect link failed, falling back to proxy:", err?.message || err);
    }
  }
  return driver.get(rel, { range, method });
}

/* ------------------------------ direct upload ------------------------------ */

export async function createUploadUrl(env, user, userPath, { mime } = {}) {
  const t = await resolveForWrite(env, user, userPath);
  assertCapability(t.mount, "upload");
  if (typeof t.driver.createUploadUrl !== "function") return null;
  const res = await t.driver.createUploadUrl(t.rel, { mime: mime || guessMime(t.rel) });
  return { ...res, path: normalizePath(userPath) };
}

export async function finishUpload(env, user, userPath, { size, mime } = {}) {
  const t = await resolveForWrite(env, user, userPath);
  if (typeof t.driver.finishUpload !== "function") return null;
  return t.driver.finishUpload(t.rel, { size, mime: mime || guessMime(t.rel) });
}

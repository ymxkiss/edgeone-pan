import { ApiError, errors, ok } from "../lib/http.js";
import { hashPassword, randomId } from "../lib/crypto.js";
import {
  DEFAULT_SETTINGS,
  getMounts,
  getSettings,
  getUsers,
  mutateMounts,
  mutateUsers,
  saveSettings,
} from "../lib/meta.js";
import { normalizePath, parentPath } from "../lib/paths.js";
import { createDriver, defaultConfigFor, dropCfpInstance, getManifest, publicManifests } from "../drivers/index.js";
import { invalidateDavCache, publicUser, requireAdmin } from "../auth.js";

const USERNAME_RE = /^[a-zA-Z0-9_.-]{2,32}$/;

async function readJson(c) {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") throw errors.badRequest("请求体必须是 JSON");
  return body;
}

function maskMount(m) {
  const manifest = getManifest(m.driver);
  const config = { ...(m.config || {}) };
  for (const f of manifest?.config || []) {
    if (f.secret && config[f.key]) config[f.key] = "******";
  }
  return { ...m, config, driverName: manifest?.displayName || m.driver };
}

function normalizeMountPath(input) {
  const path = normalizePath(input || "/");
  if (path.length > 200) throw errors.badRequest("挂载路径过长");
  return path;
}

function buildConfig(driverName, input, prevConfig) {
  const manifest = getManifest(driverName);
  if (!manifest) throw errors.badRequest(`未知的存储驱动: ${driverName}`);
  const config = { ...defaultConfigFor(driverName) };
  for (const f of manifest.config) {
    let v = input ? input[f.key] : undefined;
    if (f.secret && v === "******" && prevConfig) v = prevConfig[f.key];

    if (f.type === "boolean") {
      config[f.key] = v === undefined ? !!f.default : v === true || v === "true" || v === 1 || v === "1";
      continue;
    }
    if (v === undefined || v === null || v === "") {
      if (f.default !== undefined && v !== "******") v = f.default;
      else if (f.required) throw errors.badRequest(`请填写「${f.label}」`);
      else {
        config[f.key] = f.type === "number" ? undefined : "";
        continue;
      }
    }
    if (f.type === "number") config[f.key] = Number(v);
    else config[f.key] = String(v).trim();
    if (f.required && (config[f.key] === "" || config[f.key] === undefined)) {
      throw errors.badRequest(`请填写「${f.label}」`);
    }
  }
  if (driverName === "blob") {
    const ns = String(config.namespace ?? "eo-pan");
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(ns)) {
      throw errors.badRequest("命名空间只能包含字母、数字、下划线、短横线，且不超过 64 个字符");
    }
    const pfx = String(config.prefix ?? "").replace(/^\/+|\/+$/g, "");
    if (/^_meta(\/|$)/.test(pfx)) throw errors.badRequest("对象前缀不能以 _meta 开头");
    config.namespace = ns;
    config.prefix = pfx;
  }
  return config;
}

function validateMounts(mounts, path, driverName, config, selfId) {
  if (mounts.some((m) => m.id !== selfId && m.path === path)) {
    throw new ApiError("MOUNT_EXISTS", `挂载路径 ${path} 已被占用`, 409);
  }
  if (path !== "/" && parentPath(path) === path) throw errors.badRequest("挂载路径不合法");
  // Make sure the driver can be constructed with the supplied config.
  try {
    createDriver({ id: selfId || "test", driver: driverName, config }, {});
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw errors.badRequest(`驱动配置无效: ${err?.message || err}`);
  }
}

export function registerAdminRoutes(app) {
  app.get("/api/admin/drivers", async (c) => {
    await requireAdmin(c);
    return ok(publicManifests());
  });

  /* --------------------------------- mounts -------------------------------- */

  app.get("/api/admin/mounts", async (c) => {
    await requireAdmin(c);
    const mounts = await getMounts(c.env || {});
    return ok(mounts.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map(maskMount));
  });

  app.post("/api/admin/mounts", async (c) => {
    await requireAdmin(c);
    const env = c.env || {};
    const body = await readJson(c);
    const path = normalizeMountPath(body.path);
    const driverName = String(body.driver || "");
    const manifest = getManifest(driverName);
    if (!manifest) throw errors.badRequest("未知的存储驱动");
    const config = buildConfig(driverName, body.config, null);

    const created = await mutateMounts(env, (mounts) => {
      validateMounts(mounts, path, driverName, config, null);
      const order = Number.isFinite(Number(body.order))
        ? Number(body.order)
        : mounts.reduce((max, m) => Math.max(max, m.order ?? 0), 0) + 1;
      const mount = {
        id: randomId(8),
        path,
        driver: driverName,
        config,
        downloadMode: body.downloadMode === "redirect" || body.downloadMode === "proxy" ? body.downloadMode : null,
        disabled: !!body.disabled,
        order,
        remark: String(body.remark || "").slice(0, 100),
        updatedAt: Date.now(),
      };
      mounts.push(mount);
      return mount;
    });
    return ok(maskMount(created), 201);
  });

  app.put("/api/admin/mounts/:id", async (c) => {
    await requireAdmin(c);
    const env = c.env || {};
    const id = c.req.param("id");
    const body = await readJson(c);

    const updated = await mutateMounts(env, (mounts) => {
      const m = mounts.find((x) => x.id === id);
      if (!m) throw errors.notFound("挂载不存在");
      const driverName = String(body.driver || m.driver);
      const manifest = getManifest(driverName);
      if (!manifest) throw errors.badRequest("未知的存储驱动");
      const path = normalizeMountPath(body.path ?? m.path);
      const config = buildConfig(driverName, body.config ?? m.config, m.config);
      validateMounts(mounts, path, driverName, config, id);
      m.path = path;
      m.driver = driverName;
      m.config = config;
      if (body.downloadMode !== undefined) {
        m.downloadMode = body.downloadMode === "redirect" || body.downloadMode === "proxy" ? body.downloadMode : null;
      }
      if (body.disabled !== undefined) m.disabled = !!body.disabled;
      if (body.remark !== undefined) m.remark = String(body.remark || "").slice(0, 100);
      if (body.order !== undefined && Number.isFinite(Number(body.order))) m.order = Number(body.order);
      m.updatedAt = Date.now();
      return m;
    });
    return ok(maskMount(updated));
  });

  app.delete("/api/admin/mounts/:id", async (c) => {
    await requireAdmin(c);
    const env = c.env || {};
    const id = c.req.param("id");
    await mutateMounts(env, (mounts) => {
      const idx = mounts.findIndex((x) => x.id === id);
      if (idx === -1) throw errors.notFound("挂载不存在");
      mounts.splice(idx, 1);
      return true;
    });
    dropCfpInstance(id);
    return ok({});
  });

  app.post("/api/admin/mounts/:id/test", async (c) => {
    await requireAdmin(c);
    const env = c.env || {};
    const id = c.req.param("id");
    const mounts = await getMounts(env);
    const m = mounts.find((x) => x.id === id);
    if (!m) throw errors.notFound("挂载不存在");
    try {
      const driver = createDriver(m, env);
      const res = await driver.test();
      return ok({ ok: true, info: res?.info || "连接成功" });
    } catch (err) {
      return ok({ ok: false, error: err?.message || "连接失败" });
    }
  });

  /* --------------------------------- users --------------------------------- */

  app.get("/api/admin/users", async (c) => {
    await requireAdmin(c);
    const users = await getUsers(c.env || {});
    return ok(users.map(publicUser));
  });

  app.post("/api/admin/users", async (c) => {
    await requireAdmin(c);
    const env = c.env || {};
    const body = await readJson(c);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    if (!USERNAME_RE.test(username)) throw errors.badRequest("用户名需为 2-32 位字母、数字、下划线、点或短横线");
    if (password.length < 6) throw errors.badRequest("密码至少 6 位");
    const role = body.role === "admin" ? "admin" : "user";
    const basePath = normalizePath(body.basePath || "/");
    const passwordHash = await hashPassword(password);

    const created = await mutateUsers(env, (users) => {
      if (users.some((u) => u.username === username)) throw new ApiError("USER_EXISTS", "用户名已存在", 409);
      const nextId = users.reduce((max, u) => Math.max(max, u.id || 0), 0) + 1;
      const u = {
        id: nextId,
        username,
        passwordHash,
        role,
        basePath,
        perms: {
          write: body.perms?.write !== false,
          delete: body.perms?.delete !== false,
          share: !!body.perms?.share,
        },
        tokenVersion: 0,
        disabled: !!body.disabled,
        createdAt: Date.now(),
      };
      users.push(u);
      return u;
    });
    return ok(publicUser(created), 201);
  });

  app.put("/api/admin/users/:id", async (c) => {
    const me = await requireAdmin(c);
    const env = c.env || {};
    const id = Number(c.req.param("id"));
    const body = await readJson(c);

    let passwordChanged = false;
    const updated = await mutateUsers(env, async (users) => {
      const u = users.find((x) => x.id === id);
      if (!u) throw errors.notFound("用户不存在");
      if (body.username !== undefined) {
        const username = String(body.username).trim();
        if (!USERNAME_RE.test(username)) throw errors.badRequest("用户名需为 2-32 位字母、数字、下划线、点或短横线");
        if (users.some((x) => x.id !== id && x.username === username)) throw new ApiError("USER_EXISTS", "用户名已存在", 409);
        u.username = username;
      }
      if (body.role !== undefined) {
        const role = body.role === "admin" ? "admin" : "user";
        if (u.role === "admin" && role !== "admin") {
          const otherAdmins = users.filter((x) => x.id !== id && x.role === "admin" && !x.disabled).length;
          if (otherAdmins === 0) throw errors.badRequest("至少需要保留一名管理员");
        }
        u.role = role;
      }
      if (body.basePath !== undefined) u.basePath = normalizePath(body.basePath || "/");
      if (body.perms !== undefined) {
        u.perms = {
          write: !!body.perms?.write,
          delete: !!body.perms?.delete,
          share: !!body.perms?.share,
        };
      }
      if (body.disabled !== undefined) {
        const disabled = !!body.disabled;
        if (disabled && u.id === me.id) throw errors.badRequest("不能禁用当前登录的账号");
        if (disabled && u.role === "admin") {
          const otherAdmins = users.filter((x) => x.id !== id && x.role === "admin" && !x.disabled).length;
          if (otherAdmins === 0) throw errors.badRequest("至少需要保留一名可用管理员");
        }
        u.disabled = disabled;
      }
      if (body.password) {
        const pw = String(body.password);
        if (pw.length < 6) throw errors.badRequest("密码至少 6 位");
        u.passwordHash = await hashPassword(pw);
        u.tokenVersion = (u.tokenVersion || 0) + 1;
        passwordChanged = true;
      }
      return u;
    });
    if (passwordChanged) invalidateDavCache();
    return ok(publicUser(updated));
  });

  app.delete("/api/admin/users/:id", async (c) => {
    const me = await requireAdmin(c);
    const env = c.env || {};
    const id = Number(c.req.param("id"));
    if (id === me.id) throw errors.badRequest("不能删除当前登录的账号");
    await mutateUsers(env, (users) => {
      const idx = users.findIndex((x) => x.id === id);
      if (idx === -1) throw errors.notFound("用户不存在");
      const target = users[idx];
      if (target.role === "admin") {
        const otherAdmins = users.filter((x) => x.id !== id && x.role === "admin" && !x.disabled).length;
        if (otherAdmins === 0) throw errors.badRequest("至少需要保留一名管理员");
      }
      users.splice(idx, 1);
      return true;
    });
    return ok({});
  });

  /* -------------------------------- settings ------------------------------- */

  app.get("/api/admin/settings", async (c) => {
    await requireAdmin(c);
    const settings = await getSettings(c.env || {});
    return ok(settings);
  });

  app.put("/api/admin/settings", async (c) => {
    await requireAdmin(c);
    const env = c.env || {};
    const body = await readJson(c);
    const patch = {};
    if (body.siteTitle !== undefined) {
      const title = String(body.siteTitle).trim();
      if (!title) throw errors.badRequest("站点名称不能为空");
      patch.siteTitle = title.slice(0, 60);
    }
    if (body.guestEnabled !== undefined) patch.guestEnabled = !!body.guestEnabled;
    if (body.guestBasePath !== undefined) patch.guestBasePath = normalizePath(body.guestBasePath || "/");
    if (body.linkExpiry !== undefined) {
      const n = Number(body.linkExpiry);
      if (!Number.isFinite(n) || n < 0) throw errors.badRequest("链接有效期必须是非负整数（秒）");
      patch.linkExpiry = Math.floor(n);
    }
    if (body.webdavEnabled !== undefined) patch.webdavEnabled = !!body.webdavEnabled;
    if (body.webdavRedirect !== undefined) patch.webdavRedirect = !!body.webdavRedirect;

    const saved = await saveSettings(env, patch);
    return ok({ ...DEFAULT_SETTINGS, ...saved });
  });
}

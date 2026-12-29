import { ApiError, errors, ok } from "../lib/http.js";
import { hashPassword, randomId, signJwt, verifyPassword } from "../lib/crypto.js";
import {
  getSettings,
  getUsers,
  getSecret,
  metaNamespace,
  mutateMounts,
  mutateUsers,
  saveSettings,
} from "../lib/meta.js";
import { currentUser, invalidateDavCache, publicUser } from "../auth.js";

export const APP_VERSION = "1.0.0";

const USERNAME_RE = /^[a-zA-Z0-9_.-]{2,32}$/;

async function issueToken(env, user) {
  const secret = await getSecret(env);
  return signJwt({ sub: user.id, tv: user.tokenVersion || 0 }, secret, 7 * 86400);
}

async function readJson(c) {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") throw errors.badRequest("请求体必须是 JSON");
  return body;
}

export function registerAuthRoutes(app) {
  app.get("/api/public/info", async (c) => {
    const env = c.env || {};
    const [settings, users] = await Promise.all([getSettings(env), getUsers(env)]);
    return ok({
      siteTitle: settings.siteTitle || "eo-pan",
      guestEnabled: !!settings.guestEnabled,
      webdavEnabled: !!settings.webdavEnabled,
      initialized: users.length > 0,
      version: APP_VERSION,
    });
  });

  app.post("/api/auth/setup", async (c) => {
    const env = c.env || {};
    const body = await readJson(c);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    if (!USERNAME_RE.test(username)) throw errors.badRequest("用户名需为 2-32 位字母、数字、下划线、点或短横线");
    if (password.length < 6) throw errors.badRequest("密码至少 6 位");

    const passwordHash = await hashPassword(password);
    const created = await mutateUsers(env, (users) => {
      if (users.length > 0) throw new ApiError("ALREADY_INITIALIZED", "系统已经初始化，请直接登录", 409);
      const admin = {
        id: 1,
        username,
        passwordHash,
        role: "admin",
        basePath: "/",
        perms: { write: true, delete: true, share: true },
        tokenVersion: 0,
        disabled: false,
        createdAt: Date.now(),
      };
      users.push(admin);
      return admin;
    });

    // Make sure the Blob namespace is mounted at "/" on first run.
    await mutateMounts(env, (mounts) => {
      if (!Array.isArray(mounts)) mounts = [];
      if (mounts.length === 0) {
        mounts.push({
          id: randomId(8),
          path: "/",
          driver: "blob",
          config: { namespace: metaNamespace(env), prefix: "files" },
          downloadMode: null,
          disabled: false,
          order: 0,
          remark: "默认存储（EdgeOne Blob）",
          updatedAt: Date.now(),
        });
      }
      return mounts;
    });
    await saveSettings(env, {});

    return ok({ token: await issueToken(env, created), user: publicUser(created) });
  });

  app.post("/api/auth/login", async (c) => {
    const env = c.env || {};
    const body = await readJson(c);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    const users = await getUsers(env);
    const u = users.find((x) => x.username === username);
    const valid = u ? await verifyPassword(password, u.passwordHash) : false;
    if (!u || !valid) throw new ApiError("INVALID_CREDENTIALS", "用户名或密码错误", 401);
    if (u.disabled) throw new ApiError("ACCOUNT_DISABLED", "账号已被禁用，请联系管理员", 403);
    return ok({ token: await issueToken(env, u), user: publicUser(u) });
  });

  app.get("/api/auth/me", async (c) => {
    const user = await currentUser(c, { allowGuest: true });
    return ok({ user });
  });

  app.post("/api/auth/password", async (c) => {
    const env = c.env || {};
    const me = await currentUser(c);
    if (me.role === "guest") throw errors.forbidden();
    const body = await readJson(c);
    const oldPassword = String(body.oldPassword || "");
    const newPassword = String(body.newPassword || "");
    if (newPassword.length < 6) throw errors.badRequest("新密码至少 6 位");

    const updated = await mutateUsers(env, async (users) => {
      const u = users.find((x) => x.id === me.id);
      if (!u) throw errors.unauthorized();
      const okOld = await verifyPassword(oldPassword, u.passwordHash);
      if (!okOld) throw new ApiError("WRONG_PASSWORD", "原密码不正确", 400);
      u.passwordHash = await hashPassword(newPassword);
      u.tokenVersion = (u.tokenVersion || 0) + 1;
      return u;
    });
    invalidateDavCache();
    return ok({ token: await issueToken(env, updated) });
  });
}

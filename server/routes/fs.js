import { errors, ok } from "../lib/http.js";
import { normalizePath } from "../lib/paths.js";
import { currentUser } from "../auth.js";
import { canDelete, canWrite } from "../vfs.js";
import {
  copyPaths,
  createUploadUrl,
  finishUpload,
  listDir,
  mkdirPath,
  movePaths,
  putFile,
  removePaths,
  renamePath,
  statPath,
} from "../vfs.js";

async function readJson(c) {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") throw errors.badRequest("请求体必须是 JSON");
  return body;
}

async function writer(c, { needDelete = false } = {}) {
  const user = await currentUser(c);
  if (!canWrite(user)) throw errors.forbidden("当前账号没有写入权限");
  if (needDelete && !canDelete(user)) throw errors.forbidden("当前账号没有删除权限");
  return user;
}

export function registerFsRoutes(app) {
  app.get("/api/fs/list", async (c) => {
    const user = await currentUser(c, { allowGuest: true });
    const path = normalizePath(c.req.query("path") || "/");
    return ok(await listDir(c.env || {}, user, path));
  });

  app.get("/api/fs/get", async (c) => {
    const user = await currentUser(c, { allowGuest: true });
    const path = normalizePath(c.req.query("path") || "/");
    return ok({ item: await statPath(c.env || {}, user, path) });
  });

  app.post("/api/fs/mkdir", async (c) => {
    const user = await writer(c);
    const body = await readJson(c);
    await mkdirPath(c.env || {}, user, normalizePath(body.path));
    return ok({});
  });

  app.post("/api/fs/rename", async (c) => {
    const user = await writer(c);
    const body = await readJson(c);
    await renamePath(c.env || {}, user, normalizePath(body.path), String(body.name || ""));
    return ok({});
  });

  app.post("/api/fs/move", async (c) => {
    const user = await writer(c, { needDelete: true });
    const body = await readJson(c);
    const paths = Array.isArray(body.paths) ? body.paths.map((p) => normalizePath(p)) : [];
    if (!paths.length) throw errors.badRequest("未选择要移动的项目");
    await movePaths(c.env || {}, user, paths, normalizePath(body.dst || "/"));
    return ok({});
  });

  app.post("/api/fs/copy", async (c) => {
    const user = await writer(c);
    const body = await readJson(c);
    const paths = Array.isArray(body.paths) ? body.paths.map((p) => normalizePath(p)) : [];
    if (!paths.length) throw errors.badRequest("未选择要复制的项目");
    await copyPaths(c.env || {}, user, paths, normalizePath(body.dst || "/"));
    return ok({});
  });

  app.post("/api/fs/remove", async (c) => {
    const user = await writer(c, { needDelete: true });
    const body = await readJson(c);
    const paths = Array.isArray(body.paths) ? body.paths.map((p) => normalizePath(p)) : [];
    if (!paths.length) throw errors.badRequest("未选择要删除的项目");
    await removePaths(c.env || {}, user, paths);
    return ok({});
  });

  // Raw upload through the function. Path is sent URL-encoded in X-Path.
  app.put("/api/fs/put", async (c) => {
    const user = await writer(c);
    const rawPath = c.req.header("X-Path") || c.req.query("path") || "";
    let path;
    try {
      path = normalizePath(decodeURIComponent(rawPath));
    } catch {
      throw errors.badRequest("X-Path 编码不合法");
    }
    if (!path || path === "/") throw errors.badRequest("缺少目标路径");
    const buf = await c.req.arrayBuffer();
    const mime = c.req.header("Content-Type") || undefined;
    const item = await putFile(c.env || {}, user, path, buf, mime);
    return ok({ item });
  });

  // Ask the driver for a presigned direct-upload URL (Blob supports this).
  app.post("/api/fs/upload-url", async (c) => {
    const user = await writer(c);
    const body = await readJson(c);
    const path = normalizePath(body.path);
    if (!path || path === "/") throw errors.badRequest("缺少目标路径");
    const res = await createUploadUrl(c.env || {}, user, path, { mime: body.mime });
    if (!res) return ok({ direct: false });
    return ok({ direct: true, ...res });
  });

  app.post("/api/fs/finish-upload", async (c) => {
    const user = await writer(c);
    const body = await readJson(c);
    const path = normalizePath(body.path);
    const meta = await finishUpload(c.env || {}, user, path, { size: body.size, mime: body.mime });
    return ok({ item: meta });
  });
}

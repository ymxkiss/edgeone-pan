import { ApiError, errors } from "../lib/http.js";
import { getSettings, getUsers } from "../lib/meta.js";
import { baseName, decodeRawPath, isUnder, normalizePath } from "../lib/paths.js";
import { currentUser, guestUser, publicUser } from "../auth.js";
import { openFile, verifySignedUrl, visibleToReal } from "../vfs.js";

/**
 * GET/HEAD /d/<encoded path>?u=<uid>&exp=<unix>&sign=<hmac>[&dl=1]
 * Streams (or 302-redirects) a file. Signed URLs need no Authorization header,
 * which makes them usable directly in <img>, <video>, <a download>, etc.
 */
export function registerDownloadRoutes(app) {
  const handler = async (c) => {
    const env = c.env || {};
    const settings = await getSettings(env);
    const raw = c.req.path.replace(/^\/d/, "");
    const path = decodeRawPath(raw || "/");

    let user = null;
    const uid = c.req.query("u");
    const exp = c.req.query("exp");
    const sign = c.req.query("sign");

    if (uid !== undefined && exp && sign) {
      const valid = await verifySignedUrl(env, { uid, exp, sign, path });
      if (valid) {
        const id = Number(uid);
        if (id === 0) {
          if (settings.guestEnabled) user = guestUser(settings);
        } else {
          const users = await getUsers(env);
          const found = users.find((x) => x.id === id && !x.disabled);
          if (found) user = publicUser(found);
        }
      }
    }

    if (!user) {
      try {
        user = await currentUser(c, { allowGuest: settings.guestEnabled });
      } catch {
        user = null;
      }
    }
    if (!user) throw new ApiError("UNAUTHORIZED", "下载链接已失效或未授权", 401);

    const real = visibleToReal(user, path);
    const base = normalizePath(user.basePath || "/");
    if (user.role !== "admin" && !isUnder(base, real)) throw errors.forbidden("无权访问该路径");

    const res = await openFile(env, user, path, { range: c.req.header("Range"), method: c.req.method });
    if (res.status === 302) return res;

    const headers = new Headers(res.headers);
    headers.set("Cache-Control", "private, max-age=0");
    if (c.req.query("dl") === "1") {
      headers.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(baseName(path))}`);
    }
    return new Response(res.body, { status: res.status, headers });
  };

  app.on("GET", "/d/*", handler);
  app.on("HEAD", "/d/*", handler);
}

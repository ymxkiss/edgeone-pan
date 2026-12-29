import { Hono } from "hono";
import { json } from "./lib/http.js";
import { errorResponse } from "./lib/http.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerFsRoutes } from "./routes/fs.js";
import { registerDownloadRoutes } from "./routes/download.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { handleWebdav } from "./webdav.js";

export function createApp() {
  const app = new Hono();

  app.onError((err, c) => errorResponse(err));

  app.notFound((c) => {
    const path = c.req.path || "";
    if (path.startsWith("/api/") || path === "/api") {
      return json({ error: { code: "NOT_FOUND", message: "接口不存在" } }, 404);
    }
    return new Response("Not Found", { status: 404 });
  });

  registerAuthRoutes(app);
  registerFsRoutes(app);
  registerDownloadRoutes(app);
  registerAdminRoutes(app);

  return app;
}

const app = createApp();

/**
 * EdgeOne Makers Cloud Function entry (cloud-functions/[[default]].js).
 * WebDAV uses non-standard HTTP methods, so it is dispatched before Hono.
 */
export default function onRequest(context) {
  const request = context.request;
  const env = context.env || {};
  const url = new URL(request.url);
  if (url.pathname === "/dav" || url.pathname.startsWith("/dav/")) {
    return handleWebdav(request, env);
  }
  return app.fetch(request, env, context);
}

export { app };

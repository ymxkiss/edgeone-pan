/**
 * WebDAV server (class 1 + dummy class 2 locks) mounted at /dav/.
 *
 * Works with macOS Finder, Windows "Map network drive", rclone, Infuse, Kodi
 * and every other WebDAV client. Username/password are the same as the web
 * login; anonymous requests get read-only guest access when guest mode is on.
 */

import { ApiError, xmlEscape } from "./lib/http.js";
import { randomId } from "./lib/crypto.js";
import { decodeRawPath } from "./lib/paths.js";
import { getSettings } from "./lib/meta.js";
import { davUser } from "./auth.js";
import {
  canDelete,
  canWrite,
  copyTo,
  listDir,
  mkdirPath,
  moveTo,
  openFile,
  putFile,
  removePaths,
  statPath,
} from "./vfs.js";
import { guessMime } from "./lib/mime.js";

const DAV_HEADERS = {
  DAV: "1, 2",
  "MS-Author-Via": "DAV",
  Allow: "OPTIONS, PROPFIND, GET, HEAD, PUT, DELETE, MKCOL, COPY, MOVE, PROPPATCH, LOCK, UNLOCK",
};

function hrefFor(path, isDir) {
  let h = "/dav" + (path === "/" ? "/" : path.split("/").map(encodeURIComponent).join("/"));
  if (isDir && !h.endsWith("/")) h += "/";
  return h;
}

function propResponse(href, item) {
  const isDir = !!item.isDir;
  const modified = item.modified ? new Date(item.modified).toUTCString() : new Date().toUTCString();
  const etag = `"${(item.modified || 0).toString(36)}-${item.size || 0}"`;
  const name = item.name || (isDir ? "" : href.slice(href.lastIndexOf("/") + 1));
  return (
    `<D:response><D:href>${xmlEscape(href)}</D:href><D:propstat><D:prop>` +
    `<D:displayname>${xmlEscape(name)}</D:displayname>` +
    `<D:resourcetype>${isDir ? "<D:collection/>" : ""}</D:resourcetype>` +
    (isDir
      ? ""
      : `<D:getcontentlength>${Number(item.size) || 0}</D:getcontentlength>` +
        `<D:getcontenttype>${xmlEscape(item.mime || guessMime(name))}</D:getcontenttype>`) +
    `<D:getlastmodified>${modified}</D:getlastmodified>` +
    `<D:getetag>${xmlEscape(etag)}</D:getetag>` +
    `<D:supportedlock><D:lockentry><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockentry></D:supportedlock>` +
    `<D:lockdiscovery/>` +
    `</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
  );
}

function plain(status, message, extraHeaders = {}) {
  return new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...extraHeaders } });
}

function xmlResponse(status, body, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/xml; charset=utf-8", ...DAV_HEADERS, ...extraHeaders },
  });
}

async function exists(env, user, path) {
  try {
    await statPath(env, user, path);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false;
    throw err;
  }
}

export async function handleWebdav(request, env = {}) {
  const settings = await getSettings(env);
  if (!settings.webdavEnabled) return plain(403, "WebDAV is disabled");

  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const path = decodeRawPath(url.pathname.replace(/^\/dav/, "") || "/");

  const user = await davUser(request, env, settings);
  if (!user) {
    return plain(401, "Unauthorized", { "WWW-Authenticate": 'Basic realm="eo-pan", charset="UTF-8"' });
  }

  try {
    if (method === "OPTIONS") {
      return new Response(null, { status: 200, headers: DAV_HEADERS });
    }

    if (method === "PROPFIND") {
      // Consume the (ignored) request body so keep-alive connections stay clean.
      await request.arrayBuffer().catch(() => null);
      const depth = (request.headers.get("Depth") || "1").trim().toLowerCase();
      let item;
      try {
        item = await statPath(env, user, path);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return plain(404, "Not Found");
        throw err;
      }
      const parts = [propResponse(hrefFor(item.path, item.isDir), item)];
      if (depth !== "0" && item.isDir) {
        const listed = await listDir(env, user, path);
        for (const child of listed.items || []) {
          parts.push(propResponse(hrefFor(child.path, child.isDir), child));
        }
      }
      const xml = `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${parts.join("")}</D:multistatus>`;
      return xmlResponse(207, xml);
    }

    if (method === "GET" || method === "HEAD") {
      const res = await openFile(env, user, path, { range: request.headers.get("Range") || undefined, method });
      if (res.status === 302) return res;
      const headers = new Headers(res.headers);
      headers.set("Cache-Control", "private, max-age=0");
      return new Response(method === "HEAD" ? null : res.body, { status: res.status, headers });
    }

    if (method === "PUT") {
      if (!canWrite(user)) return plain(403, "Forbidden");
      const buf = await request.arrayBuffer();
      const mime = request.headers.get("Content-Type") || guessMime(path);
      await putFile(env, user, path, buf, mime);
      return new Response(null, { status: 201 });
    }

    if (method === "MKCOL") {
      if (!canWrite(user)) return plain(403, "Forbidden");
      if (await exists(env, user, path)) return plain(405, "Method Not Allowed");
      await mkdirPath(env, user, path);
      return new Response(null, { status: 201 });
    }

    if (method === "DELETE") {
      if (!canDelete(user)) return plain(403, "Forbidden");
      if (!(await exists(env, user, path))) return plain(404, "Not Found");
      await removePaths(env, user, [path]);
      return new Response(null, { status: 204 });
    }

    if (method === "COPY" || method === "MOVE") {
      const destHeader = request.headers.get("Destination");
      if (!destHeader) return plain(400, "Missing Destination header");
      if (method === "MOVE" && !canDelete(user)) return plain(403, "Forbidden");
      if (!canWrite(user)) return plain(403, "Forbidden");

      let destUrl;
      try {
        destUrl = new URL(destHeader, url);
      } catch {
        return plain(400, "Invalid Destination header");
      }
      const destPath = decodeRawPath(destUrl.pathname.replace(/^\/dav/, "") || "/");
      if (destPath === path) return plain(403, "Source and destination are the same");
      if (!(await exists(env, user, path))) return plain(404, "Not Found");

      const overwrite = (request.headers.get("Overwrite") || "T").trim().toUpperCase() !== "F";
      const destExists = await exists(env, user, destPath);
      if (destExists && !overwrite) return plain(412, "Precondition Failed");
      if (destExists) {
        if (!canDelete(user)) return plain(403, "Forbidden");
        await removePaths(env, user, [destPath]);
      }
      if (method === "MOVE") await moveTo(env, user, path, destPath);
      else await copyTo(env, user, path, destPath);
      return new Response(null, { status: destExists ? 204 : 201 });
    }

    if (method === "PROPPATCH") {
      await request.arrayBuffer().catch(() => null);
      const xml =
        `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">` +
        `<D:response><D:href>${xmlEscape(hrefFor(path, path.endsWith("/")))}</D:href>` +
        `<D:propstat><D:prop/><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`;
      return xmlResponse(207, xml);
    }

    if (method === "LOCK") {
      await request.arrayBuffer().catch(() => null);
      const token = `opaquelocktoken:${randomId(16)}`;
      const body =
        `<?xml version="1.0" encoding="utf-8"?><D:prop xmlns:D="DAV:"><D:lockdiscovery><D:activelock>` +
        `<D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>infinity</D:depth>` +
        `<D:owner><D:href>${xmlEscape(user.username)}</D:href></D:owner><D:timeout>Second-3600</D:timeout>` +
        `<D:locktoken><D:href>${token}</D:href></D:locktoken>` +
        `<D:lockroot><D:href>${xmlEscape(hrefFor(path, true))}</D:href></D:lockroot>` +
        `</D:activelock></D:lockdiscovery></D:prop>`;
      return xmlResponse(200, body, { "Lock-Token": `<${token}>` });
    }

    if (method === "UNLOCK") {
      return new Response(null, { status: 204 });
    }

    return plain(405, "Method Not Allowed", { Allow: DAV_HEADERS.Allow });
  } catch (err) {
    if (err instanceof ApiError) return plain(err.status, err.message);
    console.error("[eo-pan] webdav error:", err);
    return plain(500, err?.message || "Internal Server Error");
  }
}

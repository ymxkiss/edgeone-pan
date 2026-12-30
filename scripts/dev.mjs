/**
 * Local development server.
 *
 *   node scripts/dev.mjs            # API on :8787 + Vite dev server on :5173
 *   node scripts/dev.mjs --api-only # API only
 *   node scripts/dev.mjs --prod     # API + built ./dist on :8787 (single process)
 *
 * The real `@edgeone/pages-blob` SDK is replaced at bundle time by
 * `server/dev/blob-mock.js`, a file-system backed implementation stored in
 * `.dev/blob/`, so no cloud credentials are needed locally.
 */

import http from "node:http";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { build } from "esbuild";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = new Set(process.argv.slice(2));
const apiOnly = argv.has("--api-only");
const prod = argv.has("--prod") || argv.has("--serve-dist");
const port = Number(process.env.API_PORT || 8787);
process.env.API_PORT = String(port);
process.env.DEV_BLOB_DIR = process.env.DEV_BLOB_DIR || path.join(rootDir, ".dev/blob");
process.chdir(rootDir);

const mockPath = path.join(rootDir, "server/dev/blob-mock.js");
const outfile = path.join(rootDir, ".dev/server.mjs");

await build({
  entryPoints: [path.join(rootDir, "server/index.js")],
  outfile,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  alias: {
    "@cf-pan/sdk": path.join(rootDir, "server/cfp/sdk/index.ts"),
    "@cf-pan/driver-webdav": path.join(rootDir, "server/cfp/plugins/webdav/index.ts"),
    "cloudflare:sockets": path.join(rootDir, "server/cfp/shims/sockets.js"),
  },
  banner: {
    js: ['import { createRequire as __eoCreateRequire } from "node:module";', "const require = __eoCreateRequire(import.meta.url);"].join("\n"),
  },
  plugins: [
    {
      name: "mock-blob",
      setup(b) {
        b.onResolve({ filter: /^@edgeone\/pages-blob$/ }, () => ({ path: mockPath }));
      },
    },
  ],
  logLevel: "warning",
});

const mod = await import(pathToFileURL(outfile).href + `?t=${Date.now()}`);
const { handleDevUpload } = await import(pathToFileURL(mockPath).href);
const onRequest = mod.default;

const STATIC_MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const distDir = path.join(rootDir, "dist");

async function serveStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return false;
  }
  let file = path.normalize(path.join(distDir, pathname));
  if (!file.startsWith(distDir)) return false;
  try {
    const st = await fsp.stat(file);
    if (st.isDirectory()) file = path.join(file, "index.html");
  } catch {
    file = path.join(distDir, "index.html");
  }
  try {
    const data = await fsp.readFile(file);
    res.statusCode = 200;
    res.setHeader("Content-Type", STATIC_MIME[path.extname(file).toLowerCase()] || "application/octet-stream");
    res.setHeader("Content-Length", String(data.length));
    res.end(req.method === "HEAD" ? undefined : data);
    return true;
  } catch {
    return false;
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const server = http.createServer(async (req, res) => {
  const host = req.headers.host || `127.0.0.1:${port}`;
  const url = new URL(req.url || "/", `http://${host}`);
  try {
    if (url.pathname === "/__dev_blob_upload" && req.method === "PUT") {
      const body = await readBody(req);
      const result = await handleDevUpload(url, body);
      res.statusCode = result.status;
      res.end(result.body);
      return;
    }

    if (
      prod &&
      req.method === "GET" &&
      !url.pathname.startsWith("/api") &&
      !url.pathname.startsWith("/d/") &&
      !url.pathname.startsWith("/dav")
    ) {
      if (await serveStatic(req, res, url)) return;
    }

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      headers.set(k, Array.isArray(v) ? v.join(", ") : String(v));
    }
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
    const request = new Request(url.toString(), { method: req.method, headers, body });
    const env = { ...process.env, EO_PAN_NAMESPACE: process.env.EO_PAN_NAMESPACE || "eo-pan" };
    const response = await onRequest({ request, env, params: {}, clientIp: "127.0.0.1", uuid: crypto.randomUUID() });

    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const buf = Buffer.from(await response.arrayBuffer());
      res.setHeader("Content-Length", String(buf.length));
      res.end(req.method === "HEAD" ? undefined : buf);
    } else {
      res.end();
    }
  } catch (err) {
    console.error("[dev] request failed:", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: { code: "DEV_ERROR", message: err?.message || String(err) } }));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`\n  eo-pan local API  →  http://127.0.0.1:${port}`);
  if (prod) console.log(`  eo-pan (built UI) →  http://127.0.0.1:${port}\n`);
  if (!apiOnly && !prod) {
    console.log("  starting Vite dev server on http://127.0.0.1:5173 ...\n");
    const child = spawn("npx vite", { cwd: rootDir, stdio: "inherit", shell: true });
    child.on("exit", () => server.close());
  }
});

process.on("SIGINT", () => {
  server.close(() => process.exit(0));
});

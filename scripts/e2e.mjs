/**
 * End-to-end test for the eo-pan backend. Run against a dev server:
 *   node scripts/dev.mjs --api-only
 *   node scripts/e2e.mjs
 */

import http from "node:http";
import net from "node:net";

const BASE = process.env.E2E_BASE || "http://127.0.0.1:8787";
let pass = 0;
let fail = 0;

function readReqBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

/** Tiny in-memory FTP server (plain, passive mode) for exercising the cf-pan FTP plugin + sockets shim. */
async function startMockFtp() {
  const files = new Map([
    ["/hello.txt", Buffer.from("hello ftp world\n")],
    ["/docs/readme.md", Buffer.from("# readme\n" + "x".repeat(5000))],
  ]);
  const dirs = new Set(["/", "/docs"]);
  const parentOf = (p) => {
    const i = p.lastIndexOf("/");
    return i <= 0 ? "/" : p.slice(0, i);
  };
  const baseOf = (p) => p.slice(p.lastIndexOf("/") + 1);
  const norm = (p, cwd) => {
    const full = p.startsWith("/") ? p : (cwd === "/" ? "" : cwd) + "/" + p;
    const out = [];
    for (const seg of full.split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") out.pop();
      else out.push(seg);
    }
    return "/" + out.join("/");
  };
  const mlsx = (name, p) => {
    const isDir = dirs.has(p);
    const mod = "20260102030405";
    return isDir ? `type=dir;modify=${mod}; ${name}` : `type=file;size=${files.get(p).length};modify=${mod}; ${name}`;
  };

  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let cwd = "/";
    let rnfr = null;
    let rest = 0;
    let dataServer = null;
    let dataReady = null;
    const send = (line) => sock.write(line + "\r\n");
    const openPassive = () =>
      new Promise((resolve) => {
        let resolveData;
        dataReady = new Promise((r) => (resolveData = r));
        dataServer = net.createServer((ds) => {
          dataServer.close();
          dataServer = null;
          ds.on("error", () => {});
          resolveData(ds);
        });
        dataServer.listen(0, "127.0.0.1", () => resolve(dataServer.address().port));
      });
    const transfer = async (verb, arg) => {
      const p = norm(arg || ".", cwd);
      const ds = await dataReady;
      const done = () => new Promise((r) => (ds.destroyed ? r() : ds.once("close", r)));
      if (verb === "MLSD") {
        if (!dirs.has(p)) return send("550 no such directory");
        const lines = [mlsx(".", p), mlsx("..", p)];
        for (const d of dirs) if (d !== p && parentOf(d) === p) lines.push(mlsx(baseOf(d), d));
        for (const f of files.keys()) if (parentOf(f) === p) lines.push(mlsx(baseOf(f), f));
        send("150 opening data");
        ds.end(lines.join("\r\n") + "\r\n");
        await done();
        return send("226 complete");
      }
      if (verb === "RETR") {
        if (!files.has(p)) return send("550 no such file");
        send("150 opening data");
        ds.end(files.get(p).subarray(rest));
        rest = 0;
        await done();
        return send("226 complete");
      }
      if (verb === "STOR") {
        send("150 ok to send");
        const chunks = [];
        ds.on("data", (c) => chunks.push(c));
        await done();
        files.set(p, Buffer.concat(chunks));
        return send("226 complete");
      }
      send("502 not implemented");
    };
    const handle = async (line) => {
      const sp = line.indexOf(" ");
      const verb = (sp < 0 ? line : line.slice(0, sp)).toUpperCase();
      const arg = sp < 0 ? undefined : line.slice(sp + 1);
      switch (verb) {
        case "USER":
          return send("331 password required");
        case "PASS":
          return send(arg === "secret" ? "230 logged in" : "530 login incorrect");
        case "FEAT":
          return send("211-Features:\r\n MLST type*;size*;modify*;\r\n UTF8\r\n EPSV\r\n211 End");
        case "OPTS":
        case "TYPE":
        case "NOOP":
        case "PBSZ":
        case "PROT":
          return send("200 ok");
        case "QUIT":
          send("221 bye");
          return sock.end();
        case "EPSV": {
          const port = await openPassive();
          return send(`229 Entering Extended Passive Mode (|||${port}|)`);
        }
        case "PASV": {
          const port = await openPassive();
          return send(`227 Entering Passive Mode (127,0,0,1,${port >> 8},${port & 255})`);
        }
        case "MLSD":
        case "RETR":
        case "STOR":
          if (!dataReady) return send("425 use EPSV/PASV first");
          return transfer(verb, arg);
        case "REST":
          rest = Number(arg) || 0;
          return send("350 restarting");
        case "MLST": {
          const p = norm(arg || cwd, cwd);
          if (!dirs.has(p) && !files.has(p)) return send("550 no such file");
          return send(`250-Listing ${p}\r\n ${mlsx(baseOf(p) || "/", p)}\r\n250 End`);
        }
        case "CWD": {
          const p = norm(arg || "/", cwd);
          if (!dirs.has(p)) return send("550 no such directory");
          cwd = p;
          return send("250 cwd ok");
        }
        case "MKD": {
          const p = norm(arg, cwd);
          if (dirs.has(p) || files.has(p)) return send("550 exists");
          dirs.add(p);
          return send(`257 "${p}" created`);
        }
        case "RMD": {
          const p = norm(arg, cwd);
          dirs.delete(p);
          return send("250 removed");
        }
        case "DELE": {
          const p = norm(arg, cwd);
          if (!files.delete(p)) return send("550 no such file");
          return send("250 deleted");
        }
        case "RNFR":
          rnfr = norm(arg, cwd);
          return send("350 ready for RNTO");
        case "RNTO": {
          const p = norm(arg, cwd);
          if (rnfr && files.has(rnfr)) {
            files.set(p, files.get(rnfr));
            files.delete(rnfr);
          }
          rnfr = null;
          return send("250 renamed");
        }
        default:
          return send("502 not implemented");
      }
    };
    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      let i;
      while ((i = buf.indexOf(10)) >= 0) {
        const line = buf.subarray(0, i).toString("utf8").replace(/\r$/, "");
        buf = buf.subarray(i + 1);
        handle(line).catch(() => send("451 local error"));
      }
    });
    sock.on("error", () => {});
    sock.on("close", () => {
      dataServer?.close();
      dataServer = null;
    });
    send("220 mock ftp ready");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

/** Local mock of an OpenList server + an AutoIndex page, so preset/native drivers can be tested offline. */
async function startMockServers() {
  const files = new Map([["/115/readme.txt", "hello openlist"]]);
  let base = "";
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    if (url.pathname === "/openlist/api/auth/login") return send(200, { code: 200, data: { token: "mock-token" } });
    if (url.pathname === "/openlist/api/fs/list") {
      const body = JSON.parse((await readReqBody(req)).toString("utf8") || "{}");
      if (body.path === "/115") {
        const content = [...files.entries()]
          .filter(([k]) => k.startsWith("/115/") && !k.slice(5).includes("/"))
          .map(([k, v]) => ({
            name: k.slice(5),
            is_dir: false,
            size: Buffer.byteLength(v),
            modified: "2026-01-01T00:00:00Z",
            type: "text",
          }));
        content.unshift({ name: "电影", is_dir: true, size: 0, modified: "2026-01-01T00:00:00Z" });
        return send(200, { code: 200, data: { content } });
      }
      return send(200, { code: 200, data: { content: [] } });
    }
    if (url.pathname === "/openlist/api/fs/get") {
      const body = JSON.parse((await readReqBody(req)).toString("utf8") || "{}");
      if (files.has(body.path)) {
        const raw = `${base}/openlist/raw${body.path}`;
        const name = body.path.slice(body.path.lastIndexOf("/") + 1);
        return send(200, { code: 200, data: { name, size: Buffer.byteLength(files.get(body.path)), is_dir: false, modified: "2026-01-01T00:00:00Z", raw_url: raw, url: raw } });
      }
      return send(200, { code: 500, message: "object not found" });
    }
    if (url.pathname === "/openlist/api/fs/mkdir" || url.pathname === "/openlist/api/fs/remove" || url.pathname === "/openlist/api/fs/rename" || url.pathname === "/openlist/api/fs/move" || url.pathname === "/openlist/api/fs/copy") {
      const body = JSON.parse((await readReqBody(req)).toString("utf8") || "{}");
      if (url.pathname.endsWith("/mkdir") && body.path) files.set(`${body.path}/.keep`, "");
      return send(200, { code: 200, data: null });
    }
    if (url.pathname.startsWith("/openlist/d/")) {
      const key = decodeURIComponent(url.pathname.slice("/openlist/d".length));
      if (!files.has(key)) return send(404, "not found", { "Content-Type": "text/plain" });
      const buf = Buffer.from(files.get(key));
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": String(buf.length) });
      return res.end(buf);
    }
    if (url.pathname === "/openlist/api/fs/put" && req.method === "PUT") {
      const filePath = decodeURIComponent(req.headers["file-path"] || "");
      const buf = await readReqBody(req);
      files.set(filePath, buf.toString("utf8"));
      return send(200, { code: 200, data: null });
    }
    if (url.pathname.startsWith("/openlist/raw/")) {
      const key = decodeURIComponent(url.pathname.slice("/openlist/raw".length));
      if (!files.has(key)) return send(404, "not found", { "Content-Type": "text/plain" });
      const buf = Buffer.from(files.get(key));
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": String(buf.length) });
      return res.end(buf);
    }
    if (url.pathname === "/index/" || url.pathname === "/index") {
      return send(
        200,
        `<html><body><h1>Index of /index/</h1><a href="../">../</a><a href="hello.txt">hello.txt</a><a href="sub/">sub/</a></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
      );
    }
    if (url.pathname === "/index/hello.txt") {
      return send(200, "hello autoindex", { "Content-Type": "text/plain; charset=utf-8" });
    }
    if (url.pathname === "/index/sub/") {
      return send(200, `<html><body><a href="../">../</a><a href="inner.txt">inner.txt</a></body></html>`, {
        "Content-Type": "text/html; charset=utf-8",
      });
    }
    send(404, "not found", { "Content-Type": "text/plain" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const ftp = await startMockFtp();
  return { server, base, ftp };
}

function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}${extra !== undefined ? `  →  ${typeof extra === "string" ? extra : JSON.stringify(extra)}` : ""}`);
  }
}

async function call(method, path, { token, body, headers = {}, rawBody, redirect = "follow" } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload;
  if (rawBody !== undefined) payload = rawBody;
  else if (body !== undefined) {
    h["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, json, text, headers: res.headers, data: json?.data };
}

const encPath = (p) => p.split("/").map(encodeURIComponent).join("/");

async function main() {
  console.log(`\nTesting ${BASE}\n`);
  const mock = await startMockServers();

  /* ------------------------------- public ------------------------------- */
  const info0 = await call("GET", "/api/public/info");
  check("public info", info0.status === 200 && info0.data.version, info0.text);

  let token;
  if (!info0.data.initialized) {
    const setup = await call("POST", "/api/auth/setup", { body: { username: "admin", password: "admin123" } });
    check("setup creates admin", setup.status === 200 && setup.data.token && setup.data.user.role === "admin", setup.text);
    token = setup.data?.token;
  } else {
    const login = await call("POST", "/api/auth/login", { body: { username: "admin", password: "admin123" } });
    check("login existing admin", login.status === 200 && login.data.token, login.text);
    token = login.data?.token;
  }
  if (!token) throw new Error("no token; aborting");

  /* -------------------------------- auth -------------------------------- */
  const badLogin = await call("POST", "/api/auth/login", { body: { username: "admin", password: "wrong" } });
  check("wrong password rejected", badLogin.status === 401, badLogin.text);
  const me = await call("GET", "/api/auth/me", { token });
  check("me returns admin", me.status === 200 && me.data.user.username === "admin", me.text);
  const anon = await call("GET", "/api/auth/me");
  check("anonymous me is 401 when guest off", anon.status === 401, anon.text);

  /* --------------------------------- fs --------------------------------- */
  const list0 = await call("GET", "/api/fs/list?path=/", { token });
  check("root listing works", list0.status === 200 && Array.isArray(list0.data.items), list0.text);
  check("root has blob capabilities", list0.data?.capabilities?.upload === true && list0.data?.mount?.driver === "blob", list0.data);

  const mk = await call("POST", "/api/fs/mkdir", { token, body: { path: "/docs" } });
  check("mkdir /docs", mk.status === 200, mk.text);

  const content = "hello eo-pan 你好";
  const put = await call("PUT", "/api/fs/put", {
    token,
    rawBody: new TextEncoder().encode(content),
    headers: { "X-Path": encodeURIComponent("/docs/hello.txt"), "Content-Type": "text/plain; charset=utf-8" },
  });
  check("PUT /docs/hello.txt", put.status === 200 && put.data?.item?.size === new TextEncoder().encode(content).length, put.text);

  const listDocs = await call("GET", "/api/fs/list?path=/docs", { token });
  const helloItem = listDocs.data?.items?.find((i) => i.name === "hello.txt");
  check("list /docs shows hello.txt with url", !!helloItem && helloItem.url?.startsWith("/d/"), listDocs.data);
  check("size recorded in index", helloItem?.size === new TextEncoder().encode(content).length, helloItem);

  const dl = await call("GET", helloItem.url);
  check("signed download returns content", dl.status === 200 && dl.text === content, dl.text);

  const dlDl = await call("GET", helloItem.url + "&dl=1");
  check("dl=1 sets attachment", (dlDl.headers.get("content-disposition") || "").includes("attachment"), dlDl.headers.get("content-disposition"));

  const dlRange = await call("GET", helloItem.url, { headers: { Range: "bytes=0-4" } });
  check("Range request returns 206 + partial body", dlRange.status === 206 && dlRange.text === "hello", `${dlRange.status} ${dlRange.text}`);

  const badSign = await call("GET", helloItem.url.replace(/sign=[^&]+/, "sign=deadbeef"));
  check("tampered signature rejected", badSign.status === 401, badSign.status);

  // direct upload (presigned URL)
  const directText = "direct upload body 1234567890";
  const upUrl = await call("POST", "/api/fs/upload-url", {
    token,
    body: { path: "/docs/direct.txt", size: directText.length, mime: "text/plain" },
  });
  check("upload-url returns presigned url", upUrl.status === 200 && upUrl.data.direct && upUrl.data.url, upUrl.text);
  if (upUrl.data?.direct) {
    const putDirect = await fetch(upUrl.data.url, {
      method: "PUT",
      headers: upUrl.data.headers,
      body: directText,
    });
    check("direct PUT to blob succeeds", putDirect.status === 200, putDirect.status);
    const fin = await call("POST", "/api/fs/finish-upload", { token, body: { path: "/docs/direct.txt", size: directText.length, mime: "text/plain" } });
    check("finish-upload records index", fin.status === 200 && fin.data?.item?.size === directText.length, fin.text);
    const list2 = await call("GET", "/api/fs/list?path=/docs", { token });
    const directItem = list2.data?.items?.find((i) => i.name === "direct.txt");
    check("direct uploaded file listed with size", directItem?.size === directText.length, directItem);
    const dlDirect = await call("GET", directItem.url);
    check("direct uploaded file downloadable", dlDirect.text === directText, dlDirect.text);
  }

  // rename / copy / move / remove
  const ren = await call("POST", "/api/fs/rename", { token, body: { path: "/docs/hello.txt", name: "hi.txt" } });
  check("rename hello.txt → hi.txt", ren.status === 200, ren.text);
  const cp = await call("POST", "/api/fs/copy", { token, body: { paths: ["/docs/hi.txt"], dst: "/" } });
  check("copy to /", cp.status === 200, cp.text);
  const listRoot = await call("GET", "/api/fs/list?path=/", { token });
  check("copied file exists at /", listRoot.data?.items?.some((i) => i.name === "hi.txt"), listRoot.data);
  const mv = await call("POST", "/api/fs/move", { token, body: { paths: ["/hi.txt"], dst: "/docs" } });
  check("move back into /docs", mv.status === 200, mv.text);
  const listDocs2 = await call("GET", "/api/fs/list?path=/docs", { token });
  check("moved file in /docs and gone from /", listDocs2.data?.items?.some((i) => i.name === "hi.txt") && !(await call("GET", "/api/fs/list?path=/", { token })).data.items.some((i) => i.name === "hi.txt"), listDocs2.data);

  const cpSame = await call("POST", "/api/fs/copy", { token, body: { paths: ["/docs"], dst: "/" } });
  check("copying folder into itself is rejected", cpSame.status === 400, cpSame.status);
  await call("POST", "/api/fs/mkdir", { token, body: { path: "/backup" } });
  const cpDir = await call("POST", "/api/fs/copy", { token, body: { paths: ["/docs"], dst: "/backup" } });
  check("recursive copy of folder", cpDir.status === 200, cpDir.text);
  const listBackup = await call("GET", "/api/fs/list?path=/backup/docs", { token });
  check("copied folder contains nested files", listBackup.data?.items?.some((i) => i.name === "hi.txt") && listBackup.data?.items?.some((i) => i.name === "direct.txt"), listBackup.text.slice(0, 300));

  const rmFile = await call("POST", "/api/fs/remove", { token, body: { paths: ["/docs/direct.txt"] } });
  check("remove single file", rmFile.status === 200, rmFile.text);

  /* ------------------------------- WebDAV ------------------------------- */
  const davAuth = { Authorization: "Basic " + Buffer.from("admin:admin123").toString("base64") };
  const opt = await fetch(`${BASE}/dav/`, { method: "OPTIONS", headers: davAuth });
  check("WebDAV OPTIONS advertises DAV 1,2", opt.status === 200 && (opt.headers.get("dav") || "").includes("2"), opt.headers.get("dav"));

  const unauth = await fetch(`${BASE}/dav/`, { method: "PROPFIND", headers: { Depth: "1" } });
  check("WebDAV anonymous rejected", unauth.status === 401, unauth.status);

  const pf = await fetch(`${BASE}/dav/`, { method: "PROPFIND", headers: { ...davAuth, Depth: "1" } });
  const pfXml = await pf.text();
  check("PROPFIND / returns 207 multistatus", pf.status === 207 && pfXml.includes("<D:multistatus") && pfXml.includes("docs"), `${pf.status} ${pfXml.slice(0, 200)}`);

  await fetch(`${BASE}/dav/davdir`, { method: "DELETE", headers: davAuth }); // clean up from previous runs
  const mkcol = await fetch(`${BASE}/dav/davdir`, { method: "MKCOL", headers: davAuth });
  check("MKCOL /dav/davdir", mkcol.status === 201, mkcol.status);

  const davPut = await fetch(`${BASE}/dav/davdir/a.txt`, { method: "PUT", headers: { ...davAuth, "Content-Type": "text/plain" }, body: "webdav content" });
  check("PUT /dav/davdir/a.txt", davPut.status === 201, davPut.status);

  const davGet = await fetch(`${BASE}/dav/davdir/a.txt`, { headers: davAuth });
  const davGetText = await davGet.text();
  check("GET via WebDAV returns content", davGet.status === 200 && davGetText === "webdav content", `${davGet.status} ${davGetText}`);

  const davRange = await fetch(`${BASE}/dav/davdir/a.txt`, { headers: { ...davAuth, Range: "bytes=0-5" } });
  check("WebDAV Range works", davRange.status === 206 && (await davRange.text()) === "webdav", davRange.status);

  const davPf = await fetch(`${BASE}/dav/davdir/`, { method: "PROPFIND", headers: { ...davAuth, Depth: "1" } });
  const davPfXml = await davPf.text();
  check("PROPFIND depth 1 lists a.txt", davPf.status === 207 && davPfXml.includes("a.txt") && davPfXml.includes("getcontentlength>14<"), davPfXml.slice(0, 400));

  const davCopy = await fetch(`${BASE}/dav/davdir/a.txt`, {
    method: "COPY",
    headers: { ...davAuth, Destination: `${BASE}/dav/davdir/b.txt` },
  });
  check("WebDAV COPY", davCopy.status === 201, davCopy.status);

  const davMove = await fetch(`${BASE}/dav/davdir/b.txt`, {
    method: "MOVE",
    headers: { ...davAuth, Destination: `${BASE}/dav/davdir/c.txt` },
  });
  check("WebDAV MOVE", davMove.status === 201, davMove.status);

  const davList = await call("GET", "/api/fs/list?path=/davdir", { token });
  check("WebDAV-written files visible in JSON API", davList.data?.items?.some((i) => i.name === "c.txt") && davList.data?.items?.some((i) => i.name === "a.txt"), davList.data);

  const davLock = await fetch(`${BASE}/dav/davdir/a.txt`, { method: "LOCK", headers: { ...davAuth, "Content-Type": "application/xml" }, body: "<d:lockinfo xmlns:d='DAV:'/>" });
  check("WebDAV LOCK returns token", davLock.status === 200 && !!davLock.headers.get("lock-token"), davLock.status);

  const davUnlock = await fetch(`${BASE}/dav/davdir/a.txt`, { method: "UNLOCK", headers: { ...davAuth, "Lock-Token": davLock.headers.get("lock-token") || "" } });
  check("WebDAV UNLOCK returns 204", davUnlock.status === 204, davUnlock.status);

  const davDel = await fetch(`${BASE}/dav/davdir/c.txt`, { method: "DELETE", headers: davAuth });
  check("WebDAV DELETE", davDel.status === 204, davDel.status);

  /* ---------------------------- admin: mounts ---------------------------- */
  const drivers = await call("GET", "/api/admin/drivers", { token });
  check("admin drivers lists 84 drivers (EdgeOne Blob + 83 cf-pan plugins)", drivers.status === 200 && drivers.data.length === 84, drivers.data?.length);
  const d115 = drivers.data?.find((d) => d.name === "115");
  check(
    "cf-pan 115 plugin manifest exposed with OpenList badge",
    !!d115 &&
      d115.displayName === "115网盘" &&
      d115.badge === "115 Cloud" &&
      d115.mode === "native" &&
      d115.config.some((f) => f.key === "cookie" && f.secret && f.type === "text"),
    d115 && { name: d115.name, displayName: d115.displayName, badge: d115.badge, mode: d115.mode, keys: d115.config.map((f) => f.key) },
  );
  const d115Share = drivers.data?.find((d) => d.name === "115-share");
  check(
    "read-only cf-pan plugin reports read-only capabilities",
    !!d115Share && d115Share.capabilities.upload === false && d115Share.capabilities.mkdir === false && d115Share.capabilities.range === true,
    d115Share?.capabilities,
  );
  const cfpExpected = [
    "115", "115-open", "115-share", "123", "123-open", "123-share", "139", "189", "189pc", "aliyundrive", "aliyundrive-open",
    "aliyundrive-share", "quark-uc", "quark-open", "baidu-netdisk", "onedrive", "google-drive", "dropbox", "mega", "s3",
    "webdav", "ftp", "r2", "koofr", "openlist", "github", "github-releases", "autoindex", "url-tree", "crypt", "proton-drive",
    "strm", "chunk", "alias", "blob",
  ];
  const missingDrivers = cfpExpected.filter((n) => !drivers.data?.some((d) => d.name === n));
  check("driver catalog includes cf-pan native plugins", missingDrivers.length === 0, missingDrivers);
  const fieldTypes = new Set(drivers.data?.flatMap((d) => (d.config || []).map((f) => f.type)));
  check(
    "manifest config field types cover string/password/number/boolean/select/text/url",
    ["string", "password", "number", "boolean", "select", "text", "url"].every((t) => fieldTypes.has(t)),
    [...fieldTypes],
  );
  check(
    "driver names are unique",
    new Set(drivers.data?.map((d) => d.name)).size === drivers.data?.length,
    drivers.data?.length,
  );

  const mounts0 = await call("GET", "/api/admin/mounts", { token });
  check("default blob mount exists at /", mounts0.data?.some((m) => m.path === "/" && m.driver === "blob"), mounts0.data);

  // WebDAV mount pointing at ourselves
  const mkWebdav = await call("POST", "/api/admin/mounts", {
    token,
    body: {
      path: "/remote",
      driver: "webdav",
      config: { url: `${BASE}/dav/`, username: "admin", password: "admin123", rootPath: "/" },
      remark: "self webdav",
    },
  });
  check("create webdav mount /remote", mkWebdav.status === 201 && mkWebdav.data?.id, mkWebdav.text);
  check("webdav mount masks password", mkWebdav.data?.config?.password === "******", mkWebdav.data?.config);
  const webdavId = mkWebdav.data?.id;

  if (webdavId) {
    const testRes = await call("POST", `/api/admin/mounts/${webdavId}/test`, { token });
    check("webdav mount test ok", testRes.data?.ok === true, testRes.data);

    const listRoot3 = await call("GET", "/api/fs/list?path=/", { token });
    const remoteFolder = listRoot3.data?.items?.find((i) => i.name === "remote");
    check("mount appears as virtual folder", remoteFolder?.mountPoint === true && remoteFolder.isDir, remoteFolder);

    const listRemote = await call("GET", "/api/fs/list?path=/remote", { token });
    check("listing webdav mount proxies remote listing", listRemote.status === 200 && listRemote.data.items.some((i) => i.name === "davdir"), listRemote.text.slice(0, 300));

    // write through the webdav mount → should show up locally
    const putRemote = await call("PUT", "/api/fs/put", {
      token,
      rawBody: new TextEncoder().encode("via webdav mount"),
      headers: { "X-Path": encodeURIComponent("/remote/remote-file.txt"), "Content-Type": "text/plain" },
    });
    check("PUT through webdav mount", putRemote.status === 200, putRemote.text);
    const localList = await call("GET", "/api/fs/list?path=/", { token });
    check("file written through webdav mount is visible at /", localList.data?.items?.some((i) => i.name === "remote-file.txt"), localList.data?.items?.map((i) => i.name));

    // edit mount keeping masked secret
    const edit = await call("PUT", `/api/admin/mounts/${webdavId}`, {
      token,
      body: { path: "/remote", driver: "webdav", config: { url: `${BASE}/dav/`, username: "admin", password: "******", rootPath: "/" }, remark: "self webdav edited" },
    });
    check("edit mount keeps masked password", edit.status === 200 && edit.data.remark === "self webdav edited", edit.text);
    const testAgain = await call("POST", `/api/admin/mounts/${webdavId}/test`, { token });
    check("edited mount still connects", testAgain.data?.ok === true, testAgain.data);
  }

  // Nested blob mount
  const mkNested = await call("POST", "/api/admin/mounts", {
    token,
    body: { path: "/nested", driver: "blob", config: { namespace: "eo-pan", prefix: "nested" }, remark: "nested blob" },
  });
  check("create nested blob mount /nested", mkNested.status === 201, mkNested.text);
  const nestedId = mkNested.data?.id;
  if (nestedId) {
    const listRoot4 = await call("GET", "/api/fs/list?path=/", { token });
    check("nested mount listed at /", listRoot4.data?.items?.some((i) => i.name === "nested" && i.mountPoint), listRoot4.data?.items?.map((i) => i.name));
    const putNested = await call("PUT", "/api/fs/put", {
      token,
      rawBody: new TextEncoder().encode("nested data"),
      headers: { "X-Path": encodeURIComponent("/nested/inner.txt"), "Content-Type": "text/plain" },
    });
    check("upload into nested mount", putNested.status === 200, putNested.text);
    const listNested = await call("GET", "/api/fs/list?path=/nested", { token });
    check("nested mount lists its own file", listNested.data?.items?.some((i) => i.name === "inner.txt" && i.size === 11), listNested.data);
    const delNested = await call("DELETE", `/api/admin/mounts/${nestedId}`, { token });
    check("delete nested mount", delNested.status === 200, delNested.text);
  }

  // duplicate mount path rejected
  const dup = await call("POST", "/api/admin/mounts", { token, body: { path: "/", driver: "blob", config: {} } });
  check("duplicate mount path rejected", dup.status === 409, dup.text);

  /* ------------------ cf-pan native driver plugins (offline) ------------------ */

  // OpenList bridge plugin → local mock OpenList server
  const mkOpenlist = await call("POST", "/api/admin/mounts", {
    token,
    body: {
      path: "/pan115",
      driver: "openlist",
      config: { url: `${mock.base}/openlist`, username: "admin", password: "ol-password", rootPath: "/115" },
      remark: "cf-pan openlist plugin",
    },
  });
  check("create cf-pan openlist mount", mkOpenlist.status === 201 && mkOpenlist.data?.id, mkOpenlist.text);
  check("openlist mount masks password", mkOpenlist.data?.config?.password === "******", mkOpenlist.data?.config);
  const idOpenlist = mkOpenlist.data?.id;
  if (idOpenlist) {
    const tOpenlist = await call("POST", `/api/admin/mounts/${idOpenlist}/test`, { token });
    check("openlist plugin test lists root", tOpenlist.data?.ok === true && /OpenList/.test(tOpenlist.data?.info || ""), tOpenlist.data);
    const lOpenlist = await call("GET", "/api/fs/list?path=/pan115", { token });
    check(
      "openlist plugin lists remote content",
      lOpenlist.status === 200 && lOpenlist.data?.items?.some((i) => i.name === "电影" && i.isDir) && lOpenlist.data?.items?.some((i) => i.name === "readme.txt"),
      lOpenlist.text.slice(0, 300),
    );
    const readme = lOpenlist.data?.items?.find((i) => i.name === "readme.txt");
    const dl = readme ? await fetch(`${BASE}${readme.url}`) : { status: 0, text: async () => "" };
    const dlText = await dl.text();
    check("openlist plugin download follows /d link", dl.status === 200 && dlText === "hello openlist", `${dl.status} ${dlText}`);
    const putOl = await call("PUT", "/api/fs/put", {
      token,
      rawBody: new TextEncoder().encode("uploaded via openlist plugin"),
      headers: { "X-Path": encodeURIComponent("/pan115/new.txt"), "Content-Type": "text/plain" },
    });
    check("openlist plugin upload", putOl.status === 200, putOl.text);
    const lOpenlistB = await call("GET", "/api/fs/list?path=/pan115", { token });
    check("openlist plugin sees uploaded file", lOpenlistB.data?.items?.some((i) => i.name === "new.txt"), lOpenlistB.text.slice(0, 300));
    const mkdirOl = await call("POST", "/api/fs/mkdir", { token, body: { path: "/pan115/新目录" } });
    check("openlist plugin mkdir", mkdirOl.status === 200, mkdirOl.text);
    const delOpenlist = await call("DELETE", `/api/admin/mounts/${idOpenlist}`, { token });
    check("delete openlist mount", delOpenlist.status === 200, delOpenlist.text);
  }

  // Read-only UrlTree plugin: virtual tree of direct links
  const treeText = `docs:\n  readme.txt:15:${mock.base}/openlist/raw/115/readme.txt`;
  const mkTree = await call("POST", "/api/admin/mounts", {
    token,
    body: { path: "/tree", driver: "url-tree", config: { tree: treeText } },
  });
  check("create cf-pan url-tree mount", mkTree.status === 201 && mkTree.data?.id, mkTree.text);
  const idTree = mkTree.data?.id;
  if (idTree) {
    const tTree = await call("POST", `/api/admin/mounts/${idTree}/test`, { token });
    check("url-tree test lists root", tTree.data?.ok === true && /URL Tree/.test(tTree.data?.info || ""), tTree.data);
    const lTree = await call("GET", "/api/fs/list?path=/tree", { token });
    check("url-tree lists virtual folder", lTree.status === 200 && lTree.data?.items?.some((i) => i.name === "docs" && i.isDir), lTree.text.slice(0, 300));
    check("url-tree capabilities are read-only", lTree.data?.capabilities?.upload === false && lTree.data?.capabilities?.mkdir === false, lTree.data?.capabilities);
    const lDocs = await call("GET", "/api/fs/list?path=/tree/docs", { token });
    const readme = lDocs.data?.items?.find((i) => i.name === "readme.txt");
    check("url-tree lists file with size", readme?.size === 15 && readme?.isDir === false, lDocs.text.slice(0, 300));
    const dlTree = readme ? await fetch(`${BASE}${readme.url}`, { redirect: "manual" }) : { status: 0, headers: new Headers() };
    const loc = dlTree.headers.get("location");
    check("url-tree redirects download to the link", dlTree.status === 302 && loc === `${mock.base}/openlist/raw/115/readme.txt`, `${dlTree.status} ${loc}`);
    const mkdirTree = await call("POST", "/api/fs/mkdir", { token, body: { path: "/tree/newdir" } });
    check("read-only cf-pan plugin rejects mkdir", mkdirTree.status === 403 && mkdirTree.json?.error?.code === "READ_ONLY", mkdirTree.text);
    const putTree = await call("PUT", "/api/fs/put", {
      token,
      rawBody: new TextEncoder().encode("x"),
      headers: { "X-Path": encodeURIComponent("/tree/x.txt"), "Content-Type": "text/plain" },
    });
    check("read-only cf-pan plugin rejects upload", putTree.status === 403 && putTree.json?.error?.code === "READ_ONLY", putTree.text);
    const delTree = await call("DELETE", `/api/admin/mounts/${idTree}`, { token });
    check("delete url-tree mount", delTree.status === 200, delTree.text);
  }

  // AutoIndex plugin with user-supplied XPath expressions
  const mkIndex = await call("POST", "/api/admin/mounts", {
    token,
    body: { path: "/index", driver: "autoindex", config: { url: `${mock.base}/index/`, itemXPath: "//a", nameXPath: "@href" } },
  });
  check("create cf-pan autoindex mount", mkIndex.status === 201, mkIndex.text);
  const idIndex = mkIndex.data?.id;
  if (idIndex) {
    const tIndex = await call("POST", `/api/admin/mounts/${idIndex}/test`, { token });
    check("autoindex test ok", tIndex.data?.ok === true, tIndex.data);
    const lIndex = await call("GET", "/api/fs/list?path=/index", { token });
    check(
      "autoindex lists links",
      lIndex.status === 200 &&
        lIndex.data?.items?.some((i) => i.name === "hello.txt" && !i.isDir) &&
        lIndex.data?.items?.some((i) => i.name === "sub" && i.isDir),
      lIndex.text.slice(0, 300),
    );
    const hello = lIndex.data?.items?.find((i) => i.name === "hello.txt");
    const dlHello = hello ? await fetch(`${BASE}${hello.url}`) : { status: 0, text: async () => "" };
    check("autoindex download works", dlHello.status === 200 && (await dlHello.text()) === "hello autoindex", dlHello.status);
    const lSub = await call("GET", "/api/fs/list?path=/index/sub", { token });
    check("autoindex subdirectory listing", lSub.status === 200 && lSub.data?.items?.some((i) => i.name === "inner.txt"), lSub.text.slice(0, 200));
    const delIndex = await call("DELETE", `/api/admin/mounts/${idIndex}`, { token });
    check("delete autoindex mount", delIndex.status === 200, delIndex.text);
  }

  // FTP plugin over the Node sockets shim (cloudflare:sockets → node:net / node:tls)
  const mkFtp = await call("POST", "/api/admin/mounts", {
    token,
    body: {
      path: "/ftp",
      driver: "ftp",
      config: { address: `127.0.0.1:${mock.ftp.port}`, encoding: "UTF-8", username: "tester", password: "secret", tls: "off", cwdList: false, rootFolderPath: "/" },
    },
  });
  check("create cf-pan ftp mount", mkFtp.status === 201 && mkFtp.data?.id, mkFtp.text);
  const idFtp = mkFtp.data?.id;
  if (idFtp) {
    const tFtp = await call("POST", `/api/admin/mounts/${idFtp}/test`, { token });
    check("ftp test ok (EPSV + MLSD)", tFtp.data?.ok === true && /根目录 2 项/.test(tFtp.data?.info || ""), tFtp.data);
    const lFtp = await call("GET", "/api/fs/list?path=/ftp", { token });
    check(
      "ftp lists root entries",
      lFtp.status === 200 && lFtp.data?.items?.some((i) => i.name === "hello.txt" && !i.isDir) && lFtp.data?.items?.some((i) => i.name === "docs" && i.isDir),
      lFtp.text.slice(0, 300),
    );
    const dlFtp = await fetch(`${BASE}/d/ftp/hello.txt`, { headers: { Authorization: `Bearer ${token}` } });
    check("ftp download works", dlFtp.status === 200 && (await dlFtp.text()) === "hello ftp world\n", dlFtp.status);
    const dlRange = await fetch(`${BASE}/d/ftp/docs/readme.md`, { headers: { Authorization: `Bearer ${token}`, Range: "bytes=0-9" } });
    check("ftp range download returns 206", dlRange.status === 206 && (await dlRange.text()) === "# readme\nx", dlRange.status);
    const putFtp = await call("PUT", "/api/fs/put", {
      token,
      rawBody: new TextEncoder().encode("uploaded to ftp"),
      headers: { "X-Path": encodeURIComponent("/ftp/up.txt"), "Content-Type": "text/plain" },
    });
    check("ftp upload works", putFtp.status === 200 && putFtp.data?.item?.size === 15, putFtp.text);
    const mkFtpDir = await call("POST", "/api/fs/mkdir", { token, body: { path: "/ftp/newdir" } });
    check("ftp mkdir works", mkFtpDir.status === 200, mkFtpDir.text);
    const rmFtp = await call("POST", "/api/fs/remove", { token, body: { paths: ["/ftp/up.txt", "/ftp/newdir"] } });
    check("ftp remove works", rmFtp.status === 200, rmFtp.text);
    const delFtp = await call("DELETE", `/api/admin/mounts/${idFtp}`, { token });
    check("delete ftp mount", delFtp.status === 200, delFtp.text);
  }

  // A dead FTP port must fail fast with a real error instead of hanging until the gateway returns 504
  const mkFtpDead = await call("POST", "/api/admin/mounts", {
    token,
    body: { path: "/ftpdead", driver: "ftp", config: { address: "127.0.0.1:1", encoding: "UTF-8", username: "x", password: "y", tls: "off", cwdList: false, rootFolderPath: "/" } },
  });
  if (mkFtpDead.data?.id) {
    const t0 = Date.now();
    const tDead = await call("POST", `/api/admin/mounts/${mkFtpDead.data.id}/test`, { token });
    const elapsed = Date.now() - t0;
    check(
      "ftp unreachable host returns an error quickly (no 504 hang)",
      tDead.status === 200 && tDead.data?.ok === false && elapsed < 8000,
      { elapsed, body: tDead.text.slice(0, 200) },
    );
    await call("DELETE", `/api/admin/mounts/${mkFtpDead.data.id}`, { token });
  }

  // R2 plugin on top of EdgeOne Blob (ctx.binding → Blob-backed R2Bucket shim)
  const mkR2 = await call("POST", "/api/admin/mounts", {
    token,
    body: { path: "/r2test", driver: "r2", config: { binding: "BUCKET", prefix: "e2e" } },
  });
  check("create cf-pan r2 mount (EdgeOne Blob binding shim)", mkR2.status === 201 && mkR2.data?.id, mkR2.text);
  const idR2 = mkR2.data?.id;
  if (idR2) {
    const tR2 = await call("POST", `/api/admin/mounts/${idR2}/test`, { token });
    check("r2 test ok", tR2.data?.ok === true && /Cloudflare R2/.test(tR2.data?.info || ""), tR2.data);
    const mkR2Dir = await call("POST", "/api/fs/mkdir", { token, body: { path: "/r2test/docs" } });
    check("r2 mkdir", mkR2Dir.status === 200, mkR2Dir.text);
    const putR2 = await call("PUT", "/api/fs/put", {
      token,
      rawBody: new TextEncoder().encode("r2 via blob"),
      headers: { "X-Path": encodeURIComponent("/r2test/docs/a.txt"), "Content-Type": "text/plain" },
    });
    check("r2 upload", putR2.status === 200, putR2.text);
    const lR2 = await call("GET", "/api/fs/list?path=/r2test/docs", { token });
    check("r2 lists uploaded file", lR2.data?.items?.some((i) => i.name === "a.txt" && i.size === 11), lR2.text.slice(0, 300));
    const aItem = lR2.data?.items?.find((i) => i.name === "a.txt");
    const dlR2 = aItem ? await fetch(`${BASE}${aItem.url}`) : { status: 0, text: async () => "" };
    const dlR2Text = await dlR2.text();
    check("r2 download returns content", dlR2.status === 200 && dlR2Text === "r2 via blob", `${dlR2.status} ${dlR2Text}`);
    const rangeRes = aItem ? await fetch(`${BASE}${aItem.url}`, { headers: { Range: "bytes=3-5" } }) : { status: 0, text: async () => "" };
    const rangeText = await rangeRes.text();
    check("r2 download honours Range", rangeRes.status === 206 && rangeText === "via", `${rangeRes.status} ${rangeText}`);
    const renR2 = await call("POST", "/api/fs/rename", { token, body: { path: "/r2test/docs/a.txt", name: "b.txt" } });
    check("r2 rename", renR2.status === 200, renR2.text);
    const lR2b = await call("GET", "/api/fs/list?path=/r2test/docs", { token });
    check("r2 sees renamed file", lR2b.data?.items?.some((i) => i.name === "b.txt"), lR2b.text.slice(0, 300));
    const delR2 = await call("POST", "/api/fs/remove", { token, body: { paths: ["/r2test/docs"] } });
    check("r2 remove folder", delR2.status === 200, delR2.text);
    const lR2c = await call("GET", "/api/fs/list?path=/r2test", { token });
    check("r2 folder removed", lR2c.status === 200 && !lR2c.data?.items?.some((i) => i.name === "docs"), lR2c.text.slice(0, 300));
    const delMountR2 = await call("DELETE", `/api/admin/mounts/${idR2}`, { token });
    check("delete r2 mount", delMountR2.status === 200, delMountR2.text);
  }

  // cf-pan plugin config validation (no network needed for invalid config)
  const badGh = await call("POST", "/api/admin/mounts", { token, body: { path: "/gh", driver: "github", config: { owner: "octocat" } } });
  check("github plugin requires repo field", badGh.status === 400 && /Repository/.test(badGh.text), badGh.text);
  const badS3 = await call("POST", "/api/admin/mounts", { token, body: { path: "/s3", driver: "s3", config: {} } });
  check("s3 plugin requires endpoint/bucket fields", badS3.status === 400, badS3.text);

  /* ------------------------------- users -------------------------------- */
  const mkUser = await call("POST", "/api/admin/users", {
    token,
    body: { username: "alice", password: "alice123", role: "user", basePath: "/alice", perms: { write: true, delete: false, share: false } },
  });
  check("create user alice", mkUser.status === 201 && mkUser.data.id > 1, mkUser.text);
  const aliceId = mkUser.data?.id;

  const aliceLogin = await call("POST", "/api/auth/login", { body: { username: "alice", password: "alice123" } });
  check("alice can login", aliceLogin.status === 200 && aliceLogin.data.token, aliceLogin.text);
  const aliceToken = aliceLogin.data?.token;
  if (aliceToken) {
    const aliceList = await call("GET", "/api/fs/list?path=/", { token: aliceToken });
    check("alice jailed listing works", aliceList.status === 200, aliceList.text);
    const aliceMk = await call("POST", "/api/fs/mkdir", { token: aliceToken, body: { path: "/alice-docs" } });
    check("alice can mkdir (write perm)", aliceMk.status === 200, aliceMk.text);
    const alicePut = await call("PUT", "/api/fs/put", {
      token: aliceToken,
      rawBody: new TextEncoder().encode("alice file"),
      headers: { "X-Path": encodeURIComponent("/alice-docs/note.txt"), "Content-Type": "text/plain" },
    });
    check("alice can upload", alicePut.status === 200, alicePut.text);
    const aliceRm = await call("POST", "/api/fs/remove", { token: aliceToken, body: { paths: ["/alice-docs/note.txt"] } });
    check("alice delete denied", aliceRm.status === 403, aliceRm.status);
    const adminSeesAlice = await call("GET", "/api/fs/list?path=/alice/alice-docs", { token });
    check("admin sees alice's file at /alice/alice-docs", adminSeesAlice.data?.items?.some((i) => i.name === "note.txt"), adminSeesAlice.text.slice(0, 200));
    // alice cannot read admin files outside basePath using ../
    const aliceRoot = await call("GET", "/api/fs/list?path=/", { token: aliceToken });
    const aliceNames = (aliceRoot.data?.items || []).map((i) => i.name);
    check("alice root only contains her own jail", aliceNames.includes("alice-docs") && !aliceNames.includes("docs") && !aliceNames.includes("davdir"), aliceNames);
    const escape = await call("GET", "/api/fs/list?path=/../", { token: aliceToken });
    check("path traversal stays inside alice jail", escape.status === 200 && !(escape.data?.items || []).some((i) => i.name === "docs"), escape.text.slice(0, 200));
    const aliceAdmin = await call("GET", "/api/admin/users", { token: aliceToken });
    check("alice cannot access admin API", aliceAdmin.status === 403, aliceAdmin.status);
    // WebDAV with alice credentials
    const aliceDav = await fetch(`${BASE}/dav/`, {
      method: "PROPFIND",
      headers: { Depth: "1", Authorization: "Basic " + Buffer.from("alice:alice123").toString("base64") },
    });
    const aliceDavXml = await aliceDav.text();
    check("alice WebDAV jailed to /alice", aliceDav.status === 207 && aliceDavXml.includes("alice-docs"), aliceDavXml.slice(0, 300));
  }
  if (aliceId) {
    const delAlice = await call("DELETE", `/api/admin/users/${aliceId}`, { token });
    check("delete user alice", delAlice.status === 200, delAlice.text);
  }

  /* ------------------------------ settings ------------------------------ */
  const set1 = await call("PUT", "/api/admin/settings", {
    token,
    body: { siteTitle: "My eo-pan", guestEnabled: true, guestBasePath: "/docs", linkExpiry: 0, webdavEnabled: true, webdavRedirect: false },
  });
  check("update settings", set1.status === 200 && set1.data.siteTitle === "My eo-pan" && set1.data.guestEnabled === true, set1.text);

  const guestList = await call("GET", "/api/fs/list?path=/", {});
  check("guest can list (read-only)", guestList.status === 200 && guestList.data.capabilities.upload === false && guestList.data.capabilities.remove === false, guestList.text.slice(0, 200));
  const guestWrite = await call("POST", "/api/fs/mkdir", { body: { path: "/hack" } });
  check("guest cannot write", guestWrite.status === 401, guestWrite.status);

  const info1 = await call("GET", "/api/public/info");
  check("public info reflects new title", info1.data.siteTitle === "My eo-pan" && info1.data.guestEnabled === true, info1.data);

  const set2 = await call("PUT", "/api/admin/settings", { token, body: { guestEnabled: false, linkExpiry: 3600 } });
  check("disable guest", set2.status === 200 && set2.data.guestEnabled === false, set2.text);

  /* ------------------------------ password ------------------------------ */
  const pw = await call("POST", "/api/auth/password", { token, body: { oldPassword: "admin123", newPassword: "admin456" } });
  check("change password returns new token", pw.status === 200 && pw.data.token, pw.text);
  const oldTokenMe = await call("GET", "/api/auth/me", { token });
  check("old token invalidated after password change", oldTokenMe.status === 401, oldTokenMe.status);
  const newToken = pw.data?.token;
  const relogin = await call("POST", "/api/auth/login", { body: { username: "admin", password: "admin456" } });
  check("login with new password", relogin.status === 200, relogin.text);
  // change back
  if (newToken) {
    const back = await call("POST", "/api/auth/password", { token: newToken, body: { oldPassword: "admin456", newPassword: "admin123" } });
    check("change password back", back.status === 200, back.text);
    token = back.data?.token || relogin.data?.token;
  }

  /* ------------------------------- cleanup ------------------------------ */
  if (webdavId) {
    const delMount = await call("DELETE", `/api/admin/mounts/${webdavId}`, { token });
    check("delete webdav mount", delMount.status === 200, delMount.text);
  }

  mock.server.close();
  mock.ftp.server.close();
  console.log(`\nResult: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error("E2E crashed:", err);
  process.exit(2);
});

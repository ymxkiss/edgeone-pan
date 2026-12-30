/**
 * End-to-end test for the eo-pan backend. Run against a dev server:
 *   node scripts/dev.mjs --api-only
 *   node scripts/e2e.mjs
 */

import http from "node:http";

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
        return send(200, { code: 200, data: { raw_url: raw, url: raw } });
      }
      return send(200, { code: 500, message: "object not found" });
    }
    if (url.pathname === "/openlist/api/fs/mkdir") {
      await readReqBody(req);
      return send(200, { code: 200, data: null });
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
  return { server, base };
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
  check("admin drivers lists 83 drivers", drivers.status === 200 && drivers.data.length === 83, drivers.data?.length);
  const d115 = drivers.data?.find((d) => d.name === "115");
  check(
    "driver catalog has 115 preset with OpenList badge",
    !!d115 && d115.displayName === "115网盘" && d115.badge === "115 Cloud" && d115.mode === "openlist" && d115.config.some((f) => f.key === "url" && f.required),
    d115 && { name: d115.name, displayName: d115.displayName, badge: d115.badge, mode: d115.mode },
  );
  check(
    "driver catalog includes native github/autoindex/koofr",
    ["github", "github-releases", "autoindex", "koofr", "webdav", "s3", "openlist", "blob"].every((n) => drivers.data?.some((d) => d.name === n)),
    drivers.data?.map((d) => d.name).filter((n) => ["github", "autoindex", "koofr"].includes(n)),
  );

  const mounts0 = await call("GET", "/api/admin/mounts", { token });
  check("default blob mount exists at /", mounts0.data?.some((m) => m.path === "/" && m.driver === "blob"), mounts0.data);

  // WebDAV mount pointing at ourselves
  const mkWebdav = await call("POST", "/api/admin/mounts", {
    token,
    body: {
      path: "/remote",
      driver: "webdav",
      config: { url: `${BASE}/dav/`, username: "admin", password: "admin123", basePath: "/" },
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
      body: { path: "/remote", driver: "webdav", config: { url: `${BASE}/dav/`, username: "admin", password: "******", basePath: "/" }, remark: "self webdav edited" },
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

  /* --------------------- presets & new native drivers --------------------- */
  // OpenList bridge preset: 115网盘 → local mock OpenList server
  const mk115 = await call("POST", "/api/admin/mounts", {
    token,
    body: {
      path: "/pan115",
      driver: "115",
      config: { url: `${mock.base}/openlist`, username: "admin", password: "ol-password", basePath: "/115" },
      remark: "115 preset",
    },
  });
  check("create 115 preset mount", mk115.status === 201 && mk115.data?.id, mk115.text);
  check("115 preset masks OpenList password", mk115.data?.config?.password === "******", mk115.data?.config);
  const id115 = mk115.data?.id;
  if (id115) {
    const t115 = await call("POST", `/api/admin/mounts/${id115}/test`, { token });
    check("115 preset test ok via OpenList", t115.data?.ok === true && /115网盘/.test(t115.data?.info || ""), t115.data);
    const l115 = await call("GET", "/api/fs/list?path=/pan115", { token });
    check(
      "115 preset lists OpenList content",
      l115.status === 200 && l115.data?.items?.some((i) => i.name === "电影" && i.isDir) && l115.data?.items?.some((i) => i.name === "readme.txt"),
      l115.text.slice(0, 300),
    );
    const readme = l115.data?.items?.find((i) => i.name === "readme.txt");
    const dl = readme ? await fetch(`${BASE}${readme.url}`) : { status: 0, text: async () => "" };
    const dlText = await dl.text();
    check("115 preset download proxies OpenList link", dl.status === 200 && dlText === "hello openlist", `${dl.status} ${dlText}`);
    const put115 = await call("PUT", "/api/fs/put", {
      token,
      rawBody: new TextEncoder().encode("uploaded via preset"),
      headers: { "X-Path": encodeURIComponent("/pan115/new.txt"), "Content-Type": "text/plain" },
    });
    check("115 preset upload through OpenList", put115.status === 200, put115.text);
    const l115b = await call("GET", "/api/fs/list?path=/pan115", { token });
    check("115 preset sees uploaded file", l115b.data?.items?.some((i) => i.name === "new.txt"), l115b.text.slice(0, 300));
    const del115 = await call("DELETE", `/api/admin/mounts/${id115}`, { token });
    check("delete 115 preset mount", del115.status === 200, del115.text);
  }

  // Read-only preset (115分享) enforces read-only capabilities
  const mkShare = await call("POST", "/api/admin/mounts", {
    token,
    body: {
      path: "/share115",
      driver: "115-share",
      config: { url: `${mock.base}/openlist`, username: "admin", password: "ol-password", basePath: "/115" },
    },
  });
  check("create read-only 115-share mount", mkShare.status === 201, mkShare.text);
  const idShare = mkShare.data?.id;
  if (idShare) {
    const lShare = await call("GET", "/api/fs/list?path=/share115", { token });
    check("read-only preset lists content", lShare.status === 200 && lShare.data?.items?.length > 0, lShare.text.slice(0, 200));
    check(
      "read-only preset capabilities disable writes",
      lShare.data?.capabilities?.upload === false && lShare.data?.capabilities?.mkdir === false,
      lShare.data?.capabilities,
    );
    const mkdirShare = await call("POST", "/api/fs/mkdir", { token, body: { path: "/share115/newdir" } });
    check("read-only preset rejects mkdir", mkdirShare.status === 403 && mkdirShare.json?.error?.code === "READ_ONLY", mkdirShare.text);
    const putShare = await call("PUT", "/api/fs/put", {
      token,
      rawBody: new TextEncoder().encode("x"),
      headers: { "X-Path": encodeURIComponent("/share115/x.txt"), "Content-Type": "text/plain" },
    });
    check("read-only preset rejects upload", putShare.status === 403 && putShare.json?.error?.code === "READ_ONLY", putShare.text);
    const delShare = await call("DELETE", `/api/admin/mounts/${idShare}`, { token });
    check("delete read-only preset mount", delShare.status === 200, delShare.text);
  }

  // Native AutoIndex driver (read-only HTML directory listing)
  const mkIndex = await call("POST", "/api/admin/mounts", {
    token,
    body: { path: "/index", driver: "autoindex", config: { url: `${mock.base}/index/` } },
  });
  check("create autoindex mount", mkIndex.status === 201, mkIndex.text);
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

  // Native GitHub driver config validation (no network needed for invalid config)
  const badGh = await call("POST", "/api/admin/mounts", { token, body: { path: "/gh", driver: "github", config: { repo: "not-a-repo" } } });
  check("github driver validates repo format", badGh.status === 400, badGh.text);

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
  console.log(`\nResult: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error("E2E crashed:", err);
  process.exit(2);
});

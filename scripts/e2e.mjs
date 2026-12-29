/**
 * End-to-end test for the eo-pan backend. Run against a dev server:
 *   node scripts/dev.mjs --api-only
 *   node scripts/e2e.mjs
 */

const BASE = process.env.E2E_BASE || "http://127.0.0.1:8787";
let pass = 0;
let fail = 0;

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
  check("admin drivers lists 4 drivers", drivers.status === 200 && drivers.data.length === 4, drivers.data?.map?.((d) => d.name));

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

  console.log(`\nResult: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error("E2E crashed:", err);
  process.exit(2);
});

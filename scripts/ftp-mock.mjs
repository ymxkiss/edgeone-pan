/**
 * Minimal in-memory FTP server for local testing of the eo-pan FTP driver.
 * Supports: USER/PASS, FEAT (MLST/UTF8), OPTS UTF8, TYPE, EPSV/PASV, MLSD/LIST,
 * MLST, RETR (with REST), STOR, MKD, RMD, DELE, RNFR/RNTO, CWD, PWD, NOOP, QUIT.
 * Optional implicit/explicit TLS via env FTPS_CERT / FTPS_KEY (PEM files).
 */
import net from "node:net";
import tls from "node:tls";
import fs from "node:fs";

const port = Number(process.env.FTP_PORT || 2121);
const user = process.env.FTP_USER || "tester";
const pass = process.env.FTP_PASS || "secret";
const certFile = process.env.FTPS_CERT;
const keyFile = process.env.FTPS_KEY;
const implicitTls = !!process.env.FTPS_IMPLICIT;

const files = new Map(); // path -> { data: Buffer, mtime: Date }
const dirs = new Set(["/", "/docs", "/docs/nested"]);
files.set("/hello.txt", { data: Buffer.from("hello ftp world\n"), mtime: new Date("2026-01-02T03:04:05Z") });
files.set("/docs/readme.md", { data: Buffer.from("# readme\n" + "x".repeat(5000)), mtime: new Date("2026-02-03T04:05:06Z") });
files.set("/docs/nested/deep.bin", { data: Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), mtime: new Date("2026-03-04T05:06:07Z") });

function parentOf(p) {
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}
function baseOf(p) {
  return p.slice(p.lastIndexOf("/") + 1);
}
function norm(p, cwd) {
  let full = p.startsWith("/") ? p : (cwd === "/" ? "" : cwd) + "/" + p;
  const parts = [];
  for (const seg of full.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return "/" + parts.join("/");
}
function exists(p) {
  return dirs.has(p) || files.has(p);
}
function mlsxLine(name, p) {
  const d = dirs.has(p);
  const f = files.get(p);
  const mod = (d ? new Date() : f.mtime).toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return d ? `type=dir;modify=${mod}; ${name}` : `type=file;size=${f.data.length};modify=${mod}; ${name}`;
}

let connSeq = 0;

function handleConn(raw, secure) {
  const id = ++connSeq;
  let socket = raw;
  let authed = false;
  let cwd = "/";
  let tlsOn = secure;
  let pendingUser = null;
  let rnfr = null;
  let restOffset = 0;
  let dataServer = null;
  let dataSocket = null;
  let dataReady = null; // promise resolving to data socket
  let dataArrived = null;
  let buf = Buffer.alloc(0);

  const send = (line) => {
    if (socket.destroyed) return;
    socket.write(line + "\r\n");
  };

  const openPassive = () =>
    new Promise((resolve, reject) => {
      if (dataServer) dataServer.close();
      dataArrived = new Promise((res) => { dataResolve = res; });
      dataServer = net.createServer((ds) => {
        dataServer.close();
        dataServer = null;
        if (tlsOn) {
          const ts = new tls.TLSSocket(ds, { isServer: true, secureContext: serverSecureContext });
          dataSocket = ts;
          ds.on("error", () => {});
          dataResolve(ts);
        } else {
          dataSocket = ds;
          dataResolve(ds);
        }
      });
      dataServer.on("error", reject);
      dataServer.listen(0, "127.0.0.1", () => resolve(dataServer.address().port));
    });
  let dataResolve = null;

  let serverSecureContext = null;
  if (certFile && keyFile) {
    serverSecureContext = tls.createSecureContext({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) });
  }

  async function startData(verb, arg) {
    const p = norm(arg || ".", cwd);
    if (verb === "MLSD" || verb === "LIST") {
      if (!dirs.has(p)) return send("550 " + p + ": No such directory");
      const entries = [mlsxLine(".", p), mlsxLine("..", p)];
      for (const d of dirs) if (d !== p && parentOf(d) === p) entries.push(mlsxLine(baseOf(d), d));
      for (const f of files.keys()) if (parentOf(f) === p) entries.push(mlsxLine(baseOf(f), f));
      send("150 Opening data connection for " + verb);
      const ds = await dataReady;
      if (verb === "MLSD") ds.end(entries.join("\r\n") + "\r\n");
      else ds.end(entries.map((e) => (e.startsWith("type=dir") ? "drwxr-xr-x 1 ftp ftp 0 Jan 01 00:00 " : "rw-r--r-- 1 ftp ftp " + files.get(p === "/" ? "/" + e.split(" ").pop() : p + "/" + e.split(" ").pop()).data.length + " Jan 01 00:00 ") + e.split(" ").pop()).join("\r\n") + "\r\n");
      await new Promise((r) => ds.once("close", r));
      dataSocket = null;
      return send("226 Transfer complete");
    }
    if (verb === "RETR") {
      if (!files.has(p)) return send("550 " + p + ": No such file");
      send("150 Opening data connection for RETR");
      const ds = await dataReady;
      ds.end(files.get(p).data.subarray(restOffset));
      restOffset = 0;
      await new Promise((r) => ds.once("close", r));
      dataSocket = null;
      return send("226 Transfer complete");
    }
    if (verb === "STOR") {
      send("150 Ok to send data");
      const ds = await dataReady;
      const chunks = [];
      ds.on("data", (c) => chunks.push(c));
      await new Promise((r) => ds.once("close", r));
      dataSocket = null;
      files.set(p, { data: Buffer.concat(chunks), mtime: new Date() });
      return send("226 Transfer complete");
    }
    send("502 Command not implemented");
  }

  async function handleLine(line) {
    const sp = line.indexOf(" ");
    const verb = (sp < 0 ? line : line.slice(0, sp)).toUpperCase();
    const arg = sp < 0 ? undefined : line.slice(sp + 1);
    console.log(`[ftp#${id}] <- ${verb}${arg !== undefined ? " " + arg : ""}`);
    if (verb === "USER") {
      pendingUser = arg;
      return send("331 Password required");
    }
    if (verb === "PASS") {
      if (pendingUser === user && arg === pass) {
        authed = true;
        return send("230 Logged in");
      }
      return send("530 Login incorrect");
    }
    if (verb === "AUTH" && arg && /^TLS$/i.test(arg) && serverSecureContext) {
      send("234 Proceed with negotiation");
      socket.removeListener("data", onData);
      const raw = socket;
      raw.pause?.();
      const ts = new tls.TLSSocket(raw, { isServer: true, secureContext: serverSecureContext });
      socket = ts;
      tlsOn = true;
      ts.on("data", onData);
      ts.on("error", () => {});
      return;
    }
    if (verb === "FEAT") {
      send("211-Features:");
      send(" MLST type*;size*;modify*;");
      send(" UTF8");
      send(" EPSV");
      send("211 End");
      return;
    }
    if (verb === "OPTS") return send("200 OPTS ok");
    if (verb === "NOOP") return send("200 ok");
    if (verb === "QUIT") {
      send("221 Bye");
      socket.end();
      return;
    }
    if (!authed) return send("530 Not logged in");
    if (verb === "TYPE") return send("200 Type set");
    if (verb === "PBSZ") return send("200 PBSZ=0");
    if (verb === "PROT") return send("200 Protection level set");
    if (verb === "PWD") return send('257 "' + cwd + '" is cwd');
    if (verb === "CWD") {
      const p = norm(arg || "/", cwd);
      if (!dirs.has(p)) return send("550 No such directory");
      cwd = p;
      return send("250 CWD ok");
    }
    if (verb === "EPSV") {
      const dp = await openPassive();
      dataReady = dataArrived;
      return send(`229 Entering Extended Passive Mode (|||${dp}|)`);
    }
    if (verb === "PASV") {
      const dp = await openPassive();
      dataReady = dataArrived;
      return send(`227 Entering Passive Mode (127,0,0,1,${dp >> 8},${dp & 255})`);
    }
    if (verb === "MLSD" || verb === "LIST" || verb === "RETR" || verb === "STOR") {
      if (!dataReady) return send("425 Use EPSV/PASV first");
      return startData(verb, arg);
    }
    if (verb === "REST") {
      restOffset = Number(arg) || 0;
      return send("350 Restarting at " + restOffset);
    }
    if (verb === "MLST") {
      const p = norm(arg || cwd, cwd);
      if (!exists(p)) return send("550 " + p + ": No such file");
      send("250-Listing " + p);
      send(" " + mlsxLine(baseOf(p) || "/", p));
      return send("250 End");
    }
    if (verb === "MKD") {
      const p = norm(arg, cwd);
      if (exists(p)) return send("550 " + p + ": File exists");
      dirs.add(p);
      return send('257 "' + p + '" created');
    }
    if (verb === "RMD") {
      const p = norm(arg, cwd);
      if (!dirs.has(p)) return send("550 No such directory");
      dirs.delete(p);
      return send("250 Removed");
    }
    if (verb === "DELE") {
      const p = norm(arg, cwd);
      if (!files.has(p)) return send("550 No such file");
      files.delete(p);
      return send("250 Deleted");
    }
    if (verb === "RNFR") {
      const p = norm(arg, cwd);
      if (!exists(p)) return send("550 No such file");
      rnfr = p;
      return send("350 Ready for RNTO");
    }
    if (verb === "RNTO") {
      if (!rnfr) return send("503 RNFR first");
      const p = norm(arg, cwd);
      if (files.has(rnfr)) {
        files.set(p, files.get(rnfr));
        files.delete(rnfr);
      } else if (dirs.has(rnfr)) {
        dirs.delete(rnfr);
        dirs.add(p);
      }
      rnfr = null;
      return send("250 Renamed");
    }
    send("502 Command not implemented: " + verb);
  }

  // Data socket may already be connected (client connects before/after PASV reply) or may arrive later.
  function waitData() {
    return new Promise((resolve) => {
      const check = () => {
        if (dataSocket) resolve(dataSocket);
        else setTimeout(check, 5);
      };
      check();
    });
  }

  function onData(chunk) {
    buf = Buffer.concat([buf, chunk]);
    let i;
    while ((i = buf.indexOf(10)) >= 0) {
      const line = buf.subarray(0, i).toString("utf8").replace(/\r$/, "");
      buf = buf.subarray(i + 1);
      handleLine(line).catch((e) => {
        console.error("[ftp] handler error", e);
        send("451 Local error");
      });
    }
  }

  socket.on("data", onData);
  socket.on("error", () => {});
  socket.on("close", () => {
    if (dataServer) dataServer.close();
    dataSocket?.destroy();
  });
  send("220 Mock FTP server ready");
}

const server = implicitTls && certFile && keyFile
  ? tls.createServer({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }, (s) => handleConn(s, true))
  : net.createServer((s) => handleConn(s, false));

server.listen(port, "127.0.0.1", () => {
  console.log(`mock ftp listening on 127.0.0.1:${port} (tls=${implicitTls ? "implicit" : certFile ? "explicit-capable" : "off"})`);
});

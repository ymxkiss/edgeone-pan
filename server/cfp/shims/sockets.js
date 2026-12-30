/**
 * `cloudflare:sockets` shim for Node.js (EdgeOne Node cloud function).
 *
 * cf-pan's FTP driver opens raw TCP/TLS sockets via Workers' `connect(address, options)`:
 *
 *   const socket = connect({ hostname, port }, { secureTransport: "off" | "on" | "starttls", allowHalfOpen })
 *   socket.opened     -> Promise<void>   (TCP connect / TLS handshake finished)
 *   socket.readable   -> ReadableStream<Uint8Array>
 *   socket.writable   -> WritableStream<Uint8Array>
 *   socket.closed     -> Promise<void>
 *   socket.close()    -> Promise<void>
 *   socket.startTls({ expectedServerHostname }) -> Socket   (upgrade a plain socket after AUTH TLS)
 *
 * Compared with a thin `Readable.toWeb(socket)` wrapper this implementation:
 *   - implements `opened`, so connection failures surface immediately as real errors;
 *   - enforces a connect timeout and an idle timeout, so a stalled server can never
 *     hold a cloud-function request until the gateway answers 504;
 *   - propagates socket errors into `readable` (reads reject instead of hanging);
 *   - supports explicit FTPS (`startTls`) and implicit FTPS, including TLS session
 *     reuse on data connections (needed by vsftpd `require_ssl_reuse=YES`).
 *
 * Environment:
 *   EO_PAN_TLS_INSECURE=1        accept self-signed certificates for FTPS
 *   EO_PAN_SOCKET_CONNECT_TIMEOUT_MS  default 10000
 *   EO_PAN_SOCKET_IDLE_TIMEOUT_MS     default 20000
 */

import net from "node:net";
import tls from "node:tls";

const CONNECT_TIMEOUT = Number(process.env.EO_PAN_SOCKET_CONNECT_TIMEOUT_MS) || 10_000;
const IDLE_TIMEOUT = Number(process.env.EO_PAN_SOCKET_IDLE_TIMEOUT_MS) || 20_000;
const INSECURE_DEFAULT = process.env.EO_PAN_TLS_INSECURE === "1";

/** TLS sessions of control connections, reused by FTPS data connections (keyed host:port). */
const tlsSessions = new Map();

function tlsSessionKey(host, port) {
  return `${host}:${port}`;
}

function describeCertError(err) {
  const code = err?.code || "";
  if (code === "DEPTH_ZERO_SELF_SIGNED_CERT" || code === "SELF_SIGNED_CERT_IN_CHAIN" || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || code === "CERT_HAS_EXPIRED" || code === "ERR_TLS_CERT_ALTNAME_INVALID") {
    return `${err.message}（FTPS 证书校验失败；如服务器使用自签名证书，可设置环境变量 EO_PAN_TLS_INSECURE=1 后重新部署）`;
  }
  return err?.message || String(err);
}

/** Append a hint to TLS certificate errors so the UI shows an actionable message. */
function enhance(err) {
  if (!err || typeof err !== "object") return err;
  const hint = describeCertError(err);
  if (hint !== err.message) {
    try {
      err.message = hint;
    } catch {
      /* ignore */
    }
  }
  return err;
}

/** One readable + writable pair bound to a single Node socket. */
class Channel {
  constructor() {
    this.socket = null;
    this.error = null;
    this._readDone = false;
    this._paused = false;
    this._ctrl = null;
    this.readable = new ReadableStream({
      start: (c) => {
        this._ctrl = c;
      },
      pull: () => {
        if (this._paused) {
          this._paused = false;
          try {
            this.socket?.resume();
          } catch {
            /* ignore */
          }
        }
      },
      cancel: () => {
        try {
          this.socket?.destroy();
        } catch {
          /* ignore */
        }
      },
    });
    this.writable = new WritableStream({
      write: (chunk) => this.write(chunk),
      close: () => this.end(),
      abort: () => {
        try {
          this.socket?.destroy();
        } catch {
          /* ignore */
        }
      },
    });
  }

  attach(sock, hooks) {
    this.socket = sock;
    this.error = null;
    this._onData = (chunk) => {
      if (this._readDone) return;
      try {
        // Copy: Node may reuse the slab Buffer for small socket reads.
        this._ctrl.enqueue(new Uint8Array(chunk));
      } catch {
        /* stream already closed */
      }
      if (this._ctrl.desiredSize !== null && this._ctrl.desiredSize <= 0) {
        this._paused = true;
        try {
          sock.pause();
        } catch {
          /* ignore */
        }
      }
    };
    this._onEnd = () => this.closeReadable();
    this._onClose = () => {
      this.closeReadable();
      hooks.onClose?.();
    };
    this._onError = (err) => {
      const e = this._transform ? this._transform(err) : err;
      this.fail(e);
      hooks.onError?.(e);
    };
    sock.on("data", this._onData);
    sock.on("end", this._onEnd);
    sock.on("close", this._onClose);
    sock.on("error", this._onError);
  }

  /** Detach listeners and pause the socket (used before upgrading it to TLS). */
  detach() {
    const s = this.socket;
    if (!s) return null;
    s.removeListener("data", this._onData);
    s.removeListener("end", this._onEnd);
    s.removeListener("close", this._onClose);
    s.removeListener("error", this._onError);
    this.socket = null;
    this.closeReadable();
    try {
      // Disable the plain-phase idle timer; the TLS socket installed by startTls() sets its own.
      s.setTimeout?.(0);
      s.pause();
    } catch {
      /* ignore */
    }
    return s;
  }

  write(chunk) {
    const sock = this.socket;
    if (!sock || sock.destroyed) {
      // Surface the error that killed the connection (e.g. a TLS handshake failure) instead of EBADF.
      return Promise.reject(this.error || new Error("socket is closed"));
    }
    return new Promise((resolve, reject) => {
      try {
        sock.write(chunk, (err) => {
          if (!err) return resolve();
          // A write queued on a socket whose TLS handshake just failed is reported as a
          // generic "write EBADF"; give the socket's own 'error' event a moment to arrive
          // so the caller sees the real reason (e.g. certificate verification failed).
          if (this.error) return reject(this.error);
          setTimeout(() => reject(this.error || err), 20);
        });
      } catch (err) {
        reject(this.error || err);
      }
    });
  }

  end() {
    const sock = this.socket;
    if (!sock || sock.destroyed) return;
    try {
      sock.end();
    } catch {
      /* ignore */
    }
  }

  closeReadable() {
    if (this._readDone) return;
    this._readDone = true;
    try {
      this._ctrl.close();
    } catch {
      /* ignore */
    }
  }

  fail(err) {
    if (!this.error) this.error = err;
    if (this._readDone) return;
    this._readDone = true;
    try {
      this._ctrl.error(err);
    } catch {
      /* ignore */
    }
  }
}

class ShimSocket {
  constructor(hostname, port, options = {}) {
    this.hostname = hostname;
    this.port = port;
    this.allowHalfOpen = !!options.allowHalfOpen;
    this.connectTimeout = Number(options.connectTimeoutMs) || CONNECT_TIMEOUT;
    this.idleTimeout = Number(options.idleTimeoutMs) || IDLE_TIMEOUT;
    this.tlsOptions = options.tlsOptions || {};

    this.channel = new Channel();
    this.closed = new Promise((resolve) => {
      this._resolveClosed = resolve;
    });
    this._closed = false;
    this._resetOpened();

    if (options.secureTransport === "on") this._dialTls(null);
    else this._dialPlain();
  }

  get readable() {
    return this.channel.readable;
  }

  get writable() {
    return this.channel.writable;
  }

  get opened() {
    return this._opened;
  }

  _resetOpened() {
    this._openedSettled = false;
    this._opened = new Promise((resolve, reject) => {
      this._resolveOpened = resolve;
      this._rejectOpened = reject;
    });
    // Data sockets are never awaited through `opened`; keep rejections quiet.
    this._opened.catch(() => {});
  }

  _settleOpened(err) {
    if (this._openedSettled) return;
    this._openedSettled = true;
    if (err) this._rejectOpened(err);
    else this._resolveOpened();
  }

  _settleClosed() {
    if (this._closed) return;
    this._closed = true;
    this._resolveClosed();
  }

  _dialPlain() {
    let sock;
    try {
      sock = net.connect({ host: this.hostname, port: this.port, allowHalfOpen: this.allowHalfOpen });
    } catch (err) {
      this._settleOpened(err);
      this._settleClosed();
      this.channel.fail(err);
      return;
    }
    this._wire(sock, false);
  }

  _dialTls(existingRaw) {
    const host = this.hostname;
    const servername = net.isIP(host) ? undefined : host;
    const extra = { ...this.tlsOptions };
    const rejectUnauthorized = extra.rejectUnauthorized !== undefined ? !!extra.rejectUnauthorized : !INSECURE_DEFAULT;
    delete extra.rejectUnauthorized;

    const opts = { servername, rejectUnauthorized, ...extra };
    if (existingRaw) {
      opts.socket = existingRaw;
    } else {
      opts.host = host;
      opts.port = this.port;
      if (this.allowHalfOpen) {
        // FTPS data connections: reuse the control connection's TLS session when the server allows it.
        const session = tlsSessions.get(tlsSessionKey(host, this.port));
        if (session) opts.session = session;
      }
    }

    let sock;
    try {
      sock = tls.connect(opts);
    } catch (err) {
      this._settleOpened(err);
      this._settleClosed();
      this.channel.fail(err);
      return;
    }
    this._wire(sock, true);
  }

  _wire(sock, secure) {
    const openedEvent = secure ? "secureConnect" : "connect";
    this.channel._transform = enhance;

    const timer = setTimeout(() => {
      if (this._openedSettled) return;
      const err = new Error(`连接 ${this.hostname}:${this.port} 超时（${this.connectTimeout} ms），请检查地址、端口、防火墙或 TLS 模式`);
      err.code = "ETIMEDOUT";
      try {
        sock.destroy(err);
      } catch {
        /* ignore */
      }
      this._settleOpened(err);
    }, this.connectTimeout);
    if (timer.unref) timer.unref();

    sock.once(openedEvent, () => {
      clearTimeout(timer);
      if (this._openedSettled) return;
      if (secure && !this.allowHalfOpen) {
        try {
          const session = sock.getSession?.();
          if (session) tlsSessions.set(tlsSessionKey(this.hostname, this.port), session);
        } catch {
          /* ignore */
        }
      }
      this._settleOpened();
    });

    if (secure) {
      // TLS 1.3 hands out session tickets after the handshake.
      sock.on("session", (session) => {
        if (!this.allowHalfOpen && session) tlsSessions.set(tlsSessionKey(this.hostname, this.port), session);
      });
    }

    // Idle timeout: any stalled server turns into a clear error instead of a gateway 504.
    if (this.idleTimeout > 0) {
      sock.setTimeout(this.idleTimeout, () => {
        const err = new Error(`FTP 连接空闲超时（${this.idleTimeout} ms 无响应），已断开 ${this.hostname}:${this.port}`);
        err.code = "ETIMEDOUT";
        try {
          sock.destroy(err);
        } catch {
          /* ignore */
        }
      });
    }

    this.channel.attach(sock, {
      onError: (err) => {
        clearTimeout(timer);
        if (!this._openedSettled) this._settleOpened(err);
      },
      onClose: () => {
        clearTimeout(timer);
        if (!this._openedSettled) {
          const err = new Error(`与 ${this.hostname}:${this.port} 的连接已关闭`);
          this._settleOpened(err);
        }
        this._settleClosed();
      },
    });
  }

  /** Upgrade a plain control connection to TLS (explicit FTPS, after a 234 reply to AUTH TLS). */
  startTls(tlsOptions = {}) {
    const raw = this.channel.detach();
    if (!raw) throw new Error("startTls(): socket is not connected");
    this.channel = new Channel();
    this._resetOpened();
    const extra = { ...tlsOptions };
    const expected = extra.expectedServerHostname;
    delete extra.expectedServerHostname;
    if (expected && !net.isIP(expected) && !extra.servername) extra.servername = expected;
    this.tlsOptions = { ...this.tlsOptions, ...extra };
    this._dialTls(raw);
    return this;
  }

  async close() {
    const sock = this.channel.socket;
    if (!sock || sock.destroyed) {
      this._settleClosed();
      return this.closed;
    }
    try {
      sock.destroy();
    } catch {
      /* ignore */
    }
    this._settleClosed();
    return this.closed;
  }
}

export function connect(address, options = {}) {
  const hostname = typeof address === "string" ? address : address?.hostname;
  const port = Number(typeof address === "string" ? options.port : address?.port);
  if (!hostname || !Number.isFinite(port)) {
    throw new TypeError("connect(address): hostname and port are required");
  }
  // `secureTransport: "starttls"` starts as plain TCP and is upgraded later via `socket.startTls()`.
  return new ShimSocket(hostname, port, options);
}

export default { connect };

/** Exposed for diagnostics/tests. */
export const _internals = { describeCertError, tlsSessions };

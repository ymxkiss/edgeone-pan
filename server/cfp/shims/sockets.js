/**
 * `cloudflare:sockets` shim for Node.js 22.
 *
 * cf-pan's FTP driver opens raw TCP/TLS sockets via Workers' `connect(address, options)`.
 * This module exposes the same surface on top of node:net / node:tls:
 *
 *   const socket = connect({ hostname, port }, { secureTransport: "on" | "off", allowHalfOpen })
 *   socket.readable  -> ReadableStream<Uint8Array>
 *   socket.writable  -> WritableStream<Uint8Array>
 *   socket.closed    -> Promise<void>
 *   socket.close()   -> Promise<void>
 */

import net from "node:net";
import tls from "node:tls";
import { Readable, Writable } from "node:stream";

export function connect(address, options = {}) {
  const hostname = typeof address === "string" ? address : address?.hostname;
  const port = Number(typeof address === "string" ? options.port : address?.port);
  if (!hostname || !Number.isFinite(port)) {
    throw new TypeError("connect(address): hostname and port are required");
  }

  const secure = options.secureTransport === "on";
  if (options.secureTransport === "starttls") {
    throw new Error("starttls is not supported by the Node sockets shim");
  }

  const socket = secure
    ? tls.connect({ host: hostname, port, servername: net.isIP(hostname) ? undefined : hostname })
    : net.connect({ host: hostname, port, allowHalfOpen: !!options.allowHalfOpen });

  socket.setNoDelay?.(true);

  let resolveClosed;
  const closed = new Promise((resolve) => (resolveClosed = resolve));
  socket.once("close", () => resolveClosed());
  socket.once("error", () => {
    try {
      socket.destroy();
    } catch {
      /* ignore */
    }
    resolveClosed();
  });

  const readable = Readable.toWeb(socket);
  const writable = Writable.toWeb(socket);

  return {
    readable,
    writable,
    closed,
    async close() {
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      await closed;
    },
  };
}

export default { connect };

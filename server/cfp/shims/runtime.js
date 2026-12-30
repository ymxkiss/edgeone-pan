/**
 * Runtime shims that let cf-pan's Workers-targeted driver plugins run on
 * EdgeOne Makers' Node.js 22 cloud function.
 *
 * cf-pan plugins rely on three non-standard Workers globals:
 *   - WebCrypto with MD5 support (crypto.subtle.digest("MD5", …))
 *   - crypto.DigestStream (streaming digest writable stream)
 *   - FixedLengthStream (known-length stream wrapper used for uploads)
 * plus Node's fetch() requires `duplex: "half"` for streaming request bodies,
 * which Workers does not. All three are polyfilled here before any plugin loads.
 */

import { createHash } from "node:crypto";

const nativeCrypto = globalThis.crypto;
const nativeSubtle = nativeCrypto.subtle;

const HASH_ALGOS = {
  MD5: "md5",
  "SHA-1": "sha1",
  "SHA-256": "sha256",
  "SHA-384": "sha384",
  "SHA-512": "sha512",
};

function nodeAlgo(algo) {
  const name = typeof algo === "string" ? algo : algo?.name;
  const mapped = HASH_ALGOS[String(name || "").toUpperCase()];
  if (!mapped) return null;
  return mapped;
}

function toBuffer(data) {
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(String(data), "utf8");
}

/* ---- crypto.subtle.digest: add MD5 (Node's WebCrypto only knows SHA-*) ---- */

const subtle = new Proxy(nativeSubtle, {
  get(target, prop) {
    if (prop === "digest") {
      return async (algo, data) => {
        const mapped = nodeAlgo(algo);
        if (mapped) {
          const out = createHash(mapped).update(toBuffer(data)).digest();
          return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
        }
        return target.digest(algo, data);
      };
    }
    const value = Reflect.get(target, prop, target);
    return typeof value === "function" ? value.bind(target) : value;
  },
});

/* ---- crypto.DigestStream (Workers extension) ---- */

class DigestStream extends WritableStream {
  #hash;
  constructor(algo) {
    const mapped = nodeAlgo(algo);
    if (!mapped) throw new TypeError(`Unsupported digest algorithm: ${algo}`);
    const hash = createHash(mapped);
    super({
      write(chunk) {
        hash.update(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
      },
    });
    this.#hash = hash;
  }
  get digest() {
    return Promise.resolve().then(() => {
      const out = this.#hash.digest();
      return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    });
  }
}

const patchedCrypto = {
  subtle,
  getRandomValues: (arr) => nativeCrypto.getRandomValues(arr),
  randomUUID: () => nativeCrypto.randomUUID(),
  DigestStream,
};

try {
  Object.defineProperty(globalThis, "crypto", {
    value: patchedCrypto,
    configurable: true,
    writable: true,
  });
} catch {
  // If the runtime exposes a non-configurable crypto, patch it in place.
  try {
    globalThis.crypto.DigestStream = DigestStream;
  } catch {
    /* ignore */
  }
}

/* ---- FixedLengthStream (Workers extension) ---- */

if (typeof globalThis.FixedLengthStream === "undefined") {
  globalThis.FixedLengthStream = class FixedLengthStream extends TransformStream {
    constructor(expectedLength) {
      super();
      this.expectedLength = expectedLength;
    }
  };
}

/* ---- fetch: Node needs duplex: "half" when the body is a ReadableStream ---- */

const nativeFetch = globalThis.fetch;

if (typeof nativeFetch === "function" && !nativeFetch.__eoPanDuplexPatched) {
  const patchedFetch = function fetch(input, init) {
    if (init && init.body && !init.duplex && typeof init.body === "object" && typeof init.body.getReader === "function") {
      init = { ...init, duplex: "half" };
    }
    return nativeFetch(input, init);
  };
  patchedFetch.__eoPanDuplexPatched = true;
  globalThis.fetch = patchedFetch;
}

export { DigestStream };

/**
 * Node.js port of cf-pan's `packages/sdk/src/crypto.ts` (AGPL-3.0-only, © cf-pan contributors).
 *
 * The original targets Cloudflare Workers and relies on Workers-only WebCrypto
 * extensions (MD5 support in `crypto.subtle.digest` and `crypto.DigestStream`).
 * On Node.js 22 both are backed by `node:crypto` here, keeping the exported API
 * identical so vendored plugins compile unchanged.
 */
import { createHash, createHmac } from "node:crypto";

export type HashAlgo = "MD5" | "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";
type Data = string | ArrayBuffer | ArrayBufferView;

const NODE_ALGO: Record<HashAlgo, string> = {
  MD5: "md5",
  "SHA-1": "sha1",
  "SHA-256": "sha256",
  "SHA-384": "sha384",
  "SHA-512": "sha512",
};

const enc = new TextEncoder();

function bytes(d: Data): Uint8Array {
  if (typeof d === "string") return enc.encode(d);
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
}

function algoName(algo: HashAlgo): string {
  const name = NODE_ALGO[algo];
  if (!name) throw new TypeError(`Unsupported hash algorithm: ${algo}`);
  return name;
}

export function toHex(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

export function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

export function toBase64(buf: ArrayBuffer | Uint8Array, url = false): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const r = Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("base64");
  return url ? r.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : r;
}

export function fromBase64(s: string): Uint8Array {
  const n = s.replace(/-/g, "+").replace(/_/g, "/");
  return new Uint8Array(Buffer.from(n, "base64"));
}

export async function digest(algo: HashAlgo, data: Data): Promise<Uint8Array> {
  const out = createHash(algoName(algo)).update(bytes(data)).digest();
  return new Uint8Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
}

export const md5Hex = async (d: Data) => toHex(await digest("MD5", d));
export const sha1Hex = async (d: Data) => toHex(await digest("SHA-1", d));
export const sha256Hex = async (d: Data) => toHex(await digest("SHA-256", d));

export async function hmac(algo: Exclude<HashAlgo, "MD5">, key: Data, data: Data): Promise<Uint8Array> {
  const out = createHmac(algoName(algo), bytes(key)).update(bytes(data)).digest();
  return new Uint8Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
}

export const hmacHex = async (algo: Exclude<HashAlgo, "MD5">, key: Data, data: Data) => toHex(await hmac(algo, key, data));

/** Hash a stream while passing it through. */
export function hashThrough(
  algo: HashAlgo,
  stream: ReadableStream<Uint8Array>,
): { stream: ReadableStream<Uint8Array>; digest: Promise<Uint8Array> } {
  const [a, b] = stream.tee();
  const hash = createHash(algoName(algo));
  const digestP = b
    .pipeTo(
      new WritableStream({
        write(chunk) {
          hash.update(chunk);
        },
      }),
    )
    .then(() => new Uint8Array(hash.digest()));
  return { stream: a, digest: digestP };
}

/** Hash a whole stream (consumes it) without buffering. */
export async function hashStream(algo: HashAlgo, stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const hash = createHash(algoName(algo));
  await stream.pipeTo(
    new WritableStream({
      write(chunk) {
        hash.update(chunk);
      },
    }),
  );
  return new Uint8Array(hash.digest());
}

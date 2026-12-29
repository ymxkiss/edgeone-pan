/** Minimal AWS Signature Version 4 signer (S3, path-style or virtual-hosted). */

import { hex, hmacSha256, sha256Hex } from "../lib/crypto.js";

/** RFC 3986 URI encoding as required by SigV4 (spaces are %20, not +). */
export function encodeRfc3986(str) {
  return encodeURIComponent(String(str)).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function safeDecode(seg) {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

export async function signV4({ method, url, region, service = "s3", accessKeyId, secretAccessKey, headers = {}, body }) {
  const u = new URL(url);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);

  let payloadHash;
  if (body === undefined || body === null) payloadHash = await sha256Hex("");
  else if (typeof body === "string") payloadHash = await sha256Hex(body);
  else if (body instanceof Uint8Array) payloadHash = await sha256Hex(body);
  else if (body instanceof ArrayBuffer) payloadHash = await sha256Hex(new Uint8Array(body));
  else payloadHash = await sha256Hex(await new Response(body).arrayBuffer());

  const all = { ...headers, host: u.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
  const lower = {};
  for (const [k, v] of Object.entries(all)) {
    if (v === undefined || v === null) continue;
    lower[k.toLowerCase()] = String(v).trim().replace(/\s+/g, " ");
  }
  const signedKeys = Object.keys(lower).sort();
  const canonicalHeaders = signedKeys.map((k) => `${k}:${lower[k]}\n`).join("");
  const signedHeaders = signedKeys.join(";");

  const canonicalUri = u.pathname
    .split("/")
    .map((seg) => encodeRfc3986(safeDecode(seg)))
    .join("/") || "/";

  const pairs = [...u.searchParams.entries()].map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)]);
  pairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1));
  const canonicalQuery = pairs.map(([k, v]) => `${k}=${v}`).join("&");

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonicalRequest)].join("\n");

  let k = await hmacSha256("AWS4" + secretAccessKey, dateStamp);
  k = await hmacSha256(k, region);
  k = await hmacSha256(k, service);
  k = await hmacSha256(k, "aws4_request");
  const signature = hex(await hmacSha256(k, stringToSign));

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return {
    headers: { ...headers, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate, Authorization: authorization },
    payloadHash,
    signature,
  };
}

/** Path helpers. All paths are absolute, "/"-separated, without trailing slash (except "/"). */

export function normalizePath(p) {
  if (p === undefined || p === null || p === "") return "/";
  let s = String(p).replace(/\\/g, "/");
  if (!s.startsWith("/")) s = "/" + s;
  const parts = [];
  for (const seg of s.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return "/" + parts.join("/");
}

export function joinPath(a, b) {
  return normalizePath(`${a || "/"}/${b || ""}`);
}

export function parentPath(p) {
  const n = normalizePath(p);
  if (n === "/") return "/";
  const i = n.lastIndexOf("/");
  return i <= 0 ? "/" : n.slice(0, i);
}

export function baseName(p) {
  const n = normalizePath(p);
  if (n === "/") return "";
  return n.slice(n.lastIndexOf("/") + 1);
}

/** Is `p` equal to `base` or inside it? */
export function isUnder(base, p) {
  const b = normalizePath(base);
  const n = normalizePath(p);
  if (b === "/") return true;
  return n === b || n.startsWith(b + "/");
}

/** Path of `p` relative to `base` (always starts with "/"). */
export function relativeTo(base, p) {
  const b = normalizePath(base);
  const n = normalizePath(p);
  if (b === "/") return n;
  if (n === b) return "/";
  if (n.startsWith(b + "/")) return n.slice(b.length) || "/";
  return n;
}

/** Encode every segment of a path for use in a URL. */
export function encodePath(p) {
  const n = normalizePath(p);
  return n
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/** Decode a raw (still percent-encoded) URL path into a normalized path. */
export function decodeRawPath(raw) {
  if (!raw) return "/";
  return normalizePath(
    "/" +
      String(raw)
        .split("/")
        .filter(Boolean)
        .map((seg) => {
          try {
            return decodeURIComponent(seg);
          } catch {
            return seg;
          }
        })
        .join("/"),
  );
}

/** Validate a single file / folder name. Returns an error message or null. */
export function validateName(name) {
  const s = String(name ?? "").trim();
  if (!s) return "名称不能为空";
  if (s === "." || s === "..") return "名称不合法";
  if (s.includes("/") || s.includes("\\")) return "名称不能包含斜杠";
  if (s.length > 255) return "名称过长";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(s)) return "名称包含非法字符";
  return null;
}

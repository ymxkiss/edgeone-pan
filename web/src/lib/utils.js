import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

/* ---------------------------------- paths --------------------------------- */

export function normalizePath(p) {
  if (!p) return "/";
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

export function encodePath(p) {
  return normalizePath(p)
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export function withQuery(url, key, value) {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}

export function absoluteUrl(url) {
  try {
    return new URL(url, window.location.origin).toString();
  } catch {
    return url;
  }
}

/* --------------------------------- format --------------------------------- */

export function formatBytes(n) {
  const num = Number(n) || 0;
  if (num < 1024) return `${num} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = num / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`;
}

export function formatDate(ms) {
  const n = Number(ms) || 0;
  if (!n) return "—";
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function extOf(name) {
  const s = String(name || "");
  const base = s.slice(s.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "avif", "bmp", "svg", "ico", "heic"]);
const VIDEO_EXT = new Set(["mp4", "m4v", "webm", "mkv", "mov", "avi", "ts", "flv"]);
const AUDIO_EXT = new Set(["mp3", "wav", "flac", "aac", "ogg", "m4a", "opus"]);
const TEXT_EXT = new Set([
  "txt", "md", "markdown", "log", "csv", "json", "xml", "yml", "yaml", "toml", "ini", "conf",
  "js", "mjs", "cjs", "jsx", "ts", "tsx", "css", "html", "htm", "py", "go", "rs", "java", "c", "h",
  "cpp", "sh", "bat", "ps1", "sql", "env", "gitignore", "dockerfile",
]);
const ARCHIVE_EXT = new Set(["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "iso"]);

export function fileKind(name, mime) {
  const ext = extOf(name);
  const m = String(mime || "").toLowerCase();
  if (m.startsWith("image/") || IMAGE_EXT.has(ext)) return "image";
  if (m.startsWith("video/") || VIDEO_EXT.has(ext)) return "video";
  if (m.startsWith("audio/") || AUDIO_EXT.has(ext)) return "audio";
  if (m.startsWith("application/pdf") || ext === "pdf") return "pdf";
  if (m.startsWith("text/") || TEXT_EXT.has(ext)) return "text";
  if (ARCHIVE_EXT.has(ext) || m.includes("zip") || m.includes("compressed")) return "archive";
  return "other";
}

export const PREVIEWABLE = new Set(["image", "video", "audio", "pdf", "text"]);

export function extLabel(name) {
  const ext = extOf(name);
  return ext ? ext.slice(0, 4).toUpperCase() : "FILE";
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

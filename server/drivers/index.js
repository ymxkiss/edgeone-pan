/** Storage driver registry. Mirrors cf-pan's plugin manifests so the UI can render config forms dynamically. */

import { ApiError } from "../lib/http.js";
import { createBlobDriver } from "./blob.js";
import { createWebdavDriver } from "./webdav.js";
import { createS3Driver } from "./s3.js";
import { createOpenlistDriver } from "./openlist.js";

export const DRIVERS = [
  {
    name: "blob",
    displayName: "EdgeOne Blob",
    description: "EdgeOne Makers 内置分布式对象存储，免配置即用，大文件支持浏览器直传",
    icon: "blob",
    version: "1.0.0",
    defaultDownloadMode: "proxy",
    capabilities: { mkdir: true, rename: true, move: true, copy: true, remove: true, upload: true, range: true, directUpload: true },
    config: [
      {
        key: "namespace",
        label: "命名空间",
        type: "string",
        default: "eo-pan",
        placeholder: "eo-pan",
        help: "Blob 命名空间名称，首次使用会自动创建；不同挂载可共用或分开命名空间",
      },
      {
        key: "prefix",
        label: "对象前缀",
        type: "string",
        default: "files",
        placeholder: "files",
        help: "文件在该命名空间内的 Key 前缀，可留空",
      },
    ],
    create: createBlobDriver,
  },
  {
    name: "webdav",
    displayName: "WebDAV",
    description: "挂载任意 WebDAV 服务：Nextcloud、AList、Infuse、其他 eo-pan 实例…",
    icon: "webdav",
    version: "1.0.0",
    defaultDownloadMode: "proxy",
    capabilities: { mkdir: true, rename: true, move: true, copy: true, remove: true, upload: true, range: true },
    config: [
      {
        key: "url",
        label: "服务地址",
        type: "url",
        required: true,
        placeholder: "https://example.com/dav/",
        help: "WebDAV 根地址，通常以 / 结尾；也可填另一个 eo-pan 的 https://host/dav/",
      },
      { key: "username", label: "用户名", type: "string", placeholder: "留空表示匿名访问" },
      { key: "password", label: "密码", type: "password", secret: true },
      { key: "basePath", label: "远程根目录", type: "string", default: "/", placeholder: "/", help: "只挂载远程服务的某个目录" },
    ],
    create: createWebdavDriver,
  },
  {
    name: "s3",
    displayName: "S3 兼容存储",
    description: "AWS S3、MinIO、Cloudflare R2、阿里云 OSS、腾讯云 COS、Backblaze B2 等",
    icon: "s3",
    version: "1.0.0",
    defaultDownloadMode: "proxy",
    capabilities: { mkdir: true, rename: true, move: true, copy: true, remove: true, upload: true, range: true },
    config: [
      {
        key: "endpoint",
        label: "Endpoint",
        type: "url",
        required: true,
        placeholder: "https://s3.us-east-1.amazonaws.com",
        help: "S3 API 地址，例如 https://<account>.r2.cloudflarestorage.com 或 http://minio:9000",
      },
      { key: "region", label: "Region", type: "string", default: "us-east-1", placeholder: "us-east-1" },
      { key: "bucket", label: "Bucket", type: "string", required: true, placeholder: "my-bucket" },
      { key: "accessKeyId", label: "Access Key ID", type: "string", required: true },
      { key: "secretAccessKey", label: "Secret Access Key", type: "password", required: true, secret: true },
      { key: "prefix", label: "对象前缀", type: "string", placeholder: "files", help: "可留空，表示 Bucket 根目录" },
      {
        key: "forcePathStyle",
        label: "Path-style 寻址",
        type: "boolean",
        default: true,
        help: "MinIO、R2 等通常需要开启；AWS S3 可关闭改用虚拟主机风格",
      },
    ],
    create: createS3Driver,
  },
  {
    name: "openlist",
    displayName: "OpenList / AList",
    description: "经 OpenList 接入 115、阿里云盘、夸克、百度网盘、迅雷等 40+ 网盘",
    icon: "openlist",
    version: "1.0.0",
    defaultDownloadMode: "redirect",
    capabilities: { mkdir: true, rename: true, move: true, copy: true, remove: true, upload: true, range: true },
    config: [
      { key: "url", label: "服务地址", type: "url", required: true, placeholder: "https://openlist.example.com" },
      { key: "username", label: "用户名", type: "string" },
      { key: "password", label: "密码", type: "password", secret: true },
      { key: "token", label: "API Token", type: "password", secret: true, help: "可选；填写后优先使用 Token，不再账号密码登录" },
      { key: "basePath", label: "远程根目录", type: "string", default: "/", placeholder: "/" },
    ],
    create: createOpenlistDriver,
  },
];

const BY_NAME = new Map(DRIVERS.map((d) => [d.name, d]));

export function getManifest(name) {
  return BY_NAME.get(name) || null;
}

export function createDriver(mount, env) {
  const manifest = getManifest(mount?.driver);
  if (!manifest) throw new ApiError("BAD_DRIVER", `未知的存储驱动: ${mount?.driver}`, 400);
  return manifest.create({ config: mount.config || {}, mountId: mount.id, env });
}

/** Driver manifests without the factory (safe to send to the frontend). */
export function publicManifests() {
  return DRIVERS.map(({ create, ...rest }) => rest);
}

export function driverCapabilities(name) {
  return { ...(getManifest(name)?.capabilities || {}) };
}

export function defaultConfigFor(name) {
  const manifest = getManifest(name);
  const config = {};
  for (const field of manifest?.config || []) {
    if (field.default !== undefined) config[field.key] = field.default;
  }
  return config;
}

export function secretKeysOf(name) {
  return (getManifest(name)?.config || []).filter((f) => f.secret).map((f) => f.key);
}

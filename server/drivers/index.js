/** Storage driver registry. Mirrors cf-pan's plugin manifests so the UI can render config forms dynamically. */

import { ApiError } from "../lib/http.js";
import { createBlobDriver } from "./blob.js";
import { createWebdavDriver } from "./webdav.js";
import { createS3Driver } from "./s3.js";
import { createOpenlistDriver } from "./openlist.js";
import { createGithubDriver } from "./github.js";
import { createGithubReleasesDriver } from "./github-releases.js";
import { createAutoindexDriver } from "./autoindex.js";
import { KOOFR_DRIVER, PRESET_DRIVERS } from "./catalog.js";

const NATIVE_DRIVERS = [
  {
    name: "blob",
    displayName: "EdgeOne Blob",
    badge: "EdgeOne Blob",
    group: "内置驱动",
    mode: "native",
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
    badge: "WebDav",
    group: "内置驱动",
    mode: "native",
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
    badge: "S3",
    group: "内置驱动",
    mode: "native",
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
    displayName: "OpenList / AList v3",
    badge: "OpenList, AList V3",
    group: "内置驱动",
    mode: "native",
    description: "挂载远程 OpenList / AList v3 服务的目录，可桥接本地磁盘、SFTP、SMB 及所有 OpenList 支持的网盘",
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
  {
    name: "github",
    displayName: "GitHub Repository",
    badge: "GitHub API",
    group: "内置驱动",
    mode: "native",
    description: "把 GitHub 仓库的某个分支当作网盘：上传 / 删除会产生提交，不支持空文件夹",
    icon: "github",
    version: "1.0.0",
    defaultDownloadMode: "redirect",
    capabilities: { mkdir: false, rename: true, move: true, copy: true, remove: true, upload: true, range: true },
    config: [
      { key: "repo", label: "仓库", type: "string", required: true, placeholder: "owner/repo" },
      { key: "ref", label: "分支 / 标签 / Commit", type: "string", placeholder: "留空使用默认分支" },
      { key: "path", label: "仓库内目录", type: "string", default: "/", placeholder: "/", help: "只挂载仓库中的某个目录，默认 /" },
      { key: "token", label: "Personal Access Token", type: "password", secret: true, help: "公开仓库只读可留空；上传、删除或私有仓库需填写有 repo 权限的 Token" },
    ],
    create: createGithubDriver,
  },
  {
    name: "github-releases",
    displayName: "GitHub Releases",
    badge: "GitHub Releases",
    group: "内置驱动",
    mode: "native",
    description: "只读挂载 GitHub 仓库的 Release：每个发布（tag）是一个文件夹，附件即文件",
    icon: "github-releases",
    version: "1.0.0",
    defaultDownloadMode: "redirect",
    capabilities: { mkdir: false, rename: false, move: false, copy: false, remove: false, upload: false, range: true },
    config: [
      { key: "repo", label: "仓库", type: "string", required: true, placeholder: "owner/repo" },
      { key: "token", label: "Personal Access Token", type: "password", secret: true, help: "可选；私有仓库或避免匿名限流时填写" },
      { key: "includePrerelease", label: "包含预发布版本", type: "boolean", default: false },
    ],
    create: createGithubReleasesDriver,
  },
  {
    name: "autoindex",
    displayName: "AutoIndex",
    badge: "AutoIndex",
    group: "内置驱动",
    mode: "native",
    description: "只读挂载 nginx / Apache 风格的目录索引页面（如镜像站、下载站目录）",
    icon: "autoindex",
    version: "1.0.0",
    defaultDownloadMode: "redirect",
    capabilities: { mkdir: false, rename: false, move: false, copy: false, remove: false, upload: false, range: true },
    config: [
      { key: "url", label: "目录地址", type: "url", required: true, placeholder: "https://mirrors.example.com/files/", help: "目录索引页地址，通常以 / 结尾" },
      { key: "username", label: "Basic 用户名", type: "string", placeholder: "留空表示匿名访问" },
      { key: "password", label: "Basic 密码", type: "password", secret: true },
    ],
    create: createAutoindexDriver,
  },
];

/** Native drivers + Koofr (WebDAV) + OpenList bridge presets = 83 storage types, like cf-pan. */
export const DRIVERS = [...NATIVE_DRIVERS, KOOFR_DRIVER, ...PRESET_DRIVERS];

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

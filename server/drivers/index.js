/**
 * Storage driver registry.
 *
 * eo-pan ships one first-party driver — `blob` (EdgeOne Blob, the default storage) —
 * plus cf-pan's 83 native driver plugins vendored under `server/cfp/` (115, 123,
 * Aliyun Drive, Quark, Baidu, OneDrive, Google Drive, Dropbox, MEGA, S3, WebDAV,
 * FTP, Proton Drive, …). Each plugin's manifest drives the admin UI config form.
 */

import { ApiError } from "../lib/http.js";
import { createBlobDriver } from "./blob.js";
import { cfpManifests, createCfpDriver, dropCfpInstance } from "../cfp/host.js";

const BLOB_DRIVER = {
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
};

/** EdgeOne Blob + 83 cf-pan native drivers = 84 storage types. */
export const DRIVERS = [BLOB_DRIVER, ...cfpManifests()];

const BY_NAME = new Map(DRIVERS.map((d) => [d.name, d]));

export function getManifest(name) {
  return BY_NAME.get(name) || null;
}

export function createDriver(mount, env) {
  const manifest = getManifest(mount?.driver);
  if (!manifest) throw new ApiError("BAD_DRIVER", `未知的存储驱动: ${mount?.driver}`, 400);
  if (manifest.name === "blob") {
    return createBlobDriver({ config: mount.config || {}, mountId: mount.id, env });
  }
  return createCfpDriver(mount, env);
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

export { dropCfpInstance };

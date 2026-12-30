/**
 * Storage driver catalog — mirrors cf-pan's 83 built-in drivers.
 *
 * Two implementation styles:
 *  - native drivers (blob / webdav / s3 / openlist / github / github-releases / autoindex / koofr)
 *    talk to the storage directly from the EdgeOne cloud function.
 *  - OpenList presets (115, 123, 阿里云盘, 夸克, 百度网盘, OneDrive, ...) reuse the remote
 *    OpenList / AList server: the user adds the storage there once, then mounts it here
 *    with that OpenList driver name. This is the same bridge cf-pan documents for
 *    storages that cannot run inside a Worker.
 */

import { createOpenlistDriver } from "./openlist.js";
import { createWebdavDriver } from "./webdav.js";

function openlistConfig(displayName, badge) {
  return [
    {
      key: "url",
      label: "OpenList 服务地址",
      type: "url",
      required: true,
      placeholder: "https://openlist.example.com",
      help: `OpenList / AList 服务地址；请先在 OpenList 中添加「${displayName}」存储（驱动名 ${badge}）`,
    },
    {
      key: "token",
      label: "API Token",
      type: "password",
      secret: true,
      help: "可选；填写后优先使用 Token，不再用账号密码登录 OpenList",
    },
    { key: "username", label: "OpenList 用户名", type: "string", placeholder: "留空表示仅用 Token" },
    { key: "password", label: "OpenList 密码", type: "password", secret: true },
    {
      key: "basePath",
      label: "远程根目录",
      type: "string",
      default: "/",
      placeholder: "/",
      help: "OpenList 中该存储的挂载路径，例如 /115；默认 / 表示 OpenList 根目录",
    },
  ];
}

/** [name, displayName, OpenList driver badge, default download mode, readOnly] */
const PRESETS = [
  ["115", "115网盘", "115 Cloud", "proxy", false],
  ["115-open", "115开放平台", "115 Open", "proxy", false],
  ["115-share", "115分享", "115 Share", "proxy", true],
  ["123", "123云盘", "123Pan", "proxy", false],
  ["123-link", "123云盘直链", "123PanLink", "redirect", true],
  ["123-open", "123云盘开放平台", "123 Open", "redirect", false],
  ["123-share", "123云盘分享", "123PanShare", "proxy", true],
  ["139", "中国移动云盘", "139Yun", "redirect", false],
  ["189", "天翼云盘", "189Cloud", "redirect", false],
  ["189-tv", "天翼云盘 TV", "189CloudTV", "proxy", false],
  ["189pc", "天翼云盘客户端", "189CloudPC", "redirect", false],
  ["alias", "Alias", "Alias", "proxy", false],
  ["alidoc", "钉钉文档", "AliDoc", "proxy", false],
  ["aliyundrive", "阿里云盘", "Aliyundrive", "proxy", false],
  ["aliyundrive-open", "阿里云盘 Open", "AliyundriveOpen", "redirect", false],
  ["aliyundrive-share", "阿里云盘分享", "AliyundriveShare", "proxy", true],
  ["azure-blob", "Azure Blob Storage", "Azure Blob Storage", "redirect", false],
  ["baidu-netdisk", "百度网盘", "BaiduNetdisk", "proxy", false],
  ["baidu-photo", "一刻相册", "BaiduPhoto", "proxy", false],
  ["bunny-storage", "Bunny Storage", "Bunny Storage", "redirect", false],
  ["chaoxing", "超星小组盘", "ChaoXingGroupDrive", "proxy", false],
  ["chunk", "Chunk", "Chunk", "proxy", false],
  ["cloudflare-imgbed", "CloudFlare ImgBed", "cloudflare_imgbed", "redirect", false],
  ["cloudreve", "Cloudreve", "Cloudreve", "proxy", false],
  ["cloudreve-v4", "Cloudreve V4", "Cloudreve V4", "proxy", false],
  ["cnb-releases", "CNB Releases", "CNB Releases", "redirect", false],
  ["crypt", "Crypt", "Crypt", "proxy", false],
  ["ctfile", "城通网盘", "CtFile", "proxy", false],
  ["degoo", "Degoo", "Degoo", "redirect", false],
  ["doubao", "豆包", "Doubao", "proxy", false],
  ["doubao-new", "豆包 (新版)", "DoubaoNew", "proxy", false],
  ["doubao-share", "豆包分享", "DoubaoShare", "proxy", true],
  ["dropbox", "Dropbox", "Dropbox", "redirect", false],
  ["emby", "Emby", "Emby", "proxy", true],
  ["febbox", "FebBox", "FebBox", "redirect", false],
  ["ftp", "FTP", "FTP", "proxy", false],
  ["google-drive", "Google Drive", "GoogleDrive", "proxy", false],
  ["google-photo", "Google Photos", "GooglePhoto", "proxy", true],
  ["guangyapan", "光鸭云盘", "GuangYaPan", "redirect", false],
  ["halalcloud-open", "HalalCloud Open", "HalalCloudOpen", "redirect", false],
  ["ilanzou", "蓝奏云优享版 / 飞机盘", "ILanZou, FeijiPan", "redirect", false],
  ["ipfs-api", "IPFS API", "IPFS API", "redirect", false],
  ["kodbox", "KodBox", "KodBox", "proxy", false],
  ["lanzou", "蓝奏云", "Lanzou", "proxy", false],
  ["lenovonas-share", "联想个人云分享", "LenovoNasShare", "proxy", true],
  ["mediafire", "MediaFire", "MediaFire", "proxy", false],
  ["mediatrack", "MediaTrack", "MediaTrack", "redirect", false],
  ["mega", "MEGA", "Mega_nz", "proxy", false],
  ["misskey", "Misskey", "Misskey", "redirect", false],
  ["mopan", "魔盘", "MoPan", "redirect", false],
  ["netease-music", "网易云音乐", "NeteaseMusic", "redirect", false],
  ["onedrive", "OneDrive / SharePoint", "OneDrive", "redirect", false],
  ["onedrive-app", "OneDrive App", "OnedriveAPP", "redirect", false],
  ["onedrive-sharelink", "OneDrive Sharelink", "Onedrive Sharelink", "redirect", false],
  ["openlist-share", "OpenList Share", "OpenListShare", "redirect", true],
  ["pikpak", "PikPak", "PikPak", "redirect", false],
  ["pikpak-share", "PikPak 分享", "PikPakShare", "redirect", true],
  ["proton-drive", "Proton Drive", "ProtonDrive", "proxy", true],
  ["quark-open", "夸克网盘 Open", "QuarkOpen", "proxy", false],
  ["quark-uc", "夸克网盘 / UC网盘", "Quark, UC", "redirect", false],
  ["quark-uc-tv", "夸克网盘 TV / UC网盘 TV", "QuarkTV, UCTV", "redirect", true],
  ["seafile", "Seafile", "Seafile", "redirect", false],
  ["strm", "Strm", "Strm", "proxy", true],
  ["teambition", "Teambition", "Teambition", "redirect", false],
  ["teldrive", "Teldrive", "Teldrive", "redirect", false],
  ["terabox", "TeraBox", "Terabox", "proxy", false],
  ["thunder", "迅雷云盘", "Thunder, ThunderExpert", "proxy", false],
  ["thunder-browser", "迅雷浏览器", "ThunderBrowser, ThunderBrowserExpert", "proxy", false],
  ["thunderx", "ThunderX", "ThunderX, ThunderXExpert", "proxy", false],
  ["url-tree", "URL Tree", "UrlTree", "redirect", true],
  ["uss", "又拍云 USS", "USS", "redirect", false],
  ["weiyun", "腾讯微云", "WeiYun", "proxy", false],
  ["wopan", "联通云盘", "WoPan", "redirect", false],
  ["wps", "WPS 云盘", "WPS", "proxy", false],
  ["yandex-disk", "Yandex Disk", "YandexDisk", "redirect", false],
];

export const PRESET_DRIVERS = PRESETS.map(([name, displayName, badge, downloadMode, readOnly]) => ({
  name,
  displayName,
  badge,
  group: "内置驱动",
  mode: "openlist",
  description: `${displayName} · 经 OpenList 的 ${badge} 驱动接入${readOnly ? "（只读）" : ""}；需先部署 OpenList 并在其中添加该存储`,
  icon: "openlist",
  version: "1.0.0",
  defaultDownloadMode: downloadMode,
  readOnly,
  capabilities: {
    mkdir: !readOnly,
    rename: !readOnly,
    move: !readOnly,
    copy: !readOnly,
    remove: !readOnly,
    upload: !readOnly,
    range: true,
  },
  config: openlistConfig(displayName, badge),
  create: (opts) => createOpenlistDriver({ ...opts, label: displayName }),
}));

/** Koofr has no OpenList driver, but ships a WebDAV endpoint — mount it natively. */
export const KOOFR_DRIVER = {
  name: "koofr",
  displayName: "Koofr",
  badge: "WebDav",
  group: "内置驱动",
  mode: "webdav",
  description: "Koofr 网盘 · 通过 Koofr 的 WebDAV 接口原生接入（使用账号邮箱与应用密码）",
  icon: "webdav",
  version: "1.0.0",
  defaultDownloadMode: "proxy",
  capabilities: { mkdir: true, rename: true, move: true, copy: true, remove: true, upload: true, range: true },
  config: [
    {
      key: "url",
      label: "WebDAV 地址",
      type: "url",
      default: "https://app.koofr.net/dav/Koofr",
      required: true,
      help: "Koofr 的 WebDAV 地址，通常为 https://app.koofr.net/dav/Koofr",
    },
    { key: "username", label: "Koofr 账号邮箱", type: "string", required: true, placeholder: "you@example.com" },
    {
      key: "password",
      label: "应用密码",
      type: "password",
      secret: true,
      required: true,
      help: "在 Koofr 设置中生成的应用密码（App Password），不是登录密码",
    },
    { key: "basePath", label: "远程根目录", type: "string", default: "/", placeholder: "/" },
  ],
  create: createWebdavDriver,
};

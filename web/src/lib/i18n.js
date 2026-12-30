import { useSyncExternalStore } from "react";

/**
 * Tiny i18n layer: UI strings are written in Simplified Chinese as keys and
 * translated to English through the dictionary below. Components call
 * `useLocale()` (directly or via the app-level re-mount) to subscribe.
 */

const STORAGE_KEY = "eo-pan-locale";

function detect() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "zh" || saved === "en") return saved;
  } catch {
    /* ignore */
  }
  const lang = typeof navigator !== "undefined" ? navigator.language || "" : "";
  return lang.toLowerCase().startsWith("zh") ? "zh" : "en";
}

let locale = detect();
const listeners = new Set();

function emit() {
  for (const fn of listeners) fn();
}

export function setLocale(next) {
  locale = next === "en" ? "en" : "zh";
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    /* ignore */
  }
  emit();
}

export function toggleLocale() {
  setLocale(locale === "zh" ? "en" : "zh");
}

export function getLocale() {
  return locale;
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useLocale() {
  return useSyncExternalStore(subscribe, () => locale, () => "zh");
}

export function t(key, vars) {
  let s = locale === "en" ? EN[key] ?? key : key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  }
  return s;
}

const EN = {
  /* ---------- common ---------- */
  "登录": "Sign in",
  "退出登录": "Sign out",
  "登录中": "Signing in…",
  "用户名": "Username",
  "密码": "Password",
  "确认密码": "Confirm password",
  "保存": "Save",
  "保存中": "Saving…",
  "取消": "Cancel",
  "确定": "Confirm",
  "删除": "Delete",
  "删除中": "Deleting…",
  "编辑": "Edit",
  "关闭": "Close",
  "刷新": "Refresh",
  "复制": "Copy",
  "已复制": "Copied",
  "返回": "Back",
  "上一步": "Back",
  "操作失败": "Operation failed",
  "管理员": "Administrator",
  "用户": "User",
  "访客": "Guest",
  "用户名或密码错误": "Invalid username or password",
  "两次输入的密码不一致": "Passwords do not match",
  "密码至少 6 位": "Password must be at least 6 characters",
  "加载中": "Loading…",
  "复制 WebDAV 地址": "Copy WebDAV URL",
  "WebDAV 地址已复制，用户名和密码与网页登录相同": "WebDAV URL copied. Use the same credentials as the web login.",
  "修改密码": "Change password",
  "原密码": "Current password",
  "新密码": "New password",
  "原密码不正确": "Current password is incorrect",
  "密码修改成功": "Password updated",
  "打开菜单": "Open menu",
  "打开侧边栏": "Open sidebar",
  "切换语言": "Switch language",
  "切换主题": "Toggle theme",
  "语言": "Language",
  "主题": "Theme",

  /* ---------- auth ---------- */
  "初始化": "Set up",
  "创建管理员": "Create administrator",
  "首次使用，请创建管理员账号": "Welcome! Create the administrator account to get started.",
  "登录 {site}": "Sign in to {site}",
  "使用你的账号登录网盘": "Sign in with your account to access your files",
  "以访客身份浏览": "Browse as guest",
  "初始化 {site}": "Set up {site}",
  "创建中": "Creating…",
  "管理员创建成功": "Administrator created",
  "登录成功": "Signed in",

  /* ---------- layout / nav ---------- */
  "网盘": "Drive",
  "管理": "Admin",
  "文件": "Files",
  "存储挂载": "Storage mounts",
  "用户管理": "Users",
  "站点设置": "Site settings",

  /* ---------- files ---------- */
  "上传": "Upload",
  "上传中": "Uploading",
  "新建文件夹": "New folder",
  "文件夹名称": "Folder name",
  "文件夹名称或路径": "Folder name or path",
  "创建": "Create",
  "创建文件夹": "Create folder",
  "重命名": "Rename",
  "新名称": "New name",
  "移动到": "Move to",
  "复制到": "Copy to",
  "移动到此处": "Move here",
  "复制到此处": "Copy here",
  "将永久删除「{name}」，此操作无法撤销。": "“{name}” will be permanently deleted. This cannot be undone.",
  "将永久删除选中的 {count} 项，此操作无法撤销。": "The {count} selected items will be permanently deleted. This cannot be undone.",
  "确认删除？": "Delete?",
  "已选择 {count} 项": "{count} selected",
  "取消选择": "Clear selection",
  "列表视图": "List view",
  "网格视图": "Grid view",
  "名称": "Name",
  "大小": "Size",
  "修改时间": "Modified",
  "此文件夹为空": "This folder is empty",
  "此文件夹为空，拖拽文件到这里上传": "This folder is empty. Drag files here to upload.",
  "松开以上传到当前文件夹": "Drop to upload into this folder",
  "返回上一级": "Go up",
  "打开": "Open",
  "下载": "Download",
  "复制直链": "Copy direct link",
  "链接已复制": "Link copied",
  "移动": "Move",
  "移动到…": "Move to…",
  "复制到…": "Copy to…",
  "复制到目标文件夹": "Copy to destination",
  "选择目标文件夹": "Choose destination folder",
  "没有可选的子文件夹": "No subfolders",
  "空文件夹": "Empty folder",
  "上传完成": "Upload complete",
  "上传失败": "Upload failed",
  "上传队列": "Uploads",
  "清除已完成": "Clear finished",
  "当前文件夹没有子目录": "This folder has no subfolders",
  "文件夹": "Folder",
  "图片": "Image",
  "视频": "Video",
  "音频": "Audio",
  "文档": "Document",
  "压缩包": "Archive",
  "文件预览": "Preview",
  "无法预览此文件": "Preview is not available for this file",
  "文本内容加载中": "Loading text…",
  "文本内容过长，仅显示前 200 KB": "Text is too long; showing the first 200 KB only",
  "预览加载失败": "Failed to load preview",
  "挂载点": "Mount point",
  "当前存储": "Current storage",
  "只读访客": "Read-only guest",
  "拖拽文件到此处上传": "Drag files here to upload",
  "上传文件": "Upload files",
  "链接已过期或文件不存在": "The link has expired or the file does not exist",
  "没有权限": "Permission denied",

  /* ---------- mounts ---------- */
  "添加挂载": "Add mount",
  "添加存储挂载": "Add storage mount",
  "编辑存储挂载": "Edit storage mount",
  "选择存储驱动": "Choose a storage driver",
  "存储驱动": "Storage driver",
  "选择存储类型（共 {count} 种）": "Select storage type ({count} types)",
  "搜索：名称 / OpenList 驱动名…": "Search: name / OpenList driver…",
  "内置驱动": "Built-in drivers",
  "未找到匹配的存储类型": "No matching storage type",
  "选择存储类型并填写挂载位置": "Choose a storage type and where to mount it",
  "更换驱动": "Change driver",
  "挂载路径": "Mount path",
  "挂载路径（如 / 或 /backup）": "Mount path (e.g. / or /backup)",
  "下载方式": "Download mode",
  "跟随驱动默认": "Driver default",
  "302 重定向到源站": "302 redirect to origin",
  "由函数代理中转": "Proxy through function",
  "备注": "Remark",
  "备注可选": "Optional",
  "启用此挂载": "Enable this mount",
  "禁用": "Disabled",
  "已启用": "Enabled",
  "驱动": "Driver",
  "操作": "Actions",
  "测试连接": "Test connection",
  "测试中": "Testing…",
  "连接成功": "Connection successful",
  "连接失败": "Connection failed",
  "删除挂载": "Delete mount",
  "删除后不会删除远端文件，仅移除挂载配置。": "Deleting a mount only removes the configuration; remote files are untouched.",
  "保存挂载": "Save mount",
  "挂载已保存": "Mount saved",
  "挂载已删除": "Mount deleted",
  "必填": "Required",
  "保存并测试": "Save & test",
  "还没有配置任何存储挂载，点击右上角「添加挂载」开始。": "No storage mounts yet. Click “Add mount” to get started.",
  "提示：挂载点可以嵌套，例如在 / 下再挂载 /backup、/team。同一目录树的多个挂载会合并显示。":
    "Tip: mount points can be nested, e.g. /backup and /team under /. All mounts are merged into one tree.",
  "请填写「{label}」": "Please fill in “{label}”",
  "默认存储": "Default storage",
  "挂载路径已存在": "Mount path already exists",
  "对象前缀不能以 _meta 开头": "Object prefix cannot start with _meta",
  "命名空间只能包含字母、数字、下划线、短横线，且不超过 64 个字符":
    "Namespace may only contain letters, digits, underscores and hyphens (max 64 chars)",

  /* ---------- users ---------- */
  "新建用户": "New user",
  "编辑用户": "Edit user",
  "角色": "Role",
  "根目录": "Root path",
  "根目录（用户只能访问该目录）": "Root path (the user is jailed to this folder)",
  "权限": "Permissions",
  "允许写入": "Allow write",
  "允许删除": "Allow delete",
  "禁用账号": "Disable account",
  "创建用户": "Create user",
  "保存修改": "Save changes",
  "用户已创建": "User created",
  "用户已更新": "User updated",
  "用户已删除": "User deleted",
  "确认删除用户": "Delete user",
  "确定删除用户「{name}」吗？该用户将无法再登录。": "Delete user “{name}”? They will no longer be able to sign in.",
  "暂无用户": "No users",
  "密码（编辑时留空表示不修改）": "Password (leave blank to keep unchanged)",
  "每个用户只能访问自己的根目录，可单独控制读、写、删除权限。":
    "Each user is jailed to their own root path, with independent read, write and delete permissions.",
  "至少需要保留一名管理员": "At least one administrator is required",
  "不能删除当前登录的账号": "You cannot delete the account you are signed in with",

  /* ---------- settings ---------- */
  "站点名称": "Site title",
  "站点名称不能为空": "Site title cannot be empty",
  "访客模式": "Guest mode",
  "允许未登录用户只读浏览指定目录": "Allow anonymous visitors to browse a folder read-only",
  "访客根目录": "Guest root path",
  "WebDAV": "WebDAV",
  "启用WebDAV": "Enable WebDAV",
  "开启后可通过 /dav/ 使用 Finder、Windows 资源管理器、rclone、Infuse 等挂载":
    "When enabled, mount via /dav/ using Finder, Windows Explorer, rclone, Infuse, etc.",
  "WebDAV 下载走 302 重定向": "Redirect WebDAV downloads with 302",
  "关闭时所有下载都经函数代理，更安全但消耗函数流量": "When off, downloads are proxied through the function (safer, uses function traffic)",
  "WebDAV 地址": "WebDAV URL",
  "用户名和密码与网页登录相同": "Use the same username and password as the web login",
  "下载链接": "Download links",
  "签名链接有效期（秒，0 表示永久）": "Signed link lifetime (seconds, 0 = never expires)",
  "站点设置已保存": "Settings saved",
  "设置会立即生效，无需重新部署。": "Changes take effect immediately without redeploying.",
  "链接有效期": "Link lifetime",
  "已保存": "Saved",
  "名称不能为空": "Name cannot be empty",
  "名称不能包含斜杠": "Name cannot contain slashes",
  "当前文件夹": "Current folder",
  "网络错误，上传失败": "Network error, upload failed",
  "上传已取消": "Upload cancelled",
  "请选择存储驱动": "Please choose a storage driver",
  "挂载路径不能为空": "Mount path cannot be empty",
  "基本信息": "Basic info",
  "驱动配置": "Driver configuration",
  "状态": "Status",
  "当前账号": "You",
  "全部权限": "Full access",
  "只读": "Read",
  "写入": "Write",
  "访客只能访问该目录及其子目录": "Guests can only access this folder and its subfolders",
};

# eo-pan

运行在 **腾讯云 EdgeOne Makers**（原 EdgeOne Pages）上的开源网盘，界面与交互对齐 [cf-pan](https://github.com/ymxkiss/cf-pan)：默认使用 **EdgeOne Blob** 作为存储，内置**用户登录鉴权**、**WebDAV 服务端**，并支持像 cf-pan 一样把多种存储挂载到同一棵目录树。

- 后端：Hono 运行在 EdgeOne 云函数 `cloud-functions/[[default]].js`（catch-all 路由，单文件产物）
- 元数据：全部存放在 EdgeOne Blob 命名空间中的 JSON 文档（设置、用户、挂载、密钥、文件索引），无需额外数据库
- 前端：React 19 + Vite 6 + React Router 7 + Tailwind CSS v4，shadcn 风格组件，中文 / English，浅色 / 深色，移动端适配

![文件列表](docs/images/04-files-list.png)

## 功能特性

| 模块 | 说明 |
| --- | --- |
| 默认 Blob 存储 | 首次初始化自动创建 `/` 挂载（命名空间 `eo-pan`，前缀 `files`），免配置即用；支持预签名 URL 浏览器直传 |
| 多存储挂载 | 内置 `blob`、`webdav`、`s3`、`openlist` 四种驱动，挂载点可嵌套（如 `/backup`、`/team`），同一目录树合并展示 |
| 文件管理 | 列表 / 网格视图、排序、面包屑、新建文件夹、重命名、复制、移动、删除、批量选择、拖拽上传、上传队列进度 |
| 在线预览 | 图片、视频、音频、PDF、文本 / 代码（文本预览截断 200 KB） |
| 下载 | HMAC-SHA256 签名链接 `/d/<path>`，支持 `Range`、`dl=1` 附件下载，签名有效期可配置 |
| 用户与权限 | 首个用户为管理员；可创建普通用户，按 `basePath` 隔离目录（越权访问返回 404），写 / 删权限独立开关，可禁用、重置密码 |
| 登录鉴权 | PBKDF2-SHA256（100000 次）密码哈希、HS256 JWT（7 天）、`tokenVersion` 让旧会话立即失效 |
| 访客模式 | 可选开启，访客只读访问指定根目录及其子目录，不可写入 / 删除 |
| WebDAV 服务端 | `/dav/`，HTTP Basic 认证（与网页账号密码一致），支持 Finder、Windows 资源管理器、rclone、Infuse、RaiDrive 等客户端 |
| 站点设置 | 站点标题、访客模式与访客根目录、WebDAV 开关与 302 重定向、签名链接有效期 |
| 界面 | 中文 / English 切换、浅色 / 深色主题、移动端抽屉侧栏 |

### 截图

| 网格视图 | 在线预览 |
| --- | --- |
| ![网格视图](docs/images/05-files-grid.png) | ![预览](docs/images/06-preview-text.png) |

| 存储挂载 | 添加挂载（驱动选择） |
| --- | --- |
| ![存储挂载](docs/images/11-mounts-with-webdav.png) | ![挂载点](docs/images/12-files-with-mount.png) |

| 用户管理 | 站点设置 |
| --- | --- |
| ![用户管理](docs/images/14-users.png) | ![站点设置](docs/images/15-settings.png) |

| 深色模式 | 移动端 | English |
| --- | --- | --- |
| ![深色模式](docs/images/16-files-dark.png) | ![移动端](docs/images/17-files-mobile.png) | ![English](docs/images/19-english.png) |

## 部署到 EdgeOne Makers

### 方式一：Git 仓库导入（推荐）

1. 将本项目推送到 GitHub / GitLab / Gitee 等 Git 仓库。
2. 登录 [EdgeOne 控制台](https://console.cloud.tencent.com/edgeone)，进入 **Makers（Pages）→ 创建项目 → 导入 Git 仓库**，选择该仓库。
3. 构建配置（仓库根目录的 `edgeone.json` 已声明，平台会自动读取；如控制台需手填，按下表填写）：

   | 配置项 | 值 |
   | --- | --- |
   | 安装命令 `installCommand` | `npm install` |
   | 构建命令 `buildCommand` | `npm run build` |
   | 输出目录 `outputDirectory` | `./dist` |
   | Node 版本 `nodeVersion` | `22.11.0` |
   | 云函数最大执行时长 `cloudFunctions.nodejs.maxDuration` | `60` |

4. 点击部署。构建过程会：
   - `vite build` 生成静态前端到 `dist/`；
   - `node scripts/bundle-server.mjs` 用 esbuild 把 Hono 后端打包为单文件 `cloud-functions/[[default]].js`，`@edgeone/pages-blob` 保持为外部依赖（`external`），由平台在部署时注入 Blob 凭证。
5. 部署完成后访问分配的域名，首次打开会自动跳转 `/setup` 创建管理员账号；提交后系统自动创建默认的 EdgeOne Blob 挂载 `/`。

> 说明：
> - `cloud-functions/[[default]].js` 是构建产物，已随仓库提交；修改 `server/` 代码后执行 `npm run build` 重新生成。
> - `@edgeone/pages-blob` 必须留在 `package.json` 的 `dependencies` 中且不能被内联进产物（打包脚本已处理），否则 Blob 凭证占位符无法被平台替换。
> - 平台分配的默认域名可能有访问时长 / 流量限制，长期使用请在控制台绑定自定义域名，具体以 EdgeOne Makers 控制台为准。
> - 如需使用自定义环境变量（见下方「环境变量」），在 Makers 项目设置中添加后重新部署。

### 方式二：本地构建后上传

```bash
npm install
npm run build
```

构建完成后将仓库（或 `dist/`、`cloud-functions/`、`edgeone.json`、`package.json`、`package-lock.json` 一并）通过平台支持的方式部署。

### 环境变量（可选）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `EO_PAN_NAMESPACE` | `eo-pan` | 元数据（`_meta/*`）与默认 Blob 挂载使用的命名空间。修改后新建的默认挂载会使用同一命名空间；已初始化过的实例如需切换，请同步修改 `/` 挂载的「命名空间」配置 |
| `JWT_SECRET` | 自动生成并保存到 `_meta/secret.json` | 设置后用于签发 / 校验登录 JWT，不再读取 `_meta/secret.json`。多实例或希望固定密钥时建议显式设置 |

## 首次使用

1. 访问站点 → 自动进入 `/setup` → 设置管理员用户名与密码（用户名 2–32 位字母数字 `_.-`，密码至少 6 位）。
2. 进入「文件」页即可上传文件。管理员可在「存储挂载」添加更多存储。
3. 在「用户管理」创建普通用户，设置其根目录（如 `/alice`）与写 / 删权限。
4. 在「站点设置」修改站点名称、开启访客只读、开关 WebDAV、调整签名链接有效期。

## WebDAV 使用

- 地址：`https://<你的域名>/dav/`
- 认证：HTTP Basic，用户名 / 密码与网页登录一致（普通用户自动限制在其 `basePath` 内）
- 支持方法：`OPTIONS`、`PROPFIND`（Depth 0/1）、`GET` / `HEAD`（支持 `Range`）、`PUT`、`MKCOL`、`DELETE`、`COPY`、`MOVE`、`PROPPATCH`、`LOCK` / `UNLOCK`（伪锁，Class 1 + 伪 Class 2）、`PROPFIND` 返回标准 `multistatus` XML
- 客户端示例：
  - macOS Finder：前往 → 连接服务器 → `https://<你的域名>/dav/`
  - Windows 资源管理器：映射网络驱动器 → `https://<你的域名>/dav/`
  - rclone：`rclone config` 新建 WebDAV 远程，URL 填 `https://<你的域名>/dav/`，Vendor 选 `other`
- 站点设置中可关闭 WebDAV，或开启「下载走 302 重定向」（关闭时文件经函数代理，更安全但消耗函数流量；开启后由存储直链下载）。
- 修改密码、禁用用户或删除用户会立即清空 WebDAV 认证缓存，旧凭证失效。

## 存储驱动与挂载

在「存储挂载 → 添加挂载」中选择驱动并填写配置。挂载路径支持嵌套（最长前缀匹配），子挂载会以虚拟文件夹形式出现在父目录中；跨挂载的复制 / 移动由函数流式递归完成。

| 驱动 | 配置项 | 说明 |
| --- | --- | --- |
| **EdgeOne Blob**（默认） | `namespace` 命名空间（默认 `eo-pan`）、`prefix` 对象前缀（默认 `files`） | 平台内置对象存储，支持预签名 URL 浏览器直传（`directUpload`）。元数据索引保存在同命名空间 `_meta/index/<mountId>.json` |
| **WebDAV** | `url` 服务地址（必填）、`username`、`password`、`basePath` 远程根目录（默认 `/`） | 挂载 Nextcloud、AList、Infuse 或另一个 eo-pan 的 `/dav/` |
| **S3 兼容存储** | `endpoint`（必填）、`region`、`bucket`（必填）、`accessKeyId`、`secretAccessKey`（必填）、`prefix`、`forcePathStyle` | 自实现 SigV4 签名；适配 AWS S3、MinIO、Cloudflare R2、阿里云 OSS、腾讯云 COS、Backblaze B2 等 |
| **OpenList / AList** | `url`（必填）、`username`、`password`、`token`、`basePath` | 通过 OpenList / AList 的 API 接入 115、阿里云盘、夸克、百度网盘等；默认下载模式为 `redirect` |

- 敏感字段（密码、Secret Key、Token）在接口返回中掩码为 `******`，编辑时保留原值。
- 每个挂载可「测试连接」，返回驱动信息或具体错误。
- 同一挂载路径不可重复（409）；删除挂载只移除配置，不会删除远端数据。

## 数据模型（Blob 命名空间内）

| Key | 内容 |
| --- | --- |
| `_meta/settings.json` | 站点设置：`siteTitle`、`guestEnabled`、`guestBasePath`、`linkExpiry`、`webdavEnabled`、`webdavRedirect` |
| `_meta/users.json` | 用户列表：`id`、`username`、`passwordHash`、`role`、`basePath`、`perms`、`disabled`、`tokenVersion` |
| `_meta/mounts.json` | 挂载列表：`id`、`path`、`driver`、`config`、`enabled`、`downloadMode`、`remark`、`order` |
| `_meta/secret.json` | 未设置 `JWT_SECRET` 时自动生成的 JWT 密钥 |
| `_meta/index/<mountId>.json` | Blob 挂载的文件索引：`size`、`mtime`、`mime` 与目录时间 |
| `files/...` | 默认挂载的文件对象 |

所有元数据读写使用 `consistency: "strong"` 并在函数实例内加互斥锁串行化读改写；Blob 本身没有事务，详见「已知限制」。

## 本地开发

```bash
npm install
npm run dev          # 同时启动本地 API（127.0.0.1:8787）与 Vite 前端（127.0.0.1:5173）
```

- `npm run dev` 使用 `scripts/dev.mjs`：esbuild 把 `@edgeone/pages-blob` 替换为本地文件系统 Mock（数据存放在 `.dev/blob/`），无需任何云凭证即可完整运行后端；Vite 将 `/api`、`/d`、`/dav` 代理到 8787。
- `npm run dev:api`：仅启动本地后端（配合 `npm run dev:web` 使用）。
- `npm run build`：构建前端到 `dist/` 并生成 `cloud-functions/[[default]].js`。
- `node scripts/dev.mjs --prod`：使用构建产物 `dist/` + 本地后端在 8787 上提供完整的生产形态站点（便于本地验证构建结果）。
- `npm run start:local`：仅以已有 `.dev/server.mjs` 启动 API（不重新打包）。

## 测试

```bash
# 后端端到端测试（需先启动本地服务：npm run dev:api 或 node scripts/dev.mjs --prod）
node scripts/e2e.mjs

# 浏览器 UI 冒烟测试 + 截图（使用系统 Edge，需 Playwright；要求本地数据未初始化）
PLAYWRIGHT_DIR=<playwright 包路径> node scripts/ui-check.mjs
```

- `scripts/e2e.mjs`：82 项断言，覆盖初始化 / 登录 / 权限、文件增删改查与递归复制移动、签名下载与 Range、直传、WebDAV 全方法、挂载增删改与测试连接、普通用户越权隔离、访客模式、改密码使旧 token 失效等。
- `scripts/ui-check.mjs`：驱动真实浏览器走完「初始化 → 建文件夹 → 上传 → 预览 → 网格视图 → 挂载 WebDAV 并测试 → 创建用户 → 修改站点设置 → 深色模式 → 移动端 → 切换英文 → 退出登录」流程，输出 20 张截图到 `.dev/screens/`。

## 项目结构

```
cloud-functions/[[default]].js  云函数单文件产物（由 npm run build 生成）
edgeone.json                     EdgeOne Makers 部署配置
server/
  index.js                       Hono 应用与云函数入口（/dav 分发）
  auth.js                        登录态、访客、WebDAV Basic 认证
  vfs.js                         多存储虚拟文件系统（挂载匹配、权限、跨存储复制移动）
  webdav.js                      WebDAV 服务端
  routes/                        auth / fs / download / admin 接口
  drivers/                       blob、webdav、s3（含 sigv4）、openlist 驱动与注册表
  lib/                           路径、加密、MIME、HTTP 工具、Blob 元数据层
  dev/blob-mock.js               本地 Blob 模拟
web/                             React 前端（页面、组件、i18n、API 封装）
scripts/                         dev / bundle-server / e2e / ui-check
docs/images/                     README 截图
```

## 已知限制

- **Blob 单值大小**：受 EdgeOne Blob 限制（免费版单值上限 25 MB、专业版 512 MB，以官方文档为准）。默认挂载支持浏览器直传预签名 URL；经函数代理的上传 / 跨挂载复制受函数请求体与 60 秒执行时长限制，超大文件建议直接使用 Blob 直传或 WebDAV 客户端。
- **元数据并发**：Blob 不提供事务。同一函数实例内已用互斥锁串行化索引与元数据读改写；但多实例并发写同一 JSON 文档（例如高并发同时上传到同一 Blob 挂载）时，理论上仍可能出现后写覆盖先写导致个别文件大小 / MIME 显示为 0 B 的情况，重新上传该文件即可修正。面向小团队与个人使用足够，超高并发场景建议将元数据放到外部数据库。
- **WebDAV 服务端**：不支持分片上传与 `LOCK` 的真正互斥（伪锁仅满足客户端兼容性要求）。
- **OpenList / AList 驱动**：依赖远端服务的 API 行为与链接有效期，下载默认 302 重定向到远端直链。
- **签名链接**：由 `linkExpiry` 控制有效期，`0` 表示永久；链接泄露等同于临时授权，请合理设置。

## License

[MIT](LICENSE)

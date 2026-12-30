/**
 * UI smoke test + screenshots using Playwright (system Edge, no browser download).
 * Usage: PLAYWRIGHT_DIR=<path to playwright package> node scripts/ui-check.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pwDir = process.env.PLAYWRIGHT_DIR || "playwright";
const { chromium } = require(pwDir);

const BASE = process.env.UI_BASE || "http://127.0.0.1:8787";
const SHOTS = path.join(rootDir, ".dev/screens");
const FIXTURES = path.join(rootDir, ".dev/ui-fixtures");
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(FIXTURES, { recursive: true });

// fixtures
const fixtures = {
  "欢迎使用.txt": "欢迎使用 eo-pan！\n\n这是一个运行在 EdgeOne Makers 上的网盘。\n默认使用 Blob 存储，支持多用户登录、WebDAV 以及添加其他挂载存储。\n",
  "notes.md": "# 会议纪要\n\n- 完成 Blob 存储接入\n- 接入 WebDAV 服务\n- 添加 S3 / OpenList 驱动\n",
  "config.json": JSON.stringify({ name: "eo-pan", storage: "blob", webdav: true, mounts: ["blob", "webdav", "s3", "openlist"] }, null, 2),
  "logo.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fb923c"/><stop offset="1" stop-color="#f43f5e"/></linearGradient></defs>
  <rect width="480" height="360" fill="url(#g)"/>
  <circle cx="240" cy="170" r="84" fill="rgba(255,255,255,.18)"/>
  <path d="M170 226a42 42 0 0 1 6-83 58 58 0 0 1 112 13 37 37 0 0 1 4 70z" fill="#fff"/>
  <text x="240" y="318" font-family="Arial, sans-serif" font-size="30" font-weight="700" text-anchor="middle" fill="#fff">eo-pan</text>
</svg>`,
};
for (const [name, content] of Object.entries(fixtures)) {
  fs.writeFileSync(path.join(FIXTURES, name), content);
}

const errors = [];
let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}${extra ? ` → ${extra}` : ""}`);
  }
}

const browser = await chromium.launch({ channel: "msedge", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
const page = await context.newPage();
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
});
page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));

const shot = async (name, opts = {}) => {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), ...opts });
  console.log(`  📸 ${name}.png`);
};

try {
  // 1. setup
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.waitForURL("**/setup");
  await page.waitForSelector("#username");
  await shot("01-setup");
  await page.fill("#username", "admin");
  await page.fill("#password", "admin123");
  await page.fill("#password2", "admin123");
  await page.getByRole("button", { name: "创建管理员" }).click();
  await page.waitForURL("**/files", { timeout: 15000 });
  await page.waitForLoadState("networkidle");
  check("setup → files", page.url().endsWith("/files"));
  await shot("02-files-empty");

  // 2. create folder
  await page.getByRole("button", { name: "新建文件夹" }).click();
  await page.waitForSelector("#name-dialog-input");
  await page.fill("#name-dialog-input", "文档资料");
  await shot("03-mkdir-dialog");
  await page.getByRole("button", { name: "确定" }).click();
  await page.waitForSelector('button[title="文档资料"]');
  check("folder created in UI", true);

  // 3. upload files
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles([
    path.join(FIXTURES, "欢迎使用.txt"),
    path.join(FIXTURES, "notes.md"),
    path.join(FIXTURES, "config.json"),
    path.join(FIXTURES, "logo.svg"),
  ]);
  await page.waitForFunction(
    () => {
      const items = [...document.querySelectorAll("button[title]")].map((b) => b.getAttribute("title"));
      return items.includes("欢迎使用.txt") && items.includes("logo.svg") && items.includes("config.json");
    },
    { timeout: 15000 },
  );
  await page.waitForTimeout(600);
  await shot("04-files-list");

  // 4. grid view
  await page.getByRole("button", { name: "网格视图" }).click();
  await page.waitForTimeout(400);
  await shot("05-files-grid");

  // 5. preview text file
  await page.getByRole("button", { name: "列表视图" }).click();
  await page.getByRole("button", { name: "欢迎使用.txt" }).click();
  await page.waitForSelector("pre");
  await page.waitForTimeout(300);
  await shot("06-preview-text");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);

  // 6. enter folder and upload
  await page.getByRole("button", { name: "文档资料" }).click();
  await page.waitForURL("**/files/%E6%96%87%E6%A1%A3%E8%B5%84%E6%96%99");
  // SPA navigation does not reset load state, so wait for the folder view itself
  await page.waitForSelector("text=此文件夹为空，拖拽文件到这里上传");
  await page.waitForTimeout(200);
  await fileInput.setInputFiles([path.join(FIXTURES, "config.json")]);
  await page.waitForFunction(
    () => [...document.querySelectorAll("button[title]")].some((b) => b.getAttribute("title") === "config.json"),
    { timeout: 15000 },
  );
  await shot("07-folder-view");
  await page.getByRole("button", { name: "文件" }).first().click();
  await page.waitForURL("**/files");
  await page.waitForTimeout(400);

  // 7. mounts page
  await page.getByRole("link", { name: "存储挂载" }).click();
  await page.waitForURL("**/admin/mounts");
  await page.waitForSelector("text=EdgeOne Blob");
  await shot("08-mounts");

  // 8. add webdav mount via the cf-pan style searchable driver picker
  await page.getByRole("link", { name: "添加挂载" }).click();
  await page.waitForURL("**/admin/mounts/new");
  await page.waitForSelector("#driver-search");
  await page.waitForTimeout(300);
  const driverOptions = await page.locator("[data-driver]").count();
  check("driver picker lists 84 storage types", driverOptions === 84, driverOptions);
  const triggerText = await page.locator("#driver-trigger").innerText();
  check("driver picker trigger shows total count", triggerText.includes("共 84 种"), triggerText);
  await shot("09-mount-picker");
  await page.fill("#driver-search", "OpenList");
  await page.waitForTimeout(250);
  await shot("09b-mount-search");
  await page.fill("#driver-search", "115");
  await page.waitForTimeout(250);
  const count115 = await page.locator("[data-driver]").count();
  check("driver search narrows to the 115 family", count115 >= 3 && count115 <= 5, count115);
  await page.locator('[data-driver="115"]').click();
  await page.waitForSelector("#cfg-cookie");
  const cookieTag = await page.locator("#cfg-cookie").evaluate((el) => el.tagName);
  check("cf-pan text config field renders as textarea", cookieTag === "TEXTAREA", cookieTag);
  await shot("09c-driver-115-form");
  await page.locator("#driver-trigger").click();
  await page.waitForSelector("#driver-search");
  await page.fill("#driver-search", "WebDAV");
  await page.waitForTimeout(250);
  await page.locator('[data-driver="webdav"]').click();
  await page.waitForSelector("#mount-path");
  await page.fill("#mount-path", "/remote");
  await page.fill("#cfg-url", BASE + "/dav/");
  await page.fill("#cfg-username", "admin");
  await page.fill("#cfg-password", "admin123");
  await page.fill("#mount-remark", "本机 WebDAV 挂载");
  await shot("10-mount-form");
  await page.getByRole("button", { name: "保存挂载" }).click();
  await page.waitForURL("**/admin/mounts");
  await page.waitForSelector("text=/remote");
  await page.getByRole("button", { name: "测试连接" }).last().click();
  await page.waitForSelector("text=WebDAV 连接成功", { timeout: 10000 });
  check("webdav mount tested in UI", true);
  await shot("11-mounts-with-webdav");

  // 9. files page shows /remote mount
  await page.getByRole("link", { name: "文件" }).first().click();
  await page.waitForURL("**/files");
  await page.waitForFunction(() => [...document.querySelectorAll("button[title]")].some((b) => b.getAttribute("title") === "remote"), { timeout: 10000 });
  await shot("12-files-with-mount");

  // 10. users page
  await page.getByRole("link", { name: "用户管理" }).click();
  await page.waitForURL("**/admin/users");
  await page.waitForSelector("text=admin");
  await page.getByRole("button", { name: "新建用户" }).click();
  await page.waitForSelector("#u-username");
  await page.fill("#u-username", "alice");
  await page.fill("#u-password", "alice123");
  await page.fill("#u-base", "/alice");
  await shot("13-user-dialog");
  await page.getByRole("button", { name: "创建用户" }).click();
  await page.waitForSelector("text=alice");
  check("user created in UI", true);
  await shot("14-users");

  // 11. settings page
  await page.getByRole("link", { name: "站点设置" }).click();
  await page.waitForURL("**/admin/settings");
  await page.waitForSelector("#s-title");
  await page.fill("#s-title", "我的云盘");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForSelector("text=站点设置已保存", { timeout: 8000 });
  await shot("15-settings");

  // 12. dark mode on files page
  await page.getByRole("link", { name: "文件" }).first().click();
  await page.waitForURL("**/files");
  await page.waitForSelector("text=我的云盘");
  await page.getByRole("button", { name: "切换主题" }).click();
  await page.waitForTimeout(400);
  await shot("16-files-dark");

  // 13. mobile viewport
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  await shot("17-files-mobile");
  await page.getByRole("button", { name: "打开菜单" }).click();
  await page.waitForTimeout(300);
  await shot("18-mobile-menu");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "切换主题" }).click();

  // 14. english locale
  await page.getByRole("button", { name: "切换语言" }).click();
  await page.waitForTimeout(500);
  await shot("19-english");
  await page.getByRole("button", { name: /Switch language/ }).click();
  await page.waitForTimeout(400);

  // 15. logout → login page
  await page.getByRole("button", { name: /admin/ }).first().click();
  await page.getByRole("button", { name: "退出登录" }).click();
  await page.waitForURL("**/login");
  await page.waitForSelector("#username");
  await shot("20-login");
  check("logout → login page", true);
} catch (err) {
  fail++;
  console.error("UI check crashed:", err.message);
  await shot("99-crash").catch(() => {});
} finally {
  await browser.close();
}

const realErrors = errors.filter((e) => !/favicon|Download the React DevTools/i.test(e));
if (realErrors.length) {
  console.log("\nBrowser errors:");
  for (const e of realErrors) console.log("  " + e);
}
check("no browser console/page errors", realErrors.length === 0, realErrors.join(" | "));
console.log(`\nUI result: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);

#!/usr/bin/env node
/**
 * 截图工具（开发用）：用 CDP 设备模拟在真实视口里截页面图。
 *
 *   node tools/shot.mjs --mobile quadram.html
 *   node tools/shot.mjs --size 1280x900 index.html library.html
 *   node tools/shot.mjs --mobile --out tmp_m file.html ...
 *
 * 需要本机 8090 的静态服务在跑（见 README「一分钟跑起来」）。
 * 相比 chrome --window-size，这里用 Emulation.setDeviceMetricsOverride，
 * 视口宽度就是你要的宽度，移动端断点才会真的生效。
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9455;
const BASE = "http://127.0.0.1:8090/";

const args = process.argv.slice(2);
let size = { w: 1280, h: 900, dpr: 1, mobile: false };
let out = "tmp_shots";
const pages = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--mobile") size = { w: 390, h: 844, dpr: 2, mobile: true };
  else if (a === "--size" && args[i + 1]) {
    const [w, h] = args[++i].split("x").map(Number);
    size = { w, h, dpr: 1, mobile: false };
  } else if (a === "--out" && args[i + 1]) out = args[++i];
  else pages.push(a);
}
if (!pages.length) {
  console.error("用法：node tools/shot.mjs [--mobile | --size 1280x900] [--out 目录] 页面.html ...");
  process.exit(2);
}

mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "czh-shot-"));
const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars",
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "about:blank",
], { stdio: "ignore" });

// 无论正常结束还是异常退出，都回收 Chrome 与临时 profile
process.on("exit", () => {
  try { chrome.kill(); } catch (err) { /* ignore */ }
  try { rmSync(profile, { recursive: true, force: true }); } catch (err) { /* ignore */ }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const t = list.find((x) => x.type === "page");
      if (t) return t;
    } catch {}
    await sleep(150);
  }
  throw new Error("Chrome 没能在 12 秒内启动（端口 " + PORT + "）");
}

const target = await pageTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  const cb = m.id && pending.get(m.id);
  if (cb) { pending.delete(m.id); cb(m); }
};
const send = (method, params = {}) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, (m) =>
    m.error ? rej(new Error(method + " 失败：" + m.error.message)) : res(m.result)));
};

await ready;
await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: size.w, height: size.h, deviceScaleFactor: size.dpr, mobile: size.mobile,
});
if (size.mobile) await send("Emulation.setTouchEmulationEnabled", { enabled: true });

for (const page of pages) {
  await send("Page.navigate", { url: BASE + page });
  await sleep(1400);
  const shot = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 },
  });
  const file = join(out, page.replace(/[^\w.]+/g, "_") + ".png");
  writeFileSync(file, Buffer.from(shot.data, "base64"));
  console.log("已截图", file);
}
ws.close();
process.exit(0);

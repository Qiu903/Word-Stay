// 词住会 · 交互测试（Chrome DevTools Protocol，真实浏览器里点按钮）
// 用法：node tools/interaction-test.mjs [baseUrl]
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.argv[2] || "http://127.0.0.1:8090";
const CHROME = process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9333;
const profile = mkdtempSync(join(tmpdir(), "cizhuhui-cdp-"));
let chrome;
let ws;
let seq = 0;
const pending = new Map();
let pageUrl = "";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cdp(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error("CDP 超时: " + method));
      }
    }, 15000);
  });
}

async function evaluate(expression) {
  const res = await cdp("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true
  });
  if (res.exceptionDetails) {
    const desc = res.exceptionDetails.exception && res.exceptionDetails.exception.description;
    throw new Error("页面脚本异常: " + (desc || res.exceptionDetails.text));
  }
  return res.result.value;
}

async function openPage(url) {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  const target = await res.json();
  pageUrl = target.webSocketDebuggerUrl;
  ws = new WebSocket(pageUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Page.navigate", { url });
  await waitReady(url);
  await evaluate("try { localStorage.clear(); } catch (e) {}");
  await cdp("Page.navigate", { url });
  await waitReady(url);
}

async function waitReady(expected) {
  for (let i = 0; i < 60; i++) {
    try {
      const state = await evaluate("document.readyState + '|' + location.href");
      const parts = String(state).split("|");
      if (parts[0] === "complete" && parts[1] && parts[1].indexOf(expected) === 0) return;
    } catch (err) {
      /* 页面导航中，evaluate 可能短暂失败 */
    }
    await sleep(150);
  }
  throw new Error("页面加载超时: " + expected);
}

async function closePage() {
  try { await cdp("Page.close"); } catch (err) { /* ignore */ }
  try { ws.close(); } catch (err) { /* ignore */ }
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "\u2713" : "\u2717"} ${name}${detail ? "  " + detail : ""}`);
}

// ---------------------------------------------------------------- 场景
async function testConfuse() {
  await openPage(BASE + "/confuse.html");
  const out = await evaluate(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const optionCount = document.querySelectorAll("#quizOptions .option").length;
    const nextHiddenAtStart = document.getElementById("nextBtn").hidden;
    let rounds = 0;
    for (let i = 0; i < 8; i++) {
      const opts = [...document.querySelectorAll("#quizOptions .option")];
      if (!opts.length) break;
      opts[i % 2].click();
      await sleep(40);
      const verdict = document.getElementById("quizVerdict");
      const verdictShown = verdict && !verdict.hidden && verdict.textContent.trim().length > 0;
      if (!verdictShown) break;
      const next = document.getElementById("nextBtn");
      if (next.hidden) break;
      next.click();
      await sleep(60);
      rounds++;
    }
    await sleep(150);
    const log = JSON.parse(localStorage.getItem("cizhuhui_confuse_log_v1") || '{"rounds":[],"wrong":{}}');
    const queue = JSON.parse(localStorage.getItem("cizhuhui_queue_v1") || "{}");
    return {
      optionCount, nextHiddenAtStart, rounds,
      resultVisible: !document.getElementById("resultCard").hidden,
      resultScore: document.getElementById("resultScore").textContent,
      logRounds: log.rounds.length,
      lastRoundTotal: log.rounds.length ? log.rounds[log.rounds.length - 1].total : 0,
      queued: Object.keys(queue).length
    };
  })()`);
  check("混淆页：两个选项渲染", out.optionCount === 2, `options=${out.optionCount}`);
  check("混淆页：未作答时隐藏下一题", out.nextHiddenAtStart === true);
  check("混淆页：8 题可作答并前进", out.rounds === 8, `rounds=${out.rounds}`);
  check("混淆页：出结果页", out.resultVisible === true, `score=${out.resultScore}`);
  check("混淆页：写入整轮记录", out.logRounds === 1 && out.lastRoundTotal === 8, `log=${out.logRounds}, total=${out.lastRoundTotal}`);
  check("混淆页：答错进复习队列", out.queued >= 1, `queued=${out.queued}`);
  await closePage();
}

async function testWrite() {
  await openPage(BASE + "/write.html");
  const out = await evaluate(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const taskChunk = document.getElementById("taskChunk").textContent.trim();
    document.getElementById("showRef").click();
    await sleep(60);
    const ref = document.getElementById("refEn").textContent.trim();
    const input = document.getElementById("answerInput");
    input.value = ref;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(60);
    const wordCount = document.getElementById("wordCount").textContent;
    document.getElementById("checkBtn").click();
    await sleep(120);
    const feedbackShown = !document.getElementById("feedback").hidden;
    const score = document.getElementById("feedbackScore").textContent.trim();
    const saveDisabled = document.getElementById("saveBtn").disabled;
    document.getElementById("saveBtn").click();
    await sleep(400);
    const log = JSON.parse(localStorage.getItem("cizhuhui_write_log_v1") || "[]");
    const nextTask = document.getElementById("taskChunk").textContent.trim();
    return { taskChunk, ref, wordCount, feedbackShown, score, saveDisabled,
             savedLog: log.length, savedChunk: log.length ? log[0].chunk : "",
             savedScore: log.length ? log[0].score : 0, nextTask, today: document.getElementById("sideToday").textContent };
  })()`);
  check("写作页：给出任务词块", Boolean(out.taskChunk) && out.taskChunk.indexOf("\u2014") === -1, out.taskChunk);
  check("写作页：参考例句可展开", Boolean(out.ref), out.ref.slice(0, 40));
  check("写作页：字数统计随输入更新", /[0-9]/.test(out.wordCount), out.wordCount);
  check("写作页：检查后有逐项反馈", out.feedbackShown === true, `score=${out.score}`);
  check("写作页：命中词块后保存按钮可用", out.saveDisabled === false);
  check("写作页：保存进写作记录", out.savedLog === 1 && out.savedChunk.length > 0, `chunk=${out.savedChunk}, score=${out.savedScore}`);
  check("写作页：保存后自动换下一题", out.nextTask !== out.taskChunk, out.nextTask);
  check("写作页：今日计数变 1", out.today.trim().startsWith("1"), `today=${out.today}`);
  await closePage();
}

async function testHome() {
  await openPage(BASE + "/index.html");
  const out = await evaluate(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const picker = document.getElementById("examPicker");
    const chip = picker.querySelector('[data-exam="cet6"]');
    chip.click();
    await sleep(140);
    const toast = document.getElementById("modeToast");
    const toastShown = !toast.hidden && toast.textContent.indexOf("六级") !== -1 && toast.classList.contains("show");
    const cooling = picker.classList.contains("cooling");
    const learnHref = document.getElementById("learnBtn").getAttribute("href");
    const active = picker.querySelector(".exam-option.active").dataset.exam;
    await sleep(900);
    const stillShown = !toast.hidden;
    await sleep(500);
    const hiddenAfter = toast.hidden;
    const exam = JSON.parse(localStorage.getItem("cizhuhui_settings_v2") || "{}").exam;
    return { toastShown, cooling, learnHref, active, stillShown, hiddenAfter, exam };
  })()`);
  check("主页：选考试弹出 1 秒提示", out.toastShown === true && out.cooling === true);
  check("主页：提示期间卡片锁定", out.cooling === true, `learn=${out.learnHref}`);
  check("主页：选择写入设置并带进链接", out.exam === "cet6" && out.active === "cet6" && out.learnHref.indexOf("exam=cet6") !== -1, out.learnHref);
  check("主页：提示约 1 秒后自动隐退", out.stillShown === true && out.hiddenAfter === true);
  await closePage();
}

async function testCard() {
  await openPage(BASE + "/card.html?mode=learn&exam=cet4");
  const out = await evaluate(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const reveal = document.querySelector("[data-action='reveal-chunks']");
    const chunks = document.querySelectorAll(".chunk-item").length;
    const dock = document.getElementById("ratingDock");
    const dockVisible = !dock.hidden;
    const dockPosition = getComputedStyle(dock).position;
    const nextButtons = [...document.querySelectorAll("button")].filter(b => b.textContent.replace(/\s+/g, "") === "下一张").length;
    const examTabs = document.querySelectorAll("#examTabs, .exam-tabs").length;
    const countBefore = document.querySelector(".session-count").textContent.trim();
    const prevDisabledAtStart = document.getElementById("prevBtn").disabled;
    dock.querySelector('[data-rate="1"]').click();
    await sleep(450);
    const countAfter = document.querySelector(".session-count").textContent.trim();
    const prevDisabledAfter = document.getElementById("prevBtn").disabled;
    document.getElementById("prevBtn").click();
    await sleep(150);
    const countBack = document.querySelector(".session-count").textContent.trim();
    return { reveal: !!reveal, chunks, dockVisible, dockPosition, nextButtons, examTabs,
             countBefore, countAfter, prevDisabledAtStart, prevDisabledAfter, countBack };
  })()`);
  check("学习页：词组直接显示（无遮掩步骤）", out.reveal === false && out.chunks >= 2, `chunks=${out.chunks}`);
  check("学习页：移除顶部考试切换", out.examTabs === 0, `tabs=${out.examTabs}`);
  check("学习页：评分栏固定在底部", out.dockVisible === true && out.dockPosition === "fixed", out.dockPosition);
  check("学习页：移除「下一张」", out.nextButtons === 0);
  check("学习页：评分后自动进入下一张", out.countBefore !== out.countAfter && out.countAfter.indexOf("2 /") !== -1, `${out.countBefore} -> ${out.countAfter}`);
  check("学习页：上一张按钮可回退", out.prevDisabledAtStart === true && out.prevDisabledAfter === false && out.countBack === out.countBefore, `${out.countBack}`);
  await closePage();
}

async function testMine() {
  await openPage(BASE + "/stats.html");
  const out = await evaluate(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const title = document.title;
    const bar = document.getElementById("settingsBar");
    const barText = bar ? bar.textContent.replace(/\s+/g, " ").trim() : "";
    const hasIcon = !!document.querySelector(".settings-bar-icon svg");
    const navCount = document.querySelectorAll(".nav-item").length;
    const activeNav = document.querySelector(".nav-item.active") ? document.querySelector(".nav-item.active").textContent.trim() : "";
    bar.click();
    await sleep(120);
    const drawer = document.getElementById("settingsDrawer");
    const drawerOpen = drawer.classList.contains("open") && drawer.getAttribute("aria-hidden") === "false";
    document.getElementById("settingsClose").click();
    await sleep(80);
    const drawerClosed = !drawer.classList.contains("open");
    return { title, barText, hasIcon, navCount, activeNav, drawerOpen, drawerClosed };
  })()`);
  check("我的：标题与导航", out.title.includes("我的") && out.navCount === 4 && out.activeNav.includes("我的"), `nav=${out.navCount}, active=${out.activeNav}`);
  check("我的：底部设置横栏带图标", out.barText.indexOf("设置") !== -1 && out.hasIcon === true, out.barText);
  check("我的：点设置栏打开设置抽屉", out.drawerOpen === true && out.drawerClosed === true);
  await closePage();
}

async function testDetect() {
  await openPage(BASE + "/detect.html");
  const out = await evaluate(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const pool = document.getElementById("poolCount").textContent;
    document.getElementById("startBtn").click();
    await sleep(120);
    let answered = 0;
    for (let i = 0; i < 8; i++) {
      if (!document.getElementById("quizResult").hidden) break;
      const opts = [...document.querySelectorAll("[data-option]")];
      if (!opts.length) break;
      opts[0].click();
      await sleep(50);
      const next = document.querySelector("[data-next]");
      if (!next) break;
      next.click();
      await sleep(90);
      answered++;
    }
    await sleep(120);
    const last = JSON.parse(localStorage.getItem("cizhuhui_detect_last") || "null");
    const queue = Object.keys(JSON.parse(localStorage.getItem("cizhuhui_queue_v1") || "{}"));
    return { pool, answered,
      resultVisible: !document.getElementById("quizResult").hidden,
      saved: last,
      queued: queue.length };
  })()`);
  check("检测页：题库按考试过滤", Number(out.pool) > 20 && Number(out.pool) < 124, `pool=${out.pool}`);
  check("检测页：可连答至结果", out.answered >= 5 && out.resultVisible === true, `answered=${out.answered}`);
  check("检测页：结果写入 detect_last", out.saved && out.saved.total === 5, JSON.stringify(out.saved));
  await closePage();
}

async function testPwa() {
  await openPage(BASE + "/index.html");
  const out = await evaluate(`(async () => {
    await new Promise(r => setTimeout(r, 1200));
    const links = [...document.querySelectorAll('link[rel="manifest"]')].map(l => l.getAttribute("href"));
    let regs = 0;
    let scope = "";
    if (navigator.serviceWorker) {
      const list = await navigator.serviceWorker.getRegistrations();
      regs = list.length;
      scope = list.length ? list[0].scope : "";
    }
    return { links, regs, scope, navCount: document.querySelectorAll(".nav-item").length };
  })()`);
  check("PWA：index 注入 manifest", out.links.length === 1 && out.links[0].includes("manifest.webmanifest"), out.links.join(","));
  check("PWA：Service Worker 已注册", out.regs >= 1, `scope=${out.scope}`);
  check("导航：4 个入口", out.navCount === 4, `nav=${out.navCount}`);

  // 离线：Service Worker 装好后断网，仍应能打开首页和词库
  await evaluate("navigator.serviceWorker.ready.then(() => true)");
  await sleep(700);
  await cdp("Network.enable");
  await cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await cdp("Page.navigate", { url: BASE + "/index.html" });
  await sleep(900);
  const offlineIndex = await evaluate(`({ ready: document.readyState, nav: document.querySelectorAll(".nav-item").length,
      words: typeof window.CIZHUHUI_WORDS !== "undefined" ? window.CIZHUHUI_WORDS.length : 0 })`);
  await cdp("Page.navigate", { url: BASE + "/library.html" });
  await sleep(900);
  const offlineLib = await evaluate("document.querySelectorAll('.word-item').length");
  await cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  check("PWA：离线可打开首页", offlineIndex.ready === "complete" && offlineIndex.nav === 4, `words=${offlineIndex.words}`);
  check("PWA：离线可打开词库页", offlineLib > 10, `items=${offlineLib}`);
  await closePage();
}

// ---------------------------------------------------------------- 启动
console.log("启动 headless Chrome …");
chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--remote-debugging-port=" + PORT, "--user-data-dir=" + profile,
  "--window-size=1280,900", "about:blank"
], { stdio: "ignore" });

for (let i = 0; i < 60; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
    if (res.ok) break;
  } catch (err) { /* 还没起来 */ }
  await sleep(200);
}

let failed = 0;
try {
  await testConfuse();
  await testWrite();
  await testHome();
  await testCard();
  await testMine();
  await testDetect();
  await testPwa();
} catch (err) {
  failed++;
  console.log("  \u2717 运行中断：" + err.message);
} finally {
  try { chrome.kill(); } catch (err) { /* ignore */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch (err) { /* ignore */ }
}

console.log("");
const bad = results.filter((r) => !r.ok).length + failed;
if (bad > 0) {
  console.log(`交互测试未通过：${bad} 项失败（共 ${results.length} 项）`);
  process.exit(1);
}
console.log(`交互测试通过：${results.length} 项`);

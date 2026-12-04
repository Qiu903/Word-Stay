// 检查 prototype/data.js 是否与 data/words.json 同步（有没有忘了重跑 build_data.py）。
// 也可以用来做迁移比对：node tools/check_drift.mjs data/_legacy/data.js.bak
//
// 用法：
//   node tools/check_drift.mjs                  # JSON 源 vs 当前 data.js
//   node tools/check_drift.mjs <旧 data.js 路径>  # 旧 data.js vs 当前 data.js
//
// 退出码：0 = 一致；1 = 不一致或读取失败。

import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadJs(file) {
  const code = fs.readFileSync(file, "utf8");
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: file });
  return {
    data: sandbox.window.CIZHUHUI_DATA || {},
    exams: (sandbox.window.CIZHUHUI_EXAMS || []).map((e) => ({ key: e.key, label: e.label })),
    words: (sandbox.window.CIZHUHUI_WORDS || []).map((w) => w.key),
  };
}

function loadJsonSource(file) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const exams = raw.exams || [];
  const words = {};
  for (const exam of exams) words[exam.key] = (raw.words && raw.words[exam.key]) || [];
  return {
    data: words,
    exams: exams.map((e) => ({ key: e.key, label: e.label })),
    // 与 data.js 里的扁平化索引同构：exam + ":" + word
    words: Object.entries(words).flatMap(([exam, list]) => list.map((w) => `${exam}:${w.word}`)),
  };
}

function firstDiff(a, b, pathText = "") {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;

  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) {
    return `${pathText || "<root>"}: 长度不同（${a.length} vs ${b.length}）`;
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      const sub = firstDiff(a[key], b[key], pathText ? `${pathText}.${key}` : key);
      if (sub) return sub;
    }
    return `${pathText || "<root>"}: 对象不一致`;
  }
  return `${pathText || "<root>"}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
}

const target = path.join(root, "prototype", "data.js");
const current = loadJs(target);
const expected = process.argv[2]
  ? loadJs(path.resolve(process.argv[2]))
  : loadJsonSource(path.join(root, "data", "words.json"));

const diffs = [];
for (const field of ["exams", "data", "words"]) {
  const diff = firstDiff(current[field], expected[field], field);
  if (diff) diffs.push(diff);
}

const wordCount = Object.values(current.data).flat().length;
if (diffs.length) {
  console.error("不一致：");
  for (const diff of diffs.slice(0, 10)) console.error("  - " + diff);
  console.error(`\n当前 data.js 有 ${wordCount} 个词条。若刚改过 data/words.json，请重跑 tools/build_data.py。`);
  process.exit(1);
}

console.log(`一致：${wordCount} 个词条，exams / 数据 / 扁平化索引全部匹配。`);

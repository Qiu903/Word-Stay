// 一次性迁移：把现有的 prototype/data.js（手写版）反向导出成 data/words.json。
// 之后 data/words.json 就是唯一数据源，data.js 变成 build_data.py 的生成物。
//
// 用法（在项目根目录）：node tools/export_seed.mjs

import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "prototype", "data.js");
const target = path.join(root, "data", "words.json");

const code = fs.readFileSync(source, "utf8");
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: "prototype/data.js" });

const data = sandbox.window.CIZHUHUI_DATA || {};
const exams = sandbox.window.CIZHUHUI_EXAMS || [];

const words = {};
for (const exam of exams) {
  words[exam.key] = data[exam.key] || [];
}

const payload = {
  exams: exams.map((exam) => ({ key: exam.key, label: exam.label })),
  words,
};

fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(payload, null, 2) + "\n", "utf8");

const totalWords = Object.values(words).reduce((sum, list) => sum + list.length, 0);
const totalChunks = Object.values(words)
  .flat()
  .reduce((sum, word) => sum + (word.chunks || []).length, 0);
console.log(`已导出 ${target}`);
console.log(`  考试 ${exams.length} 个 · 词条 ${totalWords} · 词组 ${totalChunks}`);

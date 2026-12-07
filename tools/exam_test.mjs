#!/usr/bin/env node
/**
 * 单考试完整性测试：词库只保留「考研」。
 * 直接加载 prototype/data.js + core.js，检查考试定义、数据归属与词块完整性。
 * 用法：node tools/exam_test.mjs
 */
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sandbox = {
  window: {},
  localStorage: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {}
  },
  console
};
vm.createContext(sandbox);

for (const file of ["prototype/data.js", "prototype/core.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), sandbox, { filename: file });
}

const data = sandbox.window.CIZHUHUI_DATA;
const words = sandbox.window.CIZHUHUI_WORDS || [];
const Core = sandbox.window.Core;
let ok = true;

function fail(message) {
  console.error(`单考试测试失败：${message}`);
  ok = false;
}

if (!Core) {
  console.error("单考试测试失败：core.js 没有导出 Core");
  process.exit(1);
}

const exams = Core.getExams();
if (exams.length !== 1 || exams[0].key !== "kaoyan") {
  fail(`考试定义应只有 kaoyan，实际为 ${JSON.stringify(exams)}`);
}

const examKeys = Object.keys(data || {});
if (examKeys.length !== 1 || examKeys[0] !== "kaoyan") {
  fail(`数据应只有 kaoyan，实际为 ${examKeys.join(", ") || "空"}`);
}

const wrongExam = words.filter((word) => word.exam !== "kaoyan");
if (wrongExam.length) {
  fail(`有 ${wrongExam.length} 个词条不属于 kaoyan，例如 ${wrongExam[0].word}`);
}

const allChunks = Core.getChunks(null);
const examChunks = Core.getChunks("kaoyan");
if (allChunks.length !== examChunks.length) {
  fail(`考研词块 ${examChunks.length} 与全部词块 ${allChunks.length} 不一致`);
}

const ids = new Set();
for (const chunk of allChunks) {
  if (ids.has(chunk.id)) fail(`词块 ID 重复：${chunk.id}`);
  ids.add(chunk.id);
  for (const level of ["simple", "normal", "advanced"]) {
    if (!chunk.examples || !chunk.examples[level]) {
      fail(`词块缺少 ${level} 例句：${chunk.id}`);
      break;
    }
  }
}

const totalExamples = allChunks.reduce(
  (sum, chunk) => sum + Object.keys(chunk.examples || {}).length,
  0
);

if (!ok) process.exit(1);
console.log(
  "单考试测试通过：考研 %d 词 / %d 词块 / %d 例句",
  words.length,
  allChunks.length,
  totalExamples
);

#!/usr/bin/env node
/**
 * 层级测试：四级 ⊂ 六级 ⊂ 考研。
 * 直接加载 prototype/data.js + core.js，调用真实的 getChunks 逻辑。
 * 用法：node tools/hierarchy_test.mjs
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

const Core = sandbox.window.Core;
if (!Core) {
  console.error("层级测试失败：core.js 没有导出 Core");
  process.exit(1);
}

const order = ["cet4", "cet6", "kaoyan"];
const sets = {};
for (const exam of order) {
  sets[exam] = new Set(Core.getChunks(exam).map((chunk) => chunk.id));
}

let ok = true;
for (let i = 1; i < order.length; i++) {
  const lower = order[i - 1];
  const higher = order[i];
  for (const id of sets[lower]) {
    if (!sets[higher].has(id)) {
      console.error(`层级测试失败：${lower} 的 ${id} 不在 ${higher} 里`);
      ok = false;
    }
  }
  if (sets[lower].size >= sets[higher].size) {
    console.error(`层级测试失败：${lower}(${sets[lower].size}) 没有小于 ${higher}(${sets[higher].size})`);
    ok = false;
  }
}

if (!ok) process.exit(1);
console.log(
  "层级测试通过：四级 %d 个词块 ⊂ 六级 %d ⊂ 考研 %d",
  sets.cet4.size,
  sets.cet6.size,
  sets.kaoyan.size
);

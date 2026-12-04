#!/usr/bin/env bash
# 词住会 · 冒烟测试
# 用法：bash tools/smoke.sh
# 检查：静态资源 200、JS 语法、每页渲染出的关键内容（headless Chrome 实际执行 JS）
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE="${SMOKE_BASE:-http://127.0.0.1:8090}"
CHROME="${CHROME_BIN:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
TMP="$(mktemp -d)"
FAIL=0
pass() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; FAIL=$((FAIL+1)); }

echo "== 1. 静态资源 =="
for f in index.html library.html card.html detect.html stats.html write.html confuse.html \
         theme.css app.css theme.js data.js store.js chunk-score.js app.js manifest.webmanifest sw.js \
         icon-192.png icon-512.png; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/$f")
  if [ "$code" = "200" ]; then pass "$f"; else fail "$f → HTTP $code"; fi
done

echo "== 2. JS 语法 =="
for js in theme.js data.js store.js chunk-score.js app.js sw.js; do
  if node --check "$ROOT/prototype/$js" >/dev/null 2>&1; then pass "$js"; else fail "$js 语法错误"; fi
done

echo "== 3. 页面渲染（headless Chrome 执行 JS 后检查关键内容）=="
render() {
  local name="$1" url="$2"
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --virtual-time-budget=4000 \
    --dump-dom "$url" > "$TMP/$name.html" 2>/dev/null
}
expect() {
  local name="$1" pattern="$2" label="$3"
  if grep -qE "$pattern" "$TMP/$name.html"; then pass "$label"; else fail "$label（缺 $pattern）"; fi
}

render index "$BASE/index.html"
expect index '进阶练习' '首页：进阶练习入口'
expect index 'id="planGoal"' '首页：今日计划'
expect index 'data-exam="cet4"' '首页：四级/六级/考研选择'
expect index 'data-exam="kaoyan"' '首页：考研入口'

render library "$BASE/library.html"
expect library 'class="word-item"' '词库：词条列表已渲染'
expect library 'abandon' '词库：能读到词条数据'

render card "$BASE/card.html?mode=learn"
expect card 'card' '卡片页：加载完成'
expect card 'chunk|词组' '卡片页：词块区域存在'
expect card 'ratingDock' '卡片页：底部评分栏存在'

render detect "$BASE/detect.html"
expect detect 'id="startBtn"' '检测页：开始按钮'
expect detect 'id="poolCount"' '检测页：题库统计'
expect detect 'data-exam' '检测页：考试切换'

render stats "$BASE/stats.html"
expect stats 'app-main' '我的页：主体渲染'
expect stats 'id="settingsBar"' '我的页：底部设置横栏'
expect stats 'settings-bar-icon' '我的页：设置横栏带图标'

render confuse "$BASE/confuse.html"
expect confuse 'class="option"' '混淆页：选项按钮已渲染'
expect confuse 'quizSentence' '混淆页：句子区'

render write "$BASE/write.html"
expect write 'id="taskChunk"' '写作页：任务卡'
if grep -q 'id="taskChunk">—<' "$TMP/write.html"; then fail "写作页：任务未选上（taskChunk 仍是占位符）"; else pass "写作页：任务已选上"; fi

echo "== 4. PWA =="
if grep -q '"display": "standalone"' "$ROOT/prototype/manifest.webmanifest"; then pass "manifest standalone"; else fail "manifest 缺 display"; fi
if grep -q 'icon-512.png' "$ROOT/prototype/manifest.webmanifest"; then pass "manifest 图标"; else fail "manifest 缺图标"; fi
if grep -q 'serviceWorker' "$ROOT/prototype/app.js"; then pass "SW 注册代码存在"; else fail "app.js 未注册 SW"; fi

rm -rf "$TMP"
echo
if [ "$FAIL" -gt 0 ]; then
  echo "冒烟测试未通过：$FAIL 项失败"
  exit 1
fi
echo "冒烟测试通过"

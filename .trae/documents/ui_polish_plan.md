# 词住会 UI 精修方案（保持纸感 · 全 9 页）

## 一、方向与约束（已对齐用户）

- 视觉方向：**保持当前纸感 + 宋衬线**，只做精修，不换风格。
- 范围：**全部 9 个页面**统一打磨（首页、卡片、词库、检测、写作、混淆、训练、我的、反馈）。
- 深度：**可微调 HTML 结构，但不改任何功能逻辑**。
- 抗漂移硬约束（吸取历史教训，强制执行）：
  - 不整页重写任何页面，只做最小差异 Edit。
  - 不加紫粉蓝炫彩渐变、>24px 大圆角、emoji 图标、发光/光晕、漂浮动画。
  - 不改产品模型（仍是词块为主键的卡片）；不加回被用户删除的模块。
  - 不动 `data/`、`tools/`，不碰数据与校验脚本。

## 二、现状审计（已看桌面 + 移动端截图）

当前 UI 已经是一套成熟的纸感设计系统，和《设计文档》§4.5 卡片规范基本对齐。"原型感"来自以下可量化细节：

| # | 问题 | 证据 |
|---|---|---|
| A | 可交互元素无 `:focus-visible` 焦点环 | 键盘 Tab 遍历时看不到焦点（首页/卡片/设置） |
| B | 主按钮只有 `opacity:0.9` 的廉价 hover，无按压态 | `.btn-primary` 缺少 `:active` 下沉与投影 |
| C | 数字未用等宽，统计页数字可能跳动 | `.stat-value` 无 `tabular-nums` |
| D | 卡片页中文释义与词头/音标挤在一行 | `.chunk-meaning`："沉溺于；陷入 · abandon /əˈbændən/" |
| E | 空状态无引导，我的页全是 0 时无下一步提示 | stats 最近 7 天空柱、首页待复习 0 |
| F | Windows 无思源宋体时回退 SimSun，标题偏细 | display 标题 font-weight 600，回退字体力度不足 |
| G | 圆角有 15/16/18/20/22 五种，不够统一 | stat-card 15 / quick-card 16 / panel 18 / chunk-card 22 |
| H | 暗色（night）下部分渐变面板可能偏亮 | `.panel--accent` 在 night 下的渐变未经核验 |
| I | 过渡曲线统一为 `0.16s ease`，可更顺滑 | 多处 `transition: .16s` |

## 三、锁定的设计 token（改动基准，不新增色系）

沿用 [theme.css](file:///d:/Trae%20all%20documents/MyTryNow/词住会/prototype/theme.css) 既有变量，不引入新色：

- 主背景 `--bg` / 卡片 `--surface` / 主文字 `--ink` / 弱化 `--muted` / 分隔线 `--line`
- 强调色 `--accent`（paper 为赤陶 #ad5f46），焦点环与少量高光用它
- 状态色 `--success` / `--warning` / `--danger` 及对应 `*-soft`
- 新增（仅 app.css 内派生，不进主题 token）：圆角三级 `--radius-lg:20px`、`--radius-md:14px`、`--radius-sm:12px`；过渡曲线 `--ease:cubic-bezier(.2,.7,.2,1)`

## 四、具体改动点（每项都标注改哪个文件、改什么）

### 1. 统一焦点环 + 按压态（CSS only · app.css）
给以下元素加 `:focus-visible` 轮廓（`outline:2px solid var(--accent); outline-offset:2px`）与统一 `:active`：
`.btn .icon-btn .chip .segmented button .tab-item .top-link .option .rating-btn .settings-bar .swatch .link .chunk-row .quick-card .train-card .family summary .back-link .select .search-box input`
数字 `.stat-value / .study-count / .hero-metric b` 加 `font-variant-numeric: tabular-nums`。

### 2. 主按钮质感（CSS only · app.css）
`.btn-primary`：保留墨色 `--ink`，加轻投影 `box-shadow`，hover 背景微调，`:active` 下沉 `translateY(1px)` + 阴影收窄。不加渐变。

### 3. 标题力度与字体栈（CSS only · app.css）
- `.hero-title / .page-title / .chunk-title` 字重 600 → 650（Windows 回退下取 700 兜底，用 `@supports` 或直接 700 先截图验证）。
- 中文衬线栈调整为 `"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif`（优先装了的思源宋体，没装回退现有行为，不会更差）。不引入 web font，保离线可用。

### 4. 卡片页层级微调（HTML 微调 · card.html + app.css）
把词头 `abandon /音标/` 从 `.chunk-meaning` 行拆出，单独成一行弱化 meta `.chunk-headword`（位于标题行下、释义上），让中文释义独占一行更清晰。**同步改 `renderPreview` 与 `renderCard` 两处拼接**，保留所有 id（`speakBtn`/`meaningBlock`/`reviewPrompt`），不改功能。

### 5. 空状态引导（HTML 微调 + 少量 JS · stats.html / index.html）
- 我的页：7 天数据全为 0 时，在 chart 面板加一句克制引导"还没有学习记录，去学第一个词块吧 →"，链接到 `card.html?mode=learn`。不改统计计算，只加显示条件。
- 保持现有 0 数字，不替换结构。

### 6. 圆角收敛（CSS only · app.css）
用三级圆角替换散落值：主卡片容器 → `--radius-lg`(20)，子面板/卡片 → `--radius-md`(14)，小组件/输入 → `--radius-sm`(12)。保守收敛，不激进改变观感。

### 7. 暗色主题核验（theme.css / app.css）
切到 night 主题截图，修掉刺眼的渐变/对比（仅微调 token 或加 night 覆盖），其余不动。

### 8. 响应式细节（CSS only · app.css）
390px 下核对 tabbar、卡片 dock 不溢出；补少量 mobile padding 微调。

### 9. 缓存刷新（必须）
改了 app.css 后需让浏览器取新样式：所有 HTML 中 `?v=17` → `?v=18`，`index.html`/`card.html`/`ui.js`/`manifest` 中 `build=17` → `build=18`，首页 head 重置脚本同步。用 grep 全量确认无遗漏。

## 五、依赖顺序（实现步骤）

1. 先改 app.css（焦点环/按压态/主按钮/圆角/标题栈/等宽数字）——纯样式，立即见效且不耦合。
2. 核验 night 主题，必要时微调 theme.css。
3. 改 card.html 卡片层级（保留 id）。
4. 改 stats.html / index.html 空状态引导。
5. 全量 bump `?v=18` 与 `build=18`（grep 确认）。
6. 截图对比 9 页桌面 + 移动 + 6 套主题。
7. 跑 `smoke.ps1` 全量回归；确认 `validate_words`/`hierarchy`/`check-json` 不受影响（只改前端）。

## 六、验证

- 9 页 × 桌面(1280) + 移动(390) 改动前后截图对比。
- 6 套主题切换无异常（重点 night）。
- 键盘 Tab 遍历首页与卡片，焦点环可见。
- `pwsh -NoProfile -File tools\smoke.ps1` 通过。
- `node tools\check_drift.mjs`、`node tools\hierarchy_test.mjs` 通过（证明未碰数据）。

## 七、风险与处理

- **版本号漏改**：grep 全量搜 `v=17` / `build=17`，确保 9 个 HTML + ui.js + manifest + index 重置脚本全部同步；smoke 会渲染校验。
- **改 card.html 结构破坏功能**：已核实 ui.js 不依赖卡片内 class，只在 card.html 内联按 id 接线；保留 `speakBtn`/`meaningBlock`/`reviewPrompt` 等 id 即可；改完用 smoke 渲染 + 手动点一遍验证。
- **字体字重在某些系统更差**：先截图验证 650/700，若 Windows 回退下变糊则回退到 600 只调字体栈。
- **空状态引导误触发**：仅在 `stats.days` 全 0 且 counts 全 0 时显示，有数据立即隐藏，不影响统计。

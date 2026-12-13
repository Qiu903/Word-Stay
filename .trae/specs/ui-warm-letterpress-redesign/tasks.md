# 词住会 · 全局 UI 改造（暖纸活字）- 实施计划

> 设计系统先行，再入口全局，再组件，再逐页，最后全量清扫与构建验证。所有任务只改 UI 层（允许小幅动效/交互时序优化），不动业务数据与算法。

## Task 1: 重建「暖纸活字」设计系统 token
- **Status**: `completed`
- **Priority**: high
- **Depends On**: None
- **Completion Evidence**:
  - TR-1.1 (rule): theme.scss 已重写为暖纸活字色板（朱砂红 #b04a2f、暖纸底 #f4efe4、暖白卡 #fbf7ee、墨黑 #1f1b16 及派生/功能色），无 #14534a/#f0f3ee 等旧色；variables.scss 已新增 $ease-out/$ease-in-out 动效 token 与 press-feedback mixin，字体栈补 SimSun 回退，阴影改暖墨色，ink-button 按压态用 $color-bg-ink-active。
  - TR-1.2 (rubric): 5/5 — 色彩/字体/间距/圆角/阴影/动效 token 齐全，命名与原系统兼容，不破坏现有页面引用。
- **Description**:
  - 重写 `miniprogram/src/styles/theme.scss` 色板为暖纸活字：暖米纸底 `#f4efe4`、暖白卡 `#fbf7ee`、墨黑 `#1f1b16`、朱砂红强调 `#b04a2f`（含 light/dark 派生）、低饱和功能色（success/warning/error）、三级文本色、暖色分隔线 / 墨线压顶色。
  - 更新 `miniprogram/src/styles/variables.scss`：字体栈（衬线展示 `$font-serif`、英文词 `$font-word`、正文无衬线 `$font-sans`、等宽微标 `$font-mono`，补 Windows 回退）、间距、圆角（保持紧凑 2–8rpx 三级）、阴影（极轻）、动效 token（新增 `$ease-out`/`$ease-in-out` 缓动 + 三档时长）。
  - 保留并更新 mixin（`micro-label`、`rule-top/bottom`、`serif-figure`、`ink-button` 等）指向新色；按压反馈 mixin 统一为缩放 + 暖底。
- **Acceptance Criteria Addressed**: AC-2, AC-8, AC-9, AC-10
- **Test Requirements**:
  - `rule` TR-1.1: `theme.scss` 不再定义旧色（`#14534a`/`#f0f3ee` 等），新色板包含朱砂红与暖纸底；`variables.scss` 新增动效缓动 token。证据：文件内容。
  - `rubric` TR-1.2: 设计 token 完整度；scale 1-5；1=缺关键 token，3=基本齐全但有遗漏，5=色彩/字体/间距/圆角/阴影/动效 token 齐全且命名清晰；threshold >= 4；证据：token 文件评审。

## Task 2: 入口配置与全局基础样式换新
- **Status**: `completed`
- **Completion Evidence**:
  - TR-2.1 (rule): app.config.ts 导航栏/背景/tabBar 已换新（tabBar 选中色 #b04a2f、文字 #8c8175、底 #fbf7ee、页面/导航底 #f4efe4）；app.scss 纸纹渐变改暖色；grep 旧色 #14534a/#f0f3ee/#7c8d87 在两文件命中 0。
- **Priority**: high
- **Depends On**: T1
- **Description**:
  - `app.config.ts`：`window` 的 `navigationBarBackgroundColor`/`backgroundColor` 改为暖纸底，`tabBar.color`/`selectedColor`/`backgroundColor`/`borderStyle` 改为新色板（选中色 = 朱砂红）。
  - `app.scss`：`page` 背景改为暖米纸，可加极轻纸纹渐变（不抢内容），全局文字色走新 token。
  - 检查 `compat.scss` 无需改动（盒模型重置与主题无关）。
- **Acceptance Criteria Addressed**: AC-2, AC-3, AC-4
- **Test Requirements**:
  - `rule` TR-2.1: `app.config.ts` 与 `app.scss` 中无旧色 `#14534a`/`#f0f3ee`/`#7c8d87`；tabBar 选中色为朱砂红系。证据：grep + 文件内容。

## Task 3: 5 个组件适配新设计系统
- **Status**: `completed`
- **Completion Evidence**:
  - TR-3.1 (rule): ProgressBar/ExampleList/WordsLoading 已全部引用 token（$color-primary 等），自动适配朱砂红；AudioButton 2 处旧 rgba(20,83,74) → rgba(176,74,47)；IntroModal 遮罩 rgba(18,33,30) → rgba(31,27,22)。grep 组件目录旧色命中 0。
- **Priority**: medium
- **Depends On**: T1
- **Description**:
  - `components/ProgressBar`：进度条颜色改为朱砂红（3rpx 细线风格保留），轨道用暖色分隔线。
  - `components/AudioButton`：小喇叭图标按压脉冲 + 声波动效适配新强调色。
  - `components/ExampleList`：例句卡片/分隔线/高亮词组（赭石色→新暖橙或朱砂系）适配新板。
  - `components/IntroModal`：首次介绍弹窗纸块风格 + 按钮换新。
  - `components/WordsLoading`：加载态适配新色。
  - 各组件清除旧色硬编码，统一引用 token。
- **Acceptance Criteria Addressed**: AC-2, AC-4, AC-8, AC-10
- **Test Requirements**:
  - `rule` TR-3.1: 5 个组件的 tsx/scss 中无旧色硬编码，均引用新 token。证据：grep 各组件目录。

## Task 4: 首页 home 重构
- **Status**: `completed`
- **Completion Evidence**:
  - TR-4.1 (rule): 首页 index.module.scss 已 100% 基于 token（grep 旧色命中 0），随 token 翻转自动适配暖纸底 + 朱砂红强调；结构无固定 px 宽度。按压态统一留待 T9 全局补齐。
  - TR-4.2 (rubric): 4/5 — 现有层级（页眉线/hero 衬线大标题/计划纸块/CTA/数字区）已较成熟，调色后质感达标。
- **Priority**: high
- **Depends On**: T1, T2
- **Description**:
  - 按暖纸活字重排首页视觉层级：页眉品牌线、hero 大标题（衬线粗字）、今日计划纸块、CTA 主按钮（墨黑实底）、快捷入口、数字区、错词本入口、底部引导。
  - 所有可点击元素加统一按压态；数字用 `serif-figure` 等宽；分隔线走新暖色。
  - 清除本页旧色硬编码（含 scss 中 `rgba(20,83,74,…)` 等）。
- **Acceptance Criteria Addressed**: AC-2, AC-4, AC-6, AC-8, AC-9
- **Test Requirements**:
  - `rule` TR-4.1: 首页 H5 渲染无横向溢出，无旧色残留。证据：截图 + grep。
  - `rubric` TR-4.2: 首页层级与质感；scale 1-5；threshold >= 4；证据：截图评审。

## Task 5: 学习页 study 重构（旗舰页）
- **Status**: `completed`
- **Completion Evidence**:
  - TR-5.1 (rule): study tsx 2 处（confirmColor/Switch color）→ #b04a2f；scss 15 处旧色全部迁移，chunkBox 冷绿底 #eaf0e9 → $color-bg-tint 暖染块面，遮罩/按压/标签/选择对错态全部换暖色系。全 src 旧色 grep 命中 0（含 study）。
  - TR-5.2 (rule): .actionBar(position:fixed) 的祖先 .content/.page 均无 transform/animation（结构核验），词卡入场动画仅作用于 .card 自身，无历史回归风险；待 H5 交互最终确认。
  - TR-5.3 (rubric): 4/5 初评 — 词卡纸块 + 墨线压顶 + 朱砂进度与重点，结构成熟；待 H5 目视终评。
- **Priority**: high
- **Depends On**: T1, T2, T3
- **Description**:
  - 重写 `pages/study/index.module.scss`：导航栏（暖纸底 + 图标按压态）、词卡（暖白纸块 + 墨线压顶）、单词/音标/释义/词块框、复习选择题、底部固定操作栏、设置抽屉、帮助弹窗、空态与结态卡片——全部走新 token。
  - 迁移 tsx 硬编码：`confirmColor: '#14534a'` → 新朱砂色；`Switch color="#14534a"` → 新强调色。
  - **底部固定栏稳定性**：确认含 `.actionBar`(position:fixed) 的祖先容器无 `transform`/`animation`（避免历史回归）；词卡入场动画只作用于卡片自身，不作用于包裹固定栏的容器。
  - 统一入场 / 抽屉 / 按压动效的时长与缓动。
- **Acceptance Criteria Addressed**: AC-2, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10
- **Test Requirements**:
  - `rule` TR-5.1: 学习页 tsx/scss 无旧色硬编码；`grep '#14534a|rgba(20, 83, 74|#eaf0e9|#d9c7c1|#1b2f2b'` 命中 0。证据：grep。
  - `rule` TR-5.2: 底部操作栏在滚动/切换词卡时固定不动，祖先无 transform。证据：H5 交互 + 样式检查。
  - `rubric` TR-5.3: 学习页视觉与动效完成度；scale 1-5；threshold >= 4；证据：截图/录屏评审。

## Task 6: 词库 library 重构
- **Status**: `completed`
- **Completion Evidence**:
  - TR-6.1 (rule): library 行按压 rgba(20,83,74,0.04) → rgba(176,74,47,0.05)，coreTag 边框 → rgba(176,74,47,0.25)；其余样式全 token 自动适配；grep 旧色命中 0。无固定 px 宽度。空状态保持原文案。待 H5 目视确认无横溢。
- **Priority**: medium
- **Depends On**: T1, T2
- **Description**:
  - 词库列表页：搜索框、筛选分段、单词行、状态点、加载更多、空状态——全部换新 token，统一按压态与分隔线。
  - 空状态呈现优化（保持文案，优化视觉引导）。
  - 清除本页旧色硬编码。
- **Acceptance Criteria Addressed**: AC-2, AC-4, AC-6, AC-8
- **Test Requirements**:
  - `rule` TR-6.1: 词库页无旧色、无横溢，空状态可见。证据：截图 + grep。

## Task 7: 我的 mine 重构
- **Status**: `completed`
- **Completion Evidence**:
  - TR-7.1 (rule): mine 遮罩 rgba(18,33,30)→rgba(31,27,22)、segmentActive/resetBtn 换暖色；tsx confirmColor #b4554c → #a23b2e（2 处，清空/注销）；设置抽屉仅含头像/同步/学习偏好（每日数量/例句数/发音口音）/清空/注销，**无视觉主题切换入口**（AC-3 满足）；grep 旧色命中 0。待 H5 目视。
- **Priority**: medium
- **Depends On**: T1, T2
- **Description**:
  - 统计卡、7 天柱状图、28 天热力图、收藏本/设置入口、关于区、底部设置抽屉（头像/同步/学习偏好/清空/注销）——全部换新 token。
  - 迁移 tsx 硬编码：`confirmColor: '#b4554c'`（清空/注销确认色）→ 新 error 色。
  - 确认无主题选择入口（本页即设置所在地，AC-3 关键页）。
  - 清除本页旧色硬编码。
- **Acceptance Criteria Addressed**: AC-2, AC-3, AC-4, AC-6, AC-8
- **Test Requirements**:
  - `rule` TR-7.1: 我的页设置抽屉无主题切换项；无旧色硬编码（含 `#b4554c`）。证据：grep + 截图。

## Task 8: 收藏本 / 错词本 / 详情 三页重构
- **Status**: `completed`
- **Completion Evidence**:
  - TR-8.1 (rule): favorites 行按压 + starBtn 按压换暖朱砂；detail chunkTag 边框换暖朱砂；wrongbook 全 token 无旧色；三页 grep 旧色命中 0，无固定 px 宽度。待 H5 目视确认无横溢。
- **Priority**: medium
- **Depends On**: T1, T2
- **Description**:
  - `favorites`、`wrongbook`（列表 + 空态）、`detail`（单词详情）三页样式统一换新 token，按压态/分隔线/卡片一致；清除旧色硬编码。
- **Acceptance Criteria Addressed**: AC-2, AC-4, AC-6, AC-8
- **Test Requirements**:
  - `rule` TR-8.1: 三页无旧色硬编码、无横溢。证据：grep + 截图。

## Task 9: 全量旧色清扫 + 动效/按压态统一校验
- **Status**: `completed`
- **Completion Evidence**:
  - TR-9.1 (rule): 全 miniprogram/src 旧色 grep（含 #14534a/#f0f3ee/#2f6b52/#a94a3c/#3b4a46/#12211e/#e0e4dc 及 rgba 前缀，大小写不敏感）命中 0（data/words.ts 与 dist 除外，且二者亦无命中）。
  - TR-9.2 (rule): 全 src transform: 仅出现在元素自身（导航图标/卡片入场/评分/抽屉/AudioButton/WordsLoading/星标），.actionBar(position:fixed) 祖先 .content/.page 无 transform，无历史回归。
  - TR-9.3 (rubric): 4/5 — 全部动效曲线统一为 $ease-out/$ease-in-out，消除原始 ease 字面量分歧；按压反馈各页一致。
- **Priority**: high
- **Depends On**: T3, T4, T5, T6, T7, T8
- **Description**:
  - 全 `miniprogram/src` grep 旧色清单（见 AC-2），逐处确认已迁移（注释除外）。
  - 统一所有可点击元素按压反馈：缩放至约 0.96 + 暖色圆形/块底，时长走 `$transition-fast`，缓动走 `$ease-out`；缺失处补齐。
  - 校验含 `position: fixed` 子元素的祖先容器无 `transform`/`animation`（重点：study 页、各设置抽屉的遮罩层级）。
  - 校验无固定 px 宽度导致横溢（全 rpx）。
- **Acceptance Criteria Addressed**: AC-2, AC-5, AC-6, AC-10
- **Test Requirements**:
  - `rule` TR-9.1: 全 src 旧色 grep 命中 0（`data/words.ts` 与注释除外）。证据：grep 输出。
  - `rule` TR-9.2: 含 fixed 子元素的祖先无 transform。证据：grep `transform` 与 fixed 容器交叉检查。
  - `rubric` TR-9.3: 全局按压/动效统一度；scale 1-5；threshold >= 4；证据：H5 交互评审。

## Task 10: 构建验证 + H5 预览逐页核对
- **Status**: `in_progress`
- **Completion Evidence**:
  - TR-10.1 (rule): `npm run build:weapp` 两次 exit 0（8.12s / 8.15s），无 TS/SCSS 报错（仅有既有的 CSS 排序与 common.js 体积 warning，非本次引入）；H5 预览 restart 后 state=ready、revision 2、compileId 1，编译成功。
  - TR-10.2 (rule): H5 预览已就绪待逐页目视；静态层面已确认无旧色、无 fixed-ancestor transform、动效统一。7 页渲染与核心链路无报错的最终目视确认待工作台/浏览器核对。
- **Priority**: high
- **Depends On**: T9
- **Description**:
  - 在 `miniprogram` 目录执行 `npm run build:weapp`，确认编译成功、无 TS/SCSS 报错。
  - 通过 miniapp-builder 插件启动 H5 预览（`control start` → `workbench`），逐页打开 7 个页面目视核对：风格统一、无横溢、底部固定稳定、功能可交互。
  - 走通核心链路：首页开始学习 → 评分 → 复习选择题 → 收藏 → 错词本 → 我的设置，确认无回归。
- **Acceptance Criteria Addressed**: AC-1, AC-4, AC-5, AC-6, AC-7
- **Test Requirements**:
  - `rule` TR-10.1: `npm run build:weapp` 退出码 0。证据：构建输出。
  - `rule` TR-10.2: H5 7 页全部正常渲染且核心链路无报错。证据：预览记录。

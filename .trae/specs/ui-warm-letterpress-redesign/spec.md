ssssssss# 词住会 · 全局 UI 改造（暖纸活字 Warm Letterpress）- 产品需求文档

## Overview
- **Summary**: 对词住会微信小程序（Taro 4 + React 18 + TS + SCSS Modules）的全局 UI 进行彻底换新：推翻现有「墨松青 #14534a + 纸白 #f0f3ee + 冷调编辑体」，重建为「暖纸活字」视觉系统——暖米纸底 + 墨黑字 + 朱砂红点缀，粗衬线大字、细线栏格、纸质感，建立统一的色彩/字体/间距/圆角/动效 token 与组件规范，并逐页落地到全部 7 个页面与 5 个组件。
- **Purpose**: 提升产品的视觉辨识度、专业质感与长时间学习的舒适度；统一设计语言，消除散落硬编码与不一致；保持所有学习功能与跨端稳定性不受影响。
- **Target Users**: 日常使用词住会背单词的学生用户（手机微信小程序为主，H5 预览用于验证）。

## Goals
- 建立一套完整、单一主题的「暖纸活字」设计系统（色彩 / 字体 / 间距 / 圆角 / 阴影 / 动效 token + 常用 mixin）。
- 全部页面与组件统一采用新设计系统，旧冷色板（墨松青、纸白）在源码中彻底清除。
- 提升视觉层次感、操作流畅度（统一按压反馈 / 入场动效 / 抽屉动效）与专业质感。
- 补全空状态引导、底部固定区稳定性、按压态一致性、无横向溢出。
- 保证微信小程序端与 H5 预览端表现一致，`npm run build:weapp` 与 H5 构建均通过，所有现有功能正常。

## Non-Goals
- 不改动业务数据结构、学习算法（Leitner 间隔）、云同步逻辑、词库数据与 `data/`、`tools/`。
- 不新增、删除或重排页面路由；不改变 tabBar 三个入口的功能。
- 不引入多主题 / 款式主题切换机制（仅保留一套主题）。
- 不引入网络字体（保持离线可用，沿用系统字体栈）。
- 不做性能重构或架构迁移；不升级 Taro / React 版本。

## Background & Context
- 当前源码位于 `miniprogram/src`，设计 token 集中在 `styles/theme.scss`（色板）、`styles/variables.scss`（间距/圆角/字号/字重/阴影/过渡 + mixin）、`styles/compat.scss`、`app.scss`。
- 现状为「词典编辑体」：墨松青 `#14534a` 为主色、纸白 `#f0f3ee` 为底、衬线标题 + 细线分隔 + 极小圆角（2–8rpx）。该方向由用户在 2026-12-13 多轮迭代中确立（见项目记忆）。
- 本次用户明确决策：① 视觉方向**彻底换新**；② 选中「A · 暖纸活字」；③ **只保留一套主题**，删除其余款式主题；④ 范围以 UI 为主，允许小幅交互逻辑优化，不动业务数据与算法。
- 审计确认：Taro 小程序版**未实现多主题切换**（无主题选择 UI、无运行时主题逻辑，grep 仅命中 `theme.scss` 文件名）；旧的 5 套主题（暖纸/薄荷/天空/薰衣草/夜间）属于未移植的 HTML 原型。因此「单主题」在本代码库体现为：只定义一套 token、不引入切换 UI、清理旧主题相关残留。
- 审计发现旧色硬编码散落：`app.config.ts`（导航栏/背景/tabBar 色）、`pages/study/index.tsx`（`confirmColor: '#14534a'`、`Switch color`）、`pages/mine/index.tsx`（`confirmColor: '#b4554c'`）、各 `module.scss`（`#eaf0e9`、`#d9c7c1`、`rgba(20,83,74,…)`、`rgba(18,33,30,…)`、`#1b2f2b` 等），需全量迁移。
- 历史教训（项目记忆）：页面入场用 `transform` 会使 `position: fixed` 底部按钮包含块变化导致移位——新动效必须避免在含固定子元素的容器上用 transform。

## Functional Requirements
- **FR-1** 设计系统：在 `styles/theme.scss` + `styles/variables.scss` 中定义单一「暖纸活字」token 集（色彩 / 字体 / 间距 / 圆角 / 阴影 / 动效时长与缓动），所有页面与组件只引用 token，不硬编码色值。
- **FR-2** 色彩迁移：旧色板（`#14534a` 系、`#f0f3ee` 系、`rgba(20,83,74,…)`、`rgba(18,33,30,…)`、`#eaf0e9`、`#d9c7c1`、`#1b2f2b`）在 `src` 全部源码中不再出现（`data/words.ts` 数据与 `dist/` 构建产物除外）。
- **FR-3** 入口配置：`app.config.ts` 的 `window` 背景、导航栏色、`tabBar` 选中色更新为新色板。
- **FR-4** 逐页落地：7 个页面（home / library / mine / study / favorites / wrongbook / detail）全部按新设计系统重构样式与视觉层级，保持各自功能与交互不变。
- **FR-5** 组件落地：5 个组件（AudioButton / ExampleList / IntroModal / ProgressBar / WordsLoading）全部适配新系统。
- **FR-6** 动效系统：统一入场（词卡 / 面板）、抽屉滑入、按压反馈的时长与缓动；所有可点击元素具备一致的按压态（缩放 + 暖色底）；避免在含固定子元素的容器上使用 transform。
- **FR-7** 单主题：确保无主题切换 UI、无多套主题 token、无主题相关设置项；旧主题残留（如有）清理。
- **FR-8** 空状态与引导：各列表/会话空状态保持文案准确并具备视觉引导（不新增功能，只优化呈现）。
- **FR-9** 兼容性：H5 与微信小程序双端构建通过，页面无横向溢出，底部固定区（学习页评分栏）位置稳定不随滚动移位。

## Non-Functional Requirements
- **NFR-1** 一致性：同类型元素（按钮、卡片、分隔线、微标签、数字）在所有页面视觉一致。
- **NFR-2** 可读性：正文/释义/例句字号与行高保证长时间阅读舒适；色彩对比满足可读。
- **NFR-3** 性能：不引入额外重依赖；动效优先使用 transform/opacity，不引发布局抖动。
- **NFR-4** 离线：不依赖网络字体或网络资源渲染基础 UI。
- **NFR-5** 无回归：学习闭环（评分/重练/选择题）、收藏、云同步、设置、错词本等现有功能行为不变。

## Constraints
- **Technical**: Taro 4.1.9 + React 18 + TypeScript + SCSS Modules；rpx 单位全页面使用（无固定 px 宽度，避免横溢）；图标为本地 PNG（tabBar 81×81 透明 PNG）；小程序端 `resizable: false`、竖屏。
- **Business**: 项目逻辑主键为「单词::词块」复合键，UI 改造不得影响以该键为单位的进度/收藏/去重；词库走云端 `word_library` 分片，UI 不得内置种子数据覆盖。
- **Dependencies**: 不新增 npm 依赖；复用现有 `classnames`、`@tarojs/components`。
- **Cross-platform**: `process.env.TARO_ENV` 用于区分 weapp/h5；不修改 `dist/` 产物（由构建生成）。

## Assumptions
- 「暖纸活字」方向用户已确认：暖米纸底 + 墨黑 + 朱砂红点缀；衬线作为展示字体被保留（因「活字/letterpress」概念内在需要衬线），但色板、纸感、动效、层级全部重建。
- 用户允许小幅交互逻辑优化（如动效时序、按压反馈），但不改变评分/算法/数据。
- H5 预览端口由 miniapp-builder 插件工作台提供，用于逐页目视验证。

## Acceptance Criteria

### AC-1: 构建通过
- **Type**: `rule`
- **Given**: 改造完成的源码
- **When**: 执行 `npm run build:weapp`（在 `miniprogram` 目录）与 H5 构建
- **Then**: 两者均编译成功，无 TypeScript / SCSS 报错，`dist/` 产物正常生成
- **Pass Condition**: 两条构建命令退出码为 0
- **Evidence**: 构建终端输出

### AC-2: 旧色板彻底清除
- **Type**: `rule`
- **Given**: `miniprogram/src` 源码
- **When**: grep 搜索旧色值 `#14534a`、`#f0f3ee`、`rgba(20, 83, 74`、`rgba(18, 33, 30`、`#eaf0e9`、`#d9c7c1`、`#1b2f2b`、`#0b3730`、`#2f7d70`、`#7c8d87`
- **Then**: 无匹配（注释、`data/words.ts`、`dist/` 除外）
- **Pass Condition**: grep 命中数为 0
- **Evidence**: grep 输出

### AC-3: 单主题
- **Type**: `rule`
- **Given**: 改造后源码
- **When**: 检查「我的」设置抽屉与学习设置抽屉及全局设置
- **Then**: 不存在任何主题选择 / 切换入口；token 只有一套
- **Pass Condition**: 无主题切换 UI，无多套主题变量
- **Evidence**: 源码检查 + H5 目视

### AC-4: 全部页面应用新设计系统
- **Type**: `rule`
- **Given**: H5 预览运行中
- **When**: 逐页打开 home / library / mine / study / favorites / wrongbook / detail
- **Then**: 每页背景为暖米纸、文字为墨黑、强调色为朱砂红，卡片/分隔线/按钮风格统一，无冷调墨松青残留
- **Pass Condition**: 7 页全部呈现暖纸活字风格且功能可交互
- **Evidence**: 逐页截图 / 目视记录

### AC-5: 底部固定区稳定
- **Type**: `rule`
- **Given**: 学习页（study）H5 预览
- **When**: 滚动词卡内容、切换词卡
- **Then**: 底部「查看答案 / 评分 / 下一个」操作栏始终固定在屏幕底部，不随内容滚动移位
- **Pass Condition**: 固定栏位置不随滚动变化
- **Evidence**: H5 交互截图

### AC-6: 无横向溢出
- **Type**: `rule`
- **Given**: H5 预览（375px 宽视口）
- **When**: 逐页检查
- **Then**: 无页面出现水平滚动条，所有元素宽度在视口内
- **Pass Condition**: 7 页均无横向溢出
- **Evidence**: 视口截图

### AC-7: 现有功能无回归
- **Type**: `rule`
- **Given**: 改造后 H5 预览
- **When**: 走通：首页开始学习 → 评分 → 复习选择题作答 → 收藏 → 错词本 → 我的页设置（每日数量/例句数/口音）→ 云同步状态显示
- **Then**: 各功能行为与改造前一致，无报错
- **Pass Condition**: 全链路操作成功，控制台无异常
- **Evidence**: 操作记录

### AC-8: 视觉一致性与专业质感
- **Type**: `rubric`
- **Dimension**: 全局视觉统一度与专业质感（暖纸活字方向的执行完成度）
- **Scale**: 1-5
- **Anchors**: 1 = 风格混乱、大量不一致、像未完成原型；3 = 基本统一但有明显拼凑感或细节粗糙；5 = 高度统一、细节精致、一眼可辨的成熟产品质感
- **Pass Threshold**: >= 4
- **Evidence**: 全页面截图评审

### AC-9: 视觉层次与可读性
- **Type**: `rubric`
- **Dimension**: 信息层级清晰度与长时间阅读舒适度
- **Scale**: 1-5
- **Anchors**: 1 = 层级混乱、重点不明、阅读吃力；3 = 层级可读但重点平淡或对比不足；5 = 主次分明、字号字重对比得当、纸感舒适适合长时间背词
- **Pass Threshold**: >= 4
- **Evidence**: 首页 + 学习页 + 词库页截图评审

### AC-10: 动效与交互反馈质量
- **Type**: `rubric`
- **Dimension**: 动效统一度与按压反馈舒适度
- **Scale**: 1-5
- **Anchors**: 1 = 动效缺失或突兀、按压无反馈；3 = 有动效但不统一或手感生硬；5 = 入场/抽屉/按压反馈统一顺滑、克制自然，无布局抖动
- **Pass Threshold**: >= 4
- **Evidence**: H5 交互录屏 / 操作记录

## Open Questions
- [x] 视觉方向：A · 暖纸活字（用户已确认）
- [x] 主题数量：仅保留一套（用户已确认）
- [x] 范围边界：UI 为主，可小幅优化交互逻辑，不动业务数据与算法（用户已确认）

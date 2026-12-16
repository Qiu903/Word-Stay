# 词住会

以「词块」为最小单位、按间隔复习推进的英语学习微信小程序。学习进度、设置与收藏存储在微信云开发（按用户 openid 隔离），没有自建账号体系；未配置云环境时自动降级为纯本地模式。

## 当前状态（2026-12-13）

- **词库**：3060 个单词 / 5718 个词组 / 17154 条例句，每个词组都有简单 / 正常 / 高级三档例句
- **端**：微信小程序（主）、H5 预览
- **页面（7 个）**：今日、词库、我的（TabBar）+ 学习 / 复习、单词详情、收藏本、错词本
- **能力**：
  - Leitner 6 阶间隔复习（1→1→2→4→7→15→30 天）
  - 每日新学 / 复习上限，可自定义本次词块数量
  - 复习四选一选择题、错词强化、收藏本
  - 单词与词组独立朗读遍数（1–5 遍），词组优先有道 TTS
  - 5 套主题、学习统计与连续天数
  - 云同步、头像昵称、账号注销
- **技术栈**：Taro 4.1.9 + React 18 + TypeScript + SCSS Modules（Webpack5）

## 目录结构

```text
词住会/
├─ miniprogram/                  # 小程序工程（Taro）
│  ├─ src/                       # 源码：pages / components / utils / store / types
│  ├─ cloudfunctions/            # 云函数：deleteAccount
│  ├─ config/                    # Taro 构建配置（dev / prod / index）
│  ├─ dist/                      # 小程序构建产物（不提交）
│  ├─ project.config.json        # 子目录配置（appid 为 touristappid，仅供构建使用）
│  └─ package.json               # 依赖与脚本
├─ data/                         # 词库工作区
│  ├─ words.db                   # SQLite 工作库（draft / generated / published）
│  ├─ words.json                 # 发布快照（只含三档例句齐全的词）
│  ├─ batches/                   # CSV / TSV 生成批次
│  └─ cloud_words_library*.json  # 云端导入产物（JSON Lines / 分片 / 数组备份）
├─ tools/                        # 词库工具链（Python 标准库 + Node）
├─ prototype/                    # 旧版网页原型，仅作历史参考，已停止维护
├─ project.config.json           # 微信开发者工具导入配置（miniprogramRoot 指向 miniprogram/dist）
└─ README.md / 交接工作.md / 词库导入指南.md / 设计文档
```

## 快速开始

### 环境要求

- Node.js 18+（Taro 4 要求）
- 微信开发者工具（稳定版）
- Python 3.11（仅词库工具需要，本项目使用 `D:\Miniconda2\envs\Word_env\python.exe`）

### 小程序端

```powershell
cd "d:\Trae all documents\MyTryNow\词住会\miniprogram"
npm install
npm run typecheck        # tsc --noEmit，0 错误才继续
npm run build:weapp      # 产物输出到 miniprogram/dist
```

微信开发者工具导入**仓库根目录**（根 `project.config.json` 的 `miniprogramRoot` 已指向 `miniprogram/dist`）。

> ⚠️ 不要单独导入 `miniprogram/` 目录：它的 `project.config.json` 里 appid 是 `touristappid`，云开发、预览、上传都不可用。

> 首次导入还需在开发者工具「详情 → 本地设置」中：勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」，调试基础库选 `3.10.3`。这两项保存在本地 `project.private.config.json`（已从 git 移除跟踪），换电脑后需重新设置，否则音频下载会被域名校验拦截。

### H5 预览

```powershell
npm run build:h5         # 产物输出到 miniprogram/dist-h5
```

## 云开发配置

环境 ID 写在 [miniprogram/src/config/cloud.ts](miniprogram/src/config/cloud.ts)。三个集合与权限：

| 集合 | 权限 | 用途 |
| --- | --- | --- |
| `user_state` | 仅创建者可读写 | 学习进度、设置、每日活跃（按分片存储） |
| `user_profile` | 仅创建者可读写 | 昵称、头像 fileID |
| `word_library` | 所有用户可读、仅创建者可写 | 云端词库（按首字母 + 体积拆成多个文档） |

云函数：`cloudfunctions/deleteAccount`（注销账号，先删头像文件再删文档）。

未配置云环境或初始化失败时，应用自动退回本地缓存，不阻塞学习功能。

## 词库数据流

```text
CSV / TSV 批次
      ↓ csv_to_words.py --merge
data/words.json（发布快照）
      ↓ words_db.py import-json
data/words.db（SQLite 工作库）
      ↓ export_cloud_words.py
data/cloud_words_library*.json
      ↓ 云开发控制台导入
云数据库 word_library → 小程序端按需拉取并本地缓存
```

`prototype/data.js` 由 `build_data.py` 生成，只服务旧版网页原型，小程序不依赖它。

### 校验与导入命令

```powershell
$PY = "D:\Miniconda2\envs\Word_env\python.exe"
cd "d:\Trae all documents\MyTryNow\词住会"

& $PY tools\validate_words.py                          # 校验 words.json
& $PY tools\words_db.py check-json data\words.json     # 工作库与发布快照是否一致
& $PY tools\csv_to_words.py --input data\batches\ai-batch-XX.tsv --output data\words.json --merge
& $PY tools\export_cloud_words.py                       # 生成云端导入文件
```

云端导入注意：

- 控制台**只接受 `.json` / `.csv`**，`.jsonl` 会被拒绝；
- 单文档 ≤ 80KB、单文件超过 1.5MB 会自动拆成 `part1.json`、`part2.json`…，按顺序逐个导入；
- 导入前先清空 `word_library` 集合，避免新旧文档并存；
- 客户端只在云端 `version` 变大时刷新缓存，**同一天重复导入需用 `--version` 递增**（例如 `2026-12-13-2`）。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run typecheck` | TypeScript 类型检查（忽略 node_modules 类型） |
| `npm run build:weapp` | 构建微信小程序 |
| `npm run dev:weapp` | 监听构建微信小程序 |
| `npm run build:h5` | 构建 H5 预览 |
| `& $PY tools\validate_words.py` | 词库结构校验 |
| `& $PY tools\export_cloud_words.py` | 导出云端词库 |
| `& $PY tools\serve_nocache.py` | 旧版原型的本地服务器（仅历史参考） |

## 已知限制

- **种子词库**：`src/data/words.ts` 内置 24 个示例词，仅在云端尚未就绪的 3 秒内兜底展示；正式数据始终以云端为准。
- **分页拉取**：云端词库当前拆成 74 个文档，客户端每页取 8 个，冷启动约 10 次查询；有本地缓存时不再重复拉取。
- **本地缓存**：按首字母存储，单个字母超过 400KB 会再按体积拆成 `a`、`a2` 等分片（与云端分片命名一致），避免撞上微信单 key 1MB 上限。
- **朗读**：有道为主源，百度为备用源；百度在开发者工具中常返回 HTML，代码会识别并跳过。
- **内容质量**：校验器只能保证结构、长度、词组形式，判断不了「这个词块是否值得背」，AI 批量生成的批次仍建议抽查。
- **旧原型**：`prototype/` 是 Taro 改造前的网页版，数字与页面均已过时，仅供历史对照。
- **依赖审计**：`npm audit` 会报告 100+ 项告警（生产树 32 项，其中 7 项 critical），全部来自 Taro 4.1.9 工具链（`websocket-driver`、`sockjs`、`lodash-es`、`swiper`）。已确认这些包不会进入 `dist` / `dist-h5` 产物，小程序沙箱也没有 Node/WebSocket 服务端能力，因此不影响终端用户；升级 Taro 4.3.x 时需一并解决并做全页面回归。本地 H5 dev server 请勿暴露到公网。

## 数据来源与许可

- 词表：ECDICT（MIT License，© skywind3000）。
- 例句与词块：自制 + 批量生成，使用时建议抽查；外部语料需按对应许可署名。

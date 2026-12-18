# 词住会

以「词块」为最小单位、按间隔复习推进的英语学习微信小程序。学习进度、设置与收藏存储在微信云开发（按用户 openid 隔离），没有自建账号体系；未配置云环境时自动降级为纯本地模式。

## 当前状态（2026-12-18）

- **词库**：3060 个单词 / 5718 个词组 / 17154 条例句，每个词组都有简单 / 正常 / 高级三档例句
- **端**：微信小程序（主）、H5 预览
- **页面（9 个）**：今日、词库、我的（TabBar）+ 学习 / 复习、单词详情、收藏本、错词本、拍照识词、生词本
- **能力**：
  - Leitner 6 阶间隔复习（1→1→2→4→7→15→30 天）
  - 每日新学 / 复习上限，可自定义本次词块数量
  - 复习四选一选择题、错词强化、收藏本
  - 单词与词组独立朗读遍数（1–5 遍），词组优先有道 TTS
  - 拍照识别手写英文单词（整页切分 + CNN+CTC 词级模型 + 词表纠错），自动略去疑似乱码词，识别结果可校对、选候选词、手动补加漏识别单词并保存为可编辑的生词卡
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
├─ 模型移交/                     # 手写单词识别模型与代码（另工作区训练产物，含交接说明）
│  ├─ 模型/                      # word_ctc.pt / word_ctc.onnx / charset.json
│  ├─ 代码/                      # page_ocr.py 等源码 + serve.py 本地 HTTP 服务
│  ├─ 词表/                      # lexicon_general.txt / lexicon_cizhuhui.txt
│  └─ 验证样例/                  # 真实页面照片与词图真值
├─ prototype/                    # 旧版网页原型，仅作历史参考，已停止维护
├─ project.config.json           # 微信开发者工具导入配置（miniprogramRoot 指向 miniprogram/dist）
└─ README.md / 交接工作.md / 词库导入指南.md / 设计文档
```

## 快速开始

### 环境要求

- Node.js 18+（Taro 4 要求）
- 微信开发者工具（稳定版）
- Python 3.11（仅词库工具需要，本项目使用 `D:\Miniconda2\envs\Word_env\python.exe`）
- Python 3.10（手写识词服务需要，使用 `D:\Miniconda2\envs\skl_env\python.exe`，已装 torch / pillow / numpy）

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

## 手写识词（拍照识词）

拍照识词由 `模型移交/` 里的词级 CNN+CTC 模型与整页切分代码提供能力，通过本机 Python HTTP 服务对接小程序。模型规格、指标与已知限制见 [模型移交/交接说明.md](模型移交/交接说明.md)。

### 启动识别服务

```powershell
$PY = "D:\Miniconda2\envs\skl_env\python.exe"
cd "d:\Trae all documents\MyTryNow\词住会\模型移交\代码"
& $PY serve.py              # 默认 127.0.0.1:8765，仅本机/开发者工具使用
```

- 依赖：`skl_env` 里已有的 torch / pillow / numpy，无需额外安装；服务只使用 Python 标准库 + 这些依赖。
- 接口：`GET /api/health`、`POST /api/page-ocr`（`image` + `layout=wordbook|general` + `lexicon_id=cizhuhui|general|none`，返回 `filtered_count` 为略去的疑似无效词数量）、`POST /api/word-ocr`（单张词图，返回 `valid` 标记）。
- 词表：`词表/lexicon_cizhuhui.txt` 由 `data/words.json` 的 3060 个词与 `lexicon_general.txt` 合并而成（12,089 词），作为默认纠错词表；`evaluate.py` 口径下 4ae 样例页 25 词 WRA 0.400（贪心 0.240）。
- 乱码过滤：`词表/english_words.txt`（274k 英文单词，来自 npm `word-list`，MIT，许可文件见同目录 `english_words.LICENSE.txt`）与纠错词表合并成存在性词典（275,282 词），只用于判断识别结果是不是真实单词，不参与纠错候选；`dDu`、`dNB`、`hawdlicqff` 这类不存在的词会在服务端直接略去（4ae 样例页 25 个词块保留 18 个、略去 7 个），不会展示给用户。
- 真机预览：电脑与手机连同一 Wi-Fi，用 `& $PY serve.py --host 0.0.0.0` 启动（会打印局域网地址），再把 [miniprogram/src/config/ocr.ts](miniprogram/src/config/ocr.ts) 的 `OCR_API_BASE` 改成电脑局域网 IP 后重新构建。正式上线需把服务部署到已备案的 HTTPS 域名（或微信云托管）。

### 小程序内使用

1. 进入「我的 → 手写识词 → 拍照识词」，选择「单词本」或「普通页面」版面；
2. 拍照或从相册选一张手写单词本照片，点「开始识别」；
3. 在识别结果里点候选词替换、直接修改输入框，或移除不需要的行；词库已收录的词会显示核心词块与释义；不像真实英文单词的乱码会自动略去，页面会提示略去了几个；
4. 页面底部有「手动添加」输入框，可以把没识别上的单词/词组补进列表（例如人名或模型漏掉的词），和识别结果一起保存；
5. 点「保存到生词本」，生成可继续修改/移除的生词卡；生词本随 `user_state` 的 meta 文档云同步，词库已收录的卡片可点进单词详情页学习。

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
| `cd 模型移交\代码; & 'D:\Miniconda2\envs\skl_env\python.exe' serve.py` | 启动手写识词本地服务（默认 127.0.0.1:8765） |
| `& $PY tools\serve_nocache.py` | 旧版原型的本地服务器（仅历史参考） |

## 已知限制

- **种子词库**：`src/data/words.ts` 内置 24 个示例词，仅在云端尚未就绪的 3 秒内兜底展示；正式数据始终以云端为准。
- **分页拉取**：云端词库当前拆成 74 个文档，客户端每页取 8 个，冷启动约 10 次查询；有本地缓存时不再重复拉取。
- **本地缓存**：按首字母存储，单个字母超过 400KB 会再按体积拆成 `a`、`a2` 等分片（与云端分片命名一致），避免撞上微信单 key 1MB 上限。
- **朗读**：有道为主源，百度为备用源；百度在开发者工具中常返回 HTML，代码会识别并跳过。
- **内容质量**：校验器只能保证结构、长度、词组形式，判断不了「这个词块是否值得背」，AI 批量生成的批次仍建议抽查。
- **旧原型**：`prototype/` 是 Taro 改造前的网页版，数字与页面均已过时，仅供历史对照。
- **手写识词**：当前只识别英文手写（字母、`'`、`-`），中文释义与中文手写不识别；`wordbook` / `general` 版面需用户手动选择；模型对跨书写者、连笔、混排句子页泛化有限；词表纠错可能把生僻词改成常见词，结果页保留「原识别」与候选词供用户改回；乱码过滤会把词典外的专有名词（如人名 `Gilmour`）一并略去，需要时用页面底部「手动添加」补回。识别服务目前面向本地开发/演示，未做鉴权与公网部署；单页 CPU 约数秒。
- **依赖审计**：`npm audit` 会报告 100+ 项告警（生产树 32 项，其中 7 项 critical），全部来自 Taro 4.1.9 工具链（`websocket-driver`、`sockjs`、`lodash-es`、`swiper`）。已确认这些包不会进入 `dist` / `dist-h5` 产物，小程序沙箱也没有 Node/WebSocket 服务端能力，因此不影响终端用户；升级 Taro 4.3.x 时需一并解决并做全页面回归。本地 H5 dev server 请勿暴露到公网。

## 数据来源与许可

- 词表：ECDICT（MIT License，© skywind3000）。
- 例句与词块：自制 + 批量生成，使用时建议抽查；外部语料需按对应许可署名。

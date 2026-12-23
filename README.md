# 词块随身记

以「词块」为最小单位、按间隔复习推进的英语学习微信小程序。学习进度、设置与收藏存储在微信云开发（按用户 openid 隔离），没有自建账号体系；未配置云环境时自动降级为纯本地模式。

## 当前状态（2026-12-22）

- **词库**：3060 个单词 / 5718 个词组 / 17154 条例句，每个词组都有简单 / 正常 / 高级三档例句
- **端**：微信小程序（主）、H5 预览
- **页面（11 个）**：今日、词库、我的（TabBar）+ 学习 / 复习、单词详情、收藏本、错词本、拍照识词、生词本、纠错反馈、体验反馈
- **能力**：
  - Leitner 6 阶间隔复习（1→1→2→4→7→15→30 天）
  - 每日新学 / 复习上限，可自定义本次词块数量
  - 复习四选一选择题、错词强化、收藏本
  - 单词与词组独立朗读遍数（1–5 遍），词组优先有道 TTS
  - 拍照识别手写英文单词（整页切分 + CNN+CTC 词级模型 + 词表纠错），已部署到微信云托管并通过 `callContainer` 免域名调用；自动略去疑似乱码词，未收录词可查离线词典释义/拼写校验，识别结果可校对、选候选词、手动补加并保存为可编辑生词卡
  - 单一「暖纸活字」主题、学习统计与连续天数
  - 云同步、头像昵称、账号注销
  - 纠错反馈（学习页菜单 → 纠错，或「我的」→ 纠错反馈）与体验反馈（「我的」→ 体验反馈）统一经云函数 `submitFeedback` 校验后写入 `word_feedback` / `app_feedback`，作者在云开发控制台查看；30 秒冷却与相同内容 24 小时去重由云函数执行（`feedback_limits` 记录），客户端只做提交锁与即时提示
- **技术栈**：Taro 4.3.3 + React 18 + TypeScript + SCSS Modules（Webpack5）；手写识词服务为 Python 3.10 + PyTorch CPU + Pillow/NumPy

## 目录结构

```text
词块随身记/
├─ miniprogram/                  # 小程序工程（Taro）
│  ├─ src/                       # 源码：pages / components / utils / store / types
│  ├─ cloudfunctions/            # 云函数：submitFeedback（反馈校验/频控/写入）、deleteAccount（注销）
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
├─ 模型移交/                     # 手写单词识别模型、代码与云端部署文件
│  ├─ 模型/                      # word_ctc.pt / word_ctc.onnx / word_ctc.int8.onnx / charset.json / model_meta.json
│  ├─ 代码/                      # serve.py（分片/异步/词典接口）、page_ocr.py 等源码、tests/、miniapp_reference/
│  ├─ 词表/                      # lexicon_cizhuhui.txt / lexicon_general.txt / english_words.txt
│  │                             # dict_compact.json（离线英汉释义，ECDICT 159,572 词）及许可文件
│  ├─ 验证样例/                  # 真实页面照片与词图真值
│  ├─ 交接说明.md                # 模型训练/数据/评测/交接细节
│  ├─ Dockerfile / .dockerignore # 云托管镜像构建（python:3.10-slim + CPU torch + 非 root 用户）
│  └─ cloudbaserc.json           # CloudBase MCP 部署配置（envId / 服务名）
├─ 品牌设计/                     # logo、搜一搜海报等品牌素材（PNG/SVG/HTML）
├─ prototype/                    # 旧版网页原型，仅作历史参考，已停止维护
├─ project.config.json           # 微信开发者工具导入配置（miniprogramRoot 指向 miniprogram/dist）
└─ README.md                     # 项目总说明（模型细节见 模型移交/交接说明.md）
```

## 快速开始

### 环境要求

- Node.js 18+（Taro 4 要求）
- 微信开发者工具（稳定版）
- Python 3.11（仅词库工具需要，本项目使用 `D:\Miniconda2\envs\Word_env\python.exe`）
- Python 3.10（手写识词服务需要，使用 `D:\Miniconda2\envs\skl_env\python.exe`，已装 torch / pillow / numpy）

### 小程序端

```powershell
cd "d:\Trae all documents\MyTryNow\词块随身记\miniprogram"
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

拍照识词是一套**端到端手写英文单词识别模块**：小程序拍照 → 云端云托管 OCR 服务（整页切分 + 词级 CNN+CTC 模型 + 词表纠错 + 乱码过滤）→ 离线词典补全释义/拼写校验 → 生词本。模型训练、数据与评测细节见 [模型移交/交接说明.md](模型移交/交接说明.md)。

### 整体链路

```text
小程序「拍照识词」页
  ├─ 选图/拍照 → wx.compressImage 压到 1600px 宽 JPEG（质量 80；仍过大降到 1200px/70）
  ├─ 读文件转 base64 → 按 80,000 字符分片（每片请求体约 80KB < callContainer 100KB 上限）
  ├─ wx.cloud.callContainer POST /api/page-ocr-chunk（X-WX-SERVICE: cizhuhui-ocr）
  │     └─ 云端收齐分片 → base64 解码 → 起后台线程识别 → 返回 job_id
  ├─ 每 0.8~1.2s 轮询 GET /api/page-ocr-result/<job_id>（单次请求很小，不受 15 秒网关超时限制）
  ├─ 结果展示：词库已收录 → 核心词块 + 释义；未收录 → POST /api/word-lookup 补音标/释义/合法性
  ├─ 候选词替换 / 输入框修改 / 移除 / 手动补加
  └─ 保存到生词本（本地存储 + user_state meta 云同步）
```

### 识别模型

| 项目 | 内容 |
| --- | --- |
| 模型结构 | 词级 **CNN + CTC**（`WordCTCModel`，无 RNN，便于导出 ONNX）。4 个 ConvBlock 逐层下采样后接 `collapse` 卷积、Dropout(0.1)、1×1 分类头；输出 `[B, 32, 55]` |
| 输入 / 输出 | 输入固定 `1×1×32×128` 灰度词图；输出 32 个时间步 × 55 类（54 个字符 + CTC blank：`a-z A-Z ' -`） |
| 规模 | 约 1.3M 参数；`word_ctc.pt` 5.3MB；另导出 `word_ctc.onnx`（FP32，5.3MB，opset 11）与实验性 `word_ctc.int8.onnx`（端侧未验证） |
| 识别粒度 | **单个手写英文单词**（不是整句、不识别中文手写）；连字符/撇号词可识别 |
| 训练与数据 | 自建数据管线（`src/train*.py`、`make_font_data.py`、`prepare_iam*.py` 等），字体合成 + IAM 手写数据；本地训练/回归环境为 `D:\Miniconda2\envs\skl_env\python.exe`（torch 2.4.1、Pillow 12.3.0、NumPy 2.2.6）；云端依赖固定版本见部署表与 `requirements.txt` |
| 评测基线 | `evaluate.py` 口径下，4ae 验证样例页 25 个词块 WRA 0.400（贪心解码 0.240）；端到端可识别字体/手写样本见 `验证样例/` |

#### 整页识别流程（`模型移交/代码/src/page_ocr.py`）

1. **图像预处理**：按 EXIF 方向校正并转灰度，最长边预缩到 2400px（避免高分辨率照片在浮点运算时打满 1G 实例内存）→ 中值滤波去噪 → 倾斜校正 → 白场归一化（按行/列高分位数估计纸张白场，解决阴影暗角）→ Otsu 二值化 → 格线清除。返回的词框坐标会映射回上传页的原始像素尺寸。
2. **版面切分**：水平投影切行 → 行内垂直投影切词（自动搜索切分参数、过滤装饰框）。`layout=wordbook`（默认）只取每行左侧英文词块，适合「行首英文 + 右侧中文释义」的单词本；`layout=general` 识别每行多个词。
3. **逐词识别**：每个切好的词图送 `WordCTCModel`，贪心 CTC 解码得到文本与置信度。
4. **词表纠错**（`src/lexicon.py`）：按编辑距离 ≤2、top-k=3 把结果拉回词表；3 个字母以内不纠错，大小写不敏感，保留原识别与候选供用户改回。默认词表 `lexicon_cizhuhui.txt`（词块随身记词库 3060 词 ∪ 通用词表 10742 词 = 12,089 词）。
5. **乱码过滤**：`english_words.txt`（274k 英文单词，来自 npm `word-list`，MIT，许可见 `english_words.LICENSE.txt`）与纠错词表并集为存在性词典（275,282 词），只判断「是不是真实英文单词」、不参与纠错。`dDu`、`dNB`、`hawdlicqff` 这类无效结果直接略去，响应里返回 `filtered_count`（4ae 样例页在 2026-12-23 的修复后本地抽查中保留 20 个有效词；单张样例，不代表整体准确率）。
6. **离线词典释义**：`词表/dict_compact.json`（从 ECDICT 精简的 159,572 个常用词，MIT，许可见 `ecdict.LICENSE.txt`，约 10.8MB）随服务加载；`POST /api/word-lookup` 返回 `valid / phonetic / translation`。用于给「词库未收录但真实存在」的词补音标与中文释义，并把根本不存在的词标成「疑似拼写错误」。

#### 词表分工与纠错逻辑

**四类词表/词典各管什么**

| 文件（`模型移交/词表/`） | 词数 | 作用 | 是否参与纠错 |
| --- | --- | --- | --- |
| `lexicon_cizhuhui.txt` | 12,089 | 默认纠错词表 = 词块随身记词库 3,060 词 ∪ 通用词表 10,742 词（去重） | ✅ 拍照识词默认使用（小程序固定传 `lexicon_id: 'cizhuhui'`） |
| `lexicon_general.txt` | 10,742 | 备用通用纠错词表 | ✅ 仅当显式传 `lexicon_id='general'` |
| `english_words.txt` | 274,137 | 英文存在性词典（npm `word-list`，MIT） | ❌ 只用于乱码过滤，判断结果是不是真实英文单词 |
| `dict_compact.json` | 159,572 | 离线英汉释义词典（ECDICT 精简，MIT，约 10.8MB） | ❌ 只用于音标/中文释义/拼写校验（`/api/word-lookup`） |

> 传 `lexicon_id='none'` 时不做词表纠错，但乱码过滤仍然生效；`serve.py` 与`page_ocr.py` 里 `max_distance=2`、`topk=3`。

**纠错算法（[`src/lexicon.py`](模型移交/代码/src/lexicon.py)）**

1. 按长度分桶建索引，对原始识别文本找编辑距离最近的词表词，距离相同时优先「词长更接近 → 更短 → 字典序更小」，保证结果可复现；
2. 按词长限制可改距离：**≤3 个字母不纠错**；**4 个字母最多改 1 个字符**；**≥5 个字母最多改 2 个字符**；
3. 距离为 2 时要求候选词与原词**长度一致**（长度变化往往是另一个词而非笔误）；
4. 取最近的一个作为纠正结果（`text`），同时返回最多 3 个候选（`candidates`）与原始识别 `text_raw`；
5. 大小写还原原识别模式（`Twist` / `TWIST` / `twist`）；原词已在词表中（距离 0）时规范为词表小写写法；
6. 找不到候选时原样返回 `text = text_raw`、候选为空。

**结果页行为**

- 被纠错或低置信的词会显示候选词条；点任意候选或「原识别 xxx」都会切回对应文本，并立即重新查询词典补上音标/释义/合法性（按词缓存，点回原来的词会即时恢复，不会出现“点走再点回就没释义”）；
- 词库已收录的词展示核心词块与释义；词库未收录但词典有释义的词展示「真实单词 · 词库未收录」+ 音标 + 词典释义；词典里也没有释义时按真实词（`valid` 来自 `english_words` 校验）显示，释义留空；`valid=false` 时显示「疑似拼写错误」提示校对；
- 手动修改输入框失焦、手动添加的词也会触发同样的词典查询；
- 需注意：纠错只作用于词表内的词。手写的生僻词/人名如果不在 `lexicon_cizhuhui` 中，可能被改成最近的词表词，也可能保留原样但被乱码过滤略去；被改错的词可点「原识别」或候选改回，漏掉的可用页面底部「手动添加」补回。

### 服务端接口（`模型移交/代码/serve.py`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/`、`/api/health` | 健康检查（公开，供云托管探活）：只返回 `{"ok":true,"service":"cizhuhui-ocr"}`，不暴露模型/设备/词表信息 |
| POST | `/api/page-ocr` | 同步整页识别。支持 `multipart/form-data`（`image`）或 `application/json`（`image_base64`），可选 `layout`、`lexicon_id`（`cizhuhui` / `general` / `none`）、`filename`；返回 `words[]`、`filtered_count`、`elapsed_ms` 等 |
| POST | `/api/word-ocr` | 单张词图识别（`image` + `lexicon_id`），返回 `text_raw / text / corrected / confidence / candidates / valid` |
| POST | `/api/page-ocr-chunk` | **分片上传**（JSON）：`upload_id / chunk_index / chunk_total / chunk_base64 / layout / lexicon_id / filename`。未收齐返回 `{received, chunk_total}`；最后一片收齐并解码后提交有界后台推理队列，返回 `{job_id, status:"pending"}` |
| GET | `/api/page-ocr-result/<job_id>` | 查询异步任务：`{status:"pending"}` / `{status:"done", result:<page-ocr 结果>}` / `{status:"error", error}`；只能用自己的 openid 查询（不存在或非本人返回 404「任务不存在或已过期」），执行完 15 分钟后过期 |
| POST | `/api/word-lookup` | JSON `{ "words": ["abide", ...] }`（≤30 个、每个 ≤60 字符）：返回 `{word, valid, phonetic, translation}`，用于识别结果页与生词本的语义标注 |

**为什么有分片和异步？** 微信 `wx.cloud.callContainer` 有两个硬限制：单次请求包 ≤100KB、网关超时 ≤15 秒（官方 FAQ 明确不能塞图片）。因此小程序端先把图压到约 0.4~0.6MB，再按 80,000 字符 base64 分片（每片 JSON 请求体约 80,160B），服务端拼好后把识别放进有界后台推理队列（0.5核1G 下单页约 13~15 秒），客户端轮询结果，每次轮询只是一个很小的 GET。所有响应包都远小于 1MB 上限（识别结果约 4KB）。同步识别接口仍受网关 15 秒超时限制，小程序端不要用它上传整页。

### 云端部署（腾讯云 CloudBase 云托管）

| 项目 | 当前值 |
| --- | --- |
| 服务 | `cizhuhui-ocr`（环境 `cloud1-d4gda1doc74a9ff54`，地域上海） |
| 版本 | `cizhuhui-ocr-011`（镜像 `...:cizhuhui-ocr-011-20261223111948`；2026-12-23 构建并发布，状态 `normal`，流量 100%，旧版 `010` 流量 0%） |
| 默认域名 | `https://cizhuhui-ocr-368746-11-1557516514.sh.run.tcloudbase.com`（仅测试用；**已关闭公网访问**，浏览器/curl 返回 403 `SERVICE_FORBIDDEN`） |
| 访问方式 | 仅 `MINIAPP`：小程序通过 `wx.cloud.callContainer`（`config.env = cloud1-...`、`header["X-WX-SERVICE"] = "cizhuhui-ocr"`）走微信内部通道调用，**无需配置服务器合法域名**；微信网关自动注入 `X-WX-OPENID` 等用户信息头 |
| 规格 | 0.5核 1GB（推理约 13~15s/页；想更快可在控制台升 1核2G）；最小实例 0、最大实例 1；持续 30 分钟无请求自动缩容到 0 |
| 镜像 | 实际依赖：`python:3.11-slim` + CPU 版 `torch==2.4.1` + `pillow==13.0.0` + `numpy==2.2.6`（Pillow 13 要求 Python ≥3.11）；2026-12-23 云端构建日志已确认安装 `cp311` wheel，以非 root 用户 `appuser`(uid 10001) 运行 |
| 端口 | 8080 |
| 环境变量 | 不需要配置任何鉴权 token（旧 `OCR_AUTH_TOKEN`、`OCR_REQUIRE_OPENID` 已废弃并从代码移除，请从云托管环境变量里删除）；可选：`OCR_HOST`、`PORT/OCR_PORT`、`OCR_MODEL`、`OCR_LEXICON_DIR`、`OCR_DICT_PATH`、`OCR_DEVICE`、`OCR_CORS_ORIGIN`；`OCR_DEV_ALLOW_ANONYMOUS` 仅本地调试用，云托管**严禁**设置 |
| 部署包 | 当前直接以 `模型移交/` 目录作为构建上下文（`模型移交/Dockerfile` 引用 `代码/serve.py`、`代码/src/`、`模型/word_ctc.pt`、`词表/`）；旧版 `cizhuhui-ocr-deploy.zip` 已删除 |

**部署/更新方式**

- 当前实际方式（CloudBase MCP，本机已登录授权）：`manageCloudRun deploy` 指向 `模型移交/` 目录（`BuildDir="."`、`Dockerfile="Dockerfile"`），并在 `serverConfig` 里带上 `EnvParams`、`OpenAccessTypes:["MINIAPP"]`、规格 0.5核1G、最小 0 最大 1、端口 8080；部署后用 `queryCloudRun detail` 核验版本、状态、访问类型、实例数与环境变量（当前 `EnvParams` 为空对象 `{}`）。
- 控制台方式：云托管 → 服务 `cizhuhui-ocr` → 新建版本 → 上传按 `模型移交/` 目录布局重新打包的代码包；Dockerfile 选「有」名称 `Dockerfile`（或 `模型移交/Dockerfile`），构建目录 `模型移交`，服务端口 8080；删除旧环境变量 `OCR_AUTH_TOKEN`、`OCR_REQUIRE_OPENID`（不要设置 `OCR_DEV_ALLOW_ANONYMOUS`）；最小 0 最大 1（上传/任务状态为进程内存储，必须保持最大实例 1）。
- 每次部署/改配置都会触发新版本并让实例至少再运行 30 分钟（缩容冷却），频繁部署会增加核时消耗。

**监控告警（腾讯云可观测平台，已配置）**

统一通知模板 `cizhuhui-alerts`（短信 + 邮件，接收人为主账号），通知频率 1 小时/条：

| 策略 | 命名空间 / 对象 | 条件 |
| --- | --- | --- |
| `cizhuhui-ocr-interface-error` | 云托管服务 `cizhuhui-ocr` | 5 分钟内接口错误数 ≥ 1 |
| `cizhuhui-ocr-qps-abnormal` | 云托管服务 `cizhuhui-ocr` | 5 分钟内访问数 > 100（疑似被刷） |
| `cizhuhui-ocr-memory-high` | 云托管服务 `cizhuhui-ocr` | 1 分钟内存使用率 ≥ 90% |
| `cizhuhui-resourcepoint-burst` | 云开发环境资源点 | 5 分钟资源点消耗突增 ≥ 100 点 |
| `cizhuhui-resourcepoint-ratio-80` | 云开发环境资源点 | 资源点用量 ≥ 80% |
| `cizhuhui-resourcepoint-payg` | 云开发环境资源点 | 开始产生按量付费资源点 |

### 安全加固（2026-12-20 安全体检，2026-12-23 二轮加固）

- **身份鉴权**：客户端不再保存任何共享密钥。服务只信任微信云托管网关在 `callContainer` 请求中注入的 `X-WX-OPENID`（或 `X-WX-FROM-OPENID`）请求头；缺少身份头的业务请求一律返回 401，任务/上传状态按 openid 归属校验，换人查询返回 404「任务不存在或已过期」。
- **访问范围**：云托管访问类型必须保持仅 `MINIAPP`，不要绑定公网域名；服务按 `X-WX-OPENID` 限流；本地匿名开发模式（`OCR_DEV_ALLOW_ANONYMOUS=1`）只按 IP 限流，只能在 127.0.0.1 本机调试使用。
- **限流与并发上限**（进程内存滑动窗口）：`/api/page-ocr`、`/api/word-ocr` 每个身份 ≤6 次/分；分片 ≤120 次/分、发起识别 ≤6 次/分、结果轮询 ≤180 次/分、词典查询 ≤120 次/分。读请求体与推理分池：轻量请求 8 槽，同步 OCR 读体 2 槽；所有重推理统一进容量 4 的有界 FIFO 队列（默认 1 个 worker，排队+运行合计不超过 4，满了返回 429/503）。队列容量只在 worker 真正完成推理后释放；排队任务 2 分钟未完成标记超时（超时后的迟到结果丢弃）；同时在传上传 ≤8（同一用户 ≤2，超出淘汰本人最旧分片）；单连接读写超时 30 秒，15 秒请求体读取总截止时间（防慢速 POST），listen backlog=64。
- **幂等**：`upload_id` 按 `(openid, upload_id)` 隔离，收齐分片后保留 `upload_id → job_id` 映射（TTL 10 分钟），同一用户重发最后一片会拿回同一个 `job_id`，不会重复起任务；不同用户使用相同 upload_id 互不可见。
- **输入限制**：单图 ≤8MB、分辨率 ≤800 万像素（只读图片头校验，防解压炸弹），整页在进入 NumPy 前预缩到最长边 2400px 并把词框映射回原尺寸；单次请求体上限：词典查询 64KB、分片 128KB、同步 OCR 8MB；单片 base64 ≤100,000 字符、分片数 ≤100；分片序号/总数必须是有限整数；临时文件后缀白名单、识别后立即删除；`torch.load(..., weights_only=True)`。
- **身份头边界**：`X-WX-OPENID` 依赖云托管网关注入，应用无法独立验签，因此必须保持访问类型仅 `MINIAPP`、禁止公网访问；发布后需重新核对线上没有设置 `OCR_DEV_ALLOW_ANONYMOUS`。这是部署条件，不是应用层已能自证的安全边界。
- **信息暴露**：对外只返回统一中文错误提示（“识别失败，请稍后重试”等），详细异常只写服务端日志；日志过滤只记录数量，不打印用户手写字词；`/api/health` 只返回 `{ok, service}`；响应带 `Cache-Control: no-store` 与 `X-Content-Type-Options: nosniff`。
- **CORS**：默认关闭，只有配置 `OCR_CORS_ORIGIN` 时才按指定来源放行。
- **容器**：非 root 用户运行；访问类型仅 `MINIAPP`，公网域名 403。

### 小程序端实现

- 配置 [miniprogram/src/config/ocr.ts](miniprogram/src/config/ocr.ts)：只保留 `OCR_CLOUD_ENV`（= `CLOUD_ENV_ID`）与 `OCR_CLOUD_SERVICE='cizhuhui-ocr'`。识别与查词全部走 `wx.cloud.callContainer`，不再有公网域名/共享 token/本地回退通道。
- 识词页 [miniprogram/src/pages/scan/index.tsx](miniprogram/src/pages/scan/index.tsx)：压缩图片 → 读取 base64 → 分片上传（`recognizePageByCloud`）→ 轮询结果；识别/手动添加/切换候选词/输入框失焦后调用 `lookupWords` 补全释义（按词缓存，点回原词即时恢复）；结果项展示：词库已收录 → 核心词块 + 释义；真实但未收录 → “真实单词 · 词库未收录” + 音标 + 词典释义（词典无释义时留空）；词典也查不到 → 红字“疑似拼写错误”提示校对；候选词、原识别回退、手动添加、保存到生词本；顶部显示服务在线状态与模式（云托管 `cizhuhui-ocr`）。
- 词典查询封装 [miniprogram/src/utils/ocrLookup.ts](miniprogram/src/utils/ocrLookup.ts)：批量（每批 ≤30 词）查询，走 `callContainer /api/word-lookup`，带 10 秒超时；返回 `{ items, failed }` 区分“查不到”和“请求失败”，失败不写缓存也不阻塞识别。
- 生词本 [miniprogram/src/pages/notebook/index.tsx](miniprogram/src/pages/notebook/index.tsx) 与 [miniprogram/src/utils/notebook.ts](miniprogram/src/utils/notebook.ts)：`NotebookWord` 增加可选 `phonetic / translation / valid` 字段（随 `user_state` meta 云同步，按 id + updatedAt 合并）；打开生词本时对缺少词典信息的卡片（含历史卡片）自动调用 `lookupWords` 回填并保存；未收录但真实存在的词显示音标和“词典释义：…”，词典查不到的词显示“疑似拼写错误”提示修改。
- 多词词组目前只做逐词合法性校验、暂不提供词组释义（显示“词组卡片”）。

### 本地开发与调试

```powershell
$PY = "D:\Miniconda2\envs\skl_env\python.exe"
cd "d:\Trae all documents\MyTryNow\词块随身记\模型移交\代码"

# 本机开发：默认 127.0.0.1:8765。本地匿名调试必须显式开启（仅按 IP 限流，只限本机使用）：
$env:OCR_DEV_ALLOW_ANONYMOUS='1'
& $PY serve.py

# 模拟云端身份：不设 OCR_DEV_ALLOW_ANONYMOUS，请求需带 X-WX-OPENID（由云托管网关注入）
Remove-Item Env:OCR_DEV_ALLOW_ANONYMOUS -ErrorAction SilentlyContinue
& $PY serve.py --host 127.0.0.1 --port 8765

# 本地接口调试示例（分片/异步流程）
# 1) POST /api/page-ocr-chunk 逐片上传，最后一片返回 job_id
# 2) GET  /api/page-ocr-result/<job_id> 轮询到 status=done
# 3) POST /api/word-lookup {"words":["abide","blorpt"]} 验证 valid/phonetic/translation
```

真机与线上只走云端 `callContainer`（身份由云托管网关注入，不需要配置服务器合法域名）；客户端已没有局域网 IP/回退地址可填，本地服务只用于在电脑上调试接口。

### 小程序内使用

1. 进入「我的 → 手写识词 → 拍照识词」，选择「单词本」或「普通页面」版面；
2. 拍照或从相册选一张手写单词本照片，点「开始识别」（云端 0.5核1G 约等 15~20 秒，首次有冷启动可能更久）；
3. 结果里点候选词替换、直接改输入框、移除不需要的行；词库已收录显示核心词块与释义；未收录显示音标/词典释义或“疑似拼写错误”；候选词与“原识别”来回切换都会恢复对应释义（带按词缓存）；
4. 页面底部「手动添加」可补没识别上的单词/词组，同样会自动查词典校验；
5. 点「保存到生词本」生成生词卡（带 raw、corrected、confidence、phonetic、translation、valid）；生词本随云同步，词库已收录的可点进单词详情学习。

### 验证记录与常见排错

**已做过的验证**

- 本地安全/流程回归（修复前记录）：健康检查 200 且无通配 CORS；非法 JSON 返回通用“请求不是合法的 JSON”不泄露异常；分片上传 8 片（单片请求体 80,160B）→ 异步识别 18 词；换 openid 查任务返回“任务不存在或已过期”；30MP 图片被拒；超长分片被拒；OPTIONS 无 `Access-Control-Allow-Origin`；`/api/word-lookup` 对 `abide / uphold / dwelt` 返回正确音标与释义、`blorpt` 判 `valid=false`。
- 修复后（2026-12-20）：`tsc --noEmit` 通过；同步合并纯函数 `node --test tests/syncMerge.test.ts` 13 项通过；`serve.py` 通过 `py_compile`。
- 2026-12-22 复验：`npm run typecheck` 通过；`npm test` 24 项全部通过（`syncMerge` / `learning` / `version`）；`miniprogram/dist` 已重新构建（含 503 探活与重试）；CloudBase MCP 核验 `cizhuhui-ocr-010` 状态 `normal`、流量 100%、访问类型仅 `MINIAPP`、规格 0.5核1G、最小 0 最大 1、端口 8080、环境变量为空、构建日志显示已打包当前 `模型移交/代码/serve.py`。真机端到端仍需按下方清单验证。
- 2026-12-23 二轮修复后本地验证：`npm run typecheck` 通过；`npm test` **30 项**全部通过（同步合并、学习流程、学习流程下一题 helper、版本比较）；OCR 服务 `python -m unittest tests.test_serve_security -v` **22 项**通过（Python 3.10.22 / Pillow 12.3.0，22 项安全用例全在本地真实 HTTP/DummyEngine 路径下）；工具链 `python -m unittest discover -s tools/tests -v` **26 项**通过；`tools/validate_words.py` 通过（3060 词 / 5718 词组 / 17154 例句，0 错误 0 警告）；`py_compile` 与云函数 `node --check` 通过。
- 2026-12-23 云端发布后复验：`tcb cloudrun detail/version detail` 确认线上为 `cizhuhui-ocr-011`、状态 `normal`、流量 100%、访问类型仅 `MINIAPP`、规格 0.5 核 1GB、`EnvParams={}`；云端构建日志确认 Python 3.11 镜像安装 `pillow==13.0.0`/`numpy==2.2.6`/`torch==2.4.1+cpu` 后镜像推送成功；默认域名匿名 GET `/api/health` 与 POST 业务入口均返回 403 `SERVICE_FORBIDDEN`。`submitFeedback`（Nodejs20.19）与 `deleteAccount`（Nodejs16.13，已带兼容依赖上传）均为 `Active` 且调用通过；`feedback_limits` 已创建，三个反馈集合的 ACL 均为 `CUSTOM`、`write:false`、`read:doc._openid == auth.openid`。**仍需真机/开发者工具回归**：拍照识词的云端分片→异步识别→查词、反馈 30 秒冷却/24 小时去重、注销后五个集合的清理结果。

**常见问题定位**

| 现象 | 原因 / 处理 |
| --- | --- |
| 浏览器直接打开默认域名返回 403 | 预期行为：访问类型仅 `MINIAPP`，公网已封堵；调试请用小程序 `callContainer` 或本地 `serve.py` |
| 报 `cloud.callContainer:fail ... -606001` | 单次请求超过 100KB；检查是否误把整图 base64 直接塞进请求体（必须走 `/api/page-ocr-chunk` 分片，每片 ≤80,000 字符） |
| 报 `102002` / 超时 | callContainer 网关超时上限 15 秒；识别已改为后台异步 + 轮询，若偶发多为冷启动，客户端会自动重试分片请求 2 次 |
| 返回 503 “识别服务返回 503” | 云托管最小实例为 0，空闲 30 分钟后缩容到 0；首次请求触发冷启动（容器启动实测约 10~15 秒），实例就绪前网关会返回 503。客户端已改为识别前先轮询 `/api/health` 等待就绪（最长 45 秒），分片上传遇 502/503/504 自动重试；若持续 503 请检查版本状态与容器日志（`getProcessLog`） |
| 返回 401 “缺少微信身份信息” | 请求没有经过云托管 `callContainer` 网关注入 `X-WX-OPENID`；请在小程序内调用；本地调试设 `OCR_DEV_ALLOW_ANONYMOUS=1`（仅限本机） |
| 返回 404 “任务不存在或已过期” | 任务过期/不属于当前 openid/服务实例重启导致内存状态丢失；重新识别即可 |
| 返回 429 “请求过于频繁/服务繁忙” | 触发限流（同一 openid 识别 ≤6 次/分、分片 ≤120 次/分、轮询 ≤180 次/分、查词 ≤120 次/分）或排队任务 ≥4；稍等重试 |
| 页面顶部显示“识别服务未连接” | 云托管服务在缩容/冷启动或配置异常（页面打开时探活会自动重试 3 次，并顺带预热实例）；持续未连接则去控制台看版本状态、日志（`getProcessLog`）与告警 |
| 识别结果为空或明显偏少 | 看返回的 `filtered_count`；可能是拍歪/模糊/版面模式选错，换 `general` 或重拍；模型只在 `wordbook` 模式取行首英文块 |
| 未收录词没有释义 / 显示“疑似拼写错误” | 词典未覆盖该词（或为多词词组）时释义留空；`valid=false` 表示 `english_words` 词典里也查不到，建议校对拼写或换候选 |
| 未收录词原本的释义切走再切回消失 | 已修复（2026-12-20）：候选词/原识别切换、输入框失焦都会按新文本查词典，并按词缓存，点回即恢复 |

## 云开发配置

环境 ID 写在 [miniprogram/src/config/cloud.ts](miniprogram/src/config/cloud.ts)。集合与权限：

| 集合 | 权限 | 用途 |
| --- | --- | --- |
| `user_state` | 仅创建者可读写 | 学习进度、设置、每日活跃（按分片存储） |
| `user_profile` | 仅创建者可读写 | 昵称、头像 fileID |
| `word_library` | 所有用户可读、仅管理员可写（ADMINWRITE） | 云端词库（按首字母 + 体积拆成多个文档） |
| `word_feedback` | `CUSTOM`：仅创建者可读、禁止客户端直接写（`read: doc._openid == auth.openid`，`write: false`） | 单词卡纠错反馈，由云函数 `submitFeedback` 写入；作者在云开发控制台 → 数据库 → `word_feedback` 查看 |
| `app_feedback` | `CUSTOM`：仅创建者可读、禁止客户端直接写 | 体验反馈，由云函数 `submitFeedback` 写入；作者在控制台查看 |
| `feedback_limits` | `CUSTOM`：仅创建者可读、禁止客户端直接写 | `submitFeedback` 的提交频控与去重状态（按 openid 一条，仅保留 24 小时内的指纹；注销时一并删除） |

云函数：

- `cloudfunctions/submitFeedback`：校验字段类型/长度/枚举，按 openid 执行 30 秒冷却与 24 小时去重，再写入对应反馈集合。客户端不再直接写反馈集合。
- `cloudfunctions/deleteAccount`：注销账号，先删头像文件，再按 `_openid` 删 `user_state`、`user_profile`、`word_feedback`、`app_feedback`、`feedback_limits` 中属于该用户的文档。

> **部署状态（2026-12-23）**：`submitFeedback` 与 `deleteAccount` 已部署到线上（后者为 Nodejs16.13，本次使用本地安装的 `node_modules` 一并打包上传；该运行时无法安装 `sax@2.0.0`，不要选云端安装依赖，或先升级运行时后再验证）。`feedback_limits` 已创建；`word_feedback`、`app_feedback`、`feedback_limits` 已设置为上面的 `CUSTOM` 规则，而不是继续允许客户端直接写。
>
> 云函数已部署并通过调用冒烟，但本地脚本与 CLI 调用不能替代微信 `callContainer` 和真机用户态。请在真机分别提交一次纠错反馈和体验反馈，确认（1）控制台能看到对应文档和 `_openid`；（2）30 秒内第二次提交被拒；（3）24 小时内提交相同内容被去重；（4）注销账号后五个集合中该用户的文档（含 `feedback_limits`）均被清理。极端并发下云函数采用服务端复核 + 冷却窗口，云数据库单文档更新不是条件事务，不能承诺 100% 原子限流。
>
> 隐私提示：《用户隐私保护指引》除相机 / 相册（拍照识词 `chooseMedia`）、头像昵称（`chooseAvatar`）、剪贴板（复制反馈、邮箱）外，还应补充说明反馈页由用户主动填写的「联系方式」：仅用于作者回访，不会公开展示（页面内已同步提示用途）。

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
cd "d:\Trae all documents\MyTryNow\词块随身记"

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
- **手写识词**：当前只识别英文手写（字母、`'`、`-`），中文释义与中文手写不识别；`wordbook` / `general` 版面需用户手动选择；模型对跨书写者、连笔、混排句子页泛化有限；词表纠错可能把生僻词改成常见词，结果页保留「原识别」与候选词供用户改回；乱码过滤会把词典外的专有名词（如人名 `Gilmour`）一并略去，需要时用页面底部「手动添加」补回；多词词组暂不提供词组释义。云端 0.5核1G 单页识别约 13~15 秒，实例缩容到 0 后首次请求有冷启动（约十几秒到几十秒），且一次使用后实例至少空转 30 分钟才缩容（约几分钱量级）；识别结果仅作辅助，仍建议人工校对。
- **依赖审计**：已升级到 Taro 4.3.3；2026-12-23 实测 `npm audit` 仍报告全量 129 项（48 critical / 39 high / 40 moderate / 2 low）、生产树 30 项（7 critical / 8 high / 15 moderate），主要来自 Taro 工具链锁定的传递依赖（`websocket-driver`、`sockjs`、`lodash-es`、`swiper`、`webpack-dev-server` 等，上游最新 Taro 版本仍锁定这些版本，audit 给出的修复是降级到 Taro 3.x，不采用）。已确认这些包不会进入小程序 `dist` 产物，小程序沙箱也没有 Node/WebSocket 服务端能力，因此不影响终端用户；当前仅本地 H5 预览/dev server 使用，请勿暴露到公网，后续跟随 Taro 上游或经回归后用 overrides 统一处理。

## 数据来源与许可

- 词表与离线释义词典：ECDICT（MIT License，© skywind3000；`模型移交/词表/ecdict.LICENSE.txt`、`dict_compact.json` 由其精简而来）。
- 英文单词存在性词典：npm `word-list`（MIT，`模型移交/词表/english_words.LICENSE.txt`）。
- 手写识别模型与训练数据：自制训练/合成数据 + IAM 手写数据集，详见 [模型移交/交接说明.md](模型移交/交接说明.md)。
- 例句与词块：自制 + 批量生成，使用时建议抽查；外部语料需按对应许可署名。

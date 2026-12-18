# 手写英文单词识别（ml）

面向期末大作业的独立训练工程：**英文单词级手写识别**。中文识别、整行识别暂不做。

```
图片（单行一个英文单词）
   → CNN + CTC
   → 字符序列
   → 词表约束纠错
   → 单词文本
```

## 目录

```
word_recognize/          # 工程根目录
├─ data/
│  ├─ splits/          # 【当前使用】train|val|test 图片副本 + train.txt/val.txt/test.txt
│  │                   #   + charset.json（54 字符）+ lexicon.txt（10027 词）
│  ├─ processed/       # prepare_iam 产出的清单（可选，当前未保留）
│  └─ smoke/           # 冒烟测试生成的合成数据
├─ src/
│  ├─ config.py       # 输入尺寸、字符集等常量
│  ├─ charset.py      # 字符 ↔ 索引
│  ├─ dataset.py      # 读取、增强、固定尺寸
│  ├─ model.py        # CNN + CTC（无 RNN，便于 ONNX 部署）
│  ├─ metrics.py      # WRA / CER / 编辑距离
│  ├─ prepare_iam.py  # IAM 数据整理与按书写者切分
│  ├─ make_splits.py  # 把三个集合的图片复制成独立文件夹
│  ├─ train.py        # 训练
│  ├─ evaluate.py     # 评估（贪心 vs 词表纠错）
│  ├─ export_onnx.py  # 导出 ONNX / int8 量化
│  └─ smoke.py        # 合成数据端到端冒烟测试
├─ checkpoints/       # best.pt（不提交）
└─ exports/           # words.onnx（不提交）
```

## 当前数据（已就绪，无需再下载）

| 划分 | 图片数 | 书写者 |
|---|---|---|
| train | 56330 | 53 |
| val | 22483 | 11 |
| test | 16631 | 12 |

原始 IAM 放在**上级目录** `..\IAM_Words\`（`words/` + `words.txt`，115320 张），
`data/splits/*.txt` 每行是 `相对路径<TAB>单词`，路径相对 `data/splits`。

清单已剔除 19 张坏图（2 张 PNG 无法解码、17 张只有 1×1 像素），这类图会让训练在第一个
epoch 里直接抛 `UnidentifiedImageError` 崩溃。图片文件仍留在磁盘上，只是不进清单。

## 环境

- Python 3.10.22，环境 `D:\Miniconda2\envs\skl_env`（已验证可用）
- torch 2.4.1+cu124 / torchvision 0.19.1+cu124，`torch.cuda.is_available() == True`
- onnx 1.23.2、onnxruntime 1.23.2、pillow 12.3.0、numpy 2.2.6、tqdm 4.70.1
- 本机：RTX 4060 Laptop 8GB（batch 64 实测峰值显存约 350 MB，开 128 也够）

安装（复用已有的 skl_env，不新建环境）：

```powershell
D:\Miniconda2\envs\skl_env\python.exe -m pip install torch==2.4.1+cu124 torchvision==0.19.1+cu124 `
  -f https://mirrors.aliyun.com/pytorch-wheels/cu124/
D:\Miniconda2\envs\skl_env\python.exe -m pip install onnx onnxruntime pillow numpy tqdm `
  -i https://pypi.tuna.tsinghua.edu.cn/simple
```

## 数据：IAM 单词级

学术用途免费，但**仅限非商业研究**；正式上线需要换成自采数据或商用授权数据集。

**本机原始数据已经在上级目录**：`..\IAM_Words\`（`words.txt` + `words/`，115320 张 PNG），不用再下载。
若换机器，可重新下载（GitHub 直连不稳定时走镜像）：

```powershell
curl.exe -L -o "..\IAM_Words.zip" `
  "https://ghproxy.net/https://github.com/sayakpaul/Handwriting-Recognizer-in-Keras/releases/download/v1.0.0/IAM_Words.zip"
```

解压后目录形如：

```
..\IAM_Words\
├─ words/             # 按书写者 / 表单分目录的单词图片（a01/、n06/n06-074/ …）
└─ words.txt          # 单词 ID + 文本标注
```

如需完整 IAM（含官方按书写者划分），在 IAM 官网填表申请后把 `words.txt` 与 `words/` 放进同一目录即可，`prepare_iam.py` 会取每行最后一列作为标注。

## 快速开始（在 word_recognize 目录下）

数据已切分完成，`data/splits/` 里已有 `charset.json`（54 字符 / 55 类）和 `lexicon.txt`（10027 词），训练只需一条命令：

```powershell
$py = "D:\Miniconda2\envs\skl_env\python.exe"
cd "d:\Trae all documents\MyTryNow\手写词识别\word_recognize"

# 1) 训练（默认 80 轮、batch 64、lr 5e-4，数据读 data/splits）
#    产物：checkpoints/best.pt（按 val WRA 保存）、last.pt（可续训）、history.csv
& $py -m src.train

# 2) 评估：贪心解码 vs 词表约束纠错
& $py -m src.evaluate --lexicon data/splits/lexicon.txt --max-distance 2

# 3) 导出 ONNX（加 --quantize 额外产出 int8 版本）
& $py -m src.export_onnx --output exports/words.onnx --quantize

# 4) 可选：不依赖真实数据的链路自检
#    注意会覆盖 data/smoke、checkpoints/smoke、exports/smoke.onnx
& $py -m src.smoke
```

常用参数：`--epochs`（默认 80）、`--batch-size`（默认 64）、`--lr`（默认 5e-4）、
`--out`（默认 `checkpoints/`）、`--device cpu` 可强制用 CPU。

`--workers` 默认 0：本机实测开 4 个 worker 反而慢约 8 倍（Windows 每个子进程都要重新
import torch），单进程读 768 张只要 1.2 s，读图不是瓶颈，**不要调大**。

## 断点续训

每轮结束都会覆盖写 `checkpoints/last.pt`，里面包含权重、**优化器状态、学习率调度器状态**、
已训轮数和历史最佳 WRA，所以中断（Ctrl+C、断电）后能从断点原样接着训：

```powershell
# 什么都不用改，直接接着上次的进度训到第 80 轮
& $py -m src.train --resume

# 想多训：总轮数改大即可，学习率会按新周期重新排（不会沿用已降到 0 的旧 lr）
& $py -m src.train --resume --epochs 120
```

- `best.pt`：只保留验证 WRA 最高的那一份，评估/导出用这个
- `last.pt`：永远是最新一轮的完整状态，只给续训用
- 续训时 `history.csv` 是追加写入，不会覆盖已完成的轮次
- 不想要旧进度就删掉 `checkpoints/last.pt`，或直接不加 `--resume`

只有原始数据损坏或要换数据集时，才需要从 `..\IAM_Words` 重建清单：

```powershell
& $py -m src.prepare_iam --root ..\IAM_Words --out data/processed
& $py -m src.make_splits --data-dir data/processed   # 会覆盖 data/splits/*.txt
```

## 整页识别（拍照的单词本 / 单词表）

模型本身只认单个单词，所以整页要先切分。`page_ocr.py` 负责切分并复用同一个模型：

```powershell
# 普通单词表：自动切分 + 识别
& $py -m src.page_ocr --image page.png

# 手机拍的单词本（行首英文、后面跟中文释义）
& $py -m src.page_ocr --image page.jpg --first-block --visualize boxes.png
```

处理模式分为两段：**纯图像处理切分（非 AI）→ 词级模型识别**。流程为：
中值滤波 → 倾斜校正 → 白场归一化（消除光照不均）→ 全局 Otsu 二值化 →
清除格线像素 → 投影切行（一维最小值滤波压掉细线残影）→ 行内投影切词 →
过滤装饰/异常框 → 每个切好的词块送模型识别 → 按行/列顺序输出。
默认使用 `checkpoints/iam_full/tuned_synth/best.pt`。

几个关键设计：

- **白场归一化**：按行、按列取 90 分位的白电平做除法，手机照片的阴影和暗角能被拉平；
  换成局部均值阈值时，光照不均的第二页会整页判成笔迹，只剩 2 行能切出来
- **格线**：格线像素会从二值图和裁剪图里一起抹掉。只抹灰度图是不够的——只要二值图里
  还留着格线，行投影就永远不归零，相邻行必然粘连
- **细线抑制**：投影做一维最小值滤波，1~2 像素厚的格线残影会归零，文字行不受影响
- **行阈值**：按页宽 1.2% 判定“这一行有字”，低于此值的全是纸背透字与噪点
- **切行只看英文列**：单词本右侧中文释义常常上下串到行间，按全宽做水平投影会把相邻行粘成一条；
  `--first-block` 模式下切行默认只取左侧 24% 做投影（`--line-ratio` 可改），切出每行后再按完整宽度切词
- **自动调参（默认开启）**：会自动尝试多组 `line_ratio` / `gap_ratio` 组合，按模型 CTC 置信度、
  框的宽高比与“字数是否和框宽匹配”综合打分选最好的一组；换本子/换笔迹一般不用手调，
  想固定参数时加 `--no-auto`
- **装饰块过滤**：行首的星号、竖线等细高标记会被跳过；比普通行高很多且很窄的框会被过滤

| 参数 | 默认 | 说明 |
|---|---|---|
| `--gap-ratio` | 0.6 | 词间空隙超过 0.6 倍字高才算词边界；字距小的调小，词距大的调大 |
| `--first-block` | 关 | 每行只识别第一块，适合“行首英文单词 + 中文释义”的单词本 |
| `--english-ratio` | 1.0 | 每行只取左侧这一比例，用来避开右侧中文（如 0.45） |
| `--line-ratio` | 单词本模式 0.24 | 切行投影只取左侧这一比例，防止右侧中文把相邻行粘在一起 |
| `--auto` / `--no-auto` | 自动开启 | 自动搜索多组切分参数并选最优 / 关闭自动调参 |
| `--threshold-bias` | 0 | 在 Otsu 阈值上再收紧，越大笔迹越少 |
| `--no-deskew` | 关 | 关闭自动倾斜校正 |
| `--keep-rules` | 关 | 保留格线（纯白纸且没有格子时可用） |
| `--visualize` / `--json` | 空 | 输出切分框图片 / 每行文本与坐标 |

实测（两张手机拍照的单词本，行首英文 + 中文释义）：

- 行切分：第一页 24 行全部切对，第二页 24 行中切出 22 行
- 词级识别：第一页约 43% 完全正确，第二页约 27%；多数错误只差 1~2 个字母
  （`diminish`→`dijnlsh`、`critical`→`eritic`），属于训练数据（IAM）与这份手写字迹的分布差异

局限：连笔严重、页面强烈扭曲、词距小于半个字高时会切错；当前只做词级识别，连续句子页不处理。

## 词表纠错（单词本场景的关键一步）

产品目标是“把纸面单词搬进单词本”，词汇范围有限（教材 / 四六级），所以可以用词表把
识别结果约束回真实词汇，同时给出候选让用户确认。

```powershell
# 带词表跑，--raw 同时打印“原始 → 纠正 [候选:距离]”
& $py -m src.page_ocr --image page.jpg --first-block `
      --lexicon data\lexicon.txt --raw

# 导出带候选与置信度的 JSON，供小程序渲染
& $py -m src.page_ocr --image page.jpg --first-block `
      --lexicon data\lexicon.txt --json words.json
```

词表格式：纯文本，每行一个词（也支持 json 列表）。加载时统一转小写。

| 参数 | 默认 | 说明 |
|---|---|---|
| `--lexicon` | 空 | 词表文件；不给就不纠错 |
| `--max-distance` | 2 | 允许的最大编辑距离 |
| `--topk` | 3 | 每个词返回几个候选 |
| `--raw` | 关 | 打印纠错前后对比，调词表时必看 |

规则：

- **3 个字母以内不纠错**：改一个就是另一个词（`dim` → `dime`）
- 距离 2 的候选要求原词与候选**等长**，否则改出来的往往是另一个词而不是笔误
- 同一距离时按“词长更接近 → 更短 → 字典序”排序，结果可复现
- 命中词表（距离 0）时返回标准小写词形，`tWist` → `twist`

实测（两张手机拍的单词本，行首英文 + 中文释义）：

| 词表 | 覆盖情况 | 第一页正确率 | 第二页正确率 | 改坏 |
|---|---|---|---|---|
| IAM 训练词表（10,027 词） | 缺 weary/freight/dual/notion 等常用词 | 43% | 27% | **6 个以上**（weary→wear、turnover→Turner） |
| 覆盖目标词汇的词表（48 词） | 全部命中 | **78%** | **73%** | **0** |

结论：**词表覆盖比词表大小重要得多**。词表缺词时纠错会就近乱改，净收益为负；
词表覆盖住目标词汇后，救回 17 个词、零改坏。

`--raw` 输出示例：

```
designate
weary→wear[wear:1/wery:1/wears:1]      ← 词表缺 weary，被改坏
cencrete→concrete[concrete:1]           ← 笔误救回
tWist→twist[twist:0]                    ← 已在词表，只规范大小写
```

### 整理词表

纠错效果完全取决于词表覆盖，所以词表要来自你自己的课本/单词本，而不是随便找个大词表。

仓库里的 `data/lexicon.txt`（10,742 词）由 IAM 三个集合的标注生成，只能当兜底——
它缺很多教材常见词（`weary`、`freight`、`notion`、`proclaim` 都不在），
用它会从"救回"变成"改坏"。`data/splits/lexicon.txt`（9,026 词）仅供评测脚本使用。

从课本照片生成专属词表：

```powershell
& $py -m src.build_lexicon --images-dir photos --out data/lexicon.txt --report data/lexicon_report.tsv

# 已经有词表时追加，不要覆盖
& $py -m src.build_lexicon --images-dir photos2 --out data/lexicon.txt --append

# 先用现有词表纠错再收集，能少一批错词
& $py -m src.build_lexicon --images-dir photos --lexicon data/lexicon.txt --append
```

产物：

| 文件 | 内容 |
|---|---|
| `data/lexicon.txt` | 去重词表，每行一个词（可直接给 `--lexicon` 用） |
| `data/lexicon_report.tsv` | 词、出现次数、平均置信度，按频次排序，便于校对 |

校对要点：

- **置信度不可靠**：识别错的词也常有 0.9+ 的置信度，必须肉眼核对
- 删掉识别错的词（`dijnlsh`、`cencrete` 这类），补上漏掉的词
- 低置信度（< `--min-confidence`，默认 0.5）的词不会被收录，会单独列出来供参考
- 每补一批照片就 `--append` 一次，词表会越用越准

## 合成工整字体数据（适配真实场景）

IAM 是 1990 年代英美斜体连笔手写，和现在的学生单词本、课本印刷体差别很大。
`make_font_data.py` 用系统字体渲染单词并做轻微形变，零标注地补上这类分布。

```powershell
# 1) 合成 3 万张（12 种字体：6 种手写感 + 6 种印刷体），并生成混合清单
& $py -m src.make_font_data --count 30000

# 2) 从现有权重微调：混合 IAM 与合成数据，学习率降低、轮数减少
& $py -m src.train --data-dir data/mixed --init checkpoints/best.pt `
      --lr 1e-4 --epochs 15 --out checkpoints/tuned
```

| 参数 | 默认 | 说明 |
|---|---|---|
| `--count` | 30000 | 总共合成多少张（含验证集） |
| `--val-ratio` | 0.06 | 验证集比例 |
| `--handwriting-only` | 关 | 只用 Segoe Print / Ink Free / Comic Sans 等手写字体 |
| `--strength` | 1.0 | 形变强度，越小越工整 |
| `--merge-splits` | `data/splits` | 与哪份 IAM 清单合并成 `data/mixed` |

要点：

- 手写感字体：Segoe Print、Segoe Script、Ink Free、Comic Sans、Gabriola；印刷体：Arial、Calibri、Georgia、Candara、Times、Trebuchet
- 形变包括旋转 ±2.5°、斜切 ±10%、笔画粗细（3×3 膨胀/腐蚀）、对比度、轻微模糊
- `data/mixed` 的清单用**绝对路径**，不复制 IAM 的 5.6 万张图
- `charset.json` 直接沿用 IAM 的，保证字符顺序与 checkpoint 一致，否则权重会对错号
- `--init` 只加载模型权重，不恢复优化器状态与轮次，属于"微调"而不是"续训"

## 行级模型（一行多个词 / 连续句子）

行级识别不做词切分，直接整行送模型：输入 32×1024（时间步 256），字符集比词级多一个空格。
训练数据由词图合成，零标注成本——同一书写者的若干单词横向拼成一行。

```powershell
# 1) 合成行数据：同一书写者的词拼一行，随机 3~8 个词、随机空格
& $py -m src.make_line_data
# 产物：data/lines/train|val|test/<书写者>/*.png + *.txt + charset.json（含空格）

# 2) 训练（--image-width 必须和合成后的行图配套）
& $py -m src.train --data-dir data/lines --image-width 1024 --out checkpoints/line

# 3) 评估 / 导出：输入尺寸自动从 checkpoint 读取
& $py -m src.evaluate --checkpoint checkpoints/line/best.pt --data-dir data/lines
& $py -m src.export_onnx --checkpoint checkpoints/line/best.pt --output exports/lines.onnx
```

| 参数 | 默认 | 说明 |
|---|---|---|
| `--min-words` / `--max-words` | 3 / 8 | 每行拼几个词 |
| `--repeat` | 1 | 同一批词重复拼几次（提高数据量） |
| `--limit` | 0 | 每个集合最多用多少词，调试用 |
| `--line-height` | 64 | 合成行图的高度 |

需要知道的几点：

- 输入尺寸写在 checkpoint 的 `image_height` / `image_width` 字段里，评估、导出、整页识别都会自动读取
  （旧 checkpoint 没有这两个字段时按 32×128 处理，完全兼容）
- 行级模型只认"一整行"，长句换行后会被拆成两行，需要自己按顺序拼接
- 本次是把词图合成行，行内没有标点和大小写语境，句子的语义连贯性模型学不到
- `page_ocr.py` 目前走的是"逐词识别"路径；行级模型的整行模式等模型训好后再接入

## 模型与输入输出

- 输入：`float32 [1, 1, 32, 128]`，灰度、`(x/255-0.5)/0.5` 归一化
- 输出：`float32 [1, 32, C]` 字符 logits，CTC 贪心解码后得到文本
- 字符集：`a-z A-Z ' -`，blank 索引 0
- 部署时建议再接一步编辑距离词表纠错（`evaluate.py` 里的 `correct_with_lexicon`）

## 指标

- **WRA**：整词完全正确的比例（本工程的主指标）
- **CER**：字符级编辑距离 / 标注长度，衡量"平均每个标注字符错了几次"
- 实验对比建议：无增强 vs 有增强、贪心 vs 词表约束、FP32 vs INT8、跨书写者测试集

## 注意

- IAM 仅限研究用途，不能直接商用。
- 自采数据用于训练前，需要在隐私指引中声明并取得授权。
- 端侧 ONNX 的算子兼容性需在小程序 `wx.createInferenceSession` 上单独验证，失败时回退云端推理。

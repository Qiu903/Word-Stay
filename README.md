# 词住会

以「词块」为最小单位的英语学习工具。纯前端，无后端、无账号，学习记录保存在浏览器本地。

当前内容：

- **340 个词卡**（统一归入考研词库）
- **682 个词组**、**2046 条例句**
- 9 个页面：今日、词库、学习卡片、检测、写作、混淆快判、训练、我的、反馈
- 只保留「考研」一个考试，不再区分四级 / 六级

> PWA 离线能力暂时关闭。开发期 Service Worker 会主动注销，避免旧缓存把页面内容顶回旧版本。

## 一分钟跑起来

```powershell
$PY = "D:\Miniconda2\envs\Word_env\python.exe"
cd "d:\Trae all documents\MyTryNow\词住会"

& $PY tools\serve_nocache.py
```

浏览器打开 <http://127.0.0.1:8090/index.html?build=20>。

`serve_nocache.py` 会让所有响应都禁用缓存，改完代码刷新即可，不需要清浏览器缓存。

## 页面

| 页面 | 作用 |
| --- | --- |
| `index.html` | 今日计划：待复习、今日新学、开始学习 |
| `library.html` | 词库：按词块搜索、筛选、查看状态 |
| `card.html` | 学习/复习卡片；复习时先点底部「查看答案」，再评分 |
| `detect.html` | 检测：选意思、选词块填空 |
| `write.html` | 用目标词块写句子 |
| `confuse.html` | 同一词不同词块的二选一辨析 |
| `train.html` | 检测、写作、辨析三个训练入口 |
| `stats.html` | 我的：统计、最近 7 天、设置、反馈入口 |
| `feedback.html` | 反馈页，目前是占位 |

## 设置

- **学习设置**（学习/复习页右上角）：本次词块数量、例句数量（1–3 条）、进入卡片自动朗读。
- **系统设置**（首页/「我的」右上角或设置栏）：每日计划数量、主题、数据备份、清空记录。
- 发音口音选项已移除，统一使用 `en-US`；`sb` / `sth` 在朗读前会替换为 `somebody` / `something`。
- 每日新学和复习数量支持固定档位与自定义（1–999）。

## 数据流

```text
CSV 批次 / ECDICT
        ↓
data/words.db（SQLite 工作库，含 draft / published）
        ↓ export-json
data/words.json（发布快照，只含三档例句齐全的词）
        ↓ build_data.py
prototype/data.js（页面实际加载的生成物）
```

- `words.db` 是工作库，负责大批量词条、状态和去重。
- `words.json` 是发布快照，`data.js` 由它生成，不要手改 `data.js`。
- 词卡批次放在 `data/batches/`，`bulk-merged.csv` 是最近 200 词的合并批次。
- 词库只有一个考试 `kaoyan`：四级、六级、考研词条在 `data/words.db` 中已去重合并，页面不再提供考试切换或层级合并。

## 校验与测试

```powershell
$PY = "D:\Miniconda2\envs\Word_env\python.exe"

& $PY tools\validate_words.py          # 校验 words.json
& $PY tools\selftest.py                # 校验器自测
& $PY tools\build_data.py              # 生成 prototype\data.js
& $PY tools\words_db.py status         # 工作库进度
& $PY tools\words_db.py check-json data\words.json   # 工作库与发布快照是否一致
node tools\check_drift.mjs             # data.js 与 words.json 是否一致
node tools\exam_test.mjs              # 单考试（考研）数据完整性
pwsh -NoProfile -File tools\smoke.ps1  # 页面 + 资源 + 渲染冒烟
```

## 已知限制

- **单包加载**：所有词打在一个 `data.js` 里，当前 340 词约 0.9 MB。到 1000 词左右需要按首字母拆分。
- **内容质量**：校验器能保证结构、长度、词组形式，判断不了「这个词块是否值得背」；批量生成的批次仍建议抽查。
- **词库构建**：`data/words.db` 是二进制文件，每次加词都会变；如果仓库流量敏感，后续可以考虑 Git LFS 或改为从批次重新建库。
- **PWA**：离线能力暂停，manifest 仍在，`start_url` 带 `build=20` 以避免旧缓存首页；恢复离线前需要重新设计缓存策略。
- **无后端**：没有账号、云同步，跨设备需要手动导出/导入备份。
- **发音**：依赖浏览器 Web Speech API，不是真人录音。

## 数据来源

- 词表：ECDICT（MIT License，© skywind3000），合并四级、六级、考研标签后统一归入考研词库。
- 例句与词块：当前以自制/批量生成内容为主；如果以后引入 Tatoeba 等公开语料，需要按对应许可署名。

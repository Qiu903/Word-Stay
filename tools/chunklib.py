# -*- coding: utf-8 -*-
"""词库校验核心：data/words.json 的结构与内容校验。

被 tools/validate_words.py 与 tools/build_data.py 共用，只依赖标准库，
因此 Word_env（Python 3.11）与系统 Python 都能跑。

校验规则分两级：
  error   —— 数据不可用，build_data.py 会拒绝生成 data.js（--force 可覆盖）
  warning —— 可疑但不阻断，需要人工看一眼

规则来源：交接工作.md §5（数据模型）、§7（词组质量硬标准）、§11（导入校验要求）。
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
from dataclasses import dataclass, field

# ---------------------------------------------------------------- 常量

DIFFICULTIES = ("simple", "normal", "advanced")
DIFFICULTY_LABELS = {"simple": "简单", "normal": "正常", "advanced": "高级"}

DEFAULT_EXAMS = [
    {"key": "kaoyan", "label": "词库"},
]

MAX_CHUNKS_PER_WORD = 3
MAX_CHUNK_WORDS = 5

# 交接工作.md §7「直接淘汰」清单：两个简单词拼接、字面透明、现场能组装
BANNED_CHUNKS = {
    "abandon hope",
    "make a decision",
    "give an answer",
    "eat breakfast",
    "change the subject",
    "capital investment",
}

# 动词 + 冠词 + 名词 = 现场可组装（如 "make a plan"），提示人工复核
TRANSPARENT_PATTERN = re.compile(
    r"^(?:make|give|take|have|reach|do|get|pay|express)\s+(?:a|an|the)\s+[a-z]+$",
    re.IGNORECASE,
)

_WS = re.compile(r"\s+")
_CJK = re.compile(r"[\u4e00-\u9fff]")
_WORD_TOKEN = re.compile(r"[A-Za-z']+")


# ---------------------------------------------------------------- 数据结构


@dataclass
class Issue:
    level: str  # "error" | "warning"
    where: str  # 定位串，如 "kaoyan:abandon » with abandon [normal]"
    message: str


@dataclass
class Report:
    issues: list[Issue] = field(default_factory=list)
    stats: dict = field(default_factory=dict)

    def error(self, where: str, message: str) -> None:
        self.issues.append(Issue("error", where, message))

    def warn(self, where: str, message: str) -> None:
        self.issues.append(Issue("warning", where, message))

    @property
    def errors(self) -> list[Issue]:
        return [i for i in self.issues if i.level == "error"]

    @property
    def warnings(self) -> list[Issue]:
        return [i for i in self.issues if i.level == "warning"]

    def ok(self) -> bool:
        return not self.errors


# ---------------------------------------------------------------- 文本工具


def norm(text: object) -> str:
    """比较用的归一化：压空白、转小写。"""
    return _WS.sub(" ", str(text)).strip().lower()


def collapse(text: object) -> str:
    return _WS.sub(" ", str(text)).strip()


def word_forms(word: str) -> set[str]:
    """head word 的常见屈折形式，用于宽松匹配（不追求语言学完备）。"""
    w = word.strip().lower()
    forms = {w}
    if not w or not w.isalpha():
        return forms

    if w.endswith(("s", "x", "z", "ch", "sh", "o")):
        forms.add(w + "es")
    else:
        forms.add(w + "s")

    if w.endswith("e"):
        forms.update({w + "d", w[:-1] + "ing"})
    elif w.endswith("y") and len(w) > 1 and w[-2] not in "aeiou":
        forms.update({w[:-1] + "ies", w[:-1] + "ied"})
    else:
        forms.update({w + "ed", w + "ing"})
        forms.add(w + w[-1] + "ed")   # stop -> stopped
        forms.add(w + w[-1] + "ing")  # run  -> running

    forms.add(w + "ly")
    return forms


def find_form(text: str, forms: set[str]) -> str | None:
    """在 text 中按整词边界查找 forms 里的任一形式，返回命中的形式。"""
    t = norm(text)
    for form in forms:
        if not form:
            continue
        if re.search(r"(?<![a-z])" + re.escape(form) + r"(?![a-z])", t):
            return form
    return None


def _as_str(value: object) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


# ---------------------------------------------------------------- 校验主体


def validate(raw: object) -> Report:
    """校验整个 data/words.json 的顶层结构。"""
    report = Report()

    if not isinstance(raw, dict):
        report.error("根节点", "必须是 JSON 对象，形如 {\"exams\": [...], \"words\": {...}}")
        return report

    exams = raw.get("exams") or DEFAULT_EXAMS
    if not _validate_exams(exams, report):
        return report

    words_by_exam = raw.get("words")
    if not isinstance(words_by_exam, dict):
        report.error("words", "缺失或不是对象；应为 {\"kaoyan\": [词条...]}")
        return report

    exam_keys = [e["key"] for e in exams]
    for extra in words_by_exam:
        if extra not in exam_keys:
            report.warn("words", "词库键 %r 不在 exams 里，会被忽略" % extra)

    seen_chunks: dict[str, tuple[str, str]] = {}  # chunk 归一化 -> (考试, 首次出现位置)
    stats = {"words": 0, "chunks": 0, "examples": 0, "by_exam": {}, "chunks_per_word": 0}

    for exam in exam_keys:
        words = words_by_exam.get(exam) or []
        if not isinstance(words, list):
            report.error(exam, "该考试的词库必须是数组")
            continue
        stats["by_exam"][exam] = len(words)
        seen_words: set[str] = set()
        for index, word in enumerate(words, start=1):
            where = "%s:[%d]" % (exam, index)
            if not isinstance(word, dict):
                report.error(where, "词条必须是对象")
                continue
            head = _as_str(word.get("word"))
            if not head:
                report.error(where, "缺少 word 字段")
                continue
            where = "%s:%s" % (exam, head)
            stats["words"] += 1
            if head.lower() in seen_words:
                report.error(where, "同一考试内词条重复")
            seen_words.add(head.lower())
            _validate_word(word, head, exam, where, report, seen_chunks, stats)

    stats["chunks_per_word"] = round(stats["chunks"] / stats["words"], 2) if stats["words"] else 0
    report.stats = stats
    return report


def _validate_exams(exams: object, report: Report) -> bool:
    if not isinstance(exams, list) or not exams:
        report.error("exams", "必须是非空数组")
        return False
    seen = set()
    for i, exam in enumerate(exams):
        where = "exams[%d]" % i
        if not isinstance(exam, dict):
            report.error(where, "必须是对象 {key, label}")
            return False
        key = _as_str(exam.get("key"))
        label = _as_str(exam.get("label"))
        if not key or not re.fullmatch(r"[a-z][a-z0-9_]*", key):
            report.error(where, "key 必须是小写英文/数字/下划线，如 kaoyan")
            return False
        if not label:
            report.error(where, "缺少 label，如 词库")
            return False
        if key in seen:
            report.error(where, "key %r 重复" % key)
            return False
        seen.add(key)
    return True


def _validate_word(
    word: dict,
    head: str,
    exam: str,
    where: str,
    report: Report,
    seen_chunks: dict[str, tuple[str, str]],
    stats: dict,
) -> None:
    if not re.fullmatch(r"[A-Za-z][A-Za-z' -]*", head):
        report.error(where, "word 含非法字符：%r" % head)
    if " " in head:
        report.warn(where, "word 含空格（%r），确认不是词组" % head)

    # 音标：小程序 Word 类型要求 phonetic.uk / phonetic.us 必填，页面直接读取，
    # 缺任何一个都会在运行时抛 TypeError，因此这里按错误处理，不能只警告放行。
    phonetic = word.get("phonetic")
    if not isinstance(phonetic, dict):
        report.error(where, "缺少 phonetic，需要 uk / us 两个非空音标字符串")
    else:
        for accent in ("uk", "us"):
            if not _as_str(phonetic.get(accent)):
                report.error(where, "缺少有效音标 phonetic.%s（必须是非空字符串）" % accent)

    # 义项
    senses = word.get("senses")
    if not isinstance(senses, list) or not senses:
        report.error(where, "senses 至少要有 1 个义项")
        senses = []
    for i, sense in enumerate(senses, start=1):
        if not isinstance(sense, dict):
            report.error(where, "senses[%d] 必须是对象 {pos, cn}" % i)
            continue
        if not _as_str(sense.get("pos")):
            report.error(where, "senses[%d] 缺少词性 pos" % i)
        if not _as_str(sense.get("cn")):
            report.error(where, "senses[%d] 缺少中文释义 cn" % i)

    # 词组
    chunks = word.get("chunks")
    if not isinstance(chunks, list):
        report.error(where, "chunks 必须是数组")
        return
    if not chunks:
        report.error(where, "chunks 至少要有 1 个词组（宁缺毋滥，但不能没有）")
        return
    if len(chunks) > MAX_CHUNKS_PER_WORD:
        report.error(where, "chunks 有 %d 个，超过上限 %d" % (len(chunks), MAX_CHUNKS_PER_WORD))

    core_count = 0
    local_chunks: set[str] = set()
    forms = word_forms(head)

    for ci, chunk in enumerate(chunks, start=1):
        if not isinstance(chunk, dict):
            report.error(where, "chunks[%d] 必须是对象" % ci)
            continue
        text = _as_str(chunk.get("chunk"))
        if not text:
            report.error(where, "chunks[%d] 缺少 chunk 文本" % ci)
            continue
        cwhere = where + " » " + text
        stats["chunks"] += 1

        cn = _as_str(chunk.get("cn"))
        if not cn:
            report.error(cwhere, "缺少中文释义 cn")
        elif not _CJK.search(cn):
            report.warn(cwhere, "cn 里没有中文：%r" % cn)

        if not isinstance(chunk.get("core"), bool):
            report.warn(cwhere, "core 建议显式写 true/false")
        elif chunk["core"]:
            core_count += 1

        key = norm(text)
        if key in local_chunks:
            report.error(cwhere, "同一词条内词组重复")
        local_chunks.add(key)
        if key in BANNED_CHUNKS:
            report.error(cwhere, "命中「直接淘汰」清单：字面透明、现场可组装，不占卡片槽位")
        elif TRANSPARENT_PATTERN.match(text):
            report.warn(cwhere, "疑似「动词+冠词+名词」的透明搭配，请人工确认考试价值")
        if len(_WORD_TOKEN.findall(text)) > MAX_CHUNK_WORDS:
            report.warn(cwhere, "词组超过 %d 个单词，可能是一整句" % MAX_CHUNK_WORDS)
        if not find_form(text, forms):
            report.warn(cwhere, "词组里找不到 %r 的任何屈折形式，确认词组挂错词条" % head)

        if key in seen_chunks:
            seen_exam, seen_where = seen_chunks[key]
            if seen_exam != exam:
                report.warn(cwhere, "词组已在 %s 出现过（跨考试重复，可接受但注意维护成本）" % seen_where)
        else:
            seen_chunks[key] = (exam, cwhere)

        _validate_examples(chunk, text, head, forms, cwhere, report, stats)

    if core_count == 0:
        report.warn(where, "没有任何 core:true 的词组，卡片上不会出现「核心」标记")
    elif core_count > 1:
        report.warn(where, "有 %d 个 core:true，卡片会同时标多个「核心」" % core_count)


def _validate_examples(
    chunk: dict,
    text: str,
    head: str,
    forms: set[str],
    cwhere: str,
    report: Report,
    stats: dict,
) -> None:
    examples = chunk.get("examples")
    if not isinstance(examples, dict):
        report.error(cwhere, "缺少 examples，需要 simple / normal / advanced 三档")
        return

    for extra in examples:
        if extra not in DIFFICULTIES:
            report.warn(cwhere, "未知例句档位 %r，只认 simple / normal / advanced" % extra)

    sentences: dict[str, str] = {}
    for level in DIFFICULTIES:
        where = cwhere + " [" + level + "]"
        example = examples.get(level)
        if not isinstance(example, dict):
            report.error(where, "缺少该档例句")
            continue
        stats["examples"] += 1

        sentence = _as_str(example.get("sentence"))
        translation = _as_str(example.get("translation"))
        chunk_surface = _as_str(example.get("chunkSurface"))
        head_surface = _as_str(example.get("headSurface"))

        if not sentence:
            report.error(where, "缺少 sentence")
        if not translation:
            report.error(where, "缺少 translation")
        elif not _CJK.search(translation):
            report.warn(where, "translation 里没有中文")
        if not chunk_surface:
            report.error(where, "缺少 chunkSurface（句中词组的实际形式）")
        if not head_surface:
            report.error(where, "缺少 headSurface（句中单词的实际形式）")

        if sentence:
            tokens = _WORD_TOKEN.findall(sentence)
            if len(tokens) < 3:
                report.warn(where, "例句只有 %d 个英文词，太短，缺少语境" % len(tokens))
            if sentence.rstrip()[-1] not in '.!?"”':
                report.warn(where, "例句结尾没有标点")
            key = norm(sentence)
            if key in sentences:
                report.warn(where, "与 [%s] 档例句完全相同，三档难度无区分" % sentences[key])
            else:
                sentences[key] = level

        if sentence and chunk_surface and norm(chunk_surface) not in norm(sentence):
            report.error(where, "chunkSurface「%s」没有出现在句子里" % chunk_surface)
        if chunk_surface and head_surface and norm(head_surface) not in norm(chunk_surface):
            report.error(where, "headSurface「%s」不在 chunkSurface「%s」里" % (head_surface, chunk_surface))
        if head_surface and not find_form(head_surface, forms):
            report.warn(where, "headSurface「%s」不像 %r 的屈折形式" % (head_surface, head))


# ---------------------------------------------------------------- IO / 输出


def load_json(path: str) -> object:
    with open(path, "r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def atomic_write_text(
    path: str | os.PathLike[str],
    text: str,
    *,
    encoding: str = "utf-8",
    newline: str | None = None,
) -> None:
    """原子写单个文本文件：同目录唯一临时文件 → flush/fsync/close → os.replace。

    写入或替换失败时删除本次创建的临时文件，原来的目标文件保持不变。
    """
    atomic_write_texts([(path, text, encoding, newline)])


def atomic_write_texts(
    items: list[tuple[str | os.PathLike[str], str, str, str | None]]
) -> None:
    """一组文本先全部写入各自同目录临时文件并落盘，再逐个 os.replace。

    临时文件写入阶段失败：清理本次创建的全部临时文件，所有目标保持原样。
    替换阶段失败：之前已替换的目标是完整的新文件，尚未替换的目标保持原样。
    临时文件只由本次调用创建并持有路径，绝不按通配符删除其它文件。
    """
    staged: list[tuple[str, str]] = []
    try:
        for path, text, encoding, newline in items:
            target = os.fspath(path)
            directory = os.path.dirname(os.path.abspath(target)) or "."
            prefix = "." + os.path.basename(target) + "."
            fd, tmp_path = tempfile.mkstemp(prefix=prefix, suffix=".tmp", dir=directory)
            staged.append((target, tmp_path))
            try:
                with os.fdopen(fd, "w", encoding=encoding, newline=newline) as handle:
                    fd = -1  # 文件对象已接管描述符
                    handle.write(text)
                    handle.flush()
                    os.fsync(handle.fileno())
            except BaseException:
                if fd != -1:
                    try:
                        os.close(fd)
                    except OSError:
                        pass
                raise
        for target, tmp_path in staged:
            os.replace(tmp_path, target)
    finally:
        for _target, tmp_path in staged:
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def format_report(report: Report, source: str = "") -> str:
    lines: list[str] = []
    stats = report.stats or {}
    lines.append("=" * 62)
    lines.append("词库校验报告" + ("  " + source if source else ""))
    lines.append("=" * 62)

    by_exam = stats.get("by_exam") or {}
    if stats:
        parts = ["%s %d" % (key, value) for key, value in by_exam.items()]
        lines.append("词条 %d 条（%s）" % (stats.get("words", 0), " / ".join(parts) if parts else "空"))
        lines.append(
            "词组 %d 条（平均 %.2f 条/词） · 例句 %d 句"
            % (stats.get("chunks", 0), stats.get("chunks_per_word", 0), stats.get("examples", 0))
        )

    lines.append("错误 %d · 警告 %d" % (len(report.errors), len(report.warnings)))
    if report.issues:
        lines.append("-" * 62)
        for issue in report.issues:
            tag = "错误" if issue.level == "error" else "警告"
            lines.append("[%s] %s\n        %s" % (tag, issue.where, issue.message))
    lines.append("-" * 62)
    if report.ok():
        lines.append("结果：通过（可以生成 data.js）")
    else:
        lines.append("结果：未通过（先修掉错误；--force 可强行生成，但不建议）")
    return "\n".join(lines)


def print_report(report: Report, source: str = "") -> None:
    print(format_report(report, source=source))


def run_main(main) -> None:
    """脚本统一入口：输出被 `head` / `less` 提前关闭时静默退出，不打栈。"""
    try:
        raise SystemExit(main())
    except BrokenPipeError:
        try:
            devnull = os.open(os.devnull, os.O_WRONLY)
            os.dup2(devnull, sys.stdout.fileno())
        except OSError:
            pass
        raise SystemExit(0)

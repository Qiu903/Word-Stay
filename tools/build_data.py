# -*- coding: utf-8 -*-
"""词库编译：data/words.json -> prototype/data.js

为什么要生成而不是运行时读 JSON：原型是"多页面 HTML + 无构建步骤"，
直接双击或走 http://127.0.0.1:8090/ 都要能跑；fetch 读 JSON 在 file:// 下会被拦。
所以 data.js 保持为普通 script，只是变成"生成物"。

用法：
    D:\\Miniconda2\\envs\\Word_env\\python.exe tools\\build_data.py
    ... tools\\build_data.py --check-only       # 只校验，不写文件
    ... tools\\build_data.py --force            # 有错误也强行生成（不建议）

退出码：0 = 成功；1 = 校验失败或写文件失败。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chunklib  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = ROOT / "data" / "words.json"
DEFAULT_OUTPUT = ROOT / "prototype" / "data.js"


def force_utf8_stdout() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass


# ---------------------------------------------------------------- 规范化输出

WORD_KEYS = ("word", "phonetic", "senses", "chunks")
PHONETIC_KEYS = ("uk", "us")
SENSE_KEYS = ("pos", "cn")
CHUNK_KEYS = ("chunk", "cn", "core", "examples")
EXAMPLE_KEYS = ("sentence", "translation", "chunkSurface", "headSurface")


def _canonical(source: dict, known: tuple[str, ...]) -> dict:
    """固定已知字段顺序，未知字段按名字排在后面，保证 diff 稳定且不丢数据。"""
    out = {}
    for key in known:
        if key in source:
            out[key] = source[key]
    for key in sorted(source):
        if key not in out:
            out[key] = source[key]
    return out


def canonical_word(word: dict) -> dict:
    out = _canonical(word, WORD_KEYS)

    phonetic = word.get("phonetic")
    if isinstance(phonetic, dict):
        out["phonetic"] = _canonical(phonetic, PHONETIC_KEYS)

    senses = word.get("senses")
    if isinstance(senses, list):
        out["senses"] = [
            _canonical(sense, SENSE_KEYS) if isinstance(sense, dict) else sense
            for sense in senses
        ]

    chunks = word.get("chunks")
    if isinstance(chunks, list):
        normalized_chunks = []
        for chunk in chunks:
            if not isinstance(chunk, dict):
                normalized_chunks.append(chunk)
                continue
            item = _canonical(chunk, CHUNK_KEYS)
            examples = chunk.get("examples")
            if isinstance(examples, dict):
                item["examples"] = {
                    level: _canonical(example, EXAMPLE_KEYS) if isinstance(example, dict) else example
                    for level, example in examples.items()
                }
            normalized_chunks.append(item)
        out["chunks"] = normalized_chunks

    return out


def build_js(raw: dict) -> str:
    exams = raw.get("exams") or chunklib.DEFAULT_EXAMS
    words_by_exam = raw.get("words") or {}

    data = {
        exam["key"]: [canonical_word(word) for word in words_by_exam.get(exam["key"], [])]
        for exam in exams
    }

    payload = json.dumps(data, ensure_ascii=False, indent=2)
    exams_payload = json.dumps(exams, ensure_ascii=False, indent=2)
    # JSON 是合法 JS 字面量；缩进后再补一层，让生成物读起来像手写
    payload = payload.replace("\n", "\n  ")
    exams_payload = exams_payload.replace("\n", "\n  ")

    lines = [
        "/* 本文件由 tools/build_data.py 从 data/words.json 生成，请勿手改。 */",
        "/* 改词库 → 改 data/words.json → 重跑 build_data.py。 */",
        "",
        "window.CIZHUHUI_DATA = " + payload + ";",
        "",
        "window.CIZHUHUI_EXAMS = " + exams_payload + ";",
        "",
        "window.CIZHUHUI_WORDS = (function () {",
        "  const words = [];",
        "  window.CIZHUHUI_EXAMS.forEach(function (exam) {",
        "    (window.CIZHUHUI_DATA[exam.key] || []).forEach(function (word) {",
        "      words.push(Object.assign({",
        "        exam: exam.key,",
        "        examLabel: exam.label,",
        "        key: exam.key + \":\" + word.word",
        "      }, word));",
        "    });",
        "  });",
        "  return words;",
        "})();",
        "",
    ]
    return "\n".join(lines)


# ---------------------------------------------------------------- 主流程


def main(argv: list[str] | None = None) -> int:
    force_utf8_stdout()
    parser = argparse.ArgumentParser(description="校验并生成 prototype/data.js")
    parser.add_argument("--input", default=str(DEFAULT_INPUT), help="词库 JSON 路径")
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT), help="输出 data.js 路径")
    parser.add_argument("--check-only", action="store_true", help="只校验，不写文件")
    parser.add_argument("--force", action="store_true", help="有错误也生成")
    args = parser.parse_args(argv)

    input_path = Path(args.input)
    output_path = Path(args.output)

    if not input_path.exists():
        print("找不到词库文件：%s" % input_path)
        return 1

    try:
        raw = chunklib.load_json(str(input_path))
    except ValueError as exc:
        print("JSON 解析失败：%s" % exc)
        return 1

    report = chunklib.validate(raw)
    chunklib.print_report(report, source=str(input_path))

    if not report.ok() and not args.force:
        print("\n未生成 data.js：先修掉上面的错误（或加 --force 强行生成）。")
        return 1

    if args.check_only:
        print("\n--check-only：未写文件。")
        return 0 if report.ok() else 1

    js = build_js(raw if isinstance(raw, dict) else {})
    try:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        chunklib.atomic_write_text(output_path, js, encoding="utf-8")
    except OSError as exc:
        print("\n写入失败，原文件未改动：%s" % exc)
        return 1

    stats = report.stats or {}
    print("\n已生成 %s" % output_path)
    print("  词条 %d · 词组 %d · 例句 %d · 文件 %.1f KB"
          % (stats.get("words", 0), stats.get("chunks", 0), stats.get("examples", 0),
             len(js.encode("utf-8")) / 1024))
    print("  刷一下浏览器即可看到新数据（HTTP 服务不用重启）。")
    return 0


if __name__ == "__main__":
    chunklib.run_main(main)

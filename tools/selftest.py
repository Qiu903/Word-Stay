# -*- coding: utf-8 -*-
"""校验器自测：确认每条规则真的会触发，而不是"看起来写了"。

做法：构造一份故意写坏的词库，跑 chunklib.validate，逐条断言
「预期的 (级别, 位置, 关键词) 必须出现」，并断言错误/警告总数不漂移。
另外断言现有 data/words.json 是 0 错误 0 警告。

用法：
    D:\\Miniconda2\\envs\\Word_env\\python.exe tools\\selftest.py
    ... tools\\selftest.py --verbose
"""

from __future__ import annotations

import argparse
import copy
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chunklib  # noqa: E402
import csv_to_words  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def example(surface: str, head: str, sentence: str, translation: str = "示例翻译。") -> dict:
    return {
        "sentence": sentence,
        "translation": translation,
        "chunkSurface": surface,
        "headSurface": head,
    }


def three(surface: str, head: str, sentences: tuple[str, str, str]) -> dict:
    return {
        "simple": example(surface, head, sentences[0]),
        "normal": example(surface, head, sentences[1]),
        "advanced": example(surface, head, sentences[2]),
    }


def good_chunk(text: str, head: str, core: bool = True) -> dict:
    surface = text
    return {
        "chunk": text,
        "cn": "测试释义",
        "core": core,
        "examples": three(
            surface,
            head,
            (
                "We %s now." % surface,
                "They %s again today." % surface,
                "Although it seems odd, they %s once more." % surface,
            ),
        ),
    }


def base_word(head: str, chunks: list[dict] | None = None) -> dict:
    return {
        "word": head,
        "phonetic": {"uk": "/test/", "us": "/test/"},
        "senses": [{"pos": "n.", "cn": "测试"}],
        "chunks": chunks if chunks is not None else [good_chunk(head, head)],
    }


def build_fixture() -> dict:
    fixture = {"exams": copy.deepcopy(chunklib.DEFAULT_EXAMS), "words": {"kaoyan": []}}
    words = fixture["words"]["kaoyan"]

    # 1. 完全合法：不应产生任何问题
    words.append(base_word("good"))
    # 2. 没有义项
    words.append({"word": "nosense", "phonetic": {"uk": "/x/", "us": "/x/"}, "senses": [], "chunks": [good_chunk("nosense about", "nosense")]})
    # 3. 词组超过 3 个
    words.append(base_word("big", [good_chunk(t, "big", core=(t == "big deal")) for t in ("big deal", "big in", "big up", "big on")]))
    # 4. 同考试词条重复
    words.append(base_word("good"))
    # 5. 命中淘汰清单
    words.append(base_word("banned", [{"chunk": "make a decision", "cn": "决定", "core": True, "examples": three("make a decision", "make", ("We make a decision now.", "They make a decision today.", "They make a decision once more today."))}]))
    # 6. chunkSurface 不在句子里
    surface_chunk = {
        "chunk": "surface into",
        "cn": "测试",
        "core": True,
        "examples": {
            "simple": example("surfaces into", "surface", "He looked into the issue."),
            "normal": example("surfaces into", "surface", "He looked into the issue again."),
            "advanced": example("surfaces into", "surface", "He looked into the issue once more."),
        },
    }
    words.append(base_word("surface", [surface_chunk]))
    # 7. headSurface 不在 chunkSurface 里
    head_chunk = {
        "chunk": "head off",
        "cn": "测试",
        "core": True,
        "examples": {
            "simple": example("headed off", "heads", "They headed off at dawn."),
            "normal": example("headed off", "heads", "They headed off at dawn again."),
            "advanced": example("headed off", "heads", "They headed off at dawn once more."),
        },
    }
    words.append(base_word("head", [head_chunk]))
    # 8. 缺 advanced 档
    missing = good_chunk("missing on", "missing")
    del missing["examples"]["advanced"]
    words.append(base_word("missing", [missing]))
    # 9. normal 档缺 translation
    no_trans = good_chunk("noun of", "noun")
    del no_trans["examples"]["normal"]["translation"]
    words.append(base_word("noun", [no_trans]))
    # 10. 同一词条内词组重复
    words.append(base_word("nodup", [good_chunk("nodup for", "nodup"), good_chunk("nodup for", "nodup", core=False)]))
    # 11. 只有警告：没有 core；透明搭配；例句太短
    warny = {
        "word": "warny",
        "phonetic": {"uk": "/x/", "us": "/x/"},
        "senses": [{"pos": "n.", "cn": "测试"}],
        "chunks": [
            {"chunk": "warny", "cn": "测试", "core": False, "examples": three("warny", "warny", ("Warny.", "We use warny today.", "We use warny once more today."))},
            {"chunk": "make a plan", "cn": "制定计划", "core": False, "examples": three("make a plan", "make", ("We make a plan now.", "We make a plan today.", "We make a plan once more today."))},
        ],
    }
    words.append(warny)

    return fixture


EXPECTED = [
    ("error", "kaoyan:nosense", "senses 至少要有 1 个义项"),
    ("error", "kaoyan:big", "超过上限 3"),
    ("error", "kaoyan:good", "同一考试内词条重复"),
    ("error", "kaoyan:banned » make a decision", "命中「直接淘汰」清单"),
    ("error", "kaoyan:surface » surface into [simple]", "chunkSurface「surfaces into」没有出现在句子里"),
    ("error", "kaoyan:head » head off [simple]", "headSurface「heads」不在 chunkSurface「headed off」里"),
    ("error", "kaoyan:missing » missing on", "缺少该档例句"),
    ("error", "kaoyan:noun » noun of [normal]", "缺少 translation"),
    ("error", "kaoyan:nodup » nodup for", "同一词条内词组重复"),
    ("warning", "kaoyan:warny » make a plan", "疑似「动词+冠词+名词」的透明搭配"),
    ("warning", "kaoyan:warny", "没有任何 core:true"),
    ("warning", "kaoyan:warny » warny [simple]", "太短"),
]

EXPECTED_ERRORS = 13
EXPECTED_WARNINGS = 11


def find(report: chunklib.Report, level: str, where: str, needle: str) -> bool:
    return any(
        issue.level == level and where in issue.where and needle in issue.message
        for issue in report.issues
    )


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    parser = argparse.ArgumentParser(description="校验器自测")
    parser.add_argument("--verbose", action="store_true", help="打印全部问题")
    args = parser.parse_args(argv)

    failures: list[str] = []

    # 1. 坏样本：规则必须触发
    report = chunklib.validate(build_fixture())
    if args.verbose:
        chunklib.print_report(report, source="<fixture>")

    for level, where, needle in EXPECTED:
        if not find(report, level, where, needle):
            failures.append("未触发 %s @ %s：%s" % (level, where, needle))
    if len(report.errors) != EXPECTED_ERRORS:
        failures.append("错误数 %d，预期 %d" % (len(report.errors), EXPECTED_ERRORS))
    if len(report.warnings) != EXPECTED_WARNINGS:
        failures.append("警告数 %d，预期 %d" % (len(report.warnings), EXPECTED_WARNINGS))
        if args.verbose:
            for issue in report.warnings:
                print("  [warn] %s %s" % (issue.where, issue.message))

    # 2. 现有词库必须干净
    seed_path = ROOT / "data" / "words.json"
    if seed_path.exists():
        seed = chunklib.validate(chunklib.load_json(str(seed_path)))
        if seed.issues:
            failures.append("data/words.json 不是干净的：%d 错误 / %d 警告" % (len(seed.errors), len(seed.warnings)))
    else:
        failures.append("找不到 data/words.json")

    # 3. 表格导入来回一趟：示例 CSV 必须能还原成干净词库
    sample_path = ROOT / "data" / "words.sample.csv"
    if sample_path.exists():
        try:
            header, rows = csv_to_words.read_rows(sample_path)
            payload, _ = csv_to_words.convert(rows, csv_to_words.build_header(header))
        except ValueError as exc:
            failures.append("示例 CSV 读取失败：%s" % exc)
        else:
            csv_report = chunklib.validate(payload)
            stats = csv_report.stats or {}
            if csv_report.issues:
                failures.append("示例 CSV 转出的词库不干净：%d 错误 / %d 警告"
                                % (len(csv_report.errors), len(csv_report.warnings)))
            if (stats.get("words"), stats.get("chunks"), stats.get("examples")) != (1, 2, 6):
                failures.append("示例 CSV 聚合数量不对：%s" % stats)
            try:
                surface = payload["words"]["kaoyan"][0]["chunks"][0]["examples"]["normal"]["chunkSurface"]
            except (KeyError, IndexError, TypeError):
                failure_surface = "<取不到>"
            else:
                failure_surface = surface
            if failure_surface != "abandoned himself to":
                failures.append("示例 CSV 的「词组形式」列没有正确落位：%r" % failure_surface)
    else:
        failures.append("找不到 data/words.sample.csv")

    if failures:
        print("自测失败：")
        for failure in failures:
            print("  - " + failure)
        return 1

    print("自测通过：%d 条错误规则、%d 条警告规则全部按预期触发；data/words.json 干净；示例 CSV 可完整还原。"
          % (EXPECTED_ERRORS, EXPECTED_WARNINGS))
    return 0


if __name__ == "__main__":
    chunklib.run_main(main)

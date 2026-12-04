# -*- coding: utf-8 -*-
"""只校验、不生成：对 data/words.json 跑一遍全部规则。

用法：
    D:\\Miniconda2\\envs\\Word_env\\python.exe tools\\validate_words.py
    D:\\Miniconda2\\envs\\Word_env\\python.exe tools\\validate_words.py data\\words.json

退出码：0 = 无错误（警告不算失败）；1 = 有错误。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chunklib  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = ROOT / "data" / "words.json"


def force_utf8_stdout() -> None:
    """Windows 控制台默认 cp936，中文报告会乱码或抛 UnicodeEncodeError。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass


def main(argv: list[str] | None = None) -> int:
    force_utf8_stdout()
    parser = argparse.ArgumentParser(description="校验词库 JSON")
    parser.add_argument("input", nargs="?", default=str(DEFAULT_INPUT), help="词库 JSON 路径")
    parser.add_argument("--quiet", action="store_true", help="只打印汇总，不逐条列问题")
    args = parser.parse_args(argv)

    path = Path(args.input)
    if not path.exists():
        print("找不到文件：%s" % path)
        return 1

    try:
        raw = chunklib.load_json(str(path))
    except ValueError as exc:
        print("JSON 解析失败：%s" % exc)
        return 1

    report = chunklib.validate(raw)
    if args.quiet:
        print("错误 %d · 警告 %d" % (len(report.errors), len(report.warnings)))
        for issue in report.issues:
            print("[%s] %s %s" % (issue.level, issue.where, issue.message))
    else:
        chunklib.print_report(report, source=str(path))
    return 0 if report.ok() else 1


if __name__ == "__main__":
    chunklib.run_main(main)

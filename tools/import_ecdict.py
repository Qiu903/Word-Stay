# -*- coding: utf-8 -*-
"""把 ECDICT 的考试词灌进 SQLite 工作库（只做词表层，不含词组卡）。

ECDICT（MIT，© skywind3000）提供单词、音标、中文释义、考试标签和词频。
脚本按 tag 筛出四级 / 六级 / 考研，统一写入 kaoyan，status=draft，
等你后续生成词组和三档例句后再转成 published。

用法：
    python tools/import_ecdict.py --ecdict data/_ecdict/ecdict.db
    ... --exams kaoyan --limit 100    # 先小批量试
    ... --dry-run                              # 只统计，不写库

数据包下载（GitHub 直连不通时用镜像）：
    https://ghproxy.net/https://github.com/skywind3000/ECDICT/releases/download/1.0.28/ecdict-sqlite-28.zip
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chunklib  # noqa: E402
from words_db import DEFAULT_DB, connect, init_db  # noqa: E402

TAG_TO_EXAM = {"cet4": "kaoyan", "cet6": "kaoyan", "ky": "kaoyan"}
EXAM_ORDER = ("kaoyan",)
EXAM_LABELS = {"kaoyan": "考研"}

POS_LINE = re.compile(r"^([a-z]+\.)\s*(.*)$", re.IGNORECASE)
WORD_OK = re.compile(r"^[A-Za-z][A-Za-z'-]*$")
POS_ABBR = {
    "n": "n.", "v": "v.", "vt": "vt.", "vi": "vi.", "adj": "adj.", "adv": "adv.",
    "prep": "prep.", "conj": "conj.", "pron": "pron.", "num": "num.",
    "art": "art.", "int": "int.", "aux": "aux.",
}


def force_utf8_stdout() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass


def iter_rows(path: Path):
    suffix = path.suffix.lower()
    if suffix in (".db", ".sqlite", ".sqlite3"):
        conn = sqlite3.connect(str(path))
        conn.row_factory = sqlite3.Row
        try:
            columns = {row["name"] for row in conn.execute("PRAGMA table_info(stardict)")}
            if not columns:
                raise ValueError("找不到 stardict 表：%s" % path)
            for row in conn.execute("SELECT * FROM stardict"):
                data = dict(row)
                if "word" in columns:
                    yield data
        finally:
            conn.close()
        return

    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            yield row


def parse_senses(translation: object, pos_hint: str = "") -> list[dict]:
    """'vt. 放弃；抛弃\\nn. 放任' -> [{pos,cn}, ...]"""
    senses: list[dict] = []
    for line in str(translation or "").replace("\r", "").split("\n"):
        line = line.strip().strip("；;").strip()
        if not line:
            continue
        match = POS_LINE.match(line)
        if match:
            pos, cn = match.group(1), match.group(2).strip()
        else:
            pos, cn = "", line
        if not cn:
            continue
        senses.append({"pos": pos or pos_hint, "cn": cn})
    return senses


def pos_from_freq(value: object) -> str:
    token = str(value or "").split(":")[0].strip().lower()
    return POS_ABBR.get(token, "")


def normalize_phonetic(value: object) -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    # ECDICT 里常见西里尔字母 ә (U+04D9)，统一成国际音标的 ə (U+0259)
    text = text.replace("\u04d9", "\u0259")
    if not text.startswith("/"):
        text = "/" + text.strip("/") + "/"
    return text


def frequency(row: dict) -> int | None:
    for key in ("frq", "bnc"):
        raw = row.get(key)
        try:
            value = int(raw)
        except (TypeError, ValueError):
            continue
        if value > 0:
            return value
    return None


def main(argv: list[str] | None = None) -> int:
    force_utf8_stdout()
    parser = argparse.ArgumentParser(description="ECDICT → SQLite 工作库（词表层）")
    parser.add_argument("--ecdict", required=True, help="ECDICT 的 .db 或 .csv 路径")
    parser.add_argument("--db", default=str(DEFAULT_DB), help="工作库路径（默认 data/words.db）")
    parser.add_argument("--exams", default="kaoyan",
                        help="要导入的考试（当前只支持 kaoyan）")
    parser.add_argument("--limit", type=int, default=0, help="最多处理多少行（调试用）")
    parser.add_argument("--dry-run", action="store_true", help="只统计，不写库")
    args = parser.parse_args(argv)

    wanted = [item.strip().lower() for item in args.exams.split(",") if item.strip()]
    unknown = [item for item in wanted if item not in EXAM_ORDER]
    if unknown:
        print("未知考试：%s（当前只支持 kaoyan）" % "、".join(unknown))
        return 1

    source = Path(args.ecdict)
    if not source.exists():
        print("找不到 ECDICT 文件：%s" % source)
        return 1

    if args.dry_run:
        # dry-run 用内存库，避免在磁盘上创建/改动 words.db
        conn = sqlite3.connect(":memory:")
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
    else:
        conn = connect(Path(args.db))
    try:
        init_db(conn)
        inserted = {exam: 0 for exam in wanted}
        skipped_existing = 0
        skipped_invalid = 0
        scanned = 0

        with conn:
            for order, exam in enumerate(EXAM_ORDER):
                if exam in wanted:
                    conn.execute(
                        "INSERT INTO exams(key, label, sort) VALUES(?, ?, ?) "
                        "ON CONFLICT(key) DO UPDATE SET label = excluded.label, sort = excluded.sort",
                        (exam, EXAM_LABELS[exam], order),
                    )
            for row in iter_rows(source):
                if args.limit and scanned >= args.limit:
                    break
                scanned += 1
                word = str(row.get("word") or "").strip()
                if not WORD_OK.match(word) or len(word) < 2:
                    skipped_invalid += 1
                    continue
                tags = {tag.lower() for tag in str(row.get("tag") or "").split()}
                exams = [TAG_TO_EXAM[tag] for tag in tags if tag in TAG_TO_EXAM]
                exams = [exam for exam in EXAM_ORDER if exam in exams and exam in wanted]
                if not exams:
                    continue

                senses = parse_senses(row.get("translation"), pos_from_freq(row.get("pos")))
                if not senses:
                    skipped_invalid += 1
                    continue
                phonetic = normalize_phonetic(row.get("phonetic"))
                freq = frequency(row)

                for exam in exams:
                    exists = conn.execute(
                        "SELECT 1 FROM words WHERE exam = ? AND word_norm = ?",
                        (exam, word.lower()),
                    ).fetchone()
                    if exists:
                        skipped_existing += 1
                        continue
                    conn.execute(
                        "INSERT INTO words(exam, word, word_norm, phonetic_uk, phonetic_us, senses, status, source, freq) "
                        "VALUES(?, ?, ?, ?, ?, ?, 'draft', 'ecdict', ?)",
                        (
                            exam, word, word.lower(), phonetic, phonetic,
                            json.dumps(senses, ensure_ascii=False), freq,
                        ),
                    )
                    inserted[exam] += 1

            if args.dry_run:
                # 统计时仍走同一套写入逻辑（能看到同批次内去重效果），结束时回滚
                conn.rollback()

        print("扫描 %d 行（%s）" % (scanned, source.name))
        print("跳过：已存在 %d · 无效/无释义 %d" % (skipped_existing, skipped_invalid))
        for exam in EXAM_ORDER:
            if exam in inserted:
                print("  %-8s 新增 %d 个词条（draft）" % (exam, inserted[exam]))
        if args.dry_run:
            print("--dry-run：以上为统计结果，未写库。")
            return 0
        total = conn.execute("SELECT COUNT(*) AS n FROM words").fetchone()["n"]
        draft = conn.execute("SELECT COUNT(*) AS n FROM words WHERE status='draft'").fetchone()["n"]
        print("工作库现有 %d 个词条，其中待制作 %d 个。" % (total, draft))
        print("下一步：为 draft 词生成词组和三档例句，再 export-json → build_data.py。")
        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    chunklib.run_main(main)

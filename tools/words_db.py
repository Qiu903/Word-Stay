# -*- coding: utf-8 -*-
"""SQLite 词库工作库：上万词规模下的录入、审核与导出。

为什么要有它：data/words.json 适合当"发布快照"，不适合当工作库——
上万条记录要查重、按状态筛选、记录每个词的制作进度，JSON 全量读写太笨重。
SQLite 是 Python 标准库自带、单文件、零安装，正好匹配这个项目的技术栈。

数据流：
    CSV / ECDICT / 手工 → words.db（工作库） → export-json → data/words.json → build_data.py

命令：
    python tools/words_db.py init
    python tools/words_db.py import-json data/words.json
    python tools/words_db.py status
    python tools/words_db.py export-json data/words.json
    python tools/words_db.py check-json data/words.json
    python tools/words_db.py validate
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chunklib  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DB = ROOT / "data" / "words.db"

STATUSES = ("draft", "generated", "reviewed", "published")

SCHEMA = """
CREATE TABLE IF NOT EXISTS exams (
    key   TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    sort  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS words (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    exam        TEXT NOT NULL REFERENCES exams(key) ON DELETE CASCADE,
    word        TEXT NOT NULL,
    word_norm   TEXT NOT NULL,
    phonetic_uk TEXT,
    phonetic_us TEXT,
    senses      TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'draft',
    source      TEXT NOT NULL DEFAULT 'manual',
    freq        INTEGER,
    UNIQUE (exam, word_norm)
);

CREATE TABLE IF NOT EXISTS chunks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    word_id    INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
    chunk      TEXT NOT NULL,
    chunk_norm TEXT NOT NULL,
    cn         TEXT NOT NULL,
    core       INTEGER NOT NULL DEFAULT 0,
    sort       INTEGER NOT NULL DEFAULT 0,
    UNIQUE (word_id, chunk_norm)
);

CREATE TABLE IF NOT EXISTS examples (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    chunk_id      INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
    level         TEXT NOT NULL CHECK (level IN ('simple', 'normal', 'advanced')),
    sentence      TEXT NOT NULL,
    translation   TEXT NOT NULL,
    chunk_surface TEXT NOT NULL,
    head_surface  TEXT NOT NULL,
    UNIQUE (chunk_id, level)
);

CREATE INDEX IF NOT EXISTS idx_words_exam_status ON words(exam, status);
CREATE INDEX IF NOT EXISTS idx_words_norm ON words(word_norm);
CREATE INDEX IF NOT EXISTS idx_chunks_word ON chunks(word_id);
CREATE INDEX IF NOT EXISTS idx_examples_chunk ON examples(chunk_id);
"""

READY_SQL = """
SELECT w.id FROM words w
WHERE EXISTS (SELECT 1 FROM chunks c WHERE c.word_id = w.id)
  AND NOT EXISTS (
      SELECT 1 FROM chunks c
      WHERE c.word_id = w.id
        AND (SELECT COUNT(DISTINCT e.level) FROM examples e WHERE e.chunk_id = c.id) < 3
  )
"""


def force_utf8_stdout() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(words)")}
    if "freq" not in columns:
        conn.execute("ALTER TABLE words ADD COLUMN freq INTEGER")
    conn.commit()


def import_payload(conn: sqlite3.Connection, payload: dict, source: str = "json",
                   status: str | None = None) -> int:
    """把一份完整 payload 同步进工作库；同考试同词先删后插，重复导入幂等。

    status 为 None（默认）时：已有词条保留原审核状态，新词条以 draft 导入。
    显式传入 STATUSES 中的状态时，本次导入的词条统一设为该状态。
    """
    if status is not None and status not in STATUSES:
        raise ValueError("未知审核状态：%r（可选：%s）" % (status, " / ".join(STATUSES)))
    exams = payload.get("exams") or chunklib.DEFAULT_EXAMS
    count = 0
    with conn:
        for order, exam in enumerate(exams):
            conn.execute(
                "INSERT INTO exams(key, label, sort) VALUES(?, ?, ?) "
                "ON CONFLICT(key) DO UPDATE SET label = excluded.label, sort = excluded.sort",
                (exam["key"], exam["label"], order),
            )
        for exam in exams:
            for entry in (payload.get("words") or {}).get(exam["key"], []):
                head = entry["word"]
                existing = conn.execute(
                    "SELECT freq, source, status FROM words WHERE exam = ? AND word_norm = ?",
                    (exam["key"], head.lower()),
                ).fetchone()
                freq = existing["freq"] if existing else None
                word_source = existing["source"] if existing and existing["source"] else source
                if status is None:
                    word_status = existing["status"] if existing else "draft"
                else:
                    word_status = status
                conn.execute(
                    "DELETE FROM words WHERE exam = ? AND word_norm = ?",
                    (exam["key"], head.lower()),
                )
                phonetic = entry.get("phonetic") or {}
                cursor = conn.execute(
                    "INSERT INTO words(exam, word, word_norm, phonetic_uk, phonetic_us, senses, status, source, freq) "
                    "VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        exam["key"], head, head.lower(),
                        phonetic.get("uk"), phonetic.get("us"),
                        json.dumps(entry.get("senses") or [], ensure_ascii=False),
                        word_status, word_source, freq,
                    ),
                )
                word_id = cursor.lastrowid
                for order_in_word, chunk in enumerate(entry.get("chunks") or []):
                    chunk_cursor = conn.execute(
                        "INSERT INTO chunks(word_id, chunk, chunk_norm, cn, core, sort) VALUES(?, ?, ?, ?, ?, ?)",
                        (
                            word_id, chunk["chunk"], chunklib.norm(chunk["chunk"]),
                            chunk.get("cn", ""), 1 if chunk.get("core") else 0, order_in_word,
                        ),
                    )
                    for level in chunklib.DIFFICULTIES:
                        example = (chunk.get("examples") or {}).get(level)
                        if not example:
                            continue
                        conn.execute(
                            "INSERT INTO examples(chunk_id, level, sentence, translation, chunk_surface, head_surface) "
                            "VALUES(?, ?, ?, ?, ?, ?)",
                            (
                                chunk_cursor.lastrowid, level,
                                example["sentence"], example["translation"],
                                example["chunkSurface"], example["headSurface"],
                            ),
                        )
                count += 1
    return count


def export_payload(conn: sqlite3.Connection, include_unready: bool = False) -> tuple[dict, int]:
    """导出成 data/words.json 的结构；默认只导出三档例句齐全的词。"""
    exams = [
        {"key": row["key"], "label": row["label"]}
        for row in conn.execute("SELECT key, label FROM exams ORDER BY sort, key")
    ]
    ready_ids = {row["id"] for row in conn.execute(READY_SQL)}
    skipped = 0
    words_by_exam: dict[str, list[dict]] = {}

    for exam in exams:
        entries: list[dict] = []
        rows = conn.execute(
            "SELECT * FROM words WHERE exam = ? ORDER BY id", (exam["key"],)
        ).fetchall()
        for row in rows:
            if not include_unready and row["id"] not in ready_ids:
                skipped += 1
                continue
            phonetic = {}
            for accent in ("uk", "us"):
                value = row["phonetic_" + accent]
                if isinstance(value, str) and value.strip():
                    phonetic[accent] = value
            if len(phonetic) != 2:
                # 小程序 Word.phonetic.uk / us 必填，导出不生成缺音标的数据
                skipped += 1
                continue
            entry: dict = {"word": row["word"], "phonetic": phonetic}
            entry["senses"] = json.loads(row["senses"])

            chunks = []
            for chunk in conn.execute(
                "SELECT * FROM chunks WHERE word_id = ? ORDER BY sort, id", (row["id"],)
            ):
                examples = {}
                for example in conn.execute(
                    "SELECT * FROM examples WHERE chunk_id = ?", (chunk["id"],)
                ):
                    examples[example["level"]] = {
                        "sentence": example["sentence"],
                        "translation": example["translation"],
                        "chunkSurface": example["chunk_surface"],
                        "headSurface": example["head_surface"],
                    }
                chunks.append({
                    "chunk": chunk["chunk"],
                    "cn": chunk["cn"],
                    "core": bool(chunk["core"]),
                    "examples": {
                        level: examples[level]
                        for level in chunklib.DIFFICULTIES
                        if level in examples
                    },
                })
            entry["chunks"] = chunks
            entries.append(entry)
        words_by_exam[exam["key"]] = entries

    return {"exams": exams, "words": words_by_exam}, skipped


def print_status(conn: sqlite3.Connection, db_path: Path) -> None:
    total = conn.execute("SELECT COUNT(*) AS n FROM words").fetchone()["n"]
    ready = len(conn.execute(READY_SQL).fetchall())
    chunks = conn.execute("SELECT COUNT(*) AS n FROM chunks").fetchone()["n"]
    examples = conn.execute("SELECT COUNT(*) AS n FROM examples").fetchone()["n"]
    print("工作库：%s" % db_path)
    print("词条 %d（卡片齐全 %d）· 词组 %d · 例句 %d" % (total, ready, chunks, examples))
    print("-" * 52)
    rows = conn.execute(
        "SELECT exam, status, COUNT(*) AS n FROM words GROUP BY exam, status ORDER BY exam, status"
    ).fetchall()
    if not rows:
        print("（空库）")
        return
    for row in rows:
        print("%-8s %-10s %d" % (row["exam"], row["status"], row["n"]))


def main(argv: list[str] | None = None) -> int:
    force_utf8_stdout()
    parser = argparse.ArgumentParser(description="SQLite 词库工作库")
    parser.add_argument("--db", default=str(DEFAULT_DB), help="数据库路径（默认 data/words.db）")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("init", help="建库建表")

    importer = sub.add_parser("import-json", help="把完整词库 JSON 同步进工作库")
    importer.add_argument("path", help="words.json 路径")
    importer.add_argument("--force", action="store_true", help="校验有错也导入")
    importer.add_argument("--status", choices=STATUSES, default=None,
                          help="显式设置本次导入词条的审核状态（默认：新词 draft，旧词保留原状态）")

    exporter = sub.add_parser("export-json", help="导出成 words.json")
    exporter.add_argument("path", help="输出路径")
    exporter.add_argument("--all", action="store_true", help="连未完成的词也导出（不可用于构建）")

    sub.add_parser("status", help="看各考试/状态条数")
    sub.add_parser("validate", help="校验导出结果")
    checker = sub.add_parser("check-json", help="核对工作库导出与 words.json 是否一致")
    checker.add_argument("path", help="words.json 路径")

    args = parser.parse_args(argv)
    db_path = Path(args.db)
    conn = connect(db_path)

    try:
        if args.command == "init":
            init_db(conn)
            print("已初始化 %s" % db_path)
            return 0

        if args.command == "import-json":
            payload = chunklib.load_json(args.path)
            report = chunklib.validate(payload)
            if not report.ok() and not args.force:
                chunklib.print_report(report, source=args.path)
                print("\n未导入：先修掉上面的错误（或加 --force）。")
                return 1
            init_db(conn)
            count = import_payload(conn, payload, status=args.status)
            note = ("全部设为 %s" % args.status) if args.status else "新词 draft、旧词保留原状态"
            print("已导入 %d 个词条 → %s（%s）" % (count, db_path, note))
            return 0

        if args.command == "export-json":
            payload, skipped = export_payload(conn, include_unready=args.all)
            output = Path(args.path)
            text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
            try:
                output.parent.mkdir(parents=True, exist_ok=True)
                chunklib.atomic_write_text(output, text, encoding="utf-8")
            except OSError as exc:
                print("写入失败，原文件未改动：%s" % exc)
                return 1
            stats = chunklib.validate(payload).stats or {}
            print("已写出 %s" % output)
            print("  词条 %d · 词组 %d · 例句 %d（跳过未完成或缺音标 %d）"
                  % (stats.get("words", 0), stats.get("chunks", 0), stats.get("examples", 0), skipped))
            return 0

        if args.command == "status":
            print_status(conn, db_path)
            return 0

        if args.command == "check-json":
            payload, skipped = export_payload(conn)
            try:
                other = chunklib.load_json(args.path)
            except ValueError as exc:
                print("读取 %s 失败：%s" % (args.path, exc))
                return 1
            if payload == other:
                stats = chunklib.validate(payload).stats or {}
                print("一致：工作库与 %s 相同（词条 %d / 词组 %d / 例句 %d，未完成或缺音标 %d）"
                      % (args.path, stats.get("words", 0), stats.get("chunks", 0),
                         stats.get("examples", 0), skipped))
                return 0
            print("不一致：工作库导出与 %s 有差异。先确认是否需要 import-json 或 export-json。" % args.path)
            return 1

        if args.command == "validate":
            payload, skipped = export_payload(conn)
            report = chunklib.validate(payload)
            chunklib.print_report(report, source="%s（导出视图）" % db_path)
            if skipped:
                print("另有 %d 个未完成或缺音标的词条未参与校验。" % skipped)
            return 0 if report.ok() else 1
    finally:
        conn.close()

    return 1


if __name__ == "__main__":
    chunklib.run_main(main)

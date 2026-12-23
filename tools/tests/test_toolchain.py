# -*- coding: utf-8 -*-
"""词库工具链回归测试（仅用标准库）：

    python tools/tests/test_toolchain.py

覆盖：phonetic 必填契约、原子写入失败不损坏旧文件、重导入保留审核状态。
"""
from __future__ import annotations

import io
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

TOOLS_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = TOOLS_DIR.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import build_data  # noqa: E402
import chunklib  # noqa: E402
import csv_to_words  # noqa: E402
import export_cloud_words  # noqa: E402
import selftest  # noqa: E402
import words_db  # noqa: E402


def make_payload(*words: dict) -> dict:
    return {
        "exams": [dict(exam) for exam in chunklib.DEFAULT_EXAMS],
        "words": {"kaoyan": list(words)},
    }


def write_json(path: Path, data: object) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def run_main(main, argv: list[str]) -> tuple[int, str]:
    output = io.StringIO()
    with redirect_stdout(output), redirect_stderr(output):
        code = main(argv)
    return code, output.getvalue()


class FlakyFsync:
    """前几次调用真实的 os.fsync，到指定次数时模拟磁盘写入失败。"""

    def __init__(self, fail_on: int) -> None:
        self.fail_on = fail_on
        self.calls = 0
        self._real = os.fsync

    def __call__(self, fd: int) -> None:
        self.calls += 1
        if self.calls == self.fail_on:
            raise OSError("simulated fsync failure")
        self._real(fd)


class PhoneticContractTest(unittest.TestCase):
    def test_validator_requires_both_phonetics(self):
        cases = [
            ("无 phonetic", lambda w: w.pop("phonetic"), "缺少 phonetic"),
            ("phonetic 非对象", lambda w: w.__setitem__("phonetic", "/good/"), "缺少 phonetic"),
            ("缺 uk", lambda w: w["phonetic"].pop("uk"), "phonetic.uk"),
            ("缺 us", lambda w: w["phonetic"].pop("us"), "phonetic.us"),
            ("uk 为空", lambda w: w["phonetic"].__setitem__("uk", ""), "phonetic.uk"),
            ("us 仅空白", lambda w: w["phonetic"].__setitem__("us", "   "), "phonetic.us"),
            ("uk 非字符串", lambda w: w["phonetic"].__setitem__("uk", ["/g/"]), "phonetic.uk"),
            ("us 为 None", lambda w: w["phonetic"].__setitem__("us", None), "phonetic.us"),
        ]
        for name, mutate, needle in cases:
            with self.subTest(name):
                word = selftest.base_word("good")
                mutate(word)
                report = chunklib.validate(make_payload(word))
                self.assertFalse(report.ok())
                messages = [issue.message for issue in report.errors]
                self.assertEqual(len(report.errors), 1, messages)
                self.assertTrue(any(needle in message for message in messages), messages)

    def test_valid_word_has_no_issues(self):
        report = chunklib.validate(make_payload(selftest.base_word("good")))
        self.assertTrue(report.ok())
        self.assertEqual([], [issue.message for issue in report.issues])

    def test_repository_library_still_valid_and_complete(self):
        raw = chunklib.load_json(str(REPO_ROOT / "data" / "words.json"))
        report = chunklib.validate(raw)
        self.assertTrue(report.ok(), [issue.message for issue in report.errors])
        self.assertEqual(len(report.errors), 0)
        self.assertEqual(len(report.warnings), 0)
        for entries in raw["words"].values():
            for word in entries:
                phonetic = word.get("phonetic")
                self.assertIsInstance(phonetic, dict, word.get("word"))
                for accent in ("uk", "us"):
                    value = phonetic.get(accent)
                    self.assertIsInstance(value, str, word.get("word"))
                    self.assertTrue(value.strip(), "%s 的 phonetic.%s 为空" % (word.get("word"), accent))

    def test_published_rows_in_working_db_have_complete_phonetic(self):
        source_db = REPO_ROOT / "data" / "words.db"
        if not source_db.exists():
            self.skipTest("data/words.db 不存在")
        with tempfile.TemporaryDirectory() as td:
            copy_db = Path(td) / "words.db"
            shutil.copyfile(source_db, copy_db)
            conn = sqlite3.connect(str(copy_db))
            try:
                bad = conn.execute(
                    "SELECT COUNT(*) FROM words WHERE status = 'published' AND ("
                    "trim(coalesce(phonetic_uk, '')) = '' OR trim(coalesce(phonetic_us, '')) = '')"
                ).fetchone()[0]
            finally:
                conn.close()
        self.assertEqual(bad, 0, "已发布词条必须都有 uk/us 音标")

    def test_clean_word_rejects_missing_phonetics(self):
        for mutate, needle in [
            (lambda w: w.pop("phonetic"), "缺少 phonetic"),
            (lambda w: w["phonetic"].pop("uk"), "phonetic.uk"),
            (lambda w: w["phonetic"].__setitem__("us", " "), "phonetic.us"),
            (lambda w: w["phonetic"].__setitem__("us", 1), "phonetic.us"),
        ]:
            with self.subTest(needle=needle):
                word = selftest.base_word("good")
                mutate(word)
                with self.assertRaisesRegex(ValueError, needle):
                    export_cloud_words.clean_word(word)

        cleaned = export_cloud_words.clean_word(selftest.base_word("good"))
        self.assertEqual(set(cleaned["phonetic"]), {"uk", "us"})
        for accent in ("uk", "us"):
            self.assertTrue(cleaned["phonetic"][accent].strip())

    def test_build_documents_rejects_missing_phonetic(self):
        word = selftest.base_word("good")
        word["phonetic"].pop("us")
        with self.assertRaisesRegex(ValueError, "phonetic.us"):
            export_cloud_words.build_documents(make_payload(word), "2099-01-01")

    def test_export_refuses_missing_phonetic_even_with_force(self):
        with tempfile.TemporaryDirectory() as td:
            temp = Path(td)
            source = temp / "words.json"
            bad = selftest.base_word("good")
            bad["phonetic"].pop("us")
            write_json(source, make_payload(bad))
            out_dir = temp / "out"
            out_dir.mkdir()
            jsonl = out_dir / "library.json"
            array = out_dir / "library.array.json"
            jsonl.write_text("OLD-JSONL", encoding="utf-8")
            array.write_text("OLD-ARRAY", encoding="utf-8")
            code, text = run_main(export_cloud_words.main, [
                "--input", str(source), "--output", str(jsonl), "--json-output", str(array),
                "--force", "--version", "2099-01-01",
            ])
            self.assertEqual(code, 1)
            self.assertIn("未导出", text)
            self.assertEqual(jsonl.read_text(encoding="utf-8"), "OLD-JSONL")
            self.assertEqual(array.read_text(encoding="utf-8"), "OLD-ARRAY")
            self.assertEqual({p.name for p in out_dir.iterdir()}, {"library.json", "library.array.json"})

    def test_valid_export_contains_both_phonetics(self):
        with tempfile.TemporaryDirectory() as td:
            temp = Path(td)
            source = temp / "words.json"
            write_json(source, make_payload(selftest.base_word("good"), selftest.base_word("zebra")))
            out_dir = temp / "out"
            jsonl = out_dir / "library.json"
            array = out_dir / "library.array.json"
            code, text = run_main(export_cloud_words.main, [
                "--input", str(source), "--output", str(jsonl), "--json-output", str(array),
                "--version", "2099-01-01",
            ])
            self.assertEqual(code, 0, text)
            raw_bytes = jsonl.read_bytes()
            self.assertNotIn(b"\r\n", raw_bytes)
            documents = [json.loads(line) for line in raw_bytes.decode("utf-8").splitlines() if line.strip()]
            words = [word for doc in documents for word in doc["words"]]
            self.assertEqual([w["word"] for w in words], ["good", "zebra"])
            for word in words:
                self.assertEqual(set(word["phonetic"]), {"uk", "us"})
                for accent in ("uk", "us"):
                    self.assertTrue(word["phonetic"][accent].strip())
            self.assertEqual(json.loads(array.read_text(encoding="utf-8")), documents)
            self.assertTrue(all(doc["version"] == "2099-01-01" for doc in documents))
            self.assertEqual({p.name for p in out_dir.iterdir()}, {"library.json", "library.array.json"})


class AtomicWriteTest(unittest.TestCase):
    def test_success_replaces_content_without_temp_leftovers(self):
        with tempfile.TemporaryDirectory() as td:
            directory = Path(td)
            target = directory / "words.txt"
            target.write_text("OLD", encoding="utf-8")
            chunklib.atomic_write_text(target, "第一行\n第二行\n", newline="\n")
            self.assertEqual(target.read_bytes(), "第一行\n第二行\n".encode("utf-8"))
            self.assertEqual({p.name for p in directory.iterdir()}, {"words.txt"})

    def test_fsync_failure_keeps_old_file_and_cleans_temp(self):
        with tempfile.TemporaryDirectory() as td:
            directory = Path(td)
            target = directory / "words.txt"
            target.write_text("OLD", encoding="utf-8")
            with mock.patch("os.fsync", side_effect=OSError("simulated disk full")):
                with self.assertRaises(OSError):
                    chunklib.atomic_write_text(target, "NEW")
            self.assertEqual(target.read_text(encoding="utf-8"), "OLD")
            self.assertEqual({p.name for p in directory.iterdir()}, {"words.txt"})

    def test_replace_failure_keeps_old_file_and_cleans_temp(self):
        with tempfile.TemporaryDirectory() as td:
            directory = Path(td)
            target = directory / "words.txt"
            target.write_text("OLD", encoding="utf-8")
            with mock.patch.object(chunklib.os, "replace", side_effect=OSError("simulated rename failure")):
                with self.assertRaises(OSError):
                    chunklib.atomic_write_text(target, "NEW")
            self.assertEqual(target.read_text(encoding="utf-8"), "OLD")
            self.assertEqual({p.name for p in directory.iterdir()}, {"words.txt"})

    def test_new_file_write_failure_leaves_no_partial_file(self):
        with tempfile.TemporaryDirectory() as td:
            directory = Path(td)
            target = directory / "new.txt"
            with mock.patch("os.fsync", side_effect=OSError("simulated disk full")):
                with self.assertRaises(OSError):
                    chunklib.atomic_write_text(target, "NEW")
            self.assertEqual(list(directory.iterdir()), [])

    def test_multi_write_stages_all_temps_before_any_replace(self):
        with tempfile.TemporaryDirectory() as td:
            directory = Path(td)
            first = directory / "a.txt"
            second = directory / "b.txt"
            first.write_text("old-a", encoding="utf-8")
            second.write_text("old-b", encoding="utf-8")
            flaky = FlakyFsync(fail_on=2)
            with mock.patch("os.fsync", new=flaky):
                with self.assertRaises(OSError):
                    chunklib.atomic_write_texts([
                        (first, "new-a", "utf-8", None),
                        (second, "new-b", "utf-8", None),
                    ])
            self.assertEqual(flaky.calls, 2)
            self.assertEqual(first.read_text(encoding="utf-8"), "old-a")
            self.assertEqual(second.read_text(encoding="utf-8"), "old-b")
            self.assertEqual({p.name for p in directory.iterdir()}, {"a.txt", "b.txt"})


class ExportCloudAtomicTest(unittest.TestCase):
    def _setup(self, temp: Path) -> tuple[Path, Path, Path]:
        source = temp / "words.json"
        write_json(source, make_payload(selftest.base_word("good")))
        out_dir = temp / "out"
        out_dir.mkdir()
        jsonl = out_dir / "library.json"
        array = out_dir / "library.array.json"
        jsonl.write_text("OLD-JSONL", encoding="utf-8")
        array.write_text("OLD-ARRAY", encoding="utf-8")
        return source, jsonl, array

    def _argv(self, source: Path, jsonl: Path, array: Path) -> list[str]:
        return ["--input", str(source), "--output", str(jsonl), "--json-output", str(array),
                "--version", "2099-01-01"]

    def test_fsync_failure_preserves_both_old_outputs(self):
        with tempfile.TemporaryDirectory() as td:
            temp = Path(td)
            source, jsonl, array = self._setup(temp)
            with mock.patch("os.fsync", side_effect=OSError("simulated disk full")):
                code, text = run_main(export_cloud_words.main, self._argv(source, jsonl, array))
            self.assertEqual(code, 1)
            self.assertIn("写入失败", text)
            self.assertEqual(jsonl.read_text(encoding="utf-8"), "OLD-JSONL")
            self.assertEqual(array.read_text(encoding="utf-8"), "OLD-ARRAY")
            self.assertEqual({p.name for p in jsonl.parent.iterdir()}, {"library.json", "library.array.json"})

    def test_replace_failure_preserves_both_old_outputs(self):
        with tempfile.TemporaryDirectory() as td:
            temp = Path(td)
            source, jsonl, array = self._setup(temp)
            with mock.patch.object(chunklib.os, "replace", side_effect=OSError("simulated rename failure")):
                code, text = run_main(export_cloud_words.main, self._argv(source, jsonl, array))
            self.assertEqual(code, 1)
            self.assertIn("写入失败", text)
            self.assertEqual(jsonl.read_text(encoding="utf-8"), "OLD-JSONL")
            self.assertEqual(array.read_text(encoding="utf-8"), "OLD-ARRAY")
            self.assertEqual({p.name for p in jsonl.parent.iterdir()}, {"library.json", "library.array.json"})

    def test_parts_do_not_delete_unrelated_or_stale_files(self):
        with tempfile.TemporaryDirectory() as td:
            temp = Path(td)
            source = temp / "words.json"
            write_json(source, make_payload(selftest.base_word("good"), selftest.base_word("zebra")))
            out_dir = temp / "out"
            out_dir.mkdir()
            jsonl = out_dir / "library.json"
            array = out_dir / "library.array.json"
            jsonl.write_text("OLD-JSONL", encoding="utf-8")
            array.write_text("OLD-ARRAY", encoding="utf-8")
            stale = out_dir / "library.part9.json"
            stale.write_text("STALE", encoding="utf-8")
            keep_files = {
                "library.part1.json.bak": out_dir / "library.part1.json.bak",
                "library.partx.json": out_dir / "library.partx.json",
                "other.part1.json": out_dir / "other.part1.json",
            }
            for name, path in keep_files.items():
                path.write_text("KEEP-" + name, encoding="utf-8")

            with mock.patch.object(export_cloud_words, "MAX_IMPORT_FILE_BYTES", 400):
                code, text = run_main(export_cloud_words.main, self._argv(source, jsonl, array))
            self.assertEqual(code, 0, text)
            self.assertIn("历史遗留分片", text)
            self.assertIn("library.part9.json", text)

            part1 = out_dir / "library.part1.json"
            part2 = out_dir / "library.part2.json"
            self.assertTrue(part1.exists())
            self.assertTrue(part2.exists())
            documents = [json.loads(line) for line in jsonl.read_text(encoding="utf-8").splitlines() if line.strip()]
            self.assertEqual(len(documents), 2)
            self.assertEqual(json.loads(array.read_text(encoding="utf-8")), documents)
            part_docs = []
            for part in (part1, part2):
                part_docs.extend(json.loads(line) for line in part.read_text(encoding="utf-8").splitlines() if line.strip())
            self.assertEqual(part_docs, documents)

            self.assertEqual(stale.read_text(encoding="utf-8"), "STALE")
            for name, path in keep_files.items():
                self.assertEqual(path.read_text(encoding="utf-8"), "KEEP-" + name)

            expected = {
                "library.json", "library.array.json", "library.part1.json", "library.part2.json",
                "library.part9.json", *keep_files,
            }
            self.assertEqual({p.name for p in out_dir.iterdir()}, expected)

    def test_midway_part_write_failure_preserves_all_old_outputs(self):
        with tempfile.TemporaryDirectory() as td:
            temp = Path(td)
            source = temp / "words.json"
            write_json(source, make_payload(selftest.base_word("good"), selftest.base_word("zebra")))
            out_dir = temp / "out"
            out_dir.mkdir()
            jsonl = out_dir / "library.json"
            array = out_dir / "library.array.json"
            part1 = out_dir / "library.part1.json"
            part2 = out_dir / "library.part2.json"
            old = {jsonl: "OLD-JSONL", array: "OLD-ARRAY", part1: "OLD-P1", part2: "OLD-P2"}
            for path, content in old.items():
                path.write_text(content, encoding="utf-8")
            flaky = FlakyFsync(fail_on=4)  # JSONL、数组、part1 已写临时文件，part2 写失败
            with mock.patch.object(export_cloud_words, "MAX_IMPORT_FILE_BYTES", 400), \
                    mock.patch("os.fsync", new=flaky):
                code, text = run_main(export_cloud_words.main, self._argv(source, jsonl, array))
            self.assertEqual(code, 1)
            self.assertEqual(flaky.calls, 4)
            self.assertIn("写入失败", text)
            for path, content in old.items():
                self.assertEqual(path.read_text(encoding="utf-8"), content, path.name)
            self.assertEqual(
                {p.name for p in out_dir.iterdir()},
                {"library.json", "library.array.json", "library.part1.json", "library.part2.json"},
            )


class ToolMainAtomicTest(unittest.TestCase):
    def test_build_data_write_failure_keeps_old_js(self):
        with tempfile.TemporaryDirectory() as td:
            temp = Path(td)
            source = temp / "words.json"
            write_json(source, make_payload(selftest.base_word("good")))
            out_dir = temp / "out"
            out_dir.mkdir()
            output = out_dir / "data.js"
            output.write_text("// OLD-JS", encoding="utf-8")
            with mock.patch("os.fsync", side_effect=OSError("simulated disk full")):
                code, text = run_main(build_data.main, ["--input", str(source), "--output", str(output)])
            self.assertEqual(code, 1)
            self.assertIn("写入失败", text)
            self.assertEqual(output.read_text(encoding="utf-8"), "// OLD-JS")
            self.assertEqual({p.name for p in out_dir.iterdir()}, {"data.js"})

    def test_csv_to_words_write_failure_keeps_old_json(self):
        sample = REPO_ROOT / "data" / "words.sample.csv"
        if not sample.exists():
            self.skipTest("data/words.sample.csv 不存在")
        with tempfile.TemporaryDirectory() as td:
            temp = Path(td)
            out_dir = temp / "out"
            out_dir.mkdir()
            output = out_dir / "words.json"
            output.write_text("OLD-JSON", encoding="utf-8")
            with mock.patch("os.fsync", side_effect=OSError("simulated disk full")):
                code, text = run_main(csv_to_words.main, ["--input", str(sample), "--output", str(output)])
            self.assertEqual(code, 1)
            self.assertIn("写入失败", text)
            self.assertEqual(output.read_text(encoding="utf-8"), "OLD-JSON")
            self.assertEqual({p.name for p in out_dir.iterdir()}, {"words.json"})


class WordsDbTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.temp = Path(self._tmp.name)
        self.db = self.temp / "words.db"
        self.conn = words_db.connect(self.db)
        self.addCleanup(self.conn.close)
        words_db.init_db(self.conn)

    def status_of(self, word: str) -> str | None:
        row = self.conn.execute(
            "SELECT status FROM words WHERE word_norm = ?", (word.lower(),)
        ).fetchone()
        return row["status"] if row else None

    def test_new_words_default_to_draft(self):
        words_db.import_payload(self.conn, make_payload(selftest.base_word("good")))
        self.assertEqual(self.status_of("good"), "draft")

    def test_reimport_preserves_existing_review_status(self):
        for state in ("generated", "reviewed", "published"):
            with self.subTest(state=state):
                words_db.import_payload(self.conn, make_payload(selftest.base_word("good")))
                self.conn.execute(
                    "UPDATE words SET status = ? WHERE word_norm = 'good'", (state,)
                )
                self.conn.commit()
                changed = selftest.base_word("good")
                changed["senses"][0]["cn"] = "重导入后的新释义"
                words_db.import_payload(self.conn, make_payload(changed))
                self.assertEqual(self.status_of("good"), state)
                row = self.conn.execute(
                    "SELECT senses FROM words WHERE word_norm = 'good'"
                ).fetchone()
                self.assertEqual(json.loads(row["senses"])[0]["cn"], "重导入后的新释义")
                self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM words").fetchone()[0], 1)

    def test_explicit_status_applies_to_all_imported_words(self):
        payload = make_payload(selftest.base_word("good"), selftest.base_word("zebra"))
        words_db.import_payload(self.conn, payload, status="reviewed")
        self.assertEqual(
            {row["status"] for row in self.conn.execute("SELECT status FROM words")}, {"reviewed"}
        )
        words_db.import_payload(self.conn, payload, status="published")
        self.assertEqual(
            {row["status"] for row in self.conn.execute("SELECT status FROM words")}, {"published"}
        )

    def test_invalid_status_rejected_without_changes(self):
        words_db.import_payload(self.conn, make_payload(selftest.base_word("good")))
        with self.assertRaises(ValueError):
            words_db.import_payload(
                self.conn, make_payload(selftest.base_word("zebra")), status="approved"
            )
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM words").fetchone()[0], 1)
        self.assertIsNone(self.status_of("zebra"))

    def test_cli_reimport_keeps_published_and_new_word_stays_draft(self):
        source = self.temp / "words.json"
        write_json(source, make_payload(selftest.base_word("good")))
        code, text = run_main(words_db.main, ["--db", str(self.db), "import-json", str(source)])
        self.assertEqual(code, 0, text)
        self.assertEqual(self.status_of("good"), "draft")
        self.conn.execute("UPDATE words SET status = 'published' WHERE word_norm = 'good'")
        self.conn.commit()

        code, text = run_main(words_db.main, ["--db", str(self.db), "import-json", str(source)])
        self.assertEqual(code, 0, text)
        self.assertEqual(self.status_of("good"), "published")

        write_json(source, make_payload(selftest.base_word("good"), selftest.base_word("zebra")))
        code, text = run_main(words_db.main, ["--db", str(self.db), "import-json", str(source)])
        self.assertEqual(code, 0, text)
        self.assertEqual(self.status_of("good"), "published")
        self.assertEqual(self.status_of("zebra"), "draft")

        code, text = run_main(words_db.main, [
            "--db", str(self.db), "import-json", str(source), "--status", "published",
        ])
        self.assertEqual(code, 0, text)
        self.assertEqual(
            {row["status"] for row in self.conn.execute("SELECT status FROM words")}, {"published"}
        )

    def test_export_skips_missing_phonetic_even_with_unready_included(self):
        bad = selftest.base_word("zebra")
        bad["phonetic"].pop("us")
        words_db.import_payload(self.conn, make_payload(selftest.base_word("good"), bad))

        payload, skipped = words_db.export_payload(self.conn)
        self.assertEqual(skipped, 1)
        words = [word for entries in payload["words"].values() for word in entries]
        self.assertEqual([word["word"] for word in words], ["good"])
        self.assertTrue(chunklib.validate(payload).ok())

        payload_all, skipped_all = words_db.export_payload(self.conn, include_unready=True)
        self.assertEqual(skipped_all, 1)
        words_all = [word for entries in payload_all["words"].values() for word in entries]
        self.assertEqual([word["word"] for word in words_all], ["good"])
        for word in words_all:
            self.assertEqual(set(word["phonetic"]), {"uk", "us"})

    def test_export_json_write_failure_keeps_old_file(self):
        words_db.import_payload(self.conn, make_payload(selftest.base_word("good")))
        out_dir = self.temp / "out"
        out_dir.mkdir()
        output = out_dir / "words.json"
        output.write_text("OLD-JSON", encoding="utf-8")
        with mock.patch("os.fsync", side_effect=OSError("simulated disk full")):
            code, text = run_main(words_db.main, ["--db", str(self.db), "export-json", str(output)])
        self.assertEqual(code, 1)
        self.assertIn("写入失败", text)
        self.assertEqual(output.read_text(encoding="utf-8"), "OLD-JSON")
        self.assertEqual({p.name for p in out_dir.iterdir()}, {"words.json"})


if __name__ == "__main__":
    unittest.main(verbosity=2)

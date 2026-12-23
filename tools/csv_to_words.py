# -*- coding: utf-8 -*-
"""CSV / TSV → data/words.json：用 Excel 批量录词。

一行 = 某个词组的一档例句。脚本按 (考试, 单词) 聚合成词条，按 词组 收拢，
再按 简单/正常/高级 填进 examples，所以同一词组要写三行（三档难度各一行）。

列名中英文都认、顺序随意、多余列忽略；表头必须有。列说明见《词库导入指南.md》。

用法：
    D:\\\\Miniconda2\\\\envs\\\\Word_env\\\\python.exe tools\\\\csv_to_words.py
    D:\\\\Miniconda2\\\\envs\\\\Word_env\\\\python.exe tools\\\\csv_to_words.py --input data\\\\words.sample.csv --output tmp.json
    ... --input data\\\\batches\\\\bulk-merged.csv --output data\\\\words.json --merge   # 增量追加
    ... --force     # 校验有错也照样写出（不建议）

--merge：输出文件已存在时，把 CSV 里的词条并进现有词库，而不是整体覆盖：
  老词补空缺（音标/词组释义/例句档位），新词、新词组追加到末尾；
  已有内容不覆盖，冲突只提示不修改。不写 --merge 就是整体覆盖。

写完后接着跑：
    ... tools\\\\build_data.py     # 重新生成 prototype/data.js
"""

from __future__ import annotations

import argparse
import copy
import csv
import io
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chunklib  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = ROOT / "data" / "words.csv"
DEFAULT_OUTPUT = ROOT / "data" / "words.json"

EXAM_LABELS = {"kaoyan": "词库"}

# 列名别名：每列认哪些表头（都转小写后比较）
COLUMNS = {
    "exam": ("exam", "考试", "考试类型", "分类"),
    "word": ("word", "单词", "词", "词头"),
    "uk": ("uk", "英音", "英式音标", "phonetic_uk"),
    "us": ("us", "美音", "美式音标", "phonetic_us"),
    "senses": ("senses", "义项", "释义", "词义"),
    "chunk": ("chunk", "词组", "词块", "搭配"),
    "chunk_cn": ("chunk_cn", "词组释义", "词组中文释义", "chunkcn"),
    "core": ("core", "核心", "是否核心"),
    "level": ("level", "难度", "档位", "difficulty"),
    "sentence": ("sentence", "例句", "英文例句"),
    "translation": ("translation", "翻译", "中文翻译", "译文"),
    "chunk_surface": ("chunk_surface", "词组形式", "句中词组", "chunkform"),
    "head_surface": ("head_surface", "单词形式", "句中单词", "headform"),
}

LEVELS = {
    "simple": "simple", "简单": "simple", "s": "simple", "1": "simple",
    "normal": "normal", "正常": "normal", "n": "normal", "2": "normal",
    "advanced": "advanced", "高级": "advanced", "a": "advanced", "3": "advanced",
}

TRUTHY = {"true", "1", "y", "yes", "是", "✓", "√", "核心", "v"}


def force_utf8_stdout() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass


def read_rows(path: Path) -> tuple[list[str], list[list[str]]]:
    """Excel 存出的 CSV 常带 BOM，分隔符可能是逗号 / 分号 / Tab，这里自动判断。"""
    text = path.read_text(encoding="utf-8-sig")
    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    rows = [row for row in csv.reader(io.StringIO(text), dialect)]
    rows = [[cell.strip() for cell in row] for row in rows if any(cell.strip() for cell in row)]
    if not rows:
        raise ValueError("文件是空的")
    return rows[0], rows[1:]


def build_header(header: list[str]) -> dict[str, int]:
    lower = [cell.strip().lower() for cell in header]
    mapping: dict[str, int] = {}
    for field, aliases in COLUMNS.items():
        for alias in aliases:
            if alias in lower:
                mapping[field] = lower.index(alias)
                break
    missing = [name for name in ("exam", "word", "chunk", "level", "sentence") if name not in mapping]
    if missing:
        raise ValueError("表头缺少必需列：%s（当前表头：%s）" % ("、".join(missing), " / ".join(header)))
    return mapping


def pick(row: list[str], mapping: dict[str, int], field: str) -> str:
    index = mapping.get(field)
    if index is None or index >= len(row):
        return ""
    return row[index].strip()


def parse_senses(cell: str) -> list[dict[str, str]]:
    """'vt. 放弃；抛弃|n. 放任' -> [{'pos': 'vt.', 'cn': '放弃；抛弃'}, ...]"""
    senses = []
    for part in cell.replace("｜", "|").split("|"):
        part = part.strip()
        if not part:
            continue
        pos, cn = "", part
        for separator in (" ", "\t", ":", "："):
            if separator in part:
                head, tail = part.split(separator, 1)
                if head.strip() and tail.strip():
                    pos, cn = head.strip(), tail.strip()
                    break
        senses.append({"pos": pos, "cn": cn})
    return senses


def is_true(cell: str) -> bool:
    return cell.strip().lower() in TRUTHY


def convert(rows: list[list[str]], mapping: dict[str, int]) -> tuple[dict, list[str]]:
    words: dict[tuple[str, str], dict] = {}
    notes: list[str] = []

    for line, row in enumerate(rows, start=2):
        exam = pick(row, mapping, "exam").lower()
        if exam in ("cet4", "cet6"):
            exam = "kaoyan"
        head = pick(row, mapping, "word")
        chunk_text = pick(row, mapping, "chunk")
        if not exam or not head or not chunk_text:
            notes.append("第 %d 行：考试/单词/词组 有空缺，已跳过" % line)
            continue

        entry = words.setdefault((exam, head.lower()), {
            "word": head, "phonetic": {}, "senses": [], "chunks": [],
        })
        for accent in ("uk", "us"):
            value = pick(row, mapping, accent)
            if value and not entry["phonetic"].get(accent):
                entry["phonetic"][accent] = value
        senses_cell = pick(row, mapping, "senses")
        if senses_cell and not entry["senses"]:
            entry["senses"] = parse_senses(senses_cell)

        chunk = None
        for item in entry["chunks"]:
            if chunklib.norm(item["chunk"]) == chunklib.norm(chunk_text):
                chunk = item
                break
        if chunk is None:
            chunk = {"chunk": chunk_text, "cn": "", "core": False, "examples": {}}
            entry["chunks"].append(chunk)
        chunk_cn = pick(row, mapping, "chunk_cn")
        if chunk_cn and not chunk["cn"]:
            chunk["cn"] = chunk_cn
        if is_true(pick(row, mapping, "core")):
            chunk["core"] = True

        level_cell = pick(row, mapping, "level").lower()
        level = LEVELS.get(level_cell)
        if level is None:
            notes.append("第 %d 行：难度 %r 无法识别（写 simple/normal/advanced 或 简单/正常/高级），已跳过" % (line, level_cell))
            continue
        if level in chunk["examples"]:
            notes.append("第 %d 行：%s 的 [%s] 例句重复，保留先出现的那条" % (line, chunk_text, level))
            continue
        chunk["examples"][level] = {
            "sentence": pick(row, mapping, "sentence"),
            "translation": pick(row, mapping, "translation"),
            "chunkSurface": pick(row, mapping, "chunk_surface") or chunk_text,
            "headSurface": pick(row, mapping, "head_surface") or head,
        }

    exam_keys = []
    for exam, _ in words:
        if exam not in exam_keys:
            exam_keys.append(exam)
    payload = {
        "exams": [{"key": key, "label": EXAM_LABELS.get(key, key.upper())} for key in exam_keys],
        "words": {key: [] for key in exam_keys},
    }
    for (exam, _), entry in words.items():
        if not entry["phonetic"]:
            del entry["phonetic"]
        payload["words"][exam].append(entry)
    return payload, notes


def _sense_pairs(entry: dict) -> list[tuple[str, str]]:
    return [
        (str(sense.get("pos", "")).strip(), str(sense.get("cn", "")).strip())
        for sense in (entry.get("senses") or [])
        if isinstance(sense, dict)
    ]


def merge_payload(existing: dict, incoming: dict) -> tuple[dict, list[str]]:
    """把 incoming 并进 existing：老内容不覆盖，只补空缺、追加新词/新词组。"""
    merged = copy.deepcopy(existing)
    notes: list[str] = []
    stats = {"words": 0, "chunks": 0, "examples": 0, "skipped": 0}

    exams = merged.setdefault("exams", [])
    if not isinstance(exams, list):
        raise ValueError("输出文件的 exams 不是数组")
    words = merged.setdefault("words", {})
    if not isinstance(words, dict):
        raise ValueError("输出文件的 words 不是对象")

    for exam in incoming.get("exams") or []:
        if not any(isinstance(item, dict) and item.get("key") == exam["key"] for item in exams):
            exams.append(exam)

    for exam_key, entries in (incoming.get("words") or {}).items():
        target = words.setdefault(exam_key, [])
        if not isinstance(target, list):
            raise ValueError("输出文件的 words.%s 不是数组" % exam_key)
        index = {
            str(item.get("word", "")).lower(): item
            for item in target
            if isinstance(item, dict)
        }

        for entry in entries:
            head = str(entry.get("word", ""))
            current = index.get(head.lower())
            if current is None:
                target.append(copy.deepcopy(entry))
                index[head.lower()] = target[-1]
                stats["words"] += 1
                stats["chunks"] += len(entry.get("chunks") or [])
                stats["examples"] += sum(len(c.get("examples") or {}) for c in entry.get("chunks") or [])
                continue

            where = "%s:%s" % (exam_key, head)
            current_phonetic = current.get("phonetic")
            if not isinstance(current_phonetic, dict):
                current_phonetic = {}
                current["phonetic"] = current_phonetic
            for accent, value in (entry.get("phonetic") or {}).items():
                if value and not current_phonetic.get(accent):
                    current_phonetic[accent] = value

            incoming_senses = entry.get("senses") or []
            if not current.get("senses") and incoming_senses:
                current["senses"] = copy.deepcopy(incoming_senses)
            elif incoming_senses and _sense_pairs(entry) != _sense_pairs(current):
                stats["skipped"] += 1
                notes.append("%s 已有义项，CSV 里的义项不同，保留原义项" % where)

            chunks = current.setdefault("chunks", [])
            chunk_index = {
                chunklib.norm(chunk.get("chunk", "")): chunk
                for chunk in chunks
                if isinstance(chunk, dict)
            }
            for chunk in entry.get("chunks") or []:
                key = chunklib.norm(chunk.get("chunk", ""))
                text = str(chunk.get("chunk", ""))
                existing_chunk = chunk_index.get(key)
                if existing_chunk is None:
                    if len(chunks) >= chunklib.MAX_CHUNKS_PER_WORD:
                        stats["skipped"] += 1
                        notes.append("%s 已有 %d 个词组，跳过新增「%s」（上限 %d）"
                                     % (where, len(chunks), text, chunklib.MAX_CHUNKS_PER_WORD))
                        continue
                    chunks.append(copy.deepcopy(chunk))
                    chunk_index[key] = chunks[-1]
                    stats["chunks"] += 1
                    stats["examples"] += len(chunk.get("examples") or {})
                    continue

                if not existing_chunk.get("cn") and chunk.get("cn"):
                    existing_chunk["cn"] = chunk["cn"]
                if chunk.get("core") is True and existing_chunk.get("core") is not True:
                    if any(item.get("core") is True for item in chunks):
                        stats["skipped"] += 1
                        notes.append("%s »「%s」已有核心词组，CSV 里的核心标记被忽略" % (where, text))
                    else:
                        existing_chunk["core"] = True
                examples = existing_chunk.setdefault("examples", {})
                for level, example in (chunk.get("examples") or {}).items():
                    if level not in examples:
                        examples[level] = copy.deepcopy(example)
                        stats["examples"] += 1
                    elif examples[level] != example:
                        stats["skipped"] += 1
                        notes.append("%s »「%s」[%s] 已有例句且不同，保留原句" % (where, text, level))

    notes.insert(0, "合并结果：新增词条 %d、新增词组 %d、新增例句 %d、跳过/冲突 %d"
                 % (stats["words"], stats["chunks"], stats["examples"], stats["skipped"]))
    return merged, notes


def main(argv: list[str] | None = None) -> int:
    force_utf8_stdout()
    parser = argparse.ArgumentParser(description="CSV/TSV -> data/words.json")
    parser.add_argument("--input", default=str(DEFAULT_INPUT), help="表格文件路径（.csv/.tsv）")
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT), help="输出的 JSON 路径")
    parser.add_argument("--force", action="store_true", help="校验有错也写出（不建议）")
    parser.add_argument("--merge", action="store_true",
                        help="输出文件已存在时增量合并，不整体覆盖")
    args = parser.parse_args(argv)

    input_path = Path(args.input)
    output_path = Path(args.output)
    if not input_path.exists():
        print("找不到表格文件：%s" % input_path)
        return 1

    try:
        header, rows = read_rows(input_path)
        mapping = build_header(header)
        payload, notes = convert(rows, mapping)
    except (ValueError, UnicodeDecodeError) as exc:
        print("读取失败：%s" % exc)
        return 1

    source = str(input_path)
    if args.merge and output_path.exists():
        try:
            existing = chunklib.load_json(str(output_path))
        except ValueError as exc:
            print("读取 %s 失败：%s" % (output_path, exc))
            return 1
        if not isinstance(existing, dict):
            print("%s 顶层不是对象，无法合并" % output_path)
            return 1
        try:
            payload, merge_notes = merge_payload(existing, payload)
        except ValueError as exc:
            print("合并失败：%s" % exc)
            return 1
        notes = merge_notes + notes
        source = "%s ← 合并 %s" % (output_path, input_path)
    elif args.merge:
        notes.insert(0, "%s 不存在，按新建处理" % output_path)

    for note in notes[:40]:
        print("注意：" + note)
    if len(notes) > 40:
        print("注意：……另有 %d 条同类提示" % (len(notes) - 40))

    report = chunklib.validate(payload)
    chunklib.print_report(report, source=source)
    if not report.ok() and not args.force:
        print("\n未写出 %s：先修掉上面的错误（或加 --force）。" % output_path)
        return 1

    # 词条字段顺序：word, phonetic, senses, chunks；chunks 内字段顺序交给 build_data.py 统一
    for exam_words in payload["words"].values():
        for entry in exam_words:
            ordered = {key: entry[key] for key in ("word", "phonetic", "senses", "chunks") if key in entry}
            entry.clear()
            entry.update(ordered)

    import json
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    try:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        chunklib.atomic_write_text(output_path, text, encoding="utf-8")
    except OSError as exc:
        print("\n写入失败，原文件未改动：%s" % exc)
        return 1
    stats = report.stats or {}
    print("\n已写出 %s" % output_path)
    print("  词条 %d · 词组 %d · 例句 %d"
          % (stats.get("words", 0), stats.get("chunks", 0), stats.get("examples", 0)))
    print("  下一步：tools\\\\build_data.py 重新生成 prototype/data.js")
    return 0


if __name__ == "__main__":
    chunklib.run_main(main)

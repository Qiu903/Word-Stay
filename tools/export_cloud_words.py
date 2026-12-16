# -*- coding: utf-8 -*-
"""词库导出：data/words.json -> 可直接导入微信云开发数据库的 JSONL。

为什么要导成云端文档：
  小程序运行时从云数据库集合 word_library 拉取全量词库，本地缓存。
  微信单文档有大小上限（约 16MB），且一次查询最多取回 limit 条，
  所以这里按首字母拆成多个文档（a–z + #），每个文档：
      { "kind": "library", "letter": "a", "version": "2026-01-01", "words": [...] }
  小程序端用 where({kind:'library'}).limit(100).get() 一次取回全部文档，合并去重。

  导出时只保留小程序 Word 类型真正需要的字段（白名单），
  自动剥离 exam / status / updatedAt 等原型/后台用的字段，减小体积。

用法：
    D:\\Miniconda2\\envs\\Word_env\\python.exe tools\\export_cloud_words.py
    ... tools\\export_cloud_words.py --version 2026-01-01   # 指定版本号（默认今天）
    ... tools\\export_cloud_words.py --check-only            # 只校验，不写文件
    ... tools\\export_cloud_words.py --force                 # 有错误也强行导出（不建议）

产物：
    data/cloud_words_library.json        —— JSON Lines（每行一个文档），控制台「导入」选这个
    data/cloud_words_library.partN.json  —— 文件过大时的分片，按顺序逐个导入
    data/cloud_words_library.array.json  —— 数组备份，仅供查看，不要导入

  注意：控制台只接受 .json / .csv 扩展名，所以这里用 .json 承载 JSON Lines 内容。

导入步骤（在微信开发者工具里）：
    云开发 -> 数据库 -> 集合 word_library -> 导入 -> 选 cloud_words_library*.json
    冲突处理选「插入」即可（首次导入集合为空）。
    文件超过 1.5MB 时会拆成 part1、part2……，按顺序逐个导入。

退出码：0 = 成功；1 = 校验失败或写文件失败。
"""

from __future__ import annotations

import argparse
import datetime
import json
import sys
from collections import OrderedDict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chunklib  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = ROOT / "data" / "words.json"
DEFAULT_OUTPUT_JSONL = ROOT / "data" / "cloud_words_library.json"
DEFAULT_OUTPUT_JSON = ROOT / "data" / "cloud_words_library.array.json"

KIND = "library"
# 微信云数据库单文档上限约 16MB；这里按首字母拆，远低于上限，同时一次查询能取回
LETTERS = tuple("abcdefghijklmnopqrstuvwxyz")
FALLBACK_LETTER = "#"

# 单个文档目标体积：≤80KB（按 UTF-8 字节计，不是字符数）。
# 小程序端一次查询最多返回 1MB，且单条记录写入/导入有约 100KB 的上限；
# 词库涨到 3000 词后 a/c/p/s 这类大字母若不拆，单文档会超过 100KB 导致导入失败。
MAX_DOC_BYTES = 80 * 1024

# 控制台单次导入的文件体积有实际上限：4.7MB 的 jsonl 会导入到一半报「格式不正确」，
# 超过该体积时额外拆成多个分片文件，按 part1 → partN 依次导入。
MAX_IMPORT_FILE_BYTES = 1500 * 1024


def json_bytes(value: object) -> int:
    """JSON 序列化后的真实体积（UTF-8 字节数），中文按 3 字节计算。"""
    return len(json.dumps(value, ensure_ascii=False).encode("utf-8"))


def force_utf8_stdout() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass


# ---------------------------------------------------------------- 白名单清洗
# 与 miniprogram/src/types/word.ts 的 Word 类型严格对齐：只保留前端真正读取的字段

WORD_KEYS = ("word", "phonetic", "senses", "chunks")
PHONETIC_KEYS = ("uk", "us")
SENSE_KEYS = ("pos", "cn")
CHUNK_KEYS = ("chunk", "cn", "core", "examples")
EXAMPLE_KEYS = ("sentence", "translation", "chunkSurface", "headSurface")
EXAMPLE_LEVELS = ("simple", "normal", "advanced")


def _pick(source: dict, keys: tuple[str, ...]) -> dict:
    """只保留白名单字段，未知字段一律丢弃（剥离 exam/status/updatedAt 等）。"""
    return {key: source[key] for key in keys if key in source}


def clean_example(example: object) -> dict | None:
    if not isinstance(example, dict):
        return None
    return _pick(example, EXAMPLE_KEYS)


def clean_chunk(chunk: object) -> dict | None:
    if not isinstance(chunk, dict):
        return None
    item = _pick(chunk, CHUNK_KEYS)
    examples = chunk.get("examples")
    if isinstance(examples, dict):
        cleaned = {}
        for level in EXAMPLE_LEVELS:
            example = clean_example(examples.get(level))
            if example is not None:
                cleaned[level] = example
        item["examples"] = cleaned
    return item


def clean_word(word: object) -> dict | None:
    if not isinstance(word, dict):
        return None
    head = chunklib._as_str(word.get("word"))  # noqa: SLF001 复用已有的归一化
    if not head:
        return None
    item = {"word": head}

    phonetic = word.get("phonetic")
    if isinstance(phonetic, dict):
        item["phonetic"] = _pick(phonetic, PHONETIC_KEYS)

    senses = word.get("senses")
    if isinstance(senses, list):
        cleaned_senses = []
        for sense in senses:
            if isinstance(sense, dict):
                picked = _pick(sense, SENSE_KEYS)
                if picked:
                    cleaned_senses.append(picked)
        item["senses"] = cleaned_senses

    chunks = word.get("chunks")
    if isinstance(chunks, list):
        cleaned_chunks = []
        for chunk in chunks:
            picked = clean_chunk(chunk)
            if picked is not None:
                cleaned_chunks.append(picked)
        item["chunks"] = cleaned_chunks

    return item


# ---------------------------------------------------------------- 分文档


def letter_of(head: str) -> str:
    first = (head or "").strip()[:1].lower()
    if first in LETTERS:
        return first
    return FALLBACK_LETTER


def split_bucket(letter: str, words: list[dict], version: str) -> list[dict]:
    """把一个大字母桶按体积拆成若干文档，label 记为 a、a2、a3……

    与小程序本地缓存的分片命名保持一致（a、a2、a3），避免两端排查时混淆。
    """
    base = json_bytes({"kind": KIND, "letter": letter, "version": version, "words": []})
    limit = MAX_DOC_BYTES - base
    chunks: list[list[dict]] = []
    current: list[dict] = []
    current_bytes = 0
    for word in words:
        size = json_bytes(word) + 2  # 逗号与空格
        if current and current_bytes + size > limit:
            chunks.append(current)
            current = []
            current_bytes = 0
        current.append(word)
        current_bytes += size
    if current:
        chunks.append(current)

    documents = []
    for index, chunk in enumerate(chunks):
        documents.append(
            {
                "kind": KIND,
                "letter": letter if index == 0 else "%s%d" % (letter, index + 1),
                "version": version,
                "words": chunk,
            }
        )
    return documents


def split_payloads(payloads: list[str], output_jsonl: Path) -> list[tuple[Path, int]]:
    """文件超过控制台可导入体积时，按行拆成多个分片文件。"""
    total = sum(len(payload.encode("utf-8")) + 1 for payload in payloads)
    if total <= MAX_IMPORT_FILE_BYTES:
        return []

    groups: list[list[str]] = []
    current: list[str] = []
    current_bytes = 0
    for payload in payloads:
        size = len(payload.encode("utf-8")) + 1
        if current and current_bytes + size > MAX_IMPORT_FILE_BYTES:
            groups.append(current)
            current = []
            current_bytes = 0
        current.append(payload)
        current_bytes += size
    if current:
        groups.append(current)

    results = []
    for index, group in enumerate(groups, 1):
        path = output_jsonl.with_name("%s.part%d%s" % (output_jsonl.stem, index, output_jsonl.suffix))
        with path.open("w", encoding="utf-8", newline="\n") as handle:
            handle.write("\n".join(group) + "\n")
        results.append((path, len(group)))
    return results


def build_documents(raw: dict, version: str) -> list[dict]:
    exams = raw.get("exams") or chunklib.DEFAULT_EXAMS
    words_by_exam = raw.get("words") or {}

    # 跨考试展平 + 去重（按小写 word，保留首次出现）
    seen: set[str] = set()
    flat: list[dict] = []
    for exam in exams:
        key = exam.get("key")
        for word in words_by_exam.get(key, []) or []:
            cleaned = clean_word(word)
            if cleaned is None:
                continue
            dedupe_key = cleaned["word"].lower()
            if dedupe_key in seen:
                continue
            seen.add(dedupe_key)
            flat.append(cleaned)

    # 按首字母分组，保持字母顺序稳定
    grouped: "OrderedDict[str, list[dict]]" = OrderedDict()
    for word in flat:
        grouped.setdefault(letter_of(word["word"]), []).append(word)

    documents = []
    for letter in LETTERS:
        bucket = grouped.get(letter)
        if bucket:
            documents.extend(split_bucket(letter, bucket, version))
    # 非字母开头（数字 / 符号）统一归到 #，放在最后
    rest = grouped.get(FALLBACK_LETTER)
    if rest:
        documents.extend(split_bucket(FALLBACK_LETTER, rest, version))
    return documents


# ---------------------------------------------------------------- 主流程


def main(argv: list[str] | None = None) -> int:
    force_utf8_stdout()
    parser = argparse.ArgumentParser(description="导出词库到微信云开发可导入的 JSONL")
    parser.add_argument("--input", default=str(DEFAULT_INPUT), help="词库 JSON 路径")
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT_JSONL), help="输出 JSONL 路径")
    parser.add_argument("--json-output", default=str(DEFAULT_OUTPUT_JSON), help="输出数组 JSON 路径（备份用）")
    parser.add_argument("--version", default=datetime.date.today().isoformat(), help="版本号，默认今天 YYYY-MM-DD")
    parser.add_argument("--check-only", action="store_true", help="只校验，不写文件")
    parser.add_argument("--force", action="store_true", help="有错误也强行导出")
    args = parser.parse_args(argv)

    input_path = Path(args.input)
    output_jsonl = Path(args.output)
    output_json = Path(args.json_output)

    if not input_path.exists():
        print("找不到词库文件：%s" % input_path)
        return 1

    try:
        raw = chunklib.load_json(str(input_path))
    except ValueError as exc:
        print("JSON 解析失败：%s" % exc)
        return 1

    if not isinstance(raw, dict):
        print("词库根节点必须是对象：{\"exams\": [...], \"words\": {...}}")
        return 1

    report = chunklib.validate(raw)
    chunklib.print_report(report, source=str(input_path))

    if not report.ok() and not args.force:
        print("\n未导出：先修掉上面的错误（或加 --force 强行导出）。")
        return 1

    if args.check_only:
        print("\n--check-only：未写文件。")
        return 0 if report.ok() else 1

    documents = build_documents(raw, args.version)
    total_words = sum(len(doc["words"]) for doc in documents)

    # JSONL：每行一个文档，云开发控制台导入多记录的推荐格式
    # newline="\n"：强制 LF，避免 Windows 下写成 CRLF 导致导入解析异常
    payloads = [json.dumps(doc, ensure_ascii=False) for doc in documents]
    output_jsonl.parent.mkdir(parents=True, exist_ok=True)
    with output_jsonl.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write("\n".join(payloads) + "\n")

    # 清掉上次遗留的分片，避免导入时选错旧文件
    for stale in output_jsonl.parent.glob(output_jsonl.stem + ".part*"):
        stale.unlink()
    part_files = split_payloads(payloads, output_jsonl)

    # 数组 JSON：同样内容，方便人工查看 / 留底
    with output_json.open("w", encoding="utf-8") as handle:
        json.dump(documents, handle, ensure_ascii=False, indent=2)

    jsonl_size = output_jsonl.stat().st_size / 1024
    print("\n已导出：")
    print("  %s（%.1f KB，%d 个文档，%d 个词）" % (output_jsonl, jsonl_size, len(documents), total_words))
    print("  %s（数组备份）" % output_json)
    print("  版本号 %s" % args.version)
    if part_files:
        print(
            "\n文件超过 %.1f MB，已拆成多个分片（控制台单次导入大文件会中途失败）："
            % (MAX_IMPORT_FILE_BYTES / 1024 / 1024)
        )
        for path, count in part_files:
            print("  %s（%d 个文档，%.1f KB）" % (path, count, path.stat().st_size / 1024))
        print("\n导入方式：清空集合后，依次导入 part1 → part%d，冲突处理都选「插入」。" % len(part_files))
    else:
        print("\n下一步：微信开发者工具 -> 云开发 -> 数据库 -> 集合 word_library -> 导入 ->")
        print("       选上面的 .jsonl 文件，冲突处理选「插入」。")
    return 0


if __name__ == "__main__":
    chunklib.run_main(main)

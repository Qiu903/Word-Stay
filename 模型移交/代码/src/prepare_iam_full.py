"""从 IAM 正版完整数据集构建词级 / 行级训练清单（严格只用 IAM 官方数据）。

数据源只取：data/IAM正版数据集/IAM_Handwriting
    ascii/forms.txt   -> 表单号到书写者编号（000~656）的映射
    ascii/words.txt   -> 词级标注（共 115320 条，只保留切分正确 ok 的词）
    words/            -> 单词图片
    ascii/lines.txt   -> 行级标注（13353 条）
    lines/            -> 整行图片

产物（不复制图片，清单里直接引用 IAM正版数据集 里的原图）：
    data/iam_full/words/train.txt / val.txt / test.txt
    data/iam_full/words/charset.json
    data/iam_full/words/lexicon.txt        # 只用训练集生成的词表
    data/iam_full/lines/train.txt / val.txt / test.txt
    data/iam_full/lines/charset.json
    data/iam_full/split_info.json          # 划分记录，便于复盘

用法（在 word_recognize 目录下）：
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m src.prepare_iam_full
"""

from __future__ import annotations

import argparse
import json
import os
import random
from collections import Counter
from pathlib import Path

from PIL import Image

from . import config
from .charset import Charset

# IAM 官方数据根目录（今天下载的完整正版数据集）
DEFAULT_ROOT = config.DATA_DIR / "IAM正版数据集" / "IAM_Handwriting"
DEFAULT_OUT = config.DATA_DIR / "iam_full"

# 书写者按约 80% / 10% / 10% 划分，保证同一位书写者只出现在一个集合里
TRAIN_RATIO = 0.8
VAL_RATIO = 0.1
TEST_RATIO = 0.1

# 行级标注最长允许 120 个字符：模型在 1024 宽度下只有 256 个时间步，
# 标签太长会触发 CTC 的长度约束报错
MAX_LINE_LEN = 120


def is_valid_image(path: Path, min_side: int = 2) -> bool:
    """整图解码校验：拦掉打不开的坏图和 1×1 这种极小图。"""
    try:
        with Image.open(path) as image:
            width, height = image.size
            if min(width, height) < min_side:
                return False
            image.load()  # 真正解码像素，避免训练到中途才报 UnidentifiedImageError
        return True
    except Exception:
        return False


def read_form_writers(ascii_dir: Path) -> dict[str, str]:
    """读取 forms.txt：表单号 -> 三位书写者编号（000~656）。"""
    mapping: dict[str, str] = {}
    for line in (ascii_dir / "forms.txt").read_text(encoding="utf-8", errors="ignore").splitlines():
        if line.startswith("#") or not line.strip():
            continue
        parts = line.split()
        if len(parts) >= 2:
            mapping[parts[0]] = parts[1]
    return mapping


def collect_words(
    root: Path,
    form_to_writer: dict[str, str],
    validate_images: bool = True,
) -> tuple[list[tuple[str, Path, str]], Counter]:
    """收集词级样本，返回 [(书写者编号, 图片路径, 文本)] 与跳过原因统计。"""
    ascii_dir = root / "ascii"
    items: list[tuple[str, Path, str]] = []
    skipped: Counter = Counter()

    lines = (ascii_dir / "words.txt").read_text(encoding="utf-8", errors="ignore").splitlines()
    for index, line in enumerate(lines, 1):
        if line.startswith("#") or not line.strip():
            continue
        parts = line.split()
        # 实际文件每行是 9 列：id status graylevel x y w h tag transcription
        if len(parts) < 9:
            skipped["格式异常"] += 1
            continue
        word_id, status = parts[0], parts[1]
        text = parts[-1]

        if status != "ok":
            skipped["切分非ok"] += 1
            continue
        # 字符与长度过滤，和现有 config 完全一致
        if any(char not in config.ALLOWED_CHARS for char in text):
            skipped["含非法字符"] += 1
            continue
        if not (config.MIN_WORD_LEN <= len(text) <= config.MAX_WORD_LEN):
            skipped["长度不符"] += 1
            continue

        form = "-".join(word_id.split("-")[:2])
        writer = form_to_writer.get(form)
        if writer is None:
            skipped["找不到书写者"] += 1
            continue

        group = word_id.split("-")[0]
        image_path = root / "words" / group / form / f"{word_id}.png"
        if not image_path.exists():
            skipped["图片不存在"] += 1
            continue
        if validate_images and not is_valid_image(image_path):
            skipped["坏图"] += 1
            continue
        items.append((writer, image_path, text))

        if validate_images and index % 20000 == 0:
            print(f"  词级校验进度 {index}/{len(lines)}，有效样本 {len(items)}")

    return items, skipped


def collect_lines(
    root: Path,
    form_to_writer: dict[str, str],
    validate_images: bool = True,
) -> tuple[list[tuple[str, Path, str]], Counter]:
    """收集行级样本（转写里的 | 换成空格，只保留字符表允许的行）。"""
    ascii_dir = root / "ascii"
    items: list[tuple[str, Path, str]] = []
    skipped: Counter = Counter()

    # lines.txt 的转写列本身可能包含空格（如 "M Ps"），不能只取最后一列，
    # 前 8 列是固定字段，从第 9 列开始全部拼回转写文本
    lines = (ascii_dir / "lines.txt").read_text(encoding="utf-8", errors="ignore").splitlines()
    for line in lines:
        if line.startswith("#") or not line.strip():
            continue
        parts = line.split()
        if len(parts) < 9:
            skipped["格式异常"] += 1
            continue
        line_id = parts[0]
        # status 的 ok/err 只表示行内单词切分是否完美，整行图和转写本身不受影响，全部保留
        text = " ".join(" ".join(parts[8:]).replace("|", " ").split())
        if not text:
            skipped["文本为空"] += 1
            continue
        if any(char not in config.ALLOWED_CHARS and char != " " for char in text):
            skipped["含非法字符"] += 1
            continue
        if not (2 <= len(text) <= MAX_LINE_LEN):
            skipped["长度不符"] += 1
            continue

        form = "-".join(line_id.split("-")[:2])
        writer = form_to_writer.get(form)
        if writer is None:
            skipped["找不到书写者"] += 1
            continue

        group = line_id.split("-")[0]
        image_path = root / "lines" / group / form / f"{line_id}.png"
        if not image_path.exists():
            skipped["图片不存在"] += 1
            continue
        if validate_images and not is_valid_image(image_path):
            skipped["坏图"] += 1
            continue
        items.append((writer, image_path, text))

    return items, skipped


def assign_writers(writer_counts: dict[str, int], seed: int) -> dict[str, str]:
    """按书写者分层划分 8:1:1，返回 书写者 -> split。

    先按样本量从多到少排序，再每 10 位书写者分一组、组内打散后按 8/1/1 分配。
    这样词多的书写者和词少的书写者都能按比例进入三个集合，既保证书写者数量
    接近 8:1:1（约 527/65/65 位），也让样本量不会因随机抽到高产书写者而严重偏斜。
    """
    writers = sorted(writer_counts, key=lambda writer: (-writer_counts[writer], writer))
    rng = random.Random(seed)
    assignment: dict[str, str] = {}
    for start in range(0, len(writers), 10):
        block = writers[start : start + 10]
        rng.shuffle(block)
        for index, writer in enumerate(block):
            if index < 8:
                assignment[writer] = "train"
            elif index == 8:
                assignment[writer] = "val"
            else:
                assignment[writer] = "test"
    return assignment


def write_manifest(
    out_dir: Path,
    split: str,
    items: list[tuple[str, Path, str]],
    assignment: dict[str, str],
    set_dir: Path,
) -> tuple[int, list[str]]:
    """写出一个集合的清单，并返回 (样本数, 用到的文本)。"""
    rows: list[str] = []
    texts: list[str] = []
    for writer, image_path, text in items:
        if assignment[writer] != split:
            continue
        relative = os.path.relpath(image_path.resolve(), set_dir.resolve()).replace("\\", "/")
        rows.append(f"{relative}\t{text}")
        texts.append(text)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / f"{split}.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
    return len(rows), texts


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="从 IAM 正版完整数据集构建训练清单")
    parser.add_argument("--root", default=str(DEFAULT_ROOT), help="IAM_Handwriting 目录")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="输出目录")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--skip-image-check", action="store_true", help="跳过逐图解码校验（不推荐）")
    args = parser.parse_args(argv)

    root = Path(args.root).resolve()
    out_root = Path(args.out).resolve()
    ascii_dir = root / "ascii"
    if not (ascii_dir / "words.txt").exists():
        raise SystemExit(f"找不到 IAM 标注文件：{ascii_dir / 'words.txt'}，请检查 --root")

    form_to_writer = read_form_writers(ascii_dir)
    print(f"数据源: {root}")
    print(f"forms.txt: {len(form_to_writer)} 张表单，{len(set(form_to_writer.values()))} 位书写者")

    validate = not args.skip_image_check
    print("收集词级样本 ...")
    word_items, word_skipped = collect_words(root, form_to_writer, validate)
    word_counts = Counter(writer for writer, _, _ in word_items)
    print(f"  词级有效样本: {len(word_items)}，书写者: {len(word_counts)}")
    print(f"  跳过原因: {dict(word_skipped)}")

    print("收集行级样本 ...")
    line_items, line_skipped = collect_lines(root, form_to_writer, validate)
    line_counts = Counter(writer for writer, _, _ in line_items)
    print(f"  行级有效样本: {len(line_items)}，书写者: {len(line_counts)}")
    print(f"  跳过原因: {dict(line_skipped)}")

    if not word_items:
        raise SystemExit("词级有效样本为 0，请检查数据集是否完整")

    # 词级与行级共用同一份书写者划分，保证两个模型在同样的“没见过的人”上做验证/测试
    assignment = assign_writers(dict(word_counts), args.seed)

    # ---------- 词级 ----------
    words_dir = out_root / "words"
    word_texts: dict[str, list[str]] = {}
    word_split_counts: dict[str, int] = {}
    for split in ("train", "val", "test"):
        count, texts = write_manifest(words_dir, split, word_items, assignment, words_dir)
        word_split_counts[split] = count
        word_texts[split] = texts
        print(f"words/{split}.txt: {count} 条")

    # 字符表固定用完整允许字符集：如果只统计训练集出现过的字符，
    # 验证/测试里某个没在训练集出现的字母会被 Charset.encode 静默丢掉，
    # 导致标签缺字、评估结果失真（行级训练集就恰好缺大写 X）
    word_charset = Charset(sorted(config.ALLOWED_CHARS))
    word_charset.save(words_dir / "charset.json")
    lexicon = sorted({text.lower() for text in word_texts["train"]})
    (words_dir / "lexicon.txt").write_text("\n".join(lexicon) + "\n", encoding="utf-8")
    print(f"词级字符集: {len(word_charset.chars)} 个字符 / {len(word_charset)} 类（含 blank）")
    print(f"词级词表（仅训练集）: {len(lexicon)} 个词")

    # ---------- 行级 ----------
    lines_dir = out_root / "lines"
    line_texts: dict[str, list[str]] = {}
    line_split_counts: dict[str, int] = {}
    if line_items:
        for split in ("train", "val", "test"):
            count, texts = write_manifest(lines_dir, split, line_items, assignment, lines_dir)
            line_split_counts[split] = count
            line_texts[split] = texts
            print(f"lines/{split}.txt: {count} 条")
        line_charset = Charset(sorted(config.ALLOWED_CHARS + " "))
        line_charset.save(lines_dir / "charset.json")
        print(f"行级字符集: {len(line_charset.chars)} 个字符 / {len(line_charset)} 类（含 blank）")

    writer_by_split = {
        split: sorted(writer for writer, owner in assignment.items() if owner == split)
        for split in ("train", "val", "test")
    }

    info = {
        "source": str(root),
        "seed": args.seed,
        "ratios": {"train": TRAIN_RATIO, "val": VAL_RATIO, "test": TEST_RATIO},
        "word_counts": word_split_counts,
        "line_counts": line_split_counts,
        "word_writers": {split: len(writers) for split, writers in writer_by_split.items()},
        "writers": writer_by_split,
        "word_skipped": dict(word_skipped),
        "line_skipped": dict(line_skipped),
    }
    (out_root / "split_info.json").write_text(
        json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print(f"\n划分完成，输出目录: {out_root}")
    print("下一步训练（词级）: python -m src.train_iam_full --task word")
    print("下一步训练（行级）: python -m src.train_iam_full --task line")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

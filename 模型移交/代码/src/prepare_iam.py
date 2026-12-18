"""把 IAM 单词数据整理成 train/val/test 清单。

支持两种来源：
1. sayakpaul 发布的 IAM_Words.zip（words/ 图片 + words.txt）
2. IAM 官方 words.txt（含额外字段，取最后一列作为标注）

用法（在 ml 目录下）：
    python -m src.prepare_iam --root data/raw/IAM_Words --out data/processed
"""

from __future__ import annotations

import argparse
import os
import random
import re
from collections import defaultdict
from pathlib import Path

from . import config

WRITER_PATTERN = re.compile(r"^([a-z]\d\d)")
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp"}


def find_words_file(root: Path) -> Path:
    for candidate in (root / "words.txt", root / "words" / "words.txt"):
        if candidate.exists():
            return candidate
    matches = list(root.rglob("words.txt"))
    if not matches:
        raise FileNotFoundError(f"在 {root} 下找不到 words.txt")
    return matches[0]


def index_images(root: Path) -> dict[str, Path]:
    index: dict[str, Path] = {}
    for path in root.rglob("*"):
        if path.suffix.lower() in IMAGE_SUFFIXES:
            index[path.stem.lower()] = path
    return index


def parse_line(line: str, images: dict[str, Path]) -> tuple[Path, str] | None:
    text = line.strip()
    if not text or text.startswith("#"):
        return None

    parts = [part.strip() for part in re.split(r"[\t, ]+", text) if part.strip()]
    if len(parts) < 2:
        return None

    label = parts[-1].strip("\"'")
    if not label or any(char not in config.ALLOWED_CHARS for char in label):
        return None
    if not (config.MIN_WORD_LEN <= len(label) <= config.MAX_WORD_LEN):
        return None

    for token in parts[:-1]:
        stem = Path(token).stem.lower()
        if stem in images:
            return images[stem], label
        if Path(token).suffix.lower() in IMAGE_SUFFIXES:
            candidate = images.get(stem)
            if candidate:
                return candidate, label
    return None


def writer_of(path: Path) -> str:
    match = WRITER_PATTERN.match(path.stem.lower())
    return match.group(1) if match else path.stem.lower()[:3]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="整理 IAM 单词数据")
    parser.add_argument("--root", default=str(config.DATA_DIR / "raw" / "IAM_Words"))
    parser.add_argument("--out", default=str(config.PROCESSED_DIR))
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)

    root = Path(args.root)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    words_file = find_words_file(root)
    images = index_images(root)
    print(f"words.txt: {words_file}")
    print(f"图片数量: {len(images)}")

    by_writer: dict[str, list[tuple[Path, str]]] = defaultdict(list)
    skipped = 0
    for line in words_file.read_text(encoding="utf-8", errors="ignore").splitlines():
        parsed = parse_line(line, images)
        if parsed is None:
            skipped += 1
            continue
        image_path, label = parsed
        by_writer[writer_of(image_path)].append((image_path, label))

    writers = sorted(by_writer)
    random.Random(args.seed).shuffle(writers)
    total = len(writers)
    train_end = max(1, int(total * 0.7))
    val_end = max(train_end + 1, int(total * 0.85))
    splits = {
        "train": writers[:train_end],
        "val": writers[train_end:val_end],
        "test": writers[val_end:],
    }

    for split, split_writers in splits.items():
        rows: list[str] = []
        for writer in split_writers:
            for image_path, label in by_writer[writer]:
                relative = os.path.relpath(image_path, out_dir).replace("\\", "/")
                rows.append(f"{relative}\t{label}")
        (out_dir / f"{split}.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
        print(f"{split}: {len(rows)} 条（{len(split_writers)} 位书写者）")

    print(f"跳过无效行: {skipped}")
    print("完成。下一步：python -m src.train --data-dir", out_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

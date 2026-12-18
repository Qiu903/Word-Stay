"""把单词图拼成“行图”，用于训练行级识别模型（零标注成本）。

思路：一行字 = 同一书写者的若干单词横向排开，中间插入随机宽度的空格。
这样合成出来的行既有真实笔迹，又天然带有“词间空格”这个要学的字符。

产物：
    data/lines/train/<书写者>/<序号>.png
    data/lines/train.txt / val.txt / test.txt   （每行：相对路径<TAB>带空格的文本）
    data/lines/charset.json                      （比词级多一个空格字符）

用法（在 word_recognize 目录下）：
    python -m src.make_line_data
    python -m src.make_line_data --repeat 2 --max-words 10
"""

from __future__ import annotations

import argparse
import random
from collections import defaultdict
from pathlib import Path

from PIL import Image

from . import config
from .charset import build_charset
from .dataset import load_manifest
from .prepare_iam import writer_of


def compose_line(
    word_paths: list[Path],
    rng: random.Random,
    line_height: int = 64,
    height_ratio: tuple[float, float] = (0.62, 0.80),
    gap_ratio: tuple[float, float] = (0.35, 0.90),
) -> Image.Image:
    """把若干单词图横向拼成一行；高度按比例缩放，底部对齐并带轻微抖动。"""
    images: list[Image.Image] = []
    for path in word_paths:
        with Image.open(path) as raw:
            image = raw.convert("L")
            target_h = rng.randint(int(line_height * height_ratio[0]), int(line_height * height_ratio[1]))
            ratio = target_h / max(1, image.height)
            images.append(
                image.resize((max(1, int(round(image.width * ratio))), target_h), Image.BILINEAR)
            )

    gaps = [rng.randint(int(line_height * gap_ratio[0]), int(line_height * gap_ratio[1])) for _ in images]
    margin = max(6, line_height // 8)
    total_width = sum(image.width for image in images) + sum(gaps[:-1]) + margin * 2

    canvas = Image.new("L", (total_width, line_height), 255)
    x = margin
    for index, image in enumerate(images):
        # 底部对齐再上下抖动几像素，模拟手写行不齐
        jitter = rng.randint(0, max(1, int(line_height * 0.06)))
        y = max(0, line_height - margin - image.height - jitter)
        canvas.paste(image, (x, y))
        x += image.width + gaps[index]
    return canvas


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="由单词图合成行级训练数据")
    parser.add_argument("--words-dir", default=str(config.SPLITS_DIR), help="词级数据目录")
    parser.add_argument("--out", default=str(config.DATA_DIR / "lines"))
    parser.add_argument("--min-words", type=int, default=3)
    parser.add_argument("--max-words", type=int, default=8)
    parser.add_argument("--line-height", type=int, default=64)
    parser.add_argument("--repeat", type=int, default=1, help="同一批词重复拼几次行")
    parser.add_argument("--limit", type=int, default=0, help="每个集合最多用多少词（调试用，0 表示不限）")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)

    words_dir = Path(args.words_dir)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    rng = random.Random(args.seed)

    all_train_texts: list[str] = []
    for split in ("train", "val", "test"):
        items = load_manifest(words_dir / f"{split}.txt")
        if args.limit:
            items = items[: args.limit]

        by_writer: dict[str, list[tuple[Path, str]]] = defaultdict(list)
        for path, text in items:
            by_writer[writer_of(path)].append((path, text))

        split_root = out_dir / split
        rows: list[str] = []
        line_index = 0
        for writer in sorted(by_writer):
            pool = by_writer[writer][:]
            for _ in range(max(1, args.repeat)):
                rng.shuffle(pool)
                cursor = 0
                while cursor < len(pool):
                    count = rng.randint(args.min_words, args.max_words)
                    chunk = pool[cursor : cursor + count]
                    if len(chunk) < 2:  # 剩余词太少，拼不成一行
                        break
                    text = " ".join(word for _, word in chunk)
                    image = compose_line([path for path, _ in chunk], rng, args.line_height)
                    target = split_root / writer / f"{line_index:05d}.png"
                    target.parent.mkdir(parents=True, exist_ok=True)
                    image.save(target)
                    rows.append(f"{split}/{writer}/{line_index:05d}.png\t{text}")
                    line_index += 1
                    cursor += count

        (out_dir / f"{split}.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
        if split == "train":
            all_train_texts = [row.split("\t")[1] for row in rows]
        average_words = sum(len(row.split("\t")[1].split(" ")) for row in rows) / max(1, len(rows))
        print(f"{split}: {len(rows)} 行（平均每行 {average_words:.1f} 个词，来自 {len(by_writer)} 位书写者）")

    # 行级字符集必须包含空格，否则词与词之间无法分隔
    charset = build_charset(all_train_texts, config.ALLOWED_CHARS + " ")
    charset.save(out_dir / "charset.json")
    print(f"字符集: {len(charset.chars)} 个字符 / {len(charset)} 类（含 blank）")
    print(f"完成，输出目录: {out_dir}")
    print(f"训练: python -m src.train --data-dir {out_dir} --image-width {config.LINE_IMAGE_WIDTH} --out checkpoints/line")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

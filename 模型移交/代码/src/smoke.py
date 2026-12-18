"""端到端冒烟测试：合成几张单词图，跑通 训练 → 评估 → ONNX 导出。

不依赖 IAM，用来验证代码链路是否正常。
用法（在 ml 目录下）：
    python -m src.smoke
"""

from __future__ import annotations

import os
import random
import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from . import config, evaluate, export_onnx, train

WORDS = [
    "apple", "book", "cat", "dog", "echo", "fish", "green", "house",
    "island", "jungle", "kite", "lemon", "money", "night", "ocean", "piano",
]


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in ("C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/segoeui.ttf"):
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def render(word: str, path: Path, rng: random.Random) -> None:
    image = Image.new("L", (176, 48), 255)
    draw = ImageDraw.Draw(image)
    font = load_font(rng.randint(26, 34))
    x = rng.randint(4, 20)
    y = rng.randint(2, 10)
    draw.text((x, y), word, fill=0, font=font)
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path)


def main() -> int:
    root = config.DATA_DIR / "smoke"
    if root.exists():
        shutil.rmtree(root)
    image_dir = root / "images"
    processed = root / "processed"
    processed.mkdir(parents=True, exist_ok=True)

    rng = random.Random(0)
    train_rows: list[str] = []
    val_rows: list[str] = []
    test_rows: list[str] = []
    for word in WORDS:
        for index in range(3):
            path = image_dir / f"{word}_{index}.png"
            render(word, path, rng)
            relative = os.path.relpath(path, processed).replace("\\", "/")
            row = f"{relative}\t{word}"
            if index == 0:
                test_rows.append(row)
            elif index == 1:
                val_rows.append(row)
            else:
                train_rows.append(row)

    (processed / "train.txt").write_text("\n".join(train_rows) + "\n", encoding="utf-8")
    (processed / "val.txt").write_text("\n".join(val_rows) + "\n", encoding="utf-8")
    (processed / "test.txt").write_text("\n".join(test_rows) + "\n", encoding="utf-8")
    lexicon = processed / "lexicon.txt"
    lexicon.write_text("\n".join(WORDS) + "\n", encoding="utf-8")

    checkpoint_dir = config.CHECKPOINT_DIR / "smoke"
    print("=== 1) 训练 1 个 epoch ===")
    train.main([
        "--data-dir", str(processed),
        "--epochs", "1",
        "--batch-size", "8",
        "--out", str(checkpoint_dir),
    ])

    print("=== 2) 评估 ===")
    evaluate.main([
        "--checkpoint", str(checkpoint_dir / "best.pt"),
        "--data-dir", str(processed),
        "--split", "test.txt",
        "--batch-size", "8",
        "--lexicon", str(lexicon),
    ])

    print("=== 3) 导出 ONNX ===")
    export_onnx.main([
        "--checkpoint", str(checkpoint_dir / "best.pt"),
        "--output", str(config.EXPORT_DIR / "smoke.onnx"),
    ])
    print("冒烟测试通过。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

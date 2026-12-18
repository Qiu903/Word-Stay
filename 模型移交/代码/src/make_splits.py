"""把 train/val/test 清单对应的图片复制成三个独立文件夹，并生成对应清单。

产物：
    ml/data/splits/train/<书写者>/<表单>/<图片>.png
    ml/data/splits/val/...
    ml/data/splits/test/...
    ml/data/splits/train.txt / val.txt / test.txt

用法（在 ml 目录下）：
    python -m src.make_splits
"""

from __future__ import annotations

import argparse
import shutil
from pathlib import Path

from . import config
from .dataset import load_manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="按 train/val/test 拆分图片")
    parser.add_argument("--data-dir", default=str(config.PROCESSED_DIR))
    parser.add_argument("--raw-root", default=str(config.DATA_DIR / "raw" / "IAM_Words"))
    parser.add_argument("--out", default=str(config.DATA_DIR / "splits"))
    args = parser.parse_args(argv)

    data_dir = Path(args.data_dir)
    raw_root = Path(args.raw_root).resolve()
    out_dir = Path(args.out)

    for split in ("train", "val", "test"):
        items = load_manifest(data_dir / f"{split}.txt")
        target_root = out_dir / split
        target_root.mkdir(parents=True, exist_ok=True)
        rows: list[str] = []
        copied = 0
        reused = 0
        for index, (image_path, label) in enumerate(items, 1):
            relative = image_path.resolve().relative_to(raw_root)
            target = target_root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists():
                reused += 1
            else:
                shutil.copy2(image_path, target)
                copied += 1
            rows.append(f"{split}/{relative.as_posix()}\t{label}")
            if index % 5000 == 0:
                print(f"  {split}: {index}/{len(items)}")
        (out_dir / f"{split}.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
        print(f"{split}: 共 {len(items)} 张，新复制 {copied}，已存在 {reused}")

    print(f"完成，输出目录：{out_dir}")
    print("训练时改用：python -m src.train --data-dir data/splits")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

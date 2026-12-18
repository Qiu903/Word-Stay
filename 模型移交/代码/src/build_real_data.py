"""把真实照片切成 IAM 格式的词图数据集（每张词图 + 一行标注）。

用途：把手机拍的单词本变成可评估、可训练的数据。切出来的词图默认用识别结果
当初始标注，人工校对清单后即可当作真实测试集（或微调数据）。

用法（在 word_recognize 目录下）：
    python -m src.build_real_data --images-dir photos --out data/real

产物：
    data/real/test/<页名>/<页名>-000.png ...   每行首单词的裁剪图
    data/real/test.txt                         相对路径<TAB>识别结果（待校对）
    data/real/boxes.json                       每块的坐标、置信度、原始识别
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import torch

from . import config
from .page_ocr import load_model, page_to_words

IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff"}


def collect_images(paths: list[Path], dirs: list[Path]) -> list[Path]:
    images: list[Path] = [path for path in paths if path.is_file()]
    for directory in dirs:
        if not directory.is_dir():
            print(f"跳过不存在的目录: {directory}")
            continue
        images.extend(
            path for path in sorted(directory.rglob("*")) if path.suffix.lower() in IMAGE_SUFFIXES
        )
    return images


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="把照片切成 IAM 格式的词图数据集")
    parser.add_argument("--images", nargs="*", default=[], help="图片路径，可给多个")
    parser.add_argument("--images-dir", nargs="*", default=[], help="图片目录，递归查找")
    parser.add_argument("--out", default=str(config.DATA_DIR / "real"))
    parser.add_argument("--split", default="test", help="写到哪个划分（test/train/val）")
    default_checkpoint = config.CHECKPOINT_DIR / "iam_full" / "tuned_synth" / "best.pt"
    if not default_checkpoint.exists():
        default_checkpoint = config.CHECKPOINT_DIR / "tuned2" / "best.pt"
    parser.add_argument("--checkpoint", default=str(default_checkpoint))
    parser.add_argument("--first-block", default=True, help="每行只取第一块（单词本排版）")
    parser.add_argument("--all-blocks", dest="first_block", action="store_false", help="取每一块")
    parser.add_argument("--gap-ratio", type=float, default=0.6)
    parser.add_argument("--english-ratio", type=float, default=1.0)
    parser.add_argument("--line-ratio", type=float, default=None)
    parser.add_argument("--threshold-bias", type=int, default=0)
    parser.add_argument(
        "--auto", dest="auto", action="store_true", default=True,
        help="自动尝试多组切分参数并选最优（默认开启）",
    )
    parser.add_argument(
        "--no-auto", dest="auto", action="store_false",
        help="关闭自动切分调参，完全按手动参数切分",
    )
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    args = parser.parse_args(argv)

    images = collect_images([Path(p) for p in args.images], [Path(p) for p in args.images_dir])
    if not images:
        print("没有找到图片，请用 --images 或 --images-dir 指定")
        return 1

    device = torch.device(args.device)
    model, charset, image_height, image_width = load_model(Path(args.checkpoint), device)
    out_dir = Path(args.out)
    split_dir = out_dir / args.split
    split_dir.mkdir(parents=True, exist_ok=True)

    rows: list[str] = []
    records: list[dict] = []
    for page_index, path in enumerate(images, start=1):
        page_name = path.stem[:12]
        boxes, _, patches = page_to_words(
            path, model, charset, device,
            image_height=image_height, image_width=image_width,
            gap_ratio=args.gap_ratio, english_ratio=args.english_ratio,
            line_ratio=args.line_ratio,
            threshold_bias=args.threshold_bias,
            first_block_only=args.first_block,
            auto_tune=args.auto,
            with_patches=True,
        )
        page_dir = split_dir / page_name
        page_dir.mkdir(parents=True, exist_ok=True)

        for word_index, (box, patch) in enumerate(zip(boxes, patches)):
            relative = f"{args.split}/{page_name}/{page_name}-{word_index:03d}.png"
            patch.save(out_dir / relative)
            rows.append(f"{relative}\t{box['text']}")
            records.append(
                {
                    "page": page_name,
                    "file": relative,
                    "box": box["box"],
                    "text": box["text"],
                    "text_raw": box["text_raw"],
                    "confidence": box["confidence"],
                }
            )

        low = sum(1 for box in boxes if box["confidence"] < 0.7)
        print(f"[{page_index}/{len(images)}] {page_name}: {len(boxes)} 个词块（低置信度 {low}）")

    (out_dir / f"{args.split}.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
    (out_dir / "boxes.json").write_text(
        json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print(f"\n共 {len(images)} 页 / {len(rows)} 个词块")
    print(f"清单: {out_dir / f'{args.split}.txt'}")
    print(f"坐标: {out_dir / 'boxes.json'}")
    print("\n下一步：打开清单，把识别错的词改成正确单词，然后评估：")
    print(f"  python -m src.evaluate --checkpoint {args.checkpoint} --data-dir {out_dir} --split {args.split}.txt")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

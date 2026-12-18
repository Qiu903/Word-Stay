"""从一批照片里提取词条，生成或扩充纠错词表。

为什么需要它：词表必须覆盖你实际要拍的词汇，否则纠错会"就近乱改"
（实测用 IAM 词表把 weary 改成 wear、turnover 改成 Turner）。
公开数据集词表覆盖不到教材词汇，所以最靠谱的词表来自你自己的课本/单词本。

流程：
    拍照 → 本脚本批量识别 → 输出候选词表 → 人工校对（删错词、补漏词）
    → data/lexicon.txt → page_ocr --lexicon 使用

用法（在 word_recognize 目录下）：
    # 从一批图片收集，覆盖写入
    python -m src.build_lexicon --images-dir photos --out data/lexicon.txt

    # 追加到已有词表（保留原有词）
    python -m src.build_lexicon --images-dir photos --out data/lexicon.txt --append
"""

from __future__ import annotations

import argparse
from collections import Counter
from pathlib import Path

import torch

from . import config
from .lexicon import Lexicon, load_lexicon
from .page_ocr import load_model, page_to_words

IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff"}


def collect_images(paths: list[Path], dirs: list[Path]) -> list[Path]:
    """把命令行给的图片和目录展开成图片列表。"""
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
    parser = argparse.ArgumentParser(description="从照片提取词条，生成纠错词表")
    parser.add_argument("--images", nargs="*", default=[], help="图片路径，可给多个")
    parser.add_argument("--images-dir", nargs="*", default=[], help="图片目录，递归查找")
    parser.add_argument("--out", default=str(config.DATA_DIR / "lexicon.txt"), help="输出词表路径")
    parser.add_argument("--append", action="store_true", help="追加到已有词表而不是覆盖")
    parser.add_argument("--checkpoint", default=str(config.CHECKPOINT_DIR / "best.pt"))
    parser.add_argument("--lexicon", default="", help="先用现有词表纠错，再把结果收进新词表")
    parser.add_argument("--max-distance", type=int, default=2)
    parser.add_argument("--min-confidence", type=float, default=0.5, help="低于该置信度的词条不收录")
    parser.add_argument("--report", default="", help="输出校对报告（词、出现次数、平均置信度）")
    parser.add_argument("--first-block", action="store_true", default=True, help="每行只取第一块（单词本排版）")
    parser.add_argument("--all-blocks", dest="first_block", action="store_false", help="收集每一块")
    parser.add_argument("--english-ratio", type=float, default=1.0)
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    args = parser.parse_args(argv)

    images = collect_images([Path(p) for p in args.images], [Path(p) for p in args.images_dir])
    if not images:
        print("没有找到图片，请用 --images 或 --images-dir 指定")
        return 1
    print(f"待处理图片: {len(images)} 张")

    device = torch.device(args.device)
    model, charset, image_height, image_width = load_model(Path(args.checkpoint), device)

    lexicon = None
    if args.lexicon:
        lexicon = Lexicon(load_lexicon(Path(args.lexicon)))
        print(f"先用现有词表纠错: {len(lexicon)} 个词")

    counter: Counter[str] = Counter()
    confidence_sum: Counter[str] = Counter()
    rejected: list[tuple[str, float, str]] = []

    for index, path in enumerate(images, start=1):
        boxes, _ = page_to_words(
            path, model, charset, device,
            image_height=image_height, image_width=image_width,
            english_ratio=args.english_ratio,
            first_block_only=args.first_block,
            lexicon=lexicon, max_distance=args.max_distance,
        )
        for item in boxes:
            word = item["text"].strip().lower()
            if len(word) < 2 or not word.isalpha():
                continue
            if item["confidence"] < args.min_confidence:
                rejected.append((word, item["confidence"], path.name))
                continue
            counter[word] += 1
            confidence_sum[word] += float(item["confidence"])
        print(f"  [{index}/{len(images)}] {path.name}: 收集 {len(boxes)} 块")

    words = sorted(counter)
    existing: list[str] = []
    out_path = Path(args.out)
    if args.append and out_path.exists():
        existing = load_lexicon(out_path)
    merged = sorted({word.lower() for word in [*existing, *words]})

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(merged) + "\n", encoding="utf-8")

    print(f"\n识别到 {sum(counter.values())} 个词条，去重后 {len(words)} 个")
    print(f"低置信度未收录 {len(rejected)} 个")
    for word, confidence, source in rejected[:10]:
        print(f"  {word:<16} 置信度 {confidence:.2f}  ({source})")
    print(f"词表已写入 {out_path}（共 {len(merged)} 个词）")

    if args.report:
        report_path = Path(args.report)
        rows = ["word\tcount\tavg_confidence"]
        for word, count in counter.most_common():
            rows.append(f"{word}\t{count}\t{confidence_sum[word] / count:.3f}")
        report_path.write_text("\n".join(rows) + "\n", encoding="utf-8")
        print(f"校对报告已写入 {report_path}（按出现次数排序）")

    print("\n下一步：打开词表逐行校对——删掉识别错的词、补上漏掉的词。")
    print("置信度不可靠（识别错的词也可能 0.9+），必须以肉眼核对为准。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

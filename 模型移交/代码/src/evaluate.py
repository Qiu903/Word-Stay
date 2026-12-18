"""评估：贪心解码 vs 词表约束纠错。"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import torch
from torch.utils.data import DataLoader

from . import config
from .charset import Charset
from .dataset import WordImageDataset, collate, load_manifest
from .metrics import char_error_rate, edit_distance, greedy_decode, word_accuracy
from .model import WordCTCModel


def load_lexicon(path: Path) -> list[str]:
    """支持 words.json（取 word 字段）或每行一个词的 txt。"""
    if path.suffix.lower() == ".json":
        payload = json.loads(path.read_text(encoding="utf-8"))
        words = payload.get("words", {})
        result: list[str] = []
        for entries in words.values():
            for entry in entries:
                if isinstance(entry, dict) and entry.get("word"):
                    result.append(str(entry["word"]))
        return sorted(set(result))
    return sorted({line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()})


def correct_with_lexicon(text: str, lexicon: list[str], max_distance: int) -> str:
    """在词表里找编辑距离最近的词；超过阈值就保留原识别结果。"""
    limit = max_distance if len(text) > 4 else 1
    best = text
    best_distance = limit + 1
    for candidate in lexicon:
        if abs(len(candidate) - len(text)) > limit:
            continue
        distance = edit_distance(text, candidate)
        if distance < best_distance:
            best = candidate
            best_distance = distance
            if distance == 0:
                break
    return best if best_distance <= limit else text


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="评估手写单词识别模型")
    parser.add_argument("--checkpoint", default=str(config.CHECKPOINT_DIR / "best.pt"))
    parser.add_argument("--data-dir", default=str(config.SPLITS_DIR))
    parser.add_argument("--split", default="test.txt")
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    parser.add_argument("--lexicon", default="", help="词表文件（words.json 或 txt），可选")
    parser.add_argument("--max-distance", type=int, default=2)
    parser.add_argument("--show-errors", type=int, default=10)
    args = parser.parse_args(argv)

    checkpoint = torch.load(args.checkpoint, map_location="cpu", weights_only=True)
    charset = Charset(checkpoint["charset"])
    # 输入尺寸记录在 checkpoint 里，词级 32×128、行级 32×1024 都能自动对上
    image_height = int(checkpoint.get("image_height", config.IMAGE_HEIGHT))
    image_width = int(checkpoint.get("image_width", config.IMAGE_WIDTH))
    model = WordCTCModel(num_classes=len(charset))
    model.load_state_dict(checkpoint["model_state"])
    device = torch.device(args.device)
    model.to(device).eval()

    data_dir = Path(args.data_dir)
    items = load_manifest(data_dir / args.split)
    loader = DataLoader(
        WordImageDataset(
            items, charset, train=False,
            image_height=image_height, image_width=image_width,
        ),
        batch_size=args.batch_size,
        shuffle=False,
        collate_fn=collate,
        num_workers=0,
    )

    predictions: list[str] = []
    references: list[str] = []
    with torch.no_grad():
        for images, _, _, texts in loader:
            logits = model(images.to(device))
            predictions.extend(charset.decode(indices) for indices in greedy_decode(logits))
            references.extend(texts)

    print(f"样本数: {len(references)}")
    print(f"贪心解码  WRA={word_accuracy(predictions, references):.3f}  CER={char_error_rate(predictions, references):.3f}")

    if args.lexicon:
        lexicon = load_lexicon(Path(args.lexicon))
        # 同一识别结果可能重复出现，缓存一次纠错结果，避免重复做编辑距离
        cache: dict[str, str] = {}
        corrected: list[str] = []
        for text in predictions:
            if text not in cache:
                cache[text] = correct_with_lexicon(text, lexicon, args.max_distance)
            corrected.append(cache[text])
        print(
            f"词表约束  WRA={word_accuracy(corrected, references):.3f}  "
            f"CER={char_error_rate(corrected, references):.3f}  （词表 {len(lexicon)} 词）"
        )
        predictions = corrected

    errors = [(pred, ref) for pred, ref in zip(predictions, references) if pred != ref]
    print(f"错误数: {len(errors)}")
    for pred, ref in errors[: args.show_errors]:
        print(f"  识别={pred!r}  标注={ref!r}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

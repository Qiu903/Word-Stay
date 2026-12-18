"""把 Hugging Face 上的完整 IAM 词级 parquet 导入成本项目使用的 IAM 格式。

背景：官方站点需要邮箱注册才能下载，这里改用 hf-mirror 上的公开镜像
（priyank-m/IAM_words_text_recognition，115,318 条，与官方 115,320 基本一致）。

产物：
    data/full/train|val|test/hf/*.png   每词一张灰度图
    data/full/train.txt / val.txt / test.txt   相对路径<TAB>单词
    data/full/charset.json
    data/full/lexicon.txt

用法（在 word_recognize 目录下）：
    python -m src.import_hf_iam
    python -m src.import_hf_iam --limit 2000     # 先小规模验证
"""

from __future__ import annotations

import argparse
import io
from pathlib import Path

import pyarrow.parquet as pq
from PIL import Image

from . import config
from .charset import build_charset


def extract_bytes(field) -> bytes | None:
    """HF 的 Image 字段是 {'bytes': ..., 'path': ...} 结构。"""
    if isinstance(field, dict):
        return field.get("bytes")
    if isinstance(field, (bytes, bytearray)):
        return bytes(field)
    return None


def import_split(
    parquet_path: Path, out_dir: Path, split: str, limit: int = 0
) -> int:
    """把一个 parquet 文件导出成图片目录 + 清单，返回条数。"""
    target_dir = out_dir / split / "hf"
    target_dir.mkdir(parents=True, exist_ok=True)

    rows: list[str] = []
    written = 0
    parquet_file = pq.ParquetFile(parquet_path)
    for batch in parquet_file.iter_batches(batch_size=2000):
        data = batch.to_pydict()
        for field, text in zip(data["image"], data["text"]):
            payload = extract_bytes(field)
            if not payload or not text:
                continue
            # 只保留模型认识的字符；纯标点/纯数字的“词”直接剔除
            cleaned = "".join(ch for ch in text.strip() if ch in config.ALLOWED_CHARS)
            if not cleaned:
                continue
            try:
                image = Image.open(io.BytesIO(payload)).convert("L")
            except Exception:
                continue
            relative = f"{split}/hf/{written:06d}.png"
            image.save(out_dir / relative)
            rows.append(f"{relative}\t{cleaned}")
            written += 1
            if limit and written >= limit:
                break
        if limit and written >= limit:
            break

    (out_dir / f"{split}.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
    return len(rows)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="导入 Hugging Face 上的完整 IAM 词级数据")
    parser.add_argument("--parquet-dir", default=str(config.DATA_DIR / "raw_iam"))
    parser.add_argument("--out", default=str(config.DATA_DIR / "full"))
    parser.add_argument("--limit", type=int, default=0, help="每个划分最多导入多少条（调试用）")
    args = parser.parse_args(argv)

    parquet_dir = Path(args.parquet_dir)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    totals: dict[str, int] = {}
    for split in ("train", "val", "test"):
        path = parquet_dir / f"{split}.parquet"
        if not path.exists():
            print(f"跳过缺失的 {path}")
            continue
        count = import_split(path, out_dir, split, args.limit)
        totals[split] = count
        print(f"{split}: 导入 {count} 条 -> {out_dir / split}")

    all_texts: list[str] = []
    for split in ("train", "val", "test"):
        manifest = out_dir / f"{split}.txt"
        if manifest.exists():
            all_texts.extend(
                line.split("\t", 1)[1]
                for line in manifest.read_text(encoding="utf-8").splitlines()
                if "\t" in line
            )

    charset = build_charset(all_texts, config.ALLOWED_CHARS + " ")
    charset.save(out_dir / "charset.json")
    words = sorted({text.strip().lower() for text in all_texts if text.strip()})
    (out_dir / "lexicon.txt").write_text("\n".join(words) + "\n", encoding="utf-8")

    total = sum(totals.values())
    print(f"\n合计 {total} 条 | 字符集 {len(charset.chars)} 字符 | 词表 {len(words)} 词")
    print(f"数据目录: {out_dir}")
    print(f"训练: python -m src.train --data-dir {out_dir} --epochs 80 --out checkpoints/full")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

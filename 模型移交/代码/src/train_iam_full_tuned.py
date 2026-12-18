"""从完整 IAM 训好的 best_full.pt 出发，用“完整 IAM + 真实化合成数据”微调。

数据只来自：
    data/iam_full/words              （今天新下载的 IAM 正版完整数据集，62747 条训练词）
    data/iam_full/font_synth         （由 make_font_data 生成的真实化合成词图）
    data/iam_full/mixed_synth        （上面两者的合并清单，由 make_font_data 自动生成）

微调原则（避免灾难性遗忘）：
    - 用 --init 只加载模型权重，不恢复优化器和轮次
    - 学习率降到 1e-4，轮数控制在 15 轮以内
    - IAM 与合成数据混合，IAM 仍占多数
    - 产物写到单独目录，不覆盖 best_full.pt 和旧模型

用法（在 word_recognize 目录下以模块方式运行，不要直接运行 py 文件）：
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m src.train_iam_full_tuned

中断后继续：
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m src.train_iam_full_tuned --resume

默认产物：
    checkpoints/iam_full/tuned_synth/best.pt / last.pt / history.csv
"""

from __future__ import annotations

import argparse
from pathlib import Path

from . import config, train

INIT_CHECKPOINT = config.CHECKPOINT_DIR / "iam_full" / "word" / "best_full.pt"
MIXED_DIR = config.DATA_DIR / "iam_full" / "mixed_synth"
OUT_DIR = config.CHECKPOINT_DIR / "iam_full" / "tuned_synth"
FONT_DIR = config.DATA_DIR / "iam_full" / "font_synth"


def check_inputs(data_dir: Path, init_checkpoint: Path) -> None:
    if not init_checkpoint.exists():
        raise SystemExit(f"找不到微调初始权重：{init_checkpoint}")
    required = [
        data_dir / "train.txt",
        data_dir / "val.txt",
        data_dir / "charset.json",
    ]
    missing = [path for path in required if not path.exists()]
    if missing:
        print("缺少混合数据文件：")
        for path in missing:
            print(f"  {path}")
        print("请先在 word_recognize 目录下运行：")
        print(
            '  D:\\Miniconda2\\envs\\skl_env\\python.exe -m src.make_font_data '
            '--words data/iam_full/words/lexicon.txt --count 30000 '
            '--out data/iam_full/font_synth --merge-splits data/iam_full/words '
            '--mixed-dir data/iam_full/mixed_synth'
        )
        raise SystemExit(1)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="从 best_full.pt 用 IAM+合成数据微调")
    parser.add_argument("--data-dir", default=str(MIXED_DIR))
    parser.add_argument("--init", default=str(INIT_CHECKPOINT))
    parser.add_argument("--out", default=str(OUT_DIR))
    parser.add_argument("--epochs", type=int, default=15)
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--lr", type=float, default=1e-4)
    parser.add_argument("--device", default="", help="默认自动选择 cuda，可传 cpu")
    parser.add_argument("--resume", action="store_true", help="从 out 目录的 last.pt 继续")
    args = parser.parse_args(argv)

    data_dir = Path(args.data_dir)
    init_checkpoint = Path(args.init)
    out_dir = Path(args.out)
    check_inputs(data_dir, init_checkpoint)
    out_dir.mkdir(parents=True, exist_ok=True)

    train_argv = [
        "--data-dir", str(data_dir),
        "--out", str(out_dir),
        "--init", str(init_checkpoint),
        "--epochs", str(args.epochs),
        "--batch-size", str(args.batch_size),
        "--lr", str(args.lr),
        "--image-height", str(config.IMAGE_HEIGHT),
        "--image-width", str(config.IMAGE_WIDTH),
        "--workers", "0",  # Windows 下多进程读图反而更慢，保持单进程
    ]
    if args.device:
        train_argv += ["--device", args.device]
    if args.resume:
        train_argv.append("--resume")

    print("=" * 60)
    print("开始微调 word 模型（IAM 完整正版数据 + 真实化合成数据）")
    print(f"混合数据: {data_dir}")
    print(f"初始权重: {init_checkpoint}")
    print(f"输出目录: {out_dir}")
    print(f"参数: epochs={args.epochs}, batch_size={args.batch_size}, lr={args.lr}")
    print("等价命令: python -m src.train " + " ".join(train_argv))
    print("=" * 60)
    return train.main(train_argv)


if __name__ == "__main__":
    raise SystemExit(main())

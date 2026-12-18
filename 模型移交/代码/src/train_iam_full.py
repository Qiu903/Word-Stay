"""只用 IAM 正版完整数据集训练模型（词级 / 行级）。

数据源严格限定在 data/IAM正版数据集/IAM_Handwriting：
    - 词级：官方 words/ + ascii/words.txt + ascii/forms.txt（按 657 位书写者不交叉划分）
    - 行级：官方 lines/ + ascii/lines.txt + ascii/forms.txt（与词级共用同一份书写者划分）

用法（在 word_recognize 目录下执行为模块方式运行，不要直接双击/运行文件）：
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m src.train_iam_full
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m src.train_iam_full --task line
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m src.train_iam_full --task all

默认产物：
    词级：checkpoints/iam_full/word/best.pt、last.pt、history.csv
    行级：checkpoints/iam_full/line/best.pt、last.pt、history.csv
不会覆盖旧的 checkpoints/best.pt、tuned、tuned2、line。

首次运行会自动先构建 data/iam_full 清单（只引用 IAM 正版数据集里的原图，不复制图片）；
之后再次运行会直接复用已有清单。要重建清单加 --rebuild-data。
"""

from __future__ import annotations

import argparse

from . import config, prepare_iam_full, train

WORD_DATA_DIR = config.DATA_DIR / "iam_full" / "words"
LINE_DATA_DIR = config.DATA_DIR / "iam_full" / "lines"
WORD_OUT_DIR = config.CHECKPOINT_DIR / "iam_full" / "word"
LINE_OUT_DIR = config.CHECKPOINT_DIR / "iam_full" / "line"

# 词级默认参数：沿用项目原来的 32x128 输入；80 轮在旧数据上明显过拟合，这里控制在 50 轮
WORD_DEFAULTS = {"epochs": 50, "batch_size": 64, "image_width": config.IMAGE_WIDTH}
# 行级默认参数：高度 32、宽度 1024 必须同时给到 train.py，否则行图会被压成 128 宽
LINE_DEFAULTS = {"epochs": 50, "batch_size": 32, "image_width": config.LINE_IMAGE_WIDTH}


def ensure_data(rebuild: bool = False) -> None:
    """检查训练清单是否存在，不存在（或要求重建）时只从 IAM 正版数据集重新生成。"""
    required = [
        WORD_DATA_DIR / "train.txt",
        WORD_DATA_DIR / "val.txt",
        WORD_DATA_DIR / "charset.json",
        LINE_DATA_DIR / "train.txt",
        LINE_DATA_DIR / "val.txt",
        LINE_DATA_DIR / "charset.json",
    ]
    if not rebuild and all(path.exists() for path in required):
        print(f"复用已有清单: {config.DATA_DIR / 'iam_full'}")
        return
    print("构建 IAM 正版数据集清单（只读取 data/IAM正版数据集/IAM_Handwriting）...")
    code = prepare_iam_full.main([])
    if code != 0:
        raise SystemExit(f"数据准备失败，返回码 {code}")


def run_train(
    task: str,
    data_dir,
    out_dir,
    epochs: int,
    batch_size: int,
    lr: float,
    image_width: int,
    device: str,
    resume: bool,
) -> int:
    argv = [
        "--data-dir", str(data_dir),
        "--out", str(out_dir),
        "--epochs", str(epochs),
        "--batch-size", str(batch_size),
        "--lr", str(lr),
        "--image-height", str(config.IMAGE_HEIGHT),
        "--image-width", str(image_width),
        "--workers", "0",  # Windows 下多进程读图反而更慢
    ]
    if device:
        argv += ["--device", device]
    if resume:
        argv.append("--resume")

    print("\n" + "=" * 60)
    print(f"开始训练 {task} 模型")
    print(f"数据目录: {data_dir}")
    print(f"输出目录: {out_dir}")
    print(f"参数: epochs={epochs}, batch_size={batch_size}, lr={lr}, image_width={image_width}")
    print("训练命令等价于: python -m src.train " + " ".join(argv))
    print("=" * 60)
    return train.main(argv)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="只用 IAM 正版完整数据集训练词级/行级模型")
    parser.add_argument("--task", choices=["word", "line", "all"], default="word",
                        help="word=词级模型，line=行级模型，all=两个依次训练")
    parser.add_argument("--epochs", type=int, default=0, help="0 表示使用默认轮数（词级/行级都是 50）")
    parser.add_argument("--batch-size", type=int, default=0,
                        help="0 表示使用默认 batch：词级 64，行级 32")
    parser.add_argument("--lr", type=float, default=5e-4)
    parser.add_argument("--device", default="", help="默认自动选择 cuda，可传 cpu 强制用 CPU")
    parser.add_argument("--resume", action="store_true", help="从输出目录的 last.pt 继续训练")
    parser.add_argument("--rebuild-data", action="store_true", help="强制重新生成 data/iam_full 清单")
    args = parser.parse_args(argv)

    ensure_data(rebuild=args.rebuild_data)

    tasks = ("word", "line") if args.task == "all" else (args.task,)
    for task in tasks:
        if task == "word":
            data_dir, out_dir, defaults = WORD_DATA_DIR, WORD_OUT_DIR, WORD_DEFAULTS
        else:
            data_dir, out_dir, defaults = LINE_DATA_DIR, LINE_OUT_DIR, LINE_DEFAULTS

        code = run_train(
            task=task,
            data_dir=data_dir,
            out_dir=out_dir,
            epochs=args.epochs if args.epochs > 0 else defaults["epochs"],
            batch_size=args.batch_size if args.batch_size > 0 else defaults["batch_size"],
            lr=args.lr,
            image_width=defaults["image_width"],
            device=args.device,
            resume=args.resume,
        )
        if code != 0:
            return code

    print("\n全部训练任务完成。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

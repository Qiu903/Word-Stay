"""训练入口：CNN + CTC 的手写单词识别。

用法（在 word_recognize 目录下执行）：
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m src.train --epochs 80 --batch-size 64

中断后接着训（从 last.pt 恢复权重、优化器与学习率进度）：
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m src.train --resume
"""

from __future__ import annotations

import argparse
import csv
import math
import time
from pathlib import Path

import torch
from torch.utils.data import DataLoader

from . import config
from .charset import Charset, build_charset
from .dataset import WordImageDataset, collate, load_manifest
from .metrics import char_error_rate, greedy_decode, word_accuracy
from .model import WordCTCModel, count_parameters


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="训练英文手写单词识别模型")
    parser.add_argument("--data-dir", default=str(config.SPLITS_DIR))
    parser.add_argument("--charset", default="", help="字符表路径，默认写到 data-dir/charset.json")
    parser.add_argument("--epochs", type=int, default=80)
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--image-height", type=int, default=config.IMAGE_HEIGHT)
    parser.add_argument("--image-width", type=int, default=config.IMAGE_WIDTH, help="行级训练改成 1024")
    parser.add_argument("--lr", type=float, default=5e-4)
    parser.add_argument("--init", default="", help="从已有权重初始化（微调用），不恢复优化器与轮次")
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    parser.add_argument("--out", default=str(config.CHECKPOINT_DIR))
    parser.add_argument("--workers", type=int, default=0)  # 实测 Windows 下开 4 个 worker 反而更慢，单进程读图已够用
    parser.add_argument("--resume", action="store_true", help="从 out 目录的 last.pt 接着训练（可配合 --epochs 改总轮数）")
    return parser.parse_args(argv)


def evaluate_loss_and_metrics(model, loader, device, charset: Charset):
    model.eval()
    total_loss = 0.0
    predictions: list[str] = []
    references: list[str] = []
    criterion = torch.nn.CTCLoss(blank=0, zero_infinity=True)
    with torch.no_grad():
        for images, targets, target_lengths, texts in loader:
            images = images.to(device)
            logits = model(images)
            log_probs = logits.log_softmax(dim=2).permute(1, 0, 2)  # [T,B,C]
            input_lengths = torch.full(
                (images.size(0),), logits.size(1), dtype=torch.long, device=device
            )
            loss = criterion(log_probs, targets.to(device), input_lengths, target_lengths.to(device))
            total_loss += loss.item() * images.size(0)
            predictions.extend(charset.decode(indices) for indices in greedy_decode(logits))
            references.extend(texts)
    average_loss = total_loss / max(1, len(loader.dataset))
    return average_loss, word_accuracy(predictions, references), char_error_rate(predictions, references)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    data_dir = Path(args.data_dir)
    train_items = load_manifest(data_dir / "train.txt")
    val_items = load_manifest(data_dir / "val.txt")

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    last_path = out_dir / "last.pt"
    history_path = out_dir / "history.csv"

    # 断点续训：先读 last.pt，权重、优化器、调度器状态都从里面恢复
    resumed = None
    if args.resume:
        if not last_path.exists():
            print(f"找不到 {last_path}，无法续训。去掉 --resume 即可从零开始训练。")
            return 1
        resumed = torch.load(last_path, map_location="cpu", weights_only=True)

    charset_path = Path(args.charset) if args.charset else data_dir / "charset.json"
    if resumed is not None:
        # 字符表必须和上次训练完全一致，否则类别数对不上
        charset = Charset(resumed["charset"])
    elif charset_path.exists():
        charset = Charset.load(charset_path)
    else:
        charset = build_charset([text for _, text in train_items], config.ALLOWED_CHARS + " ")
        charset.save(charset_path)

    device = torch.device(args.device)
    model = WordCTCModel(num_classes=len(charset)).to(device)

    if args.init and resumed is None:
        init_checkpoint = torch.load(Path(args.init), map_location="cpu", weights_only=True)
        if list(init_checkpoint["charset"]) != charset.chars:
            raise SystemExit("--init 的字符表与当前数据不一致，无法微调")
        model.load_state_dict(init_checkpoint["model_state"])
        print(f"已从 {args.init} 加载权重（微调模式：不恢复优化器与轮次）")

    print(f"设备: {device} | 类别数: {len(charset)} | 参数量: {count_parameters(model):,}")

    train_loader = DataLoader(
        WordImageDataset(
            train_items, charset, train=True,
            image_height=args.image_height, image_width=args.image_width,
        ),
        batch_size=args.batch_size,
        shuffle=True,
        collate_fn=collate,
        num_workers=args.workers,
    )
    val_loader = DataLoader(
        WordImageDataset(
            val_items, charset, train=False,
            image_height=args.image_height, image_width=args.image_width,
        ),
        batch_size=args.batch_size,
        shuffle=False,
        collate_fn=collate,
        num_workers=args.workers,
    )

    criterion = torch.nn.CTCLoss(blank=0, zero_infinity=True)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(1, args.epochs))
    scaler = torch.amp.GradScaler("cuda", enabled=device.type == "cuda")

    start_epoch = 1
    best_wra = -1.0
    if resumed is not None:
        model.load_state_dict(resumed["model_state"])
        optimizer.load_state_dict(resumed["optimizer_state"])
        scheduler.load_state_dict(resumed["scheduler_state"])
        # load_state_dict 会把旧的 T_max 一起恢复，这里强制改成这次的 --epochs，
        # 否则“加轮数续训”后余弦周期仍按旧轮数走，学习率会被提前压到 0
        scheduler.T_max = max(1, args.epochs)
        start_epoch = int(resumed["epoch"]) + 1
        best_wra = float(resumed["best_wra"])
        # 余弦退火是按总轮数走的：如果这次把 --epochs 改大了，必须按新周期重算学习率，
        # 否则会沿用上个周期末尾已经降到 0 的 lr，接着训的那几轮等于白跑
        progress = min(1.0, (start_epoch - 1) / max(1, args.epochs))
        lr_now = scheduler.eta_min + (scheduler.base_lrs[0] - scheduler.eta_min) * 0.5 * (
            1 + math.cos(math.pi * progress)
        )
        for group in optimizer.param_groups:
            group["lr"] = lr_now
        print(
            f"已从 {last_path} 恢复：上次训到第 {start_epoch - 1} 轮，"
            f"最佳 WRA {best_wra:.3f}，当前学习率 {lr_now:.2e}"
        )
        if start_epoch > args.epochs:
            print(f"已训到第 {args.epochs} 轮，无需继续；想多训请加大 --epochs。")
            return 0
        if not history_path.exists():
            with history_path.open("w", newline="", encoding="utf-8") as handle:
                csv.writer(handle).writerow(
                    ["epoch", "train_loss", "val_loss", "val_wra", "val_cer", "seconds"]
                )
    else:
        with history_path.open("w", newline="", encoding="utf-8") as handle:
            csv.writer(handle).writerow(
                ["epoch", "train_loss", "val_loss", "val_wra", "val_cer", "seconds"]
            )

    for epoch in range(start_epoch, args.epochs + 1):
        model.train()
        started = time.time()
        running_loss = 0.0
        for images, targets, target_lengths, _ in train_loader:
            images = images.to(device, non_blocking=True)
            targets = targets.to(device)
            target_lengths = target_lengths.to(device)
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast(device_type="cuda", enabled=device.type == "cuda"):
                logits = model(images)
                log_probs = logits.log_softmax(dim=2).permute(1, 0, 2)
                input_lengths = torch.full(
                    (images.size(0),), logits.size(1), dtype=torch.long, device=device
                )
                loss = criterion(log_probs, targets, input_lengths, target_lengths)
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            scaler.step(optimizer)
            scaler.update()
            running_loss += loss.item() * images.size(0)
        scheduler.step()

        train_loss = running_loss / max(1, len(train_loader.dataset))
        val_loss, val_wra, val_cer = evaluate_loss_and_metrics(model, val_loader, device, charset)
        elapsed = time.time() - started
        print(
            f"epoch {epoch:02d} | train {train_loss:.4f} | val {val_loss:.4f} "
            f"| WRA {val_wra:.3f} | CER {val_cer:.3f} | {elapsed:.1f}s"
        )
        with history_path.open("a", newline="", encoding="utf-8") as handle:
            csv.writer(handle).writerow(
                [epoch, f"{train_loss:.6f}", f"{val_loss:.6f}", f"{val_wra:.6f}", f"{val_cer:.6f}", f"{elapsed:.1f}"]
            )

        if val_wra >= best_wra:
            best_wra = val_wra
            torch.save(
                {
                    "model_state": model.state_dict(),
                    "charset": charset.chars,
                    "image_height": args.image_height,
                    "image_width": args.image_width,
                    "epoch": epoch,
                    "val_wra": val_wra,
                    "val_cer": val_cer,
                },
                out_dir / "best.pt",
            )
            print(f"  ↳ 保存最佳模型（WRA {val_wra:.3f}）")

        # 每轮都覆盖保存一份“可续训”的完整状态（权重 + 优化器 + 调度器 + 进度）
        torch.save(
            {
                "model_state": model.state_dict(),
                "optimizer_state": optimizer.state_dict(),
                "scheduler_state": scheduler.state_dict(),
                "charset": charset.chars,
                "image_height": args.image_height,
                "image_width": args.image_width,
                "epoch": epoch,
                "best_wra": best_wra,
                "val_wra": val_wra,
                "val_cer": val_cer,
            },
            last_path,
        )

    print(f"训练结束，最佳验证 WRA: {best_wra:.3f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

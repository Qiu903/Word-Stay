"""数据读取与预处理：单张单词图片 → 固定尺寸张量。"""

from __future__ import annotations

import random
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageEnhance, ImageFilter
from torch.utils.data import Dataset

from . import config
from .charset import Charset


def load_manifest(path: Path) -> list[tuple[Path, str]]:
    """每行格式：图片路径<TAB>单词文本。"""
    items: list[tuple[Path, str]] = []
    base = path.parent
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        if len(parts) < 2:
            continue
        image_path = Path(parts[0])
        if not image_path.is_absolute():
            image_path = base / image_path
        items.append((image_path, parts[1].strip()))
    return items


def _augment(image: Image.Image) -> Image.Image:
    """训练增强：模拟手机拍摄时的倾斜、粗细、模糊与光照变化。"""
    # 轻微旋转：手写拍照很难完全摆正
    image = image.rotate(random.uniform(-4, 4), resample=Image.BILINEAR, fillcolor=255)

    # 随机缩放后再裁回原尺寸，模拟距离远近
    scale = random.uniform(0.9, 1.1)
    width, height = image.size
    resized = image.resize((max(1, int(width * scale)), max(1, int(height * scale))), Image.BILINEAR)
    canvas = Image.new("L", (width, height), 255)
    canvas.paste(resized, ((width - resized.width) // 2, (height - resized.height) // 2))
    image = canvas

    # 笔画粗细：用膨胀/腐蚀近似不同笔尖
    if random.random() < 0.3:
        image = image.filter(ImageFilter.MaxFilter(3))
    elif random.random() < 0.3:
        image = image.filter(ImageFilter.MinFilter(3))

    # 对比度 / 亮度 / 模糊
    image = ImageEnhance.Contrast(image).enhance(random.uniform(0.8, 1.25))
    image = ImageEnhance.Brightness(image).enhance(random.uniform(0.85, 1.15))
    if random.random() < 0.3:
        image = image.filter(ImageFilter.GaussianBlur(radius=random.uniform(0.3, 0.9)))
    return image


def _resize_pad(
    image: Image.Image,
    train: bool,
    height: int = config.IMAGE_HEIGHT,
    width: int = config.IMAGE_WIDTH,
) -> np.ndarray:
    """等比缩放到指定高度，宽度不足时补白，过长则压到目标宽度。"""
    img_width, img_height = image.size
    ratio = height / max(1, img_height)
    new_width = min(width, max(1, int(round(img_width * ratio))))
    resized = image.resize((new_width, height), Image.BILINEAR)

    canvas = np.full((height, width), 255, dtype=np.uint8)
    # 训练时随机水平偏移，避免模型死记"字总是从最左边开始"；
    # 验证/测试必须固定偏移，否则每次评估结果都不一样
    offset = random.randint(0, width - new_width) if train and random.random() < 0.5 else 0
    canvas[:, offset : offset + new_width] = np.array(resized, dtype=np.uint8)
    return canvas


class WordImageDataset(Dataset):
    def __init__(
        self,
        items: list[tuple[Path, str]],
        charset: Charset,
        train: bool,
        image_height: int = config.IMAGE_HEIGHT,
        image_width: int = config.IMAGE_WIDTH,
    ):
        self.items = items
        self.charset = charset
        self.train = train
        self.image_height = image_height
        self.image_width = image_width

    def __len__(self) -> int:
        return len(self.items)

    def __getitem__(self, index: int):
        path, text = self.items[index]
        image = Image.open(path).convert("L")
        if self.train:
            image = _augment(image)
        array = _resize_pad(image, self.train, self.image_height, self.image_width)
        # 归一化到 [-1, 1]，与训练时的输入分布保持一致
        tensor = torch.from_numpy(array).float().div(255.0).sub(0.5).div(0.5).unsqueeze(0)
        target = torch.tensor(self.charset.encode(text), dtype=torch.long)
        return tensor, target, text


def collate(batch):
    images = torch.stack([item[0] for item in batch], dim=0)
    targets = torch.cat([item[1] for item in batch], dim=0)
    target_lengths = torch.tensor([len(item[1]) for item in batch], dtype=torch.long)
    texts = [item[2] for item in batch]
    return images, targets, target_lengths, texts

"""英文单词手写识别：公共配置。"""

from pathlib import Path

# 模型输入尺寸：高度固定 32，宽度固定 128（不足补白，过长压缩）
IMAGE_HEIGHT = 32
IMAGE_WIDTH = 128

# 行级识别（一行多个单词）：高度同样 32，宽度放大到 1024，时间步变成 256
LINE_IMAGE_HEIGHT = 32
LINE_IMAGE_WIDTH = 1024

# 词表约束只保留这些字符；CTC 的 blank 固定为索引 0
ALLOWED_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'-"

MIN_WORD_LEN = 2
MAX_WORD_LEN = 20

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
PROCESSED_DIR = DATA_DIR / "processed"
SPLITS_DIR = DATA_DIR / "splits"  # 当前实际使用的数据：images 副本 + train/val/test.txt
CHECKPOINT_DIR = ROOT / "checkpoints"
EXPORT_DIR = ROOT / "exports"

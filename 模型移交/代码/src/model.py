"""CNN + CTC 手写单词识别模型（不含 RNN，便于导出 ONNX 到小程序端）。"""

from __future__ import annotations

import torch
import torch.nn as nn


class ConvBlock(nn.Module):
    def __init__(self, in_channels: int, out_channels: int, pool: tuple[int, int]):
        super().__init__()
        self.layers = nn.Sequential(
            nn.Conv2d(in_channels, out_channels, 3, padding=1, bias=False),
            nn.BatchNorm2d(out_channels),
            nn.ReLU(inplace=True),
            nn.Conv2d(out_channels, out_channels, 3, padding=1, bias=False),
            nn.BatchNorm2d(out_channels),
            nn.ReLU(inplace=True),
            nn.MaxPool2d(pool),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.layers(x)


class WordCTCModel(nn.Module):
    """输入 [B,1,32,128]，输出 [B,T,C] 的字符 logits（T=32）。"""

    def __init__(self, num_classes: int):
        super().__init__()
        self.features = nn.Sequential(
            ConvBlock(1, 32, (2, 2)),      # 32x128 -> 16x64
            ConvBlock(32, 64, (2, 2)),     # 16x64  -> 8x32
            ConvBlock(64, 128, (2, 1)),    # 8x32   -> 4x32
            ConvBlock(128, 256, (2, 1)),   # 4x32   -> 2x32
        )
        # 高度方向压到 1，宽度方向保留 32 个时间步，供 CTC 使用
        self.collapse = nn.Conv2d(256, 256, kernel_size=(2, 1))
        self.dropout = nn.Dropout(0.1)
        self.classifier = nn.Conv2d(256, num_classes, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.features(x)
        x = self.collapse(x)                 # [B,256,1,32]
        x = x.squeeze(2)                     # [B,256,32]
        x = self.dropout(x)
        x = self.classifier(x.unsqueeze(-1)) # [B,C,32,1]
        x = x.squeeze(-1).permute(0, 2, 1)   # [B,32,C]
        return x


def count_parameters(model: nn.Module) -> int:
    return sum(parameter.numel() for parameter in model.parameters() if parameter.requires_grad)

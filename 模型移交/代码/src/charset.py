"""字符表：把单词文本和 CTC 索引互相转换。"""

from __future__ import annotations

import json
from pathlib import Path


class Charset:
    """索引 0 固定留给 CTC 的 blank，真实字符从 1 开始。"""

    def __init__(self, chars: list[str]):
        self.chars = chars
        self.char_to_idx = {char: index + 1 for index, char in enumerate(chars)}
        self.idx_to_char = {index + 1: char for index, char in enumerate(chars)}

    def __len__(self) -> int:
        # +1 是 blank
        return len(self.chars) + 1

    def encode(self, text: str) -> list[int]:
        return [self.char_to_idx[char] for char in text if char in self.char_to_idx]

    def decode(self, indices: list[int]) -> str:
        return "".join(self.idx_to_char.get(index, "") for index in indices if index != 0)

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self.chars, ensure_ascii=False), encoding="utf-8")

    @classmethod
    def load(cls, path: Path) -> "Charset":
        chars = json.loads(path.read_text(encoding="utf-8"))
        return cls(chars)


def build_charset(texts: list[str], allowed: str) -> Charset:
    """只保留出现在语料里的字符，避免输出层里有一堆永远为零的类别。"""
    seen = set()
    for text in texts:
        for char in text:
            if char in allowed:
                seen.add(char)
    return Charset(sorted(seen))

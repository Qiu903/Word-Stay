"""词表与纠错：把识别结果约束到目标词汇库。

产品场景是"把纸面单词搬进单词本"，词汇范围有限（教材/四六级），
所以可以用词表把识别结果拉回到真实词汇上，同时给用户候选项确认。

三条规则：
1. 短词不纠错——3 个字母以内改一个就是另一个词（dim → dime）
2. 大小写不敏感匹配，命中后按原词的大小写模式回写
3. 候选按 (编辑距离, 词长, 字典序) 排序，保证结果可复现
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from .metrics import edit_distance


def load_lexicon(path: Path) -> list[str]:
    """读词表：支持 txt（每行一个词）和 json（列表或字典键）。

    统一转小写：单词本场景存的都是标准词形，识别结果的大小写抖动
    （tWist / Holy）应该被规范掉，而不是原样带进词库。
    """
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() == ".json":
        data = json.loads(text)
        words = data if isinstance(data, list) else list(data.keys())
    else:
        words = text.splitlines()
    return sorted({word.strip().lower() for word in words if word and word.strip()})


def distance_limit(word: str, max_distance: int) -> int:
    """按词长决定允许的编辑距离；太短的词一律不许改。"""
    size = len(word)
    if size <= 3:
        return 0
    if size == 4:
        return min(1, max_distance)
    return max_distance


def restore_case(original: str, candidate: str) -> str:
    """把候选词的大小写改回原识别结果的模式（Twist / TWIST / twist）。"""
    if original.isupper() and len(original) > 1:
        return candidate.upper()
    if original[:1].isupper():
        return candidate[:1].upper() + candidate[1:]
    return candidate


class Lexicon:
    """按长度分桶的词表，用来快速找编辑距离最近的候选词。"""

    def __init__(self, words: list[str]):
        self.words = words
        self.by_length: dict[int, list[str]] = defaultdict(list)
        for word in words:
            self.by_length[len(word)].append(word)

    def __len__(self) -> int:
        return len(self.words)

    def candidates(
        self, word: str, max_distance: int = 2, topk: int = 3
    ) -> list[tuple[int, str]]:
        """返回距离最近的若干候选 (距离, 词)，距离从小到大。

        距离 2 的候选要求长度一致：长度一变，改出来的往往是另一个词而不是笔误。
        """
        if not word:
            return []
        limit = distance_limit(word, max_distance)
        lowered = word.lower()
        scored: list[tuple[int, str]] = []
        for size in range(len(lowered) - limit, len(lowered) + limit + 1):
            for candidate in self.by_length.get(size, []):
                distance = edit_distance(lowered, candidate.lower())
                if distance > limit:
                    continue
                if distance >= 2 and len(candidate) != len(lowered):
                    continue
                scored.append((distance, candidate))
        # 同距离时优先“词长更接近、更短、字典序更小”，保证结果稳定可复现
        scored.sort(key=lambda item: (item[0], abs(len(item[1]) - len(lowered)), len(item[1]), item[1]))
        return scored[:topk]

    def correct(
        self, word: str, max_distance: int = 2, topk: int = 3
    ) -> tuple[str, list[tuple[int, str]]]:
        """返回 (纠错后的词, 候选列表)。没有候选时原样返回，候选为空。"""
        candidates = self.candidates(word, max_distance, topk)
        if not candidates:
            return word, []
        distance, best = candidates[0]
        if distance == 0:
            # 已在词表里：返回词表里的规范写法（词表已统一小写）
            return best, candidates
        return restore_case(word, best), candidates

"""识别指标：整词准确率 WRA、字符错误率 CER、贪心解码。"""

from __future__ import annotations

import math

import torch


def greedy_decode(logits: torch.Tensor) -> list[list[int]]:
    """logits: [B,T,C]；CTC 贪心解码 = 取每步最大类别，再合并重复与 blank。"""
    best = logits.argmax(dim=2)  # [B,T]
    results: list[list[int]] = []
    for row in best.tolist():
        collapsed: list[int] = []
        previous = -1
        for index in row:
            if index != previous and index != 0:
                collapsed.append(index)
            previous = index
        results.append(collapsed)
    return results


def greedy_decode_with_score(logits: torch.Tensor) -> tuple[list[list[int]], list[float]]:
    """贪心解码 + 置信度：置信度是各时间步最大概率的几何平均。

    用途是给界面一个“这句话靠不靠谱”的分数，不参与训练。
    """
    probabilities = torch.softmax(logits, dim=2)
    max_probs, best = probabilities.max(dim=2)  # [B,T]
    results: list[list[int]] = []
    scores: list[float] = []
    for row, probs in zip(best.tolist(), max_probs.tolist()):
        collapsed: list[int] = []
        previous = -1
        for index in row:
            if index != previous and index != 0:
                collapsed.append(index)
            previous = index
        results.append(collapsed)
        # 几何平均：每个字符都要分高，整体置信度才高
        log_sum = sum(math.log(max(p, 1e-8)) for p in probs)
        scores.append(math.exp(log_sum / max(1, len(probs))))
    return results, scores


def edit_distance(left: str, right: str) -> int:
    """标准 Levenshtein 距离，用于 CER 与词表纠错。"""
    if left == right:
        return 0
    if not left:
        return len(right)
    if not right:
        return len(left)
    previous = list(range(len(right) + 1))
    for i, char_left in enumerate(left, 1):
        current = [i]
        for j, char_right in enumerate(right, 1):
            insert = current[j - 1] + 1
            delete = previous[j] + 1
            replace = previous[j - 1] + (char_left != char_right)
            current.append(min(insert, delete, replace))
        previous = current
    return previous[-1]


def word_accuracy(predictions: list[str], references: list[str]) -> float:
    if not references:
        return 0.0
    correct = sum(1 for pred, ref in zip(predictions, references) if pred == ref)
    return correct / len(references)


def char_error_rate(predictions: list[str], references: list[str]) -> float:
    total_distance = 0
    total_chars = 0
    for pred, ref in zip(predictions, references):
        total_distance += edit_distance(pred, ref)
        total_chars += max(1, len(ref))
    return total_distance / total_chars

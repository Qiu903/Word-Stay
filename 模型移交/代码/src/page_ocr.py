"""整页手写识别：纯图像处理切分（非 AI）→ 词级模型逐词识别。

处理流程：
1. 去噪、倾斜校正、白场归一化、Otsu 二值化、格线清除
2. 水平投影切行 → 行内垂直投影切词（自动搜索切分参数、过滤装饰框）
3. 每个切好的词图送 WordCTCModel，输出单词文本，可选词表纠错

用法（在 word_recognize 目录下）：
    python -m src.page_ocr --image page.png
    python -m src.page_ocr --image page.jpg --first-block --visualize boxes.png
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFilter, ImageOps

from . import config
from .charset import Charset
from .dataset import _resize_pad
from .lexicon import Lexicon, load_lexicon
from .metrics import greedy_decode_with_score
from .model import WordCTCModel


def denoise(image: Image.Image, size: int = 3) -> Image.Image:
    """中值滤波：去掉拍照产生的椒盐噪点，同时尽量保留笔画。"""
    return image.filter(ImageFilter.MedianFilter(size))


# 整页预处理的最长边上限。24MP 照片在 float64 归一化/分位数运算下可能吃掉 1G 实例的
# 全部内存，所以服务端与命令行入口都先在 PIL 里等比缩小到该尺寸，再进入 numpy 运算。
MAX_PAGE_SIDE = 2400


def load_page_image_with_size(
    image_path: Path, max_side: int = MAX_PAGE_SIDE
) -> tuple[Image.Image, tuple[int, int]]:
    """读入灰度页面，按 EXIF 方向校正，并把超大图的最长边等比缩到 max_side。

    这一步只做 PIL 解码/缩放，不分配整图 float64 中间数组；必须在白场归一化等运算之前调用。
    同时返回缩放前的整页 (宽, 高)：接口对外仍报告原图像素尺寸，切词框再按比例映射回去。
    """
    with Image.open(image_path) as opened:
        image = ImageOps.exif_transpose(opened).convert("L")
        page_size = image.size
        if max_side is not None and max(image.size) > max_side:
            image.thumbnail((max_side, max_side), Image.LANCZOS)
        return image, page_size


def load_page_image(image_path: Path, max_side: int = MAX_PAGE_SIDE) -> Image.Image:
    image, _ = load_page_image_with_size(image_path, max_side)
    return image


def normalize_illumination(gray: np.ndarray, percentile: float = 90.0) -> np.ndarray:
    """白场归一化：把光照不均的拍照页面拉回均匀白底。

    做法是分别按行、按列取高分位数当作“这一行/这一列的纸该有多白”，
    再按这个白场做除法。手机拍的照片常有阴影和暗角，局部均值跟不上大范围渐变，
    白场归一化能跟上，之后用全局 Otsu 就够了。
    """
    # 全程 float32 + 原地运算：避免 gray*255.0 之类的表达式把整图提升成 float64，
    # 同时不再为每一步/每个轴保留多余的整图临时数组（1G 实例上这是关键差距）。
    work = gray.astype(np.float32, copy=True)
    row_white = np.percentile(work, percentile, axis=1, keepdims=True).astype(np.float32)
    np.maximum(row_white, 1.0, out=row_white)
    work *= np.float32(255.0)
    work /= row_white
    np.clip(work, 0.0, 255.0, out=work)
    col_white = np.percentile(work, percentile, axis=0, keepdims=True).astype(np.float32)
    np.maximum(col_white, 1.0, out=col_white)
    work *= np.float32(255.0)
    work /= col_white
    np.clip(work, 0.0, 255.0, out=work)
    return work


def otsu_threshold(values: np.ndarray) -> int:
    """Otsu 大津法：自动找一个把笔迹和纸张分开的阈值。"""
    hist = np.bincount(values.ravel(), minlength=256).astype(np.float64)
    total = values.size
    sum_all = float(np.dot(np.arange(256), hist))
    weight_back = 0.0
    sum_back = 0.0
    best_thr, best_var = 127, -1.0
    for thr in range(256):
        weight_back += hist[thr]
        if weight_back == 0:
            continue
        weight_fore = total - weight_back
        if weight_fore == 0:
            break
        sum_back += thr * hist[thr]
        mean_back = sum_back / weight_back
        mean_fore = (sum_all - sum_back) / weight_fore
        variance = weight_back * weight_fore * (mean_back - mean_fore) ** 2
        if variance > best_var:
            best_var, best_thr = variance, thr
    return best_thr


def binarize(normalized: np.ndarray, bias: int = 0) -> np.ndarray:
    """在归一化灰度图上做全局 Otsu；bias 调大更严格（墨迹更少）。"""
    threshold = otsu_threshold(normalized.astype(np.uint8)) - bias
    return normalized < threshold


def estimate_skew(image: Image.Image, max_angle: float = 6.0, step: float = 0.5) -> float:
    """用投影法估计倾斜角：把图旋转到各个角度，行间空隙最锐利的那个角就是正的。"""
    small = image.copy()
    small.thumbnail((900, 900))
    base = 255 - np.array(small, dtype=np.int16)

    best_angle, best_score = 0.0, -1.0
    zero_score = 0.0
    angle = -max_angle
    while angle <= max_angle + 1e-6:
        rotated = small.rotate(angle, resample=Image.BILINEAR, fillcolor=255)
        projection = (255 - np.array(rotated, dtype=np.int16)).clip(0).sum(axis=1).astype(np.float64)
        # 行对齐时，行与行之间的投影落差最陡
        score = float(((projection[1:] - projection[:-1]) ** 2).sum())
        if abs(angle) < 1e-6:
            zero_score = score
        if score > best_score:
            best_score, best_angle = score, angle
        angle += step

    # 提升不明显就当作没有倾斜，避免把原本正的页面拧歪
    return best_angle if best_score > zero_score * 1.05 else 0.0


def find_runs(flags: np.ndarray) -> list[tuple[int, int]]:
    """找出布尔数组里所有连续 True 的区间 [start, end)。"""
    runs: list[tuple[int, int]] = []
    start = None
    for index, flag in enumerate(flags):
        if flag and start is None:
            start = index
        elif not flag and start is not None:
            runs.append((start, index))
            start = None
    if start is not None:
        runs.append((start, len(flags)))
    return runs


def detect_rules(mask: np.ndarray, min_ratio: float = 0.25, coverage: float = 0.5) -> tuple[list[int], int]:
    """检测横线本的格线：返回格线所在行号（每组连续行的中心）和判定用的最小长度。

    不要求格线是连续实线：拍照后格线常常断成虚线，所以只要 span 长度里
    有 coverage 比例的像素是墨迹就认作格线。厚度限制在几个像素内，
    否则整行文字也会被误判成格线。
    """
    height, width = mask.shape
    span = max(24, int(width * min_ratio))
    if width <= span:
        return [], span

    prefix = np.pad(np.cumsum(mask.astype(np.int32), axis=1), ((0, 0), (1, 0)))
    window = prefix[:, span:] - prefix[:, :-span]  # 每个位置向右 span 长的墨迹数
    rows = (window >= span * coverage).any(axis=1)

    max_thickness = max(2, int(height * 0.003))
    return [int((y0 + y1) // 2) for y0, y1 in find_runs(rows) if y1 - y0 <= max_thickness], span


def clear_rule_pixels(
    mask: np.ndarray, gray: np.ndarray, rules: list[int], span: int
) -> tuple[np.ndarray, np.ndarray]:
    """把格线像素从二值图和灰度图里一起抹掉。

    二值图必须清理：只要 mask 里还留着格线，行投影就永远不会归零，切行必然失败。
    """
    mask_clean = mask.copy()
    gray_clean = gray.copy()
    height = mask.shape[0]
    for y in rules:
        for row in (y - 1, y, y + 1):
            if not 0 <= row < height:
                continue
            for x0, x1 in find_runs(mask[row]):
                if x1 - x0 >= span:
                    mask_clean[row, x0:x1] = False
                    gray_clean[row, x0:x1] = 255
    return mask_clean, gray_clean


def refine_band(
    mask: np.ndarray,
    y0: int,
    y1: int,
    extra_ratio: float = 0.25,
    max_extra: int | None = None,
) -> tuple[int, int] | None:
    """把行带贴到实际墨迹：贴到格线的上伸/下伸字母要往外扩一点，否则会被切掉。"""
    band = mask[y0:y1]
    rows = np.where(band.any(axis=1))[0]
    if rows.size == 0:
        return None
    extra = max(2, int((y1 - y0) * extra_ratio))
    if max_extra is not None:
        extra = min(extra, max(2, max_extra))
    if rows[0] <= 1:
        y0 = max(0, y0 - extra)
    if rows[-1] >= band.shape[0] - 2:
        y1 = min(mask.shape[0], y1 + extra)
    return y0, y1


def erode_1d(values: np.ndarray, size: int = 3) -> np.ndarray:
    """沿一维做最小值滤波：厚度小于 size 的孤立峰（格线残影、噪点）会被抹平。

    格线通常只有 1~2 像素厚，它自己那一行墨迹很多，但上下相邻行几乎没有墨迹，
    取邻域最小值后就归零；而文字是连续几十行都有墨迹，最小值依然很高。
    """
    radius = max(1, size // 2)
    padded = np.pad(values.astype(np.float64), radius, mode="edge")
    result = values.astype(np.float64).copy()
    for shift in range(1, radius + 1):
        result = np.minimum(result, padded[radius - shift : padded.size - radius - shift])
        result = np.minimum(result, padded[radius + shift : padded.size - radius + shift])
    return result


def split_lines(mask: np.ndarray, min_height_ratio: float = 0.008) -> list[tuple[int, int]]:
    """水平投影切行：先抹掉细线（格线残影），再按墨迹行分段。"""
    row_ink = erode_1d(mask.sum(axis=1), 3)
    # 阈值按页宽取 1.2%：实测低于这个值全是纸背透字和噪点，会把相邻行粘在一起
    threshold = max(4.0, mask.shape[1] * 0.012)
    min_height = max(6, int(mask.shape[0] * min_height_ratio))
    return [(y0, y1) for y0, y1 in find_runs(row_ink > threshold) if y1 - y0 >= min_height]


def line_bands(mask: np.ndarray, rules: list[int], min_height_ratio: float = 0.008) -> list[tuple[int, int]]:
    """行带：优先用投影法（已滤掉格线残影），投影切不出多行时才回退到格线分隔。"""
    projected = split_lines(mask, min_height_ratio)
    if len(projected) >= 2:
        return projected

    height = mask.shape[0]
    min_height = max(6, int(height * min_height_ratio))
    if len(rules) >= 3:
        ordered = sorted(rules)
        gaps = np.diff(ordered).astype(float)
        median_gap = float(np.median(gaps)) if gaps.size else 0.0
        max_extra = int(median_gap * 0.3) if median_gap else None

        bands: list[tuple[int, int]] = []
        edges = [0] + ordered + [height]
        for y0, y1 in zip(edges[:-1], edges[1:]):
            if y1 - y0 < min_height:
                continue
            refined = refine_band(mask, y0, y1, max_extra=max_extra)
            if refined:
                bands.append(refined)
        if bands:
            return bands
    return projected


def split_words(
    mask: np.ndarray,
    y0: int,
    y1: int,
    gap_ratio: float = 0.6,
    min_width_ratio: float = 0.25,
    english_ratio: float = 1.0,
) -> list[tuple[int, int]]:
    """行内垂直投影切词：字符组之间空隙超过 gap_ratio 倍字高就当作词边界。"""
    band = mask[y0:y1]
    if english_ratio < 1.0:
        band = band[:, : max(1, int(band.shape[1] * english_ratio))]
    if not band.any():
        return []

    # 用行内实际墨迹高度定阈值：行带已经切准了，这个高度就是字高（含上伸下伸）
    ink_rows = np.where(band.any(axis=1))[0]
    text_height = max(1, int(ink_rows[-1] - ink_rows[0] + 1))
    gap_threshold = max(3, int(text_height * gap_ratio))
    min_width = max(3, int(text_height * min_width_ratio))

    # 一列上至少要有一定墨迹才算“有字”；先抹掉细线，避免噪点和格线残影把整行连成一片
    col_ink = erode_1d(band.sum(axis=0), 3)
    col_has_ink = col_ink >= max(2, int(text_height * 0.08))
    groups = [(x0, x1) for x0, x1 in find_runs(col_has_ink)]
    if not groups:
        return []

    words: list[list[int]] = [list(groups[0])]
    for x0, x1 in groups[1:]:
        if x0 - words[-1][1] < gap_threshold:
            words[-1][1] = x1
        else:
            words.append([x0, x1])

    return [(x0, x1) for x0, x1 in words if x1 - x0 >= min_width]


def crop_patch(gray: np.ndarray, x0: int, x1: int, y0: int, y1: int, pad: int = 4) -> Image.Image:
    """裁出一个词块并贴合笔迹外接框（与训练数据的裁剪风格保持一致）。"""
    patch = gray[y0:y1, x0:x1]
    ink = patch < 200
    if not ink.any():
        return Image.fromarray(patch)
    rows = np.where(ink.any(axis=1))[0]
    cols = np.where(ink.any(axis=0))[0]
    top = max(0, rows[0] - pad)
    bottom = min(patch.shape[0], rows[-1] + 1 + pad)
    left = max(0, cols[0] - pad)
    right = min(patch.shape[1], cols[-1] + 1 + pad)
    return Image.fromarray(patch[top:bottom, left:right])


def trim_trailing_punctuation(patch: Image.Image, pad: int = 4) -> tuple[Image.Image, int]:
    """裁掉词尾紧邻的小句点/逗号，返回 (清理后的词图, 右侧减少的像素宽度)。

    单词本里每个英文单词后面常写一个句点，当前字符表只有字母和 ' -，
    模型会把句点误认成 s/y/g 等字母。这里只处理同时满足以下条件的
    最右侧孤立小连通域，避免误删正常的字母笔画：
        - 宽 <= 12 像素、高 <= 22 像素
        - 位于词块下半部分
        - 紧贴词块右侧边缘
    """
    array = np.array(patch)
    ink = array < 200
    if not ink.any():
        return patch, 0

    height, width = ink.shape
    right_cols = np.where(ink.any(axis=0))[0]
    if right_cols.size == 0:
        return patch, 0
    rightmost_x = int(right_cols[-1])
    # 从最右侧墨迹出发做 8 邻域连通域搜索，只需要检查最后一个连通域
    seed_y = int(np.where(ink[:, rightmost_x])[0][0])
    stack = [(seed_y, rightmost_x)]
    seen = np.zeros_like(ink, dtype=bool)
    seen[seed_y, rightmost_x] = True
    pixels: list[tuple[int, int]] = []
    min_x = max_x = rightmost_x
    min_y = max_y = seed_y
    while stack:
        y, x = stack.pop()
        pixels.append((y, x))
        min_x, max_x = min(min_x, x), max(max_x, x)
        min_y, max_y = min(min_y, y), max(max_y, y)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dy == 0 and dx == 0:
                    continue
                ny, nx = y + dy, x + dx
                if 0 <= ny < height and 0 <= nx < width and ink[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    stack.append((ny, nx))

    comp_w = max_x - min_x + 1
    comp_h = max_y - min_y + 1
    is_trailing_punct = (
        comp_w <= 12
        and comp_h <= 22
        and min_y > 0.4 * height
        and max_x >= width - 12
    )
    if not is_trailing_punct:
        return patch, 0

    cleaned = array.copy()
    for y, x in pixels:
        cleaned[y, x] = 255
    remaining = cleaned < 200
    if not remaining.any():
        return patch, 0
    rows = np.where(remaining.any(axis=1))[0]
    cols = np.where(remaining.any(axis=0))[0]
    top = max(0, rows[0] - pad)
    bottom = min(cleaned.shape[0], rows[-1] + 1 + pad)
    left = max(0, cols[0] - pad)
    right = min(cleaned.shape[1], cols[-1] + 1 + pad)
    trim_right = max(0, width - right)
    return Image.fromarray(cleaned[top:bottom, left:right]), trim_right


@torch.no_grad()
def recognize_batch(
    patches: list[Image.Image],
    model: WordCTCModel,
    charset: Charset,
    device: torch.device,
    image_height: int = config.IMAGE_HEIGHT,
    image_width: int = config.IMAGE_WIDTH,
    batch_size: int = 64,
) -> tuple[list[str], list[float]]:
    """把词块批量送进模型，返回识别文本和每个结果的置信度。"""
    texts: list[str] = []
    scores: list[float] = []
    for start in range(0, len(patches), batch_size):
        chunk = patches[start : start + batch_size]
        tensors = []
        for patch in chunk:
            # 与训练完全一致的预处理；尺寸来自 checkpoint，词级/行级模型都适用
            array = _resize_pad(patch, train=False, height=image_height, width=image_width)
            tensors.append(torch.from_numpy(array).float().div(255.0).sub(0.5).div(0.5).unsqueeze(0))
        batch = torch.stack(tensors).to(device)
        decoded, confidence = greedy_decode_with_score(model(batch))
        texts.extend(charset.decode(indices) for indices in decoded)
        scores.extend(confidence)
    return texts, scores


def prepare_page(
    image_path: Path,
    deskew: bool = True,
    threshold_bias: int = 0,
    keep_rules: bool = False,
):
    """去噪 → 倾斜校正 → 白场归一化 → 二值化 → 清格线，返回切分需要的几份图。"""
    image = load_page_image(image_path)
    image = denoise(image)

    angle = estimate_skew(image) if deskew else 0.0
    if abs(angle) > 0.01:
        image = image.rotate(angle, resample=Image.BILINEAR, fillcolor=255)

    gray = np.array(image)
    normalized = normalize_illumination(gray)
    mask = binarize(normalized, bias=threshold_bias)
    gray_ink = normalized.astype(np.uint8)  # 供裁剪用：对比度已统一，更接近训练数据

    rules, span = ([], 0) if keep_rules else detect_rules(mask)
    if keep_rules:
        mask_clean, ink_clean = mask, gray_ink
    else:
        mask_clean, ink_clean = clear_rule_pixels(mask, gray_ink, rules, span)
    return mask_clean, ink_clean, Image.fromarray(gray), rules, angle


def _select_first_block(
    blocks: list[tuple[int, int]],
    page_width: int,
    band_height: int,
    first_block_only: bool,
) -> list[tuple[int, int]]:
    """单词本模式只取每行第一个正文词块，跳过行首细高的装饰标记（星号、竖线等）。"""
    if not first_block_only:
        return blocks
    left = [block for block in blocks if block[0] < page_width * 0.5]
    if not left:
        return []
    for x0, x1 in left:
        # 正常英文单词宽高比通常 >= 0.5；装饰符号往往又细又高
        if (x1 - x0) / max(1, band_height) >= 0.45:
            return [(x0, x1)]
    return [left[0]]


def segment_words(
    mask_clean: np.ndarray,
    ink_clean: np.ndarray,
    rules: list[int],
    gap_ratio: float = 0.6,
    english_ratio: float = 1.0,
    line_ratio: float = 1.0,
    first_block_only: bool = False,
    trim_punctuation: bool = True,
) -> tuple[list[dict], list[Image.Image]]:
    """按给定参数把整页切成词块，返回框列表与裁剪图列表（不做识别）。"""
    boxes: list[dict] = []
    patches: list[Image.Image] = []
    # 切行只看页面左侧英文列：右侧中文释义常常上下串到行间，
    # 按全宽做水平投影会把相邻行粘成一条
    line_mask = mask_clean
    if line_ratio < 1.0:
        line_mask = mask_clean[:, : max(1, int(mask_clean.shape[1] * line_ratio))]
    for line_index, (y0, y1) in enumerate(line_bands(line_mask, rules)):
        blocks = split_words(
            mask_clean, y0, y1, gap_ratio=gap_ratio, english_ratio=english_ratio
        )
        blocks = _select_first_block(
            blocks, mask_clean.shape[1], y1 - y0, first_block_only
        )
        for x0, x1 in blocks:
            patch = crop_patch(ink_clean, x0, x1, y0, y1)
            box_x1 = x1
            if trim_punctuation:
                # 裁掉词尾句点/逗号，避免模型把标点误识别成 s/y/g 等字母
                patch, trimmed = trim_trailing_punctuation(patch)
                box_x1 = max(x0 + 1, x1 - trimmed)
            boxes.append({"line": line_index, "box": [int(x0), int(y0), int(box_x1), int(y1)]})
            patches.append(patch)
    return filter_boxes(boxes, patches)


def filter_boxes(
    boxes: list[dict], patches: list[Image.Image]
) -> tuple[list[dict], list[Image.Image]]:
    """去掉明显不像正文词的框：比普通行高很多且很窄的装饰块、极扁/极窄的噪声块。"""
    if len(boxes) < 3:
        return boxes, patches
    heights = [max(1, item["box"][3] - item["box"][1]) for item in boxes]
    median_height = float(np.median(heights))
    kept_boxes: list[dict] = []
    kept_patches: list[Image.Image] = []
    for item, patch in zip(boxes, patches):
        x0, y0, x1, y1 = item["box"]
        width = max(1, x1 - x0)
        height = max(1, y1 - y0)
        aspect = width / height
        if height > median_height * 1.35 and aspect < 0.8:
            continue
        if width <= 2:
            continue
        kept_boxes.append(item)
        kept_patches.append(patch)
    return kept_boxes, kept_patches


def candidate_score(
    boxes: list[dict], texts: list[str], scores: list[float]
) -> float:
    """自动调参时的候选打分：高置信度、几何合理、字数与框宽高比匹配的词得分更高。"""
    if not boxes:
        return float("-inf")
    heights = [max(1, item["box"][3] - item["box"][1]) for item in boxes]
    median_height = float(np.median(heights))
    total = 0.0
    for item, text, confidence in zip(boxes, texts, scores):
        x0, y0, x1, y1 = item["box"]
        width = max(1, x1 - x0)
        height = max(1, y1 - y0)
        aspect = width / height
        quality = max(0.0, float(confidence) - 0.45) / 0.55
        if height > median_height * 1.5:
            quality *= 0.4
        if aspect < 0.35 or aspect > 25.0:
            quality *= 0.5
        if not text:
            quality *= 0.2
        else:
            chars_per_aspect = len(text) / max(aspect, 0.1)
            if chars_per_aspect > 6.5 or chars_per_aspect < 0.4:
                quality *= 0.5
        total += quality
    return total


def auto_candidate_configs(
    first_block_only: bool,
    gap_ratio: float,
    english_ratio: float,
    line_ratio: float | None,
) -> list[dict]:
    """自动调参的候选参数组合：只搜切分参数，不重复做倾斜校正和二值化。"""
    if first_block_only:
        ratios = [0.20, 0.24, 0.28, 0.34, 0.42]
        if line_ratio is not None:
            ratios = [line_ratio]
        return [
            {"line_ratio": ratio, "gap_ratio": gap_ratio, "english_ratio": english_ratio}
            for ratio in ratios
        ]

    line_ratios = [1.0, 0.55, 0.40]
    if line_ratio is not None:
        line_ratios = [line_ratio]
    elif english_ratio < 1.0:
        line_ratios = [english_ratio, 1.0, 0.55, 0.40]
    configs: list[dict] = []
    seen: set[tuple[float, float, float]] = set()
    for ratio in line_ratios:
        gaps = [0.45, 0.6, 0.8] if ratio == 1.0 else [gap_ratio]
        for gap in gaps:
            key = (round(ratio, 3), round(gap, 3), round(english_ratio, 3))
            if key in seen:
                continue
            seen.add(key)
            configs.append(
                {"line_ratio": ratio, "gap_ratio": gap, "english_ratio": english_ratio}
            )
    return configs


def classify_layout(boxes: list[dict], first_block_only: bool = False) -> str:
    """按每行平均词数粗分版面：单词表 / 短语或句子。"""
    if not boxes:
        return "empty"
    if first_block_only:
        return "wordlist"
    line_counts: dict[int, int] = {}
    for item in boxes:
        line_counts[item["line"]] = line_counts.get(item["line"], 0) + 1
    average = len(boxes) / max(1, len(line_counts))
    return "sentence" if average >= 2.2 else "wordlist"


def _fill_boxes(
    boxes: list[dict],
    texts: list[str],
    scores: list[float],
    lexicon: Lexicon | None,
    max_distance: int,
    topk: int,
) -> None:
    for box, text, score in zip(boxes, texts, scores):
        box["text_raw"] = text
        box["confidence"] = round(float(score), 4)
        if lexicon is not None and text:
            corrected, candidates = lexicon.correct(text, max_distance=max_distance, topk=topk)
            box["text"] = corrected
            box["corrected"] = corrected != text
            box["candidates"] = [{"word": word, "distance": dist} for dist, word in candidates]
        else:
            box["text"] = text
            box["corrected"] = False
            box["candidates"] = []


def page_to_words(
    image_path: Path,
    model: WordCTCModel,
    charset: Charset,
    device: torch.device,
    image_height: int = config.IMAGE_HEIGHT,
    image_width: int = config.IMAGE_WIDTH,
    gap_ratio: float = 0.6,
    english_ratio: float = 1.0,
    line_ratio: float | None = None,
    threshold_bias: int = 0,
    deskew: bool = True,
    keep_rules: bool = False,
    first_block_only: bool = False,
    lexicon: Lexicon | None = None,
    max_distance: int = 2,
    topk: int = 3,
    with_patches: bool = False,
    trim_punctuation: bool = True,
    auto_tune: bool = True,
    debug: dict | None = None,
):
    """整页处理主函数：返回每个词的 {行号, 文本, 坐标} 和处理后的灰度图。"""
    mask_clean, ink_clean, gray_image, rules, angle = prepare_page(
        image_path, deskew=deskew, threshold_bias=threshold_bias, keep_rules=keep_rules
    )
    default_line_ratio = (
        line_ratio if line_ratio is not None else (0.24 if first_block_only else english_ratio)
    )

    if auto_tune:
        best = None
        for config in auto_candidate_configs(
            first_block_only, gap_ratio, english_ratio, line_ratio
        ):
            boxes, patches = segment_words(
                mask_clean, ink_clean, rules,
                gap_ratio=config["gap_ratio"],
                english_ratio=config["english_ratio"],
                line_ratio=config["line_ratio"],
                first_block_only=first_block_only,
                trim_punctuation=trim_punctuation,
            )
            if not boxes:
                if debug is not None:
                    debug.setdefault("candidates", []).append({**config, "boxes": 0, "score": None})
                continue
            texts, scores = recognize_batch(
                patches, model, charset, device,
                image_height=image_height, image_width=image_width,
            )
            score = candidate_score(boxes, texts, scores)
            if debug is not None:
                debug.setdefault("candidates", []).append(
                    {**config, "boxes": len(boxes), "score": round(score, 3)}
                )
            if best is None or score > best[0]:
                best = (score, config, boxes, patches, texts, scores)
        if best is None:
            boxes, patches = [], []
            chosen = {
                "line_ratio": default_line_ratio,
                "gap_ratio": gap_ratio,
                "english_ratio": english_ratio,
            }
            texts, scores = [], []
        else:
            _, chosen, boxes, patches, texts, scores = best
    else:
        chosen = {
            "line_ratio": default_line_ratio,
            "gap_ratio": gap_ratio,
            "english_ratio": english_ratio,
        }
        boxes, patches = segment_words(
            mask_clean, ink_clean, rules,
            gap_ratio=gap_ratio,
            english_ratio=english_ratio,
            line_ratio=default_line_ratio,
            first_block_only=first_block_only,
            trim_punctuation=trim_punctuation,
        )
        if not boxes:
            texts, scores = [], []
        else:
            texts, scores = recognize_batch(
                patches, model, charset, device,
                image_height=image_height, image_width=image_width,
            )

    _fill_boxes(boxes, texts, scores, lexicon, max_distance, topk)
    if debug is not None:
        debug["config"] = chosen
        debug["angle"] = round(float(angle), 2)
        debug["rules"] = len(rules)
        debug["layout"] = classify_layout(boxes, first_block_only)
    if with_patches:
        # 把每个词块的裁剪图一并交出去，供“切成 IAM 格式数据集”这类用途
        return boxes, gray_image, patches
    return boxes, gray_image


def render_visual(boxes: list[dict], gray_image: Image.Image) -> Image.Image:
    """把识别结果的框画在页面上，方便肉眼检查切分对不对。"""
    canvas = gray_image.convert("RGB")
    draw = ImageDraw.Draw(canvas)
    for item in boxes:
        x0, y0, x1, y1 = item["box"]
        draw.rectangle([x0, y0, x1, y1], outline=(0, 160, 80), width=2)
    return canvas


def load_model(
    checkpoint_path: Path, device: torch.device
) -> tuple[WordCTCModel, Charset, int, int]:
    checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
    charset = Charset(checkpoint["charset"])
    image_height = int(checkpoint.get("image_height", config.IMAGE_HEIGHT))
    image_width = int(checkpoint.get("image_width", config.IMAGE_WIDTH))
    model = WordCTCModel(num_classes=len(charset))
    model.load_state_dict(checkpoint["model_state"])
    return model.to(device).eval(), charset, image_height, image_width


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="整页手写单词识别")
    parser.add_argument("--image", required=True, help="整页图片路径")
    default_checkpoint = config.CHECKPOINT_DIR / "iam_full" / "tuned_synth" / "best.pt"
    if not default_checkpoint.exists():
        default_checkpoint = config.CHECKPOINT_DIR / "best.pt"
    parser.add_argument("--checkpoint", default=str(default_checkpoint))
    parser.add_argument("--gap-ratio", type=float, default=0.6, help="词间空隙超过行高的多少倍算词边界")
    parser.add_argument(
        "--english-ratio", type=float, default=1.0,
        help="每行只取左侧这一比例参与识别，用来避开右侧的中文释义（如 0.45）",
    )
    parser.add_argument(
        "--line-ratio", type=float, default=None,
        help="切行时只取左侧这一比例做水平投影，避免右侧中文释义把相邻行粘在一起（默认单词本模式取 0.24）",
    )
    parser.add_argument(
        "--auto", dest="auto", action="store_true", default=True,
        help="自动尝试多组切分参数并选最好的一组（默认开启）",
    )
    parser.add_argument(
        "--no-auto", dest="auto", action="store_false",
        help="关闭自动切分调参，完全按手动参数切分",
    )
    parser.add_argument("--threshold-bias", type=int, default=0, help="在 Otsu 阈值上再收紧多少，越大笔迹越少")
    parser.add_argument("--no-deskew", action="store_true", help="关闭自动倾斜校正")
    parser.add_argument("--keep-rules", action="store_true", help="保留横线本格线（默认自动清除）")
    parser.add_argument(
        "--first-block", action="store_true",
        help="每行只识别第一块，适合“行首英文单词 + 后面中文释义”的单词本",
    )
    parser.add_argument(
        "--keep-punctuation", action="store_true",
        help="保留词尾的句点/逗号（默认会自动裁掉，避免被误识别成字母）",
    )
    parser.add_argument("--visualize", default="", help="把切分框画到图上并保存到此路径")
    parser.add_argument("--json", default="", help="把每行文本、候选与坐标写入 JSON")
    parser.add_argument("--lexicon", default="", help="词表文件（txt 每行一个词，或 json 列表），用来纠错与给候选")
    parser.add_argument("--max-distance", type=int, default=2, help="词表纠错允许的最大编辑距离")
    parser.add_argument("--topk", type=int, default=3, help="每个词给出几个候选")
    parser.add_argument("--raw", action="store_true", help="同时打印纠错前后的对比")
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    args = parser.parse_args(argv)

    device = torch.device(args.device)
    model, charset, image_height, image_width = load_model(Path(args.checkpoint), device)

    lexicon = None
    if args.lexicon:
        lexicon = Lexicon(load_lexicon(Path(args.lexicon)))
        print(f"词表已加载: {len(lexicon)} 个词")

    debug: dict = {}
    boxes, gray_image = page_to_words(
        Path(args.image), model, charset, device,
        image_height=image_height, image_width=image_width,
        gap_ratio=args.gap_ratio, english_ratio=args.english_ratio,
        line_ratio=args.line_ratio,
        threshold_bias=args.threshold_bias, deskew=not args.no_deskew,
        keep_rules=args.keep_rules, first_block_only=args.first_block,
        lexicon=lexicon, max_distance=args.max_distance, topk=args.topk,
        trim_punctuation=not args.keep_punctuation,
        auto_tune=args.auto, debug=debug,
    )
    if args.auto:
        chosen_config = debug["config"]
        print(
            f"自动切分: line_ratio={chosen_config['line_ratio']:.2f}, "
            f"gap_ratio={chosen_config['gap_ratio']:.2f}, "
            f"english_ratio={chosen_config['english_ratio']:.2f}, "
            f"版面={debug.get('layout', 'unknown')}"
        )

    lines: dict[int, list[dict]] = {}
    for item in boxes:
        lines.setdefault(item["line"], []).append(item)
    for index in sorted(lines):
        items = lines[index]
        if args.raw:
            parts = []
            for item in items:
                if not item["corrected"]:
                    parts.append(item["text_raw"])
                    continue
                candidates = "/".join(f"{c['word']}:{c['distance']}" for c in item["candidates"])
                parts.append(f"{item['text_raw']}→{item['text']}[{candidates}]")
            print(" ".join(parts))
        else:
            print(" ".join(item["text"] for item in items if item["text"]))

    if args.visualize:
        render_visual(boxes, gray_image).save(args.visualize)
        print(f"切分可视化已保存: {args.visualize}")
    if args.json:
        Path(args.json).write_text(json.dumps(boxes, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"坐标已保存: {args.json}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

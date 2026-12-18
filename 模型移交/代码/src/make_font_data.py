"""用系统字体渲染单词，合成“手写体为主 + 真实拍照干扰”的训练数据。

为什么需要：IAM 是 1990 年代的英美斜体连笔手写，而实际要识别的是
学生单词本和课本那种工整字迹——模型没见过这类输入，实测只能认对 27~43%。
用系统字体渲染 + 真实拍照退化，可以零标注地造出大量贴近真实场景的样本。

当前版本重点：
    1. 字体以手写感强的字体为主（默认约 92% 手写体，仅 8% 印刷体）
    2. 干扰因素覆盖：透视、倾斜、斜切缩放、基线波动、笔画粗细变化、
       纸纹、光照渐变、暗角、笔记本横线、墨渍/污点、模糊、传感器噪声、
       JPEG 压缩痕迹和轻微遮挡

用法（在 word_recognize 目录下）：
    # 合成 3 万张，并生成与 IAM 混合的训练清单
    python -m src.make_font_data --words data/lexicon.txt --count 30000

    # 只用系统里手写感强的字体
    python -m src.make_font_data --handwriting-only

    # 调整印刷体占比（默认 0.08 表示 8%）
    python -m src.make_font_data --print-ratio 0.05

产物：
    data/font/train/*.png + train.txt
    data/font/val/*.png   + val.txt
    data/mixed/train.txt / val.txt / charset.json   （IAM + 合成，供微调直接用）
"""

from __future__ import annotations

import argparse
import io
import random
import shutil
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from . import config

# 手写感强的字体：Windows 自带的手写体、脚本体和手写风格艺术字
HANDWRITING_FONTS = [
    "segoepr.ttf",     # Segoe Print
    "segoeprb.ttf",    # Segoe Print Bold
    "segoesc.ttf",     # Segoe Script
    "segoescb.ttf",    # Segoe Script Bold
    "Inkfree.ttf",     # Ink Free
    "comic.ttf",       # Comic Sans
    "comicbd.ttf",     # Comic Sans Bold
    "comici.ttf",      # Comic Sans Italic
    "comicz.ttf",      # Comic Sans Bold Italic
    "Gabriola.ttf",    # 花体
    "BRADHITC.TTF",    # Bradley Hand ITC
    "BRUSHSCI.TTF",    # Brush Script MT Italic
    "FREESCPT.TTF",    # FreeStyle Script
    "FRSCRIPT.TTF",    # French Script MT
    "LHANDW.TTF",      # Lucida Handwriting
    "MISTRAL.TTF",     # Mistral
    "PRISTINA.TTF",    # Pristina
    "SCRIPTBL.TTF",    # Script MT Bold
    "VINERITC.TTF",    # Viner Hand ITC
    "KUNSTLER.TTF",    # Kunstler Script
    "PAPYRUS.TTF",     # Papyrus
    "FORTE.TTF",       # Forte
    "mvboli.ttf",      # MV Boli
]

# 印刷体只保留最典型的 2 种，并且默认只占约 8%
PRINT_FONTS = [
    "arial.ttf",
    "times.ttf",
]


def find_fonts(font_dir: Path, names: list[str]) -> list[Path]:
    """按名称挑出系统里实际存在的字体文件。"""
    found = []
    for name in names:
        path = font_dir / name
        if path.exists():
            found.append(path)
        else:
            print(f"跳过不存在的字体: {name}")
    return found


def render_word(word: str, font_path: Path, rng: random.Random) -> Image.Image:
    """把单词渲染成灰度图。

    墨迹与纸张都刻意不取极端值：真实拍照里笔墨是灰的、纸是暖白的。
    实测真实照片的墨迹深度约 101（背景到笔画的灰度差），对比度 48，
    而纯黑字 + 纯白底做出来是 166 和 70——差得太远，模型会学到错的成像特征。
    """
    size = rng.choice([38, 44, 50, 56, 62, 68])
    font = ImageFont.truetype(str(font_path), size)
    left, top, right, bottom = font.getbbox(word)
    width = max(1, right - left)
    height = max(1, bottom - top)
    # 留出更大的白边，给后面较强的旋转/透视变形留空间，避免裁切笔画
    pad = 10
    paper = rng.randint(235, 252)
    ink = rng.randint(90, 150)
    canvas = Image.new("L", (width + pad * 2, height + pad * 2), paper)
    draw = ImageDraw.Draw(canvas)
    draw.text((pad - left, pad - top), word, font=font, fill=ink)
    return canvas


def _perspective_coeffs(source: list[tuple[float, float]], target: list[tuple[float, float]]) -> np.ndarray:
    """求透视变换系数：把输出坐标映射回输入坐标（PIL transform 是反向采样）。"""
    rows: list[list[float]] = []
    values: list[float] = []
    for (xs, ys), (xt, yt) in zip(source, target):
        rows.append([xt, yt, 1, 0, 0, 0, -xs * xt, -xs * yt])
        rows.append([0, 0, 0, xt, yt, 1, -ys * xt, -ys * yt])
        values.extend([xs, ys])
    return np.linalg.solve(np.array(rows, dtype=np.float64), np.array(values, dtype=np.float64))


def _apply_perspective(image: Image.Image, rng: random.Random, strength: float, paper: int) -> Image.Image:
    """梯形透视：模拟手机俯拍（近距离拍摄时页面四角会被拉歪）。"""
    width, height = image.size
    shift = strength * rng.uniform(0.03, 0.09)
    source = [(0, 0), (width, 0), (width, height), (0, height)]
    target = [
        (rng.uniform(0, shift * width), rng.uniform(0, shift * height)),
        (width - rng.uniform(0, shift * width), rng.uniform(0, shift * height)),
        (width - rng.uniform(0, shift * width), height - rng.uniform(0, shift * height)),
        (rng.uniform(0, shift * width), height - rng.uniform(0, shift * height)),
    ]
    coeffs = _perspective_coeffs(target, source)
    return image.transform(
        (width, height), Image.PERSPECTIVE, tuple(coeffs), Image.BILINEAR, fillcolor=paper
    )


def _apply_waviness(image: Image.Image, rng: random.Random, strength: float, paper: int) -> Image.Image:
    """让每一行像素左右轻微摆动，模拟手写基线不齐和纸面轻微弯曲。"""
    array = np.array(image)
    height, width = array.shape
    amplitude = min(6.0 * strength, max(0.5, rng.uniform(0.02, 0.065) * height * strength))
    cycles = rng.uniform(0.5, 2.0)
    phase = rng.uniform(0, 2 * np.pi)
    shifts = np.rint(
        amplitude * np.sin(np.linspace(0, cycles * 2 * np.pi, height) + phase)
    ).astype(int)
    output = np.full_like(array, paper)
    for y, dx in enumerate(shifts):
        if abs(dx) >= width:
            continue
        if dx >= 0:
            output[y, dx:] = array[y, : width - dx]
        else:
            output[y, : width + dx] = array[y, -dx:]
    return Image.fromarray(output)


def _tighten(image: Image.Image, pad: int = 8) -> Image.Image:
    """把几何变换后多出来的纸边裁掉，贴合墨迹并保留一小圈边距，避免变形裁掉字母。"""
    array = np.array(image)
    ink = array < 200
    if not ink.any():
        return image
    rows = np.where(ink.any(axis=1))[0]
    cols = np.where(ink.any(axis=0))[0]
    top = max(0, int(rows[0]) - pad)
    bottom = min(array.shape[0], int(rows[-1]) + 1 + pad)
    left = max(0, int(cols[0]) - pad)
    right = min(array.shape[1], int(cols[-1]) + 1 + pad)
    return Image.fromarray(array[top:bottom, left:right])


def _apply_lighting(image: Image.Image, rng: random.Random, strength: float) -> Image.Image:
    """叠加纸纹、强光照渐变、暗角和局部阴影，压掉“纯白背景”这个不真实的特征。"""
    array = np.array(image, dtype=np.float32)
    height, width = array.shape

    # 低频纸纹：幅度比之前更大，模拟纸张纤维不均匀
    texture_seed = rng.randrange(1 << 30)
    texture_rng = np.random.default_rng(texture_seed)
    small = (texture_rng.random((8, 8)) * 255).astype(np.uint8)
    texture = np.array(
        Image.fromarray(small).resize((width, height), Image.BILINEAR), dtype=np.float32
    )
    texture = (texture - texture.mean()) / (texture.std() + 1e-6) * rng.uniform(2.0, 4.0) * strength

    # 光照渐变：随机方向的线性坡，幅度比之前更大
    axis = 0 if rng.random() < 0.5 else 1
    length = height if axis == 0 else width
    ramp = np.linspace(-1.0, 1.0, length, dtype=np.float32) * rng.uniform(8.0, 16.0) * strength
    gradient = ramp[:, None] if axis == 0 else ramp[None, :]

    # 暗角 / 手机阴影：以随机一角或边缘为中心，离得越远越亮（或反之）
    vignette = np.zeros_like(array)
    if rng.random() < 0.55:
        yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
        cy = rng.choice([0.0, height - 1.0, rng.uniform(0, height)])
        cx = rng.choice([0.0, width - 1.0, rng.uniform(0, width)])
        dist = np.sqrt(((yy - cy) / max(1.0, height)) ** 2 + ((xx - cx) / max(1.0, width)) ** 2)
        dist = dist / (dist.max() + 1e-6)
        vignette = -dist * rng.uniform(6.0, 18.0) * strength

    # 局部阴影带：模拟手指遮挡或光线被书本挡住
    shadow = np.zeros_like(array)
    if rng.random() < 0.3:
        axis2 = 0 if rng.random() < 0.5 else 1
        length2 = height if axis2 == 0 else width
        center = rng.uniform(0, length2)
        sigma = max(1.0, rng.uniform(0.08, 0.22) * length2)
        coords = np.arange(length2, dtype=np.float32)
        band = np.exp(-0.5 * ((coords - center) / sigma) ** 2) * rng.uniform(5.0, 14.0) * strength
        shadow = -band[:, None] if axis2 == 0 else -band[None, :]

    return Image.fromarray(np.clip(array + texture + gradient + vignette + shadow, 0, 255).astype(np.uint8))


def _apply_paper_rule(image: Image.Image, rng: random.Random, strength: float, paper: int) -> Image.Image:
    """随机画一条笔记本横线（打印线在墨迹后面，只压暗背景，不改深色笔画）。"""
    if rng.random() >= 0.38:
        return image
    array = np.array(image).copy()
    height, width = array.shape
    y_start = rng.uniform(0.42, 0.9) * height
    slope = rng.uniform(-0.06, 0.06) * height * strength
    thickness = rng.randint(1, 2)
    line_gray = max(150, paper - rng.randint(25, 65))
    xs = np.arange(width)
    ys = np.rint(y_start + slope * (xs / max(1, width) - 0.5)).astype(int)
    for dy in range(thickness):
        yy = np.clip(ys + dy, 0, height - 1)
        array[yy, xs] = np.minimum(array[yy, xs], line_gray)
    return Image.fromarray(array)


def _apply_smudges(image: Image.Image, rng: random.Random, strength: float, paper: int) -> Image.Image:
    """随机墨点/污渍、橡皮擦亮斑，模拟真实纸面的脏污与反光。"""
    array = np.array(image, dtype=np.float32).copy()
    height, width = array.shape

    # 随机墨点 / 污渍：1~4 个柔和暗斑
    if rng.random() < 0.5:
        for _ in range(rng.randint(1, 4)):
            cx = rng.uniform(0, width)
            cy = rng.uniform(0, height)
            radius = max(1.0, rng.uniform(0.8, max(1.8, height * 0.035)))
            x0 = max(0, int(cx - radius - 2))
            x1 = min(width, int(cx + radius + 3))
            y0 = max(0, int(cy - radius - 2))
            y1 = min(height, int(cy + radius + 3))
            if x1 <= x0 or y1 <= y0:
                continue
            yy, xx = np.mgrid[y0:y1, x0:x1]
            dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
            spot = np.clip(1.0 - dist / (radius + 1e-6), 0.0, 1.0)
            array[y0:y1, x0:x1] -= spot * rng.uniform(20, 65) * strength

    # 反光 / 过曝亮斑：小矩形提亮
    if rng.random() < 0.2:
        patch_w = max(2, int(width * rng.uniform(0.03, 0.10)))
        patch_h = max(2, int(height * rng.uniform(0.05, 0.16)))
        x0 = rng.randint(0, max(0, width - patch_w))
        y0 = rng.randint(0, max(0, height - patch_h))
        array[y0 : y0 + patch_h, x0 : x0 + patch_w] += rng.uniform(12, 38) * strength

    return Image.fromarray(np.clip(array, 0, 255).astype(np.uint8))


def _apply_noise(image: Image.Image, rng: random.Random, strength: float) -> Image.Image:
    """传感器噪声 + 少量椒盐噪点：真实拍照不会像合成图那么干净。"""
    array = np.array(image, dtype=np.float32)
    noise_rng = np.random.default_rng(rng.randrange(1 << 30))
    sigma = rng.uniform(2.0, 6.0) * strength
    array = array + noise_rng.normal(0.0, sigma, array.shape)
    if rng.random() < 0.45:
        probability = rng.uniform(0.0004, 0.0025) * strength
        salt_pepper = noise_rng.random(array.shape)
        dark = salt_pepper < probability / 2
        bright = (salt_pepper >= probability / 2) & (salt_pepper < probability)
        array[dark] = noise_rng.uniform(20, 110, dark.sum())
        array[bright] = noise_rng.uniform(210, 255, bright.sum())
    return Image.fromarray(np.clip(array, 0, 255).astype(np.uint8))


def _apply_jpeg_roundtrip(image: Image.Image, rng: random.Random) -> Image.Image:
    """模拟微信/手机传图后的 JPEG 压缩块状伪影。"""
    if rng.random() >= 0.4:
        return image
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=rng.randint(30, 80))
    buffer.seek(0)
    with Image.open(buffer) as reloaded:
        return reloaded.convert("L")


def deform(image: Image.Image, rng: random.Random, strength: float = 1.0) -> Image.Image:
    """按真实拍照的成像链路叠加多种强干扰：几何 → 笔画 → 光照 → 污渍 → 模糊 → 噪声 → 压缩。

    strength 控制整体幅度，默认 1.0 已经比旧版更强。
    """
    paper = int(np.median(np.array(image)))

    # 1) 几何：透视、基线波动、旋转、斜切 + 横向/纵向缩放
    if rng.random() < 0.7:
        image = _apply_perspective(image, rng, strength, paper)

    if rng.random() < 0.55:
        image = _apply_waviness(image, rng, strength, paper)

    if rng.random() < 0.75:
        # expand=True 保证长单词旋转后不会被裁掉字母，后面再统一裁回紧凑边距
        image = image.rotate(
            rng.uniform(-6.0, 6.0) * strength, resample=Image.BILINEAR,
            fillcolor=paper, expand=True,
        )

    if rng.random() < 0.65:
        width, height = image.size
        # 只缩小不放大，避免字母被裁掉；sx/sy 不同比例制造横向拉伸/压缩
        sx = rng.uniform(1.0, 1.12)
        sy = rng.uniform(1.0, 1.08)
        shear = rng.uniform(-0.16, 0.16) * strength
        # 斜切会把内容往左右推，需要先把画布加宽左右各 margin，避免裁掉首尾字母
        margin = int(abs(shear) * height) + 4
        new_width = width + 2 * margin
        cx_old, cy = width / 2.0, height / 2.0
        cx_new = new_width / 2.0
        a, b = 1.0 / sx, -shear
        d, e = 0.0, 1.0 / sy
        c = cx_old - cx_new / sx + shear * cy
        f = cy - e * cy
        image = image.transform(
            (new_width, height), Image.AFFINE, (a, b, c, d, e, f),
            resample=Image.BILINEAR, fillcolor=paper,
        )

    # 裁掉几何变换留下的多余空白，保留和训练词图接近的小边距
    image = _tighten(image, pad=8)

    # 2) 笔画粗细变化
    roll = rng.random()
    if roll < 0.24:
        image = image.filter(ImageFilter.MaxFilter(3))  # 墨迹扩散 / 笔画变粗
    elif roll < 0.48:
        image = image.filter(ImageFilter.MinFilter(3))  # 笔压轻 / 笔画变细

    # 3) 光照、纸纹、横线和整体对比度/亮度
    image = _apply_lighting(image, rng, strength)
    image = _apply_paper_rule(image, rng, strength, paper)

    array = np.array(image, dtype=np.float32)
    mean = array.mean()
    array = (array - mean) * rng.uniform(0.78, 1.28) + mean + rng.uniform(-10, 10) * strength
    image = Image.fromarray(np.clip(array, 0, 255).astype(np.uint8))

    # 4) 墨点、污渍、反光
    image = _apply_smudges(image, rng, strength, paper)

    # 5) 失焦 / 手抖模糊
    if rng.random() < 0.65:
        image = image.filter(ImageFilter.GaussianBlur(rng.uniform(0.3, 1.6) * strength))

    # 6) 传感器噪声、椒盐噪声
    image = _apply_noise(image, rng, strength)

    # 7) JPEG 压缩伪影
    return _apply_jpeg_roundtrip(image, rng)


def write_mixed(mixed_dir: Path, splits_dir: Path, font_dir: Path, splits: tuple[str, ...]) -> None:
    """把 IAM 与合成数据的清单合并成一份，路径全部转成绝对路径。

    这样训练时只需一个 --data-dir，不用复制图片（IAM 那 5.6 万张不动）。
    """
    mixed_dir.mkdir(parents=True, exist_ok=True)
    for split in splits:
        rows: list[str] = []
        for root in (splits_dir, font_dir):
            manifest = root / f"{split}.txt"
            if not manifest.exists():
                continue
            for line in manifest.read_text(encoding="utf-8").splitlines():
                if "\t" not in line:
                    continue
                relative, text = line.split("\t", 1)
                rows.append(f"{(root / relative).resolve()}\t{text}")
        (mixed_dir / f"{split}.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
        print(f"混合清单 {split}: {len(rows)} 条 -> {mixed_dir / f'{split}.txt'}")

    # 字符表必须与现有 checkpoint 完全一致，否则权重会对不上号
    charset_source = splits_dir / "charset.json"
    if charset_source.exists():
        shutil.copy(charset_source, mixed_dir / "charset.json")
        print(f"字符表沿用 {charset_source}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="用系统字体合成手写感为主、带真实拍照干扰的训练数据")
    parser.add_argument("--words", default=str(config.DATA_DIR / "lexicon.txt"), help="词表，每行一个词")
    parser.add_argument("--out", default=str(config.DATA_DIR / "font"))
    parser.add_argument("--count", type=int, default=30000, help="总共合成多少张（含验证集）")
    parser.add_argument("--val-ratio", type=float, default=0.06)
    parser.add_argument("--font-dir", default=r"C:\Windows\Fonts")
    parser.add_argument("--handwriting-only", action="store_true", help="只用看起来像手写的字体")
    parser.add_argument(
        "--print-ratio", type=float, default=0.08,
        help="印刷体所占比例，默认 0.08（8%% 印刷体，92%% 手写体），设为 0 即纯手写体",
    )
    parser.add_argument("--strength", type=float, default=1.0, help="干扰强度，越大越夸张")
    parser.add_argument("--merge-splits", default=str(config.SPLITS_DIR), help="与哪份 IAM 清单合并")
    parser.add_argument("--mixed-dir", default=str(config.DATA_DIR / "mixed"))
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)

    words = [
        line.strip().lower()
        for line in Path(args.words).read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    if not words:
        print("词表为空，请检查 --words")
        return 1

    hand_fonts = find_fonts(Path(args.font_dir), HANDWRITING_FONTS)
    print_fonts = [] if args.handwriting_only else find_fonts(Path(args.font_dir), PRINT_FONTS)
    if not hand_fonts and not print_fonts:
        print("没有找到任何可用字体，请用 --font-dir 指定字体目录")
        return 1
    if not hand_fonts:
        # 极端情况下系统没有手写字体时，退回印刷体，避免直接报错
        hand_fonts, print_fonts = print_fonts, []
    print_ratio = 0.0 if not print_fonts else max(0.0, min(1.0, args.print_ratio))
    print(f"词表 {len(words)} 个词")
    print(f"手写字体 {len(hand_fonts)} 种: {', '.join(p.stem for p in hand_fonts)}")
    print(
        f"印刷体 {len(print_fonts)} 种: {', '.join(p.stem for p in print_fonts)}"
        f"（占比 {print_ratio:.0%}）"
    )

    out_dir = Path(args.out)
    rng = random.Random(args.seed)
    val_count = max(1, int(args.count * args.val_ratio))

    split_counts = {"train": 0, "val": 0}
    manifests: dict[str, list[str]] = {"train": [], "val": []}

    for index in range(args.count):
        split = "val" if index < val_count else "train"
        word = rng.choice(words)
        if print_fonts and rng.random() < print_ratio:
            font_path = rng.choice(print_fonts)
        else:
            font_path = rng.choice(hand_fonts)
        image = deform(render_word(word, font_path, rng), rng, args.strength)

        target = out_dir / split / f"{index:06d}.png"
        target.parent.mkdir(parents=True, exist_ok=True)
        image.save(target)
        manifests[split].append(f"{split}/{index:06d}.png\t{word}")
        split_counts[split] += 1

        if (index + 1) % 5000 == 0:
            print(f"  已合成 {index + 1}/{args.count}")

    for split, rows in manifests.items():
        (out_dir / f"{split}.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
    print(f"合成完成: train {split_counts['train']} 张 / val {split_counts['val']} 张 -> {out_dir}")

    if args.merge_splits:
        write_mixed(Path(args.mixed_dir), Path(args.merge_splits), out_dir, ("train", "val"))
        print(
            "\n下一步（从完整 IAM 权重微调，学习率要低、轮数不用多）:\n"
            "  python -m src.train_iam_full_tuned"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

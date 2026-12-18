"""导出 ONNX（可选 int8 量化），供小程序端局部推理或云端推理使用。"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import torch

from . import config
from .charset import Charset
from .model import WordCTCModel


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="导出 ONNX 模型")
    parser.add_argument("--checkpoint", default=str(config.CHECKPOINT_DIR / "best.pt"))
    parser.add_argument("--output", default=str(config.EXPORT_DIR / "words.onnx"))
    parser.add_argument("--quantize", action="store_true", help="导出后做动态 int8 量化")
    args = parser.parse_args(argv)

    checkpoint = torch.load(args.checkpoint, map_location="cpu", weights_only=True)
    charset = Charset(checkpoint["charset"])
    image_height = int(checkpoint.get("image_height", config.IMAGE_HEIGHT))
    image_width = int(checkpoint.get("image_width", config.IMAGE_WIDTH))
    model = WordCTCModel(num_classes=len(charset))
    model.load_state_dict(checkpoint["model_state"])
    model.eval()

    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    dummy = torch.zeros(1, 1, image_height, image_width)
    torch.onnx.export(
        model,
        dummy,
        str(output),
        input_names=["input"],
        output_names=["logits"],
        opset_version=11,
        do_constant_folding=True,
        dynamic_axes=None,  # 固定 batch=1，端侧推理更稳
    )
    print(f"已导出: {output}（{output.stat().st_size / 1024 / 1024:.2f} MB）")

    # 用 onnxruntime 跑一遍，确认导出的模型与 PyTorch 输出一致
    import onnxruntime as ort

    session = ort.InferenceSession(str(output), providers=["CPUExecutionProvider"])
    sample = np.random.rand(1, 1, image_height, image_width).astype(np.float32)
    onnx_logits = session.run(None, {"input": sample})[0]
    with torch.no_grad():
        torch_logits = model(torch.from_numpy(sample)).numpy()
    difference = float(np.abs(onnx_logits - torch_logits).max())
    print(f"PyTorch vs ONNX 最大误差: {difference:.6f}")

    if args.quantize:
        from onnxruntime.quantization import QuantType, quantize_dynamic

        quantized = output.with_name(output.stem + ".int8.onnx")
        quantize_dynamic(str(output), str(quantized), weight_type=QuantType.QInt8)
        print(f"已量化: {quantized}（{quantized.stat().st_size / 1024 / 1024:.2f} MB）")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

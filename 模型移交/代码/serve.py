"""手写识词本地 HTTP 服务：把本目录的整页识别链路暴露给词住会小程序。

用法（在 模型移交/代码 目录）：
    D:\\Miniconda2\\envs\\skl_env\\python.exe serve.py
    D:\\Miniconda2\\envs\\skl_env\\python.exe serve.py --host 0.0.0.0 --port 8765   # 真机预览

接口：
    GET  /api/health     服务与模型状态
    POST /api/page-ocr   整页照片识别（multipart/form-data）
         image       必填，页面照片
         layout      wordbook（默认，行首英文 + 右侧中文释义）/ general（每行多个词）
         lexicon_id  cizhuhui（默认，词住会词库 + 通用词表）/ general / none
    POST /api/word-ocr   单张词图识别（multipart/form-data，image + lexicon_id）

只依赖标准库与 requirements.txt 里已有的 torch / pillow / numpy，无需额外装包。
"""

from __future__ import annotations

import argparse
import json
import socket
import sys
import tempfile
import threading
import time
import traceback
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import torch
from PIL import Image

# 允许直接 `python serve.py` 运行：把本目录加入 sys.path，保证 `from src...` 可导入
BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from src.lexicon import Lexicon, load_lexicon  # noqa: E402
from src.page_ocr import load_model, page_to_words, recognize_batch  # noqa: E402

MAX_UPLOAD_BYTES = 25 * 1024 * 1024

# 默认词表：lexicon_cizhuhui.txt = 词住会词库 3060 词 + 通用词表 10742 词的并集
LEXICON_FILES = {
    "cizhuhui": "lexicon_cizhuhui.txt",
    "general": "lexicon_general.txt",
}

# 英文单词存在性词典（274k 词，来自 npm word-list，MIT），只用于过滤乱码，不参与纠错候选
ENGLISH_WORDS_FILE = "english_words.txt"

IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
CONTENT_TYPE_SUFFIXES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/bmp": ".bmp",
}


def parse_multipart(
    content_type: str, body: bytes
) -> tuple[dict[str, str], dict[str, tuple[str, bytes]]]:
    """解析 multipart/form-data，返回 (普通字段, {字段名: (文件名, 字节内容)})。"""
    raw = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8") + body
    message = BytesParser(policy=email_policy).parsebytes(raw)
    fields: dict[str, str] = {}
    files: dict[str, tuple[str, bytes]] = {}
    if not message.is_multipart():
        return fields, files
    for part in message.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if not name:
            continue
        payload = part.get_payload(decode=True) or b""
        filename = part.get_filename()
        if filename:
            files[str(name)] = (str(filename), payload)
        else:
            fields[str(name)] = payload.decode("utf-8", errors="replace").strip()
    return fields, files


def image_suffix(filename: str, content_type: str) -> str:
    suffix = Path(filename or "").suffix.lower()
    if suffix in IMAGE_SUFFIXES:
        return suffix
    return CONTENT_TYPE_SUFFIXES.get((content_type or "").lower(), ".jpg")


def lan_addresses() -> list[str]:
    try:
        infos = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
        return sorted({info[4][0] for info in infos if info[4][0] != "127.0.0.1"})
    except OSError:
        return []


class WordValidator:
    """判断识别结果是不是真实存在的英文单词，用来过滤 OCR 乱码。

    词典来源：词表目录的 english_words.txt（274k 英文单词）+ 已加载的纠错词表。
    只做“是否存在”判断，不参与纠错候选，所以不会因为词表变大而增加误纠。
    """

    def __init__(self, words: set[str]):
        self.words = words

    def __len__(self) -> int:
        return len(self.words)

    @classmethod
    def load(cls, lexicon_dir: Path, lexicons: dict[str, Lexicon]) -> "WordValidator":
        words: set[str] = set()
        for lexicon in lexicons.values():
            words.update(lexicon.words)
        path = lexicon_dir / ENGLISH_WORDS_FILE
        if path.exists():
            words.update(
                line.strip().lower()
                for line in path.read_text(encoding="utf-8").splitlines()
                if line.strip()
            )
        else:
            print(f"[警告] 英文单词表不存在，过滤只使用纠错词表: {path}", file=sys.stderr)
        return cls(words)

    def is_valid(self, text: str) -> bool:
        word = (text or "").strip().lower()
        if not word:
            return False
        if word in self.words:
            return True
        # 连字符 / 撇号词拆开逐段校验（如 well-known、don't）
        parts = [part for part in word.replace("'", "-").split("-") if part]
        if len(parts) > 1:
            long_parts = [part for part in parts if len(part) > 1]
            return bool(long_parts) and all(part in self.words for part in long_parts)
        return False


class OcrEngine:
    """常驻模型与词表，串行执行推理，避免多请求同时抢占 CPU/GPU。"""

    def __init__(self, model_path: Path, lexicon_dir: Path, device: str):
        if not model_path.exists():
            raise FileNotFoundError(f"找不到模型文件: {model_path}")
        self.model_path = model_path
        self.device = torch.device(device)
        self.model, self.charset, self.image_height, self.image_width = load_model(
            model_path, self.device
        )
        self.lock = threading.Lock()
        self.lexicons: dict[str, Lexicon] = {}
        for key, filename in LEXICON_FILES.items():
            path = lexicon_dir / filename
            if path.exists():
                self.lexicons[key] = Lexicon(load_lexicon(path))
            else:
                print(f"[警告] 词表不存在，已跳过: {path}", file=sys.stderr)
        self.validator = WordValidator.load(lexicon_dir, self.lexicons)

    def resolve_lexicon(self, lexicon_id: str) -> Lexicon | None:
        if lexicon_id == "none":
            return None
        if lexicon_id not in self.lexicons:
            options = "、".join([*self.lexicons.keys(), "none"])
            raise ValueError(f"未知词表: {lexicon_id}（可选 {options}）")
        return self.lexicons[lexicon_id]

    def recognize_page(self, image_path: Path, layout: str, lexicon: Lexicon | None):
        with self.lock:
            boxes, gray_image = page_to_words(
                image_path,
                self.model,
                self.charset,
                self.device,
                image_height=self.image_height,
                image_width=self.image_width,
                first_block_only=layout == "wordbook",
                lexicon=lexicon,
                max_distance=2,
                topk=3,
                auto_tune=True,
            )
        return boxes, gray_image

    def recognize_word(self, image_path: Path, lexicon: Lexicon | None) -> dict:
        with self.lock:
            image = Image.open(image_path).convert("L")
            texts, scores = recognize_batch(
                [image],
                self.model,
                self.charset,
                self.device,
                image_height=self.image_height,
                image_width=self.image_width,
            )
        text_raw = texts[0] if texts else ""
        confidence = round(float(scores[0]), 4) if scores else 0.0
        text = text_raw
        corrected = False
        candidates: list[dict] = []
        if lexicon is not None and text_raw:
            corrected_text, cands = lexicon.correct(text_raw, max_distance=2, topk=3)
            text = corrected_text
            corrected = text != text_raw
            candidates = [{"word": word, "distance": dist} for dist, word in cands]
        return {
            "text_raw": text_raw,
            "text": text,
            "corrected": corrected,
            "confidence": confidence,
            "candidates": candidates,
        }


class OcrHandler(BaseHTTPRequestHandler):
    server_version = "CizhuhuiOCR/1.0"

    def _cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path != "/api/health":
            self._send_json(404, {"ok": False, "error": "接口不存在"})
            return
        engine: OcrEngine = self.server.engine  # type: ignore[attr-defined]
        self._send_json(
            200,
            {
                "ok": True,
                "service": "cizhuhui-ocr",
                "device": str(engine.device),
                "model": engine.model_path.name,
                "charset_size": len(engine.charset.chars),
                "num_classes": len(engine.charset),
                "lexicons": {key: len(value) for key, value in engine.lexicons.items()},
                "valid_words": len(engine.validator),
            },
        )

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/")
        if path not in ("/api/page-ocr", "/api/word-ocr"):
            self._send_json(404, {"ok": False, "error": "接口不存在"})
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0") or 0)
        except ValueError:
            content_length = 0
        if content_length <= 0:
            self._send_json(400, {"ok": False, "error": "请求体为空"})
            return
        if content_length > MAX_UPLOAD_BYTES:
            self._send_json(
                413,
                {
                    "ok": False,
                    "error": f"图片超过上限（{MAX_UPLOAD_BYTES // (1024 * 1024)}MB）",
                },
            )
            return
        content_type = self.headers.get("Content-Type", "")
        if not content_type.lower().startswith("multipart/form-data"):
            self._send_json(400, {"ok": False, "error": "请使用 multipart/form-data 上传"})
            return
        body = self.rfile.read(content_length)
        try:
            fields, files = parse_multipart(content_type, body)
        except Exception as exc:  # noqa: BLE001
            self._send_json(400, {"ok": False, "error": f"表单解析失败: {exc}"})
            return
        image = files.get("image")
        if image is None or not image[1]:
            self._send_json(400, {"ok": False, "error": "缺少 image 字段"})
            return
        try:
            if path == "/api/page-ocr":
                payload = self._handle_page_ocr(fields, image)
            else:
                payload = self._handle_word_ocr(fields, image)
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
            return
        except Exception as exc:  # noqa: BLE001
            traceback.print_exc()
            self._send_json(500, {"ok": False, "error": f"识别失败: {exc}"})
            return
        self._send_json(200, payload)

    def _handle_page_ocr(
        self, fields: dict[str, str], image: tuple[str, bytes]
    ) -> dict:
        engine: OcrEngine = self.server.engine  # type: ignore[attr-defined]
        layout = fields.get("layout", "wordbook").lower()
        if layout not in ("wordbook", "general"):
            raise ValueError("layout 只支持 wordbook 或 general")
        lexicon_id = fields.get("lexicon_id", "cizhuhui").lower()
        lexicon = engine.resolve_lexicon(lexicon_id)

        filename, data = image
        tmp = tempfile.NamedTemporaryFile(
            prefix="page_ocr_", suffix=image_suffix(filename, ""), delete=False
        )
        tmp_path = Path(tmp.name)
        try:
            tmp.write(data)
            tmp.close()
            started = time.perf_counter()
            boxes, gray_image = engine.recognize_page(tmp_path, layout, lexicon)
            elapsed_ms = int((time.perf_counter() - started) * 1000)
        finally:
            try:
                tmp.close()
            except OSError:
                pass
            tmp_path.unlink(missing_ok=True)

        # 过滤掉不像真实英文单词的乱码（如 dDu、dNB、hawdlicqff），不呈现给用户
        kept: list[dict] = []
        dropped: list[str] = []
        for box in boxes:
            text = str(box.get("text") or "")
            if engine.validator.is_valid(text):
                kept.append(box)
            else:
                dropped.append(text or str(box.get("text_raw") or ""))
        if dropped:
            preview = "、".join(dropped[:8])
            more = f" 等 {len(dropped)} 个" if len(dropped) > 8 else ""
            print(f"[过滤] 略去疑似无效词: {preview}{more}", flush=True)

        return {
            "ok": True,
            "layout": layout,
            "width": int(gray_image.width),
            "height": int(gray_image.height),
            "words": kept,
            "filtered_count": len(dropped),
            "elapsed_ms": elapsed_ms,
            "lexicon_id": lexicon_id,
            "lexicon_size": len(lexicon) if lexicon is not None else 0,
        }

    def _handle_word_ocr(
        self, fields: dict[str, str], image: tuple[str, bytes]
    ) -> dict:
        engine: OcrEngine = self.server.engine  # type: ignore[attr-defined]
        lexicon_id = fields.get("lexicon_id", "cizhuhui").lower()
        lexicon = engine.resolve_lexicon(lexicon_id)

        filename, data = image
        tmp = tempfile.NamedTemporaryFile(
            prefix="word_ocr_", suffix=image_suffix(filename, ""), delete=False
        )
        tmp_path = Path(tmp.name)
        try:
            tmp.write(data)
            tmp.close()
            started = time.perf_counter()
            result = engine.recognize_word(tmp_path, lexicon)
            elapsed_ms = int((time.perf_counter() - started) * 1000)
        finally:
            try:
                tmp.close()
            except OSError:
                pass
            tmp_path.unlink(missing_ok=True)

        return {
            "ok": True,
            **result,
            "valid": engine.validator.is_valid(result["text"]),
            "elapsed_ms": elapsed_ms,
            "lexicon_id": lexicon_id,
            "lexicon_size": len(lexicon) if lexicon is not None else 0,
        }


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="词住会手写识词本地服务")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址，真机预览用 0.0.0.0")
    parser.add_argument("--port", type=int, default=8765, help="监听端口")
    parser.add_argument(
        "--model",
        default=str(BASE_DIR.parent / "模型" / "word_ctc.pt"),
        help="PyTorch checkpoint 路径",
    )
    parser.add_argument(
        "--lexicon-dir",
        default=str(BASE_DIR.parent / "词表"),
        help="词表目录",
    )
    parser.add_argument(
        "--device",
        default="cuda" if torch.cuda.is_available() else "cpu",
        help="cpu 或 cuda",
    )
    args = parser.parse_args(argv)

    engine = OcrEngine(Path(args.model), Path(args.lexicon_dir), args.device)
    try:
        server = ThreadingHTTPServer((args.host, args.port), OcrHandler)
    except OSError as exc:
        print(f"启动失败：{exc}（端口 {args.port} 可能已被占用）", file=sys.stderr)
        return 1
    server.engine = engine  # type: ignore[attr-defined]

    print("手写识词服务已启动", flush=True)
    print(
        f"  模型: {engine.model_path.name} | 设备: {engine.device} | "
        f"字符集: {len(engine.charset.chars)} 类 + blank",
        flush=True,
    )
    if engine.lexicons:
        summary = "，".join(f"{key}={len(value)}" for key, value in engine.lexicons.items())
        print(f"  词表: {summary}", flush=True)
    print(f"  有效单词词典: {len(engine.validator)} 词（用于过滤乱码）", flush=True)
    print(f"  本机接口: http://127.0.0.1:{args.port}/api/page-ocr", flush=True)
    if args.host == "0.0.0.0":
        for address in lan_addresses():
            print(f"  局域网接口: http://{address}:{args.port}/api/page-ocr", flush=True)
    else:
        print(
            "  真机预览请加 --host 0.0.0.0，并把小程序 src/config/ocr.ts 改成电脑局域网 IP",
            flush=True,
        )
    print("  按 Ctrl+C 停止服务", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

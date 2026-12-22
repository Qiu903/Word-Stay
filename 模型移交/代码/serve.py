"""手写识词本地 HTTP 服务：把本目录的整页识别链路暴露给词块随身记小程序。

用法（在 模型移交/代码 目录）：
    D:\\Miniconda2\\envs\\skl_env\\python.exe serve.py
    D:\\Miniconda2\\envs\\skl_env\\python.exe serve.py --host 0.0.0.0 --port 8765   # 真机预览

接口：
    GET  /api/health     探活（只返回 {ok, service}，不暴露模型信息）
    POST /api/page-ocr   整页照片识别（multipart/form-data 或 application/json）
         image       必填，页面照片（JSON 上传时用 image_base64）
         layout      wordbook（默认，行首英文 + 右侧中文释义）/ general（每行多个词）
         lexicon_id  cizhuhui（默认，词块随身记词库 + 通用词表）/ general / none
    POST /api/word-ocr   单张词图识别（multipart/form-data，image + lexicon_id）

    JSON 上传（供小程序 wx.cloud.callContainer 免域名调用）：
         { "image_base64": "...", "layout": "wordbook", "lexicon_id": "cizhuhui", "filename": "page.jpg" }

    分片异步识别（callContainer 单次请求上限 100KB、网关超时上限 15 秒）：
         POST /api/page-ocr-chunk   JSON: upload_id / chunk_index / chunk_total / chunk_base64 / layout / lexicon_id
                                    收齐前返回 {received, chunk_total}，收齐后返回 {job_id}
         GET  /api/page-ocr-result/<job_id>   返回 {status: pending} 或 {status: done, result} 或 {status: error, error}
         POST /api/word-lookup      JSON: { "words": ["abide", ...] }（最多 30 个）
                                    返回每个词的 {word, valid, phonetic, translation}，用于给词库未收录的词补释义

只依赖标准库与 requirements.txt 里已有的 torch / pillow / numpy，无需额外装包。

云端部署（环境变量，命令行参数优先级更高）：
    PORT / OCR_PORT       监听端口，云托管一般注入 PORT
    OCR_HOST              监听地址，容器内用 0.0.0.0
    OCR_MODEL             模型路径（默认 模型/word_ctc.pt）
    OCR_LEXICON_DIR       词表目录（默认 词表）
    OCR_DEVICE            cpu / cuda（默认自动）
    OCR_DEV_ALLOW_ANONYMOUS  仅本地开发设为 1：放行没有 X-WX-OPENID 的请求（按 IP 限流）。
                          线上不要设置：服务只信任云托管网关注入的微信身份请求头。
    OCR_CORS_ORIGIN       允许跨域的来源（默认不开启 CORS，例：http://127.0.0.1:5173）

安全说明：客户端不再携带任何共享密钥；身份由微信云托管网关在 callContainer 请求中注入
X-WX-OPENID / X-WX-FROM-OPENID。请勿给该服务绑定公网域名，只允许小程序通过 callContainer 访问。
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import socket
import sys
import tempfile
import threading
import time
import traceback
import uuid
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

MAX_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_IMAGE_PIXELS = 24_000_000
ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP", "BMP", "GIF", "MPO"}

# 分片上传与异步识别任务状态（单进程内存态，带 TTL 自动清理）。
# 小程序 wx.cloud.callContainer 单次请求包上限 100KB、网关超时上限 15 秒，
# 所以图片按 base64 字符分片上传，云端拼好后放进后台线程识别，客户端轮询结果。
UPLOAD_STATE: dict[str, dict] = {}
JOB_STATE: dict[str, dict] = {}
RATE_STATE: dict[str, list[float]] = {}
STATE_LOCK = threading.Lock()
UPLOAD_TTL_SECONDS = 600
JOB_TTL_SECONDS = 900
PENDING_JOB_TIMEOUT_SECONDS = 120
# 限流与并发上限：防止脚本刷接口时占满 CPU/内存
MAX_CHUNK_CHARS = 100_000
MAX_CHUNK_COUNT = 100
# 内存态分片上限：每个未完成上传最多约 10MB base64 字符，8 个并发上传约 80MB 封顶，
# 避免 1GB 实例被大量未完成上传占满内存；同一用户再限制为 2 个（新上传淘汰本人最旧的）。
MAX_ACTIVE_UPLOADS = 8
MAX_ACTIVE_UPLOADS_PER_OWNER = 2
MAX_PENDING_JOBS = 4
RATE_LIMIT_JOBS_PER_MIN = 6
RATE_LIMIT_CHUNKS_PER_MIN = 120
RATE_LIMIT_RESULTS_PER_MIN = 180
RATE_LIMIT_LOOKUPS_PER_MIN = 120
# 单请求同步识别接口（/api/page-ocr、/api/word-ocr）同样按用户限流
RATE_LIMIT_OCR_PER_MIN = 6
# 单实例同时在处理的 POST 请求数上限（线程数不会随请求无限增长）
MAX_CONCURRENT_REQUESTS = 4
REQUEST_SLOTS = threading.BoundedSemaphore(MAX_CONCURRENT_REQUESTS)


class RateLimitError(Exception):
    """触发频率限制或并发上限，返回 429。"""


class JobNotFoundError(Exception):
    """任务不存在，或不属于当前调用者：统一返回 404，不泄露任务是否存在。"""


def rate_limit_allow(key: str, limit: int, window_seconds: float = 60.0) -> bool:
    """滑动窗口限流：window_seconds 内最多允许 limit 次。"""
    now = time.time()
    with STATE_LOCK:
        hits = [stamp for stamp in RATE_STATE.get(key, []) if now - stamp < window_seconds]
        if len(hits) >= limit:
            RATE_STATE[key] = hits
            return False
        hits.append(now)
        RATE_STATE[key] = hits
        return True


def cleanup_stale_state() -> None:
    now = time.time()
    with STATE_LOCK:
        stale_uploads = [
            key
            for key, value in UPLOAD_STATE.items()
            if now - value.get("updated_at", 0) > UPLOAD_TTL_SECONDS
        ]
        for key in stale_uploads:
            UPLOAD_STATE.pop(key, None)
        for key, value in JOB_STATE.items():
            if (
                value.get("status") == "pending"
                and now - value.get("created_at", now) > PENDING_JOB_TIMEOUT_SECONDS
            ):
                value.update(
                    {
                        "ok": False,
                        "status": "error",
                        "error": "识别超时，请重试",
                        "finished_at": now,
                    }
                )
        stale_jobs = [
            key
            for key, value in JOB_STATE.items()
            if value.get("finished_at") and now - value["finished_at"] > JOB_TTL_SECONDS
        ]
        for key in stale_jobs:
            JOB_STATE.pop(key, None)
        stale_rate = [
            key
            for key, hits in RATE_STATE.items()
            if not hits or now - hits[-1] > 3600
        ]
        for key in stale_rate:
            RATE_STATE.pop(key, None)

# 默认词表：lexicon_cizhuhui.txt = 词块随身记词库 3060 词 + 通用词表 10742 词的并集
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
        # 离线英汉释义词典（来自 ECDICT，MIT）：给词库未收录的真实单词补上音标和释义
        self.dict_entries: dict[str, object] = {}
        dict_path = Path(
            os.environ.get("OCR_DICT_PATH") or str(lexicon_dir / "dict_compact.json")
        )
        if dict_path.exists():
            try:
                with dict_path.open(encoding="utf-8") as handle:
                    loaded = json.load(handle)
                if isinstance(loaded, dict):
                    self.dict_entries = loaded
                    print(f"[词典] 已加载 {len(loaded)} 条释义: {dict_path.name}", flush=True)
            except Exception as exc:  # noqa: BLE001
                print(f"[警告] 释义词典加载失败: {dict_path}: {exc}", file=sys.stderr)
        else:
            print(f"[警告] 未找到释义词典，未收录词将没有释义: {dict_path}", file=sys.stderr)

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


def lookup_word_info(engine: OcrEngine, text: str) -> dict:
    """查询单个词的合法性、音标与中文释义（词典来自 ECDICT）。"""
    word = (text or "").strip()
    low = word.lower()
    entry = engine.dict_entries.get(low)
    phonetic = ""
    translation = ""
    if isinstance(entry, list) and len(entry) >= 2:
        phonetic = str(entry[0] or "")
        translation = str(entry[1] or "")
    elif isinstance(entry, dict):
        phonetic = str(entry.get("phonetic") or "")
        translation = str(entry.get("translation") or "")
    if " " in word:
        parts = [part for part in word.replace("'", " ").split() if part]
        valid = bool(parts) and all(engine.validator.is_valid(part) for part in parts)
    else:
        valid = engine.validator.is_valid(word)
    if translation and not valid:
        valid = True
    return {
        "word": word,
        "valid": bool(valid),
        "phonetic": phonetic,
        "translation": translation,
    }


def validate_image_file(path: Path) -> None:
    """拒绝超大分辨率或非图片格式的输入（只读图片头，避免解压炸弹占满内存）。"""
    try:
        with Image.open(path) as image:
            image_format = (image.format or "").upper()
            pixels = image.width * image.height
    except Exception:  # noqa: BLE001
        raise ValueError("图片无法解析，请换一张照片")
    if image_format not in ALLOWED_IMAGE_FORMATS:
        raise ValueError("仅支持 JPG / PNG / WEBP / BMP 图片")
    if pixels > MAX_IMAGE_PIXELS:
        raise ValueError("图片分辨率过大，请压缩后再试")


def process_page_ocr(
    engine: OcrEngine, fields: dict[str, str], image: tuple[str, bytes]
) -> dict:
    """整页识别主流程（同步接口与异步任务共用）。"""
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
        validate_image_file(tmp_path)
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
    dropped = 0
    for box in boxes:
        text = str(box.get("text") or "")
        if engine.validator.is_valid(text):
            kept.append(box)
        else:
            dropped += 1
    if dropped:
        # 只记录数量，不把用户手写内容写进服务端日志
        print(f"[过滤] 略去 {dropped} 个疑似无效词", flush=True)

    return {
        "ok": True,
        "layout": layout,
        "width": int(gray_image.width),
        "height": int(gray_image.height),
        "words": kept,
        "filtered_count": dropped,
        "elapsed_ms": elapsed_ms,
        "lexicon_id": lexicon_id,
        "lexicon_size": len(lexicon) if lexicon is not None else 0,
    }


def page_job_worker(
    engine: OcrEngine, job_id: str, fields: dict[str, str], image: tuple[str, bytes]
) -> None:
    """后台线程执行整页识别，并把结果写回任务表供客户端轮询。"""
    try:
        payload = process_page_ocr(engine, fields, image)
        result = {"ok": True, "status": "done", "result": payload}
    except Exception:  # noqa: BLE001
        # 详细异常只写服务端日志，返回给客户端的统一是通用提示
        traceback.print_exc()
        result = {"ok": False, "status": "error", "error": "识别失败，请稍后重试"}
    with STATE_LOCK:
        job = JOB_STATE.get(job_id)
        if job is not None:
            job.update(result)
            job["finished_at"] = time.time()


class OcrHandler(BaseHTTPRequestHandler):
    server_version = "CizhuhuiOCR/1.0"
    # 单连接读请求超时（秒）：防止 slowloris / 半开连接长期占用线程
    timeout = 30

    def _cors_headers(self) -> None:
        # 默认不开启 CORS；只有显式配置 OCR_CORS_ORIGIN 时才放行指定来源
        origin = getattr(self.server, "cors_origin", "")
        if not origin:
            return
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-WX-SERVICE")

    def _send_json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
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

    def _openid(self) -> str:
        """微信 callContainer 会注入 X-WX-OPENID（资源复用时为 X-WX-FROM-OPENID）。"""
        return (
            self.headers.get("X-WX-OPENID") or self.headers.get("X-WX-FROM-OPENID") or ""
        ).strip()

    def _client_identity(self) -> str:
        return self._openid() or f"ip:{self.client_address[0]}"

    def _identity_allowed(self) -> bool:
        """只接受云托管网关注入的微信身份；本地开发可用 OCR_DEV_ALLOW_ANONYMOUS=1 放行。"""
        if self._openid():
            return True
        return bool(getattr(self.server, "allow_anonymous", False))

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path.startswith("/api/page-ocr-result/"):
            if not self._identity_allowed():
                self._send_json(401, {"ok": False, "error": "缺少微信身份信息，请从小程序内调用"})
                return
            job_id = path.rsplit("/", 1)[-1]
            try:
                payload = self._get_page_result(job_id, self._client_identity())
            except RateLimitError as exc:
                self._send_json(429, {"ok": False, "error": str(exc)})
                return
            except JobNotFoundError as exc:
                self._send_json(404, {"ok": False, "error": str(exc)})
                return
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
                return
            self._send_json(200, payload)
            return
        # / 与 /api/health 都返回健康信息，方便云托管探活
        if path not in ("/", "/api/health"):
            self._send_json(404, {"ok": False, "error": "接口不存在"})
            return
        # 探活接口不需要鉴权，但不暴露模型、设备、词表规模等内部信息
        self._send_json(200, {"ok": True, "service": "cizhuhui-ocr"})

    def do_POST(self) -> None:  # noqa: N802
        # 单实例同时处理的 POST 数量有上限：慢请求/刷接口不会无限开线程占满 CPU
        if not REQUEST_SLOTS.acquire(blocking=False):
            self._send_json(429, {"ok": False, "error": "服务繁忙，请稍后再试"})
            return
        try:
            path = urlparse(self.path).path.rstrip("/")
            self._handle_post(path)
        finally:
            REQUEST_SLOTS.release()

    def _handle_post(self, path: str) -> None:
        if path not in (
            "/api/page-ocr",
            "/api/word-ocr",
            "/api/page-ocr-chunk",
            "/api/word-lookup",
        ):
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
        lowered = content_type.lower()
        is_json = lowered.startswith("application/json")
        if not (is_json or lowered.startswith("multipart/form-data")):
            self._send_json(
                400, {"ok": False, "error": "请使用 multipart/form-data 或 application/json 上传"}
            )
            return
        # 身份校验放在读取请求体之前：未通过校验的请求不消耗读 body / 解析资源
        if not self._identity_allowed():
            self._send_json(401, {"ok": False, "error": "缺少微信身份信息，请从小程序内调用"})
            return
        owner = self._client_identity()
        if path in ("/api/page-ocr", "/api/word-ocr"):
            # 同步识别接口会直接占用推理线程，按用户限制频率
            if not rate_limit_allow(f"ocr:{owner}", RATE_LIMIT_OCR_PER_MIN):
                self._send_json(429, {"ok": False, "error": "识别过于频繁，请稍后再试"})
                return
        body = self.rfile.read(content_length)
        if path == "/api/word-lookup":
            if not is_json:
                self._send_json(400, {"ok": False, "error": "查询单词请使用 application/json"})
                return
            try:
                payload = self._handle_word_lookup(body, owner)
            except RateLimitError as exc:
                self._send_json(429, {"ok": False, "error": str(exc)})
                return
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
                return
            self._send_json(200, payload)
            return
        if path == "/api/page-ocr-chunk":
            if not is_json:
                self._send_json(400, {"ok": False, "error": "分片上传请使用 application/json"})
                return
            try:
                payload = self._handle_page_chunk(body, owner)
            except RateLimitError as exc:
                self._send_json(429, {"ok": False, "error": str(exc)})
                return
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
                return
            self._send_json(200, payload)
            return
        try:
            if is_json:
                fields, image = self._parse_json_request(body)
            else:
                fields, files = parse_multipart(content_type, body)
                image = files.get("image")
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
            return
        except Exception:  # noqa: BLE001
            traceback.print_exc()
            self._send_json(400, {"ok": False, "error": "请求解析失败，请检查上传格式"})
            return
        if image is None or not image[1]:
            self._send_json(400, {"ok": False, "error": "缺少 image 字段"})
            return
        try:
            if path == "/api/page-ocr":
                payload = self._handle_page_ocr(fields, image)
            else:
                payload = self._handle_word_ocr(fields, image)
        except RateLimitError as exc:
            self._send_json(429, {"ok": False, "error": str(exc)})
            return
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
            return
        except Exception:  # noqa: BLE001
            traceback.print_exc()
            self._send_json(500, {"ok": False, "error": "识别失败，请稍后重试"})
            return
        self._send_json(200, payload)

    def _parse_json_request(
        self, body: bytes
    ) -> tuple[dict[str, str], tuple[str, bytes]]:
        """解析 JSON 上传请求，字段与 multipart 保持一致。"""
        try:
            data = json.loads(body.decode("utf-8"))
        except Exception:  # noqa: BLE001
            raise ValueError("请求不是合法的 JSON")
        if not isinstance(data, dict):
            raise ValueError("JSON 请求体必须是对象")
        fields = {
            key: str(data[key])
            for key in ("layout", "lexicon_id")
            if data.get(key) is not None
        }
        raw = data.get("image_base64")
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError("缺少 image_base64 字段")
        raw = raw.strip()
        if raw.startswith("data:"):
            comma = raw.find(",")
            if comma >= 0:
                raw = raw[comma + 1 :]
        try:
            content = base64.b64decode(raw, validate=True)
        except Exception:  # noqa: BLE001
            raise ValueError("image_base64 不是合法的 base64 编码")
        if not content:
            raise ValueError("image_base64 内容为空")
        if len(content) > MAX_UPLOAD_BYTES:
            raise ValueError(f"图片超过上限（{MAX_UPLOAD_BYTES // (1024 * 1024)}MB）")
        filename = str(data.get("filename") or "page.jpg")
        return fields, (filename, content)

    def _handle_word_lookup(self, body: bytes, owner: str) -> dict:
        """批量查询单词的合法性、音标与中文释义，供生词本/识别结果展示。"""
        if not rate_limit_allow(f"lookup:{owner}", RATE_LIMIT_LOOKUPS_PER_MIN):
            raise RateLimitError("请求过于频繁，请稍后再试")
        try:
            data = json.loads(body.decode("utf-8"))
        except Exception:  # noqa: BLE001
            raise ValueError("请求不是合法的 JSON")
        if not isinstance(data, dict):
            raise ValueError("JSON 请求体必须是对象")
        raw_words = data.get("words")
        if not isinstance(raw_words, list):
            raise ValueError("words 必须是数组")
        words = [
            str(item).strip()
            for item in raw_words
            if isinstance(item, (str, int, float)) and str(item).strip()
        ]
        if not words:
            raise ValueError("words 不能为空")
        if len(words) > 30:
            raise ValueError("一次最多查询 30 个词")
        if any(len(word) > 60 for word in words):
            raise ValueError("单词过长")
        engine: OcrEngine = self.server.engine  # type: ignore[attr-defined]
        return {"ok": True, "items": [lookup_word_info(engine, word) for word in words]}

    def _handle_page_chunk(self, body: bytes, owner: str) -> dict:
        """接收小程序分片上传的 base64 片段；收齐后启动后台识别任务。"""
        if not rate_limit_allow(f"chunk:{owner}", RATE_LIMIT_CHUNKS_PER_MIN):
            raise RateLimitError("请求过于频繁，请稍后再试")
        try:
            data = json.loads(body.decode("utf-8"))
        except Exception:  # noqa: BLE001
            raise ValueError("请求不是合法的 JSON")
        if not isinstance(data, dict):
            raise ValueError("JSON 请求体必须是对象")
        upload_id = str(data.get("upload_id") or "").strip()
        if not upload_id or len(upload_id) > 64:
            raise ValueError("upload_id 非法")
        try:
            index = int(data.get("chunk_index"))
            total = int(data.get("chunk_total"))
        except (TypeError, ValueError):
            raise ValueError("chunk_index / chunk_total 必须是整数")
        chunk = data.get("chunk_base64")
        if not isinstance(chunk, str):
            raise ValueError("缺少 chunk_base64")
        if len(chunk) > MAX_CHUNK_CHARS:
            raise ValueError("分片内容过大")
        if total <= 0 or total > MAX_CHUNK_COUNT or index < 0 or index >= total:
            raise ValueError("分片序号非法")
        layout = str(data.get("layout") or "wordbook").lower()
        if layout not in ("wordbook", "general"):
            raise ValueError("layout 只支持 wordbook 或 general")
        lexicon_id = str(data.get("lexicon_id") or "cizhuhui").lower()
        engine: OcrEngine = self.server.engine  # type: ignore[attr-defined]
        engine.resolve_lexicon(lexicon_id)
        filename = str(data.get("filename") or "page.jpg")

        cleanup_stale_state()
        full_base64 = ""
        received = 0
        with STATE_LOCK:
            state = UPLOAD_STATE.get(upload_id)
            if state is not None:
                if state.get("owner") != owner:
                    raise ValueError("upload_id 冲突，请重新上传")
                if state.get("total") != total:
                    raise ValueError("分片总数不一致")
                existing_job = state.get("job_id")
                if existing_job:
                    # 这个 upload_id 已经收齐并创建了任务：再次收到分片通常是客户端重发了
                    # 最后一个分片（上一次响应在路上丢了）。返回同一个任务，不重复识别。
                    return {
                        "ok": True,
                        "job_id": existing_job,
                        "status": "pending",
                        "received": total,
                        "chunk_total": total,
                    }
            if state is None:
                # 同一用户同时只保留少量未完成上传：超出时淘汰本人最旧的一份，
                # 避免旧请求遗留的分片长期占内存，也避免新一次重试被旧任务卡住。
                owner_uploads = sorted(
                    (
                        (item.get("updated_at", 0), key)
                        for key, item in UPLOAD_STATE.items()
                        if item.get("owner") == owner and not item.get("job_id")
                    ),
                    key=lambda pair: pair[0],
                )
                for _, stale_key in owner_uploads[
                    : max(0, len(owner_uploads) - MAX_ACTIVE_UPLOADS_PER_OWNER + 1)
                ]:
                    UPLOAD_STATE.pop(stale_key, None)
                active = sum(1 for item in UPLOAD_STATE.values() if not item.get("job_id"))
                if active >= MAX_ACTIVE_UPLOADS:
                    raise RateLimitError("当前上传任务过多，请稍后再试")
                state = {
                    "chunks": {},
                    "total": total,
                    "layout": layout,
                    "lexicon_id": lexicon_id,
                    "filename": filename,
                    "owner": owner,
                    "updated_at": time.time(),
                }
                UPLOAD_STATE[upload_id] = state
            state["chunks"][index] = chunk
            state["updated_at"] = time.time()
            received = len(state["chunks"])
            if received >= total:
                ordered = []
                for i in range(total):
                    if i not in state["chunks"]:
                        raise ValueError("分片不连续，请重传")
                    ordered.append(state["chunks"][i])
                full_base64 = "".join(ordered)
                layout = state["layout"]
                lexicon_id = state["lexicon_id"]
                filename = state["filename"]
        if not full_base64:
            return {"ok": True, "received": received, "chunk_total": total}

        try:
            content = base64.b64decode(full_base64, validate=True)
        except Exception:  # noqa: BLE001
            raise ValueError("图片 base64 解码失败")
        if not content:
            raise ValueError("图片内容为空")
        if len(content) > MAX_UPLOAD_BYTES:
            raise ValueError(f"图片超过上限（{MAX_UPLOAD_BYTES // (1024 * 1024)}MB）")
        if not rate_limit_allow(f"job:{owner}", RATE_LIMIT_JOBS_PER_MIN):
            raise RateLimitError("识别过于频繁，请稍后再试")

        job_id = ""
        with STATE_LOCK:
            # 同一个 upload_id 的重复分片线程可能同时走到这里：只有第一个能创建任务
            state = UPLOAD_STATE.get(upload_id)
            if state is not None and state.get("job_id"):
                return {
                    "ok": True,
                    "job_id": state["job_id"],
                    "status": "pending",
                    "received": total,
                    "chunk_total": total,
                }
            pending = sum(
                1 for job in JOB_STATE.values() if job.get("status") == "pending"
            )
            if pending >= MAX_PENDING_JOBS:
                raise RateLimitError("服务繁忙，请稍后再试")
            job_id = uuid.uuid4().hex
            JOB_STATE[job_id] = {
                "status": "pending",
                "created_at": time.time(),
                "owner": owner,
            }
            if state is not None:
                # 只保留 job_id 供重试幂等；分片原始数据立刻释放
                state["job_id"] = job_id
                state["chunks"] = {}
                state["layout"] = layout
                state["lexicon_id"] = lexicon_id
                state["filename"] = filename
                state["updated_at"] = time.time()
        thread = threading.Thread(
            target=page_job_worker,
            args=(
                engine,
                job_id,
                {"layout": layout, "lexicon_id": lexicon_id},
                (filename, content),
            ),
            daemon=True,
        )
        thread.start()
        return {
            "ok": True,
            "job_id": job_id,
            "status": "pending",
            "received": total,
            "chunk_total": total,
        }

    def _get_page_result(self, job_id: str, owner: str) -> dict:
        if not job_id or len(job_id) > 64:
            raise ValueError("任务 id 非法")
        if not rate_limit_allow(f"result:{owner}", RATE_LIMIT_RESULTS_PER_MIN):
            raise RateLimitError("请求过于频繁，请稍后再试")
        cleanup_stale_state()
        with STATE_LOCK:
            job = JOB_STATE.get(job_id)
            if job is None:
                raise JobNotFoundError("任务不存在或已过期")
            if job.get("owner") and job["owner"] != owner:
                raise JobNotFoundError("任务不存在或已过期")
            snapshot = dict(job)
        snapshot.pop("owner", None)
        if snapshot.get("status") == "pending":
            return {"ok": True, "status": "pending"}
        return snapshot

    def _handle_page_ocr(
        self, fields: dict[str, str], image: tuple[str, bytes]
    ) -> dict:
        engine: OcrEngine = self.server.engine  # type: ignore[attr-defined]
        return process_page_ocr(engine, fields, image)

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
            validate_image_file(tmp_path)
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


def env_port(default: int) -> int:
    raw = (os.environ.get("PORT") or os.environ.get("OCR_PORT") or "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        raise SystemExit(f"环境变量 PORT / OCR_PORT 必须是整数，当前值: {raw}")


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")

    default_device = os.environ.get("OCR_DEVICE", "").strip() or (
        "cuda" if torch.cuda.is_available() else "cpu"
    )
    parser = argparse.ArgumentParser(description="词块随身记手写识词服务")
    parser.add_argument(
        "--host",
        default=os.environ.get("OCR_HOST", "127.0.0.1"),
        help="监听地址，真机预览或容器内用 0.0.0.0",
    )
    parser.add_argument("--port", type=int, default=env_port(8765), help="监听端口")
    parser.add_argument(
        "--model",
        default=os.environ.get("OCR_MODEL") or str(BASE_DIR.parent / "模型" / "word_ctc.pt"),
        help="PyTorch checkpoint 路径",
    )
    parser.add_argument(
        "--lexicon-dir",
        default=os.environ.get("OCR_LEXICON_DIR") or str(BASE_DIR.parent / "词表"),
        help="词表目录",
    )
    parser.add_argument(
        "--device",
        default=default_device,
        help="cpu 或 cuda",
    )
    args = parser.parse_args(argv)
    cors_origin = os.environ.get("OCR_CORS_ORIGIN", "").strip()
    # 本地开发/H5 自测可显式开启匿名模式（按 IP 限流）；生产必须保持关闭，
    # 身份只信任微信云托管网关注入的 X-WX-OPENID 请求头。
    allow_anonymous = os.environ.get("OCR_DEV_ALLOW_ANONYMOUS", "").strip().lower() in (
        "1",
        "true",
        "yes",
    )
    if allow_anonymous and args.host not in ("127.0.0.1", "localhost", "::1"):
        print(
            "[错误] OCR_DEV_ALLOW_ANONYMOUS 仅允许监听本机回环地址，已拒绝启动",
            file=sys.stderr,
        )
        return 2

    engine = OcrEngine(Path(args.model), Path(args.lexicon_dir), args.device)
    try:
        server = ThreadingHTTPServer((args.host, args.port), OcrHandler)
    except OSError as exc:
        print(f"启动失败：{exc}（端口 {args.port} 可能已被占用）", file=sys.stderr)
        return 1
    server.daemon_threads = True  # type: ignore[attr-defined]
    server.request_queue_size = 64  # type: ignore[attr-defined]
    server.engine = engine  # type: ignore[attr-defined]
    server.cors_origin = cors_origin  # type: ignore[attr-defined]
    server.allow_anonymous = allow_anonymous  # type: ignore[attr-defined]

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
    print(
        f"  监听: {args.host}:{args.port} | 微信身份: "
        f"{'本地匿名开发模式' if allow_anonymous else '必需（云托管 X-WX-OPENID）'} | "
        f"CORS: {cors_origin or '关闭'}",
        flush=True,
    )
    if allow_anonymous:
        print(
            "  [警告] OCR_DEV_ALLOW_ANONYMOUS 已开启：接口不做用户身份校验（按 IP 限流），"
            "仅限本地开发，请勿在云托管环境设置",
            file=sys.stderr,
            flush=True,
        )
    print(f"  本机接口: http://127.0.0.1:{args.port}/api/page-ocr", flush=True)
    if args.host == "0.0.0.0":
        print("  云端/容器模式：只接受来自微信云托管 callContainer 的请求", flush=True)
    else:
        print(
            "  本地调试：H5/开发者工具可用 OCR_DEV_ALLOW_ANONYMOUS=1 启动后自测；"
            "真机与线上只走微信云托管通道",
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

"""serve.py 安全 / 幂等 / 容量回归（不加载模型权重，使用 DummyEngine 走真实请求链路）。

运行：在 模型移交/代码 目录执行
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m unittest tests.test_serve_security -v

覆盖：身份头与匿名开关、CORS、multipart、限流、分片幂等与 owner 命名空间隔离、
坏分片数值（NaN/Infinity/1e309/bool/小数/超长整数）、像素上限（不解码 6000×4000
仅头部 PNG 即拒绝）、允许的大图先缩放再进引擎且坐标映射回原页、白场归一化 float32
方向正确、请求体上限、慢速 body 读超时、有界重推理队列与轻量接口互不饿死、
任务超时后容量不提前释放且迟到结果丢弃、request_queue_size 在 listen 前生效、
依赖钉版本一致。所有分片/队列测试都使用真实 page_job_worker（不再 monkeypatch）。
"""

import base64
import http.client
import io
import json
import os
import re
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import zlib
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

CODE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_ROOT = os.path.dirname(os.path.dirname(CODE_DIR))
if CODE_DIR not in sys.path:
    sys.path.insert(0, CODE_DIR)

import serve  # noqa: E402
from src import page_ocr  # noqa: E402


class DummyValidator:
    def __init__(self):
        self.words = {"abide"}

    def is_valid(self, text):
        return text.strip().lower() in self.words


class DummyEngine:
    """真实的 OcrEngine 接口替身：识别阶段可阻塞，返回固定框并把输入灰度图回传。"""

    def __init__(self):
        self.validator = DummyValidator()
        self.dict_entries = {"abide": ["əˈbaɪd", "遵守"]}
        self.block = False
        self.started = threading.Event()
        self.release = threading.Event()
        self.release.set()
        self.recognized_sizes = []
        self.last_image_path = ""

    def resolve_lexicon(self, lexicon_id):
        return None

    def recognize_page(self, image_path, layout, lexicon):
        self.last_image_path = str(image_path)
        with Image.open(image_path) as opened:
            gray = opened.convert("L").copy()
        self.recognized_sizes.append(gray.size)
        if self.block:
            self.started.set()
            self.release.wait(10)
        width, height = gray.size
        box = {
            "line": 1,
            "box": [20, 20, min(120, width), min(40, height)],
            "text": "abide",
            "text_raw": "abide",
            "confidence": 0.9,
            "corrected": False,
            "candidates": [],
        }
        return [box], gray


class QuietHandler(serve.OcrHandler):
    def log_message(self, fmt, *args):
        pass


def make_png(width, height):
    """生成小体积的真实灰度 PNG（不是仅头部），用于走完整预处理链路。"""
    image = Image.new("L", (width, height), 255)
    ImageDraw.Draw(image).rectangle([0, 0, min(30, width - 1), min(10, height - 1)], fill=0)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def make_header_only_png(width, height):
    """只有 IHDR/IEND 的最小 PNG：Pillow 能读出尺寸，但任何像素解码都会失败。"""

    def chunk(tag, payload):
        return (
            struct.pack(">I", len(payload))
            + tag
            + payload
            + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IEND", b"")
    )


class ServeSecurityTests(unittest.TestCase):
    def setUp(self):
        self._reset_globals()
        self._servers = []
        self.server = self.make_server()
        self.port = self.server.server_address[1]

    def tearDown(self):
        for server, thread, engine in reversed(self._servers):
            engine.release.set()
            engine.block = False
            try:
                server.shutdown()
            finally:
                server.server_close()
            thread.join(timeout=5)
        self._reset_globals()

    @staticmethod
    def _reset_globals():
        with serve.STATE_LOCK:
            serve.UPLOAD_STATE.clear()
            serve.JOB_STATE.clear()
            serve.JOB_TICKETS.clear()
            serve.RATE_STATE.clear()

    def make_server(self, engine=None, max_outstanding=serve.MAX_PENDING_JOBS, worker_count=1):
        engine = engine or DummyEngine()
        server = serve.OcrHTTPServer(
            ("127.0.0.1", 0),
            QuietHandler,
            max_outstanding=max_outstanding,
            worker_count=worker_count,
        )
        server.engine = engine
        server.cors_origin = ""
        server.allow_anonymous = False
        thread = threading.Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
        )
        thread.start()
        self._servers.append((server, thread, engine))
        return server

    def request(self, method, path, data=None, headers=None, raw=None, server=None, timeout=20):
        server = server or self.server
        body = raw
        headers = dict(headers or {})
        if data is not None:
            body = json.dumps(data).encode("utf-8")
            headers.setdefault("Content-Type", "application/json")
        req = urllib.request.Request(
            f"http://127.0.0.1:{server.server_address[1]}{path}",
            data=body,
            method=method,
            headers=headers,
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw_body = resp.read()
                return (
                    resp.status,
                    json.loads(raw_body.decode("utf-8")) if raw_body else None,
                    dict(resp.headers),
                )
        except urllib.error.HTTPError as exc:
            raw_body = exc.read()
            return (
                exc.code,
                json.loads(raw_body.decode("utf-8")) if raw_body else None,
                dict(exc.headers),
            )

    def wait_job(self, job_id, owner, server=None, timeout=15):
        server = server or self.server
        last = None
        deadline = time.time() + timeout
        while time.time() < deadline:
            status, payload, _ = self.request(
                "GET",
                f"/api/page-ocr-result/{job_id}",
                headers={"X-WX-OPENID": owner},
                server=server,
            )
            last = (status, payload)
            if status == 200 and payload.get("status") in ("done", "error"):
                return payload
            time.sleep(0.03)
        self.fail(f"任务 {job_id} 未在 {timeout}s 内进入终态: {last}")

    @staticmethod
    def chunk_body(upload_id, index, total, content):
        return {
            "upload_id": upload_id,
            "chunk_index": index,
            "chunk_total": total,
            "chunk_base64": base64.b64encode(content).decode("ascii"),
            "layout": "wordbook",
            "lexicon_id": "cizhuhui",
            "filename": "page.png",
        }

    # ------------------------------------------------------------------ 身份 / CORS / multipart
    def test_health_is_minimal_and_has_security_headers(self):
        status, payload, headers = self.request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(payload, {"ok": True, "service": "cizhuhui-ocr"})
        self.assertEqual(headers.get("Cache-Control"), "no-store")
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertNotIn("Access-Control-Allow-Origin", headers)

    def test_business_request_requires_injected_openid(self):
        data = {"words": ["abide"]}
        status, payload, _ = self.request("POST", "/api/word-lookup", data=data)
        self.assertEqual(status, 401)
        self.assertIn("缺少微信身份信息", payload["error"])
        # 拒绝的请求不应消耗限流额度
        self.assertEqual(serve.RATE_STATE.get("lookup:ip:127.0.0.1"), None)

        status, payload, _ = self.request(
            "POST", "/api/word-lookup", data=data, headers={"X-WX-OPENID": "user-a"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["items"][0]["translation"], "遵守")

    def test_anonymous_mode_only_when_explicitly_enabled(self):
        self.server.allow_anonymous = True
        status, _, _ = self.request("POST", "/api/word-lookup", data={"words": ["abide"]})
        self.assertEqual(status, 200)
        self.assertIn("lookup:ip:127.0.0.1", serve.RATE_STATE)

    def test_cors_only_when_explicitly_configured(self):
        origin = "http://127.0.0.1:5173"
        status, _, headers = self.request("OPTIONS", "/api/page-ocr", headers={"Origin": origin})
        self.assertEqual(status, 204)
        self.assertNotIn("Access-Control-Allow-Origin", headers)

        server = self.make_server()
        server.cors_origin = origin
        status, _, headers = self.request(
            "OPTIONS", "/api/page-ocr", headers={"Origin": origin}, server=server
        )
        self.assertEqual(status, 204)
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), origin)
        self.assertEqual(headers.get("Access-Control-Allow-Methods"), "GET, POST, OPTIONS")
        self.assertIn("Content-Type", headers.get("Access-Control-Allow-Headers", ""))

        status, payload, headers = self.request(
            "POST",
            "/api/word-lookup",
            data={"words": ["abide"]},
            headers={"X-WX-OPENID": "user-cors"},
            server=server,
        )
        self.assertEqual(status, 200, payload)
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), origin)

    def test_multipart_upload_runs_real_validation(self):
        png = make_png(200, 80)
        boundary = "----cizhuhui-test-boundary"
        parts = []
        for name, value in (("layout", "wordbook"), ("lexicon_id", "cizhuhui")):
            parts.append(
                (
                    f"--{boundary}\r\n"
                    f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
                    f"{value}\r\n"
                ).encode()
            )
        parts.append(
            (
                f"--{boundary}\r\n"
                'Content-Disposition: form-data; name="image"; filename="page.png"\r\n'
                "Content-Type: image/png\r\n\r\n"
            ).encode()
            + png
            + b"\r\n"
        )
        parts.append(f"--{boundary}--\r\n".encode())
        headers = {
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "X-WX-OPENID": "user-mp",
        }
        status, payload, _ = self.request(
            "POST", "/api/page-ocr", raw=b"".join(parts), headers=headers
        )
        self.assertEqual(status, 200, payload)
        self.assertEqual((payload["width"], payload["height"]), (200, 80))
        self.assertEqual(payload["words"][0]["text"], "abide")
        self.assertEqual(payload["words"][0]["box"], [20, 20, 120, 40])

        # 坏 multipart 应是 400，不能是未捕获异常导致的 500
        status, payload, _ = self.request(
            "POST",
            "/api/page-ocr",
            raw=b"not multipart at all",
            headers={
                "Content-Type": "multipart/form-data; boundary=nope",
                "X-WX-OPENID": "user-mp",
            },
        )
        self.assertEqual(status, 400, payload)
        self.assertEqual(payload.get("error"), "缺少 image 字段")

    # ------------------------------------------------------------------ 图片上限 / 预缩放 / 归一化
    def test_oversized_header_rejected_before_decode(self):
        self.assertEqual(serve.MAX_IMAGE_PIXELS, 8_000_000)
        huge = make_header_only_png(6000, 4000)
        status, payload, _ = self.request(
            "POST",
            "/api/page-ocr",
            data={
                "image_base64": base64.b64encode(huge).decode("ascii"),
                "layout": "wordbook",
            },
            headers={"X-WX-OPENID": "huge-user"},
        )
        self.assertEqual(status, 400, payload)
        self.assertEqual(payload.get("error"), "图片分辨率过大（最多 800 万像素），请压缩后再试")
        # 只读图片头就拒绝，引擎（以及 Pillow 像素解码）从未被调用
        self.assertEqual(self.server.engine.recognized_sizes, [])

    def test_pixel_limit_boundary_accepts_8mp_and_rejects_above(self):
        temp_paths = []
        try:
            for width, height, expect_ok in ((4000, 2000, True), (4001, 2000, False)):
                fd, name = tempfile.mkstemp(suffix=".png")
                os.close(fd)  # Windows 上必须关闭 mkstemp 的句柄，否则无法删除/重开
                path = Path(name)
                temp_paths.append(path)
                path.write_bytes(make_header_only_png(width, height))
                if expect_ok:
                    serve.validate_image_file(path)  # 8,000,000 恰好等于上限，允许
                else:
                    with self.assertRaisesRegex(ValueError, "800 万像素"):
                        serve.validate_image_file(path)
        finally:
            for path in temp_paths:
                path.unlink(missing_ok=True)

    def test_large_allowed_page_is_downscaled_before_engine_and_boxes_remapped(self):
        # 3000×2000 = 6MP，低于 8MP 上限但超过 MAX_PAGE_SIDE；真实 PNG 走完整 HTTP 链路。
        png = make_png(3000, 2000)
        self.assertLess(len(png), 2_000_000)
        status, payload, _ = self.request(
            "POST",
            "/api/page-ocr",
            data={"image_base64": base64.b64encode(png).decode("ascii")},
            headers={"X-WX-OPENID": "big-ok"},
            timeout=60,
        )
        self.assertEqual(status, 200, payload)
        self.assertEqual((payload["width"], payload["height"]), (3000, 2000))
        # 引擎拿到的是缩放后的图：最长边 2400 → 2400×1600，而不是 3000×2000
        self.assertEqual(self.server.engine.recognized_sizes, [(2400, 1600)])
        self.assertEqual(payload["words"][0]["box"], [25, 25, 150, 50])
        self.assertEqual(payload["words"][0]["text"], "abide")
        # 预处理临时文件在请求结束后已清理
        self.assertFalse(Path(self.server.engine.last_image_path).exists())

    def test_normalize_illumination_float32_and_color_direction(self):
        gray = np.full((120, 160), 250, dtype=np.uint8)
        gray[30:50, 40:100] = 30
        before = gray.copy()
        out = page_ocr.normalize_illumination(gray)
        self.assertEqual(out.dtype, np.float32)
        self.assertEqual(out.shape, gray.shape)
        np.testing.assert_array_equal(gray, before)  # 不原地改写输入
        self.assertLess(float(out[40, 60]), 40.0)  # 白底上的深色字仍应是深色
        self.assertGreater(float(out[5, 5]), 230.0)  # 空白纸面仍应是亮色
        self.assertGreaterEqual(float(out.min()), 0.0)
        self.assertLessEqual(float(out.max()), 255.0)

    # ------------------------------------------------------------------ 分片 / 数值 / 隔离
    def test_chunk_numeric_fields_reject_non_finite_and_garbage(self):
        cases = [
            '{"upload_id":"bad-num","chunk_index":NaN,"chunk_total":3,"chunk_base64":"eA=="}',
            '{"upload_id":"bad-num","chunk_index":1e309,"chunk_total":3,"chunk_base64":"eA=="}',
            '{"upload_id":"bad-num","chunk_index":Infinity,"chunk_total":3,"chunk_base64":"eA=="}',
            '{"upload_id":"bad-num","chunk_index":0,"chunk_total":-Infinity,"chunk_base64":"eA=="}',
            '{"upload_id":"bad-num","chunk_index":0.5,"chunk_total":3,"chunk_base64":"eA=="}',
            '{"upload_id":"bad-num","chunk_index":true,"chunk_total":3,"chunk_base64":"eA=="}',
            '{"upload_id":"bad-num","chunk_index":null,"chunk_total":3,"chunk_base64":"eA=="}',
            '{"upload_id":"bad-num","chunk_index":"' + "9" * 40 + '","chunk_total":3,"chunk_base64":"eA=="}',
        ]
        headers = {"Content-Type": "application/json", "X-WX-OPENID": "bad-num-user"}
        for raw in cases:
            with self.subTest(raw=raw[:80]):
                status, payload, _ = self.request(
                    "POST", "/api/page-ocr-chunk", raw=raw.encode("utf-8"), headers=headers
                )
                self.assertEqual(status, 400, payload)
                self.assertEqual(payload.get("error"), "chunk_index / chunk_total 必须是整数")
        # 全部在进入分片状态机前被拒：没有遗留上传状态
        self.assertEqual(serve.UPLOAD_STATE, {})

    def test_chunk_last_piece_retry_returns_same_job_and_real_worker_completes(self):
        header = {"X-WX-OPENID": "user-a"}
        png = make_png(200, 80)
        body = self.chunk_body("upload-idem-1", 0, 1, png)
        status, first, _ = self.request(
            "POST", "/api/page-ocr-chunk", data=body, headers=header
        )
        self.assertEqual(status, 200, first)
        self.assertTrue(first.get("job_id"))
        status, second, _ = self.request(
            "POST", "/api/page-ocr-chunk", data=body, headers=header
        )
        self.assertEqual(status, 200, second)
        self.assertEqual(second.get("job_id"), first["job_id"])
        self.assertEqual(len(serve.JOB_STATE), 1)

        result = self.wait_job(first["job_id"], "user-a")
        self.assertEqual(result.get("status"), "done", result)
        self.assertEqual(result["result"]["width"], 200)
        self.assertEqual(result["result"]["words"][0]["text"], "abide")

        # 换人查询必须 404 且不泄露任务是否存在
        status, _other, _ = self.request(
            "GET",
            f"/api/page-ocr-result/{first['job_id']}",
            headers={"X-WX-OPENID": "user-b"},
        )
        self.assertEqual(status, 404)
        status, _missing, _ = self.request(
            "GET", "/api/page-ocr-result/not-a-real-job", headers=header
        )
        self.assertEqual(status, 404)

    def test_upload_id_belongs_to_owner_namespace_without_existence_oracle(self):
        png = make_png(200, 80)
        encoded = base64.b64encode(png).decode("ascii")
        mid = len(encoded) // 2
        chunks = [encoded[:mid], encoded[mid:]]
        upload_id = "upload-idem-2"

        first = {
            "upload_id": upload_id,
            "chunk_index": 0,
            "chunk_total": 2,
            "chunk_base64": chunks[0],
        }
        status, payload, _ = self.request(
            "POST", "/api/page-ocr-chunk", data=first, headers={"X-WX-OPENID": "user-a"}
        )
        self.assertEqual(status, 200, payload)
        self.assertEqual(payload.get("received"), 1)

        # user-b 用同一个 upload_id：这是 b 自己命名空间里的全新上传，响应与陌生 upload_id 完全一致
        other = dict(first, chunk_index=1, chunk_base64=chunks[1])
        status_b, payload_b, _ = self.request(
            "POST", "/api/page-ocr-chunk", data=other, headers={"X-WX-OPENID": "user-b"}
        )
        self.assertEqual(status_b, 200, payload_b)
        self.assertEqual(payload_b.get("received"), 1)
        status_c, payload_c, _ = self.request(
            "POST",
            "/api/page-ocr-chunk",
            data=dict(other, upload_id="fresh-unrelated-id"),
            headers={"X-WX-OPENID": "user-c"},
        )
        self.assertEqual(status_c, 200, payload_c)
        self.assertEqual(payload_b, payload_c)
        self.assertNotIn("冲突", json.dumps(payload_b, ensure_ascii=False))

        # a 的未完成上传没有被 b 污染：a 补上第 2 片即可完成并拿到自己的任务
        status, payload, _ = self.request(
            "POST", "/api/page-ocr-chunk", data=other, headers={"X-WX-OPENID": "user-a"}
        )
        self.assertEqual(status, 200, payload)
        self.assertTrue(payload.get("job_id"))
        key_a = serve.upload_state_key("user-a", upload_id)
        key_b = serve.upload_state_key("user-b", upload_id)
        self.assertNotEqual(key_a, key_b)
        with serve.STATE_LOCK:
            self.assertEqual(serve.UPLOAD_STATE[key_a]["chunks"], {})
            self.assertEqual(len(serve.UPLOAD_STATE[key_b]["chunks"]), 1)
        result = self.wait_job(payload["job_id"], "user-a")
        self.assertEqual(result.get("status"), "done", result)

    def test_upload_state_bounded_per_owner(self):
        header = {"X-WX-OPENID": "user-a"}
        chunk = base64.b64encode(b"x").decode("ascii")

        def send(upload_id):
            body = {
                "upload_id": upload_id,
                "chunk_index": 0,
                "chunk_total": 3,
                "chunk_base64": chunk,
            }
            return self.request("POST", "/api/page-ocr-chunk", data=body, headers=header)

        for upload_id in ("u-1", "u-2", "u-3"):
            status, payload, _ = send(upload_id)
            self.assertEqual(status, 200, payload)
        # 同一用户最多保留 MAX_ACTIVE_UPLOADS_PER_OWNER 个未完成上传，最旧的被淘汰
        self.assertNotIn(serve.upload_state_key("user-a", "u-1"), serve.UPLOAD_STATE)
        self.assertIn(serve.upload_state_key("user-a", "u-2"), serve.UPLOAD_STATE)
        self.assertIn(serve.upload_state_key("user-a", "u-3"), serve.UPLOAD_STATE)
        self.assertLessEqual(len(serve.UPLOAD_STATE), serve.MAX_ACTIVE_UPLOADS_PER_OWNER)

    def test_active_upload_cap_rejects_new_owner_when_full(self):
        chunk = base64.b64encode(b"x").decode("ascii")
        for index in range(serve.MAX_ACTIVE_UPLOADS):
            body = {
                "upload_id": f"cap-{index}",
                "chunk_index": 0,
                "chunk_total": 3,
                "chunk_base64": chunk,
            }
            status, _, _ = self.request(
                "POST",
                "/api/page-ocr-chunk",
                data=body,
                headers={"X-WX-OPENID": f"owner-{index}"},
            )
            self.assertEqual(status, 200)
        body = {
            "upload_id": "cap-final",
            "chunk_index": 0,
            "chunk_total": 3,
            "chunk_base64": chunk,
        }
        status, payload, _ = self.request(
            "POST", "/api/page-ocr-chunk", data=body, headers={"X-WX-OPENID": "owner-other"}
        )
        self.assertEqual(status, 429)
        self.assertIn("上传任务过多", payload["error"])

    def test_sync_ocr_endpoints_are_rate_limited_per_openid(self):
        # 不带 image_base64 的 JSON：通过身份与限流后会在解析阶段返回 400
        for _ in range(serve.RATE_LIMIT_OCR_PER_MIN):
            status, _, _ = self.request(
                "POST", "/api/page-ocr", data={}, headers={"X-WX-OPENID": "user-a"}
            )
            self.assertEqual(status, 400)
        status, payload, _ = self.request(
            "POST", "/api/page-ocr", data={}, headers={"X-WX-OPENID": "user-a"}
        )
        self.assertEqual(status, 429)
        self.assertIn("识别过于频繁", payload["error"])
        # 另一个用户不受影响
        status, _, _ = self.request(
            "POST", "/api/page-ocr", data={}, headers={"X-WX-OPENID": "user-b"}
        )
        self.assertEqual(status, 400)

    # ------------------------------------------------------------------ 请求体限额 / 超时
    def test_slow_body_times_out_and_oversized_light_bodies_are_rejected(self):
        # 超限 Content-Length 在读取 body 前即拒绝；故意不发送 body，不占测试内存
        for path, limit in (
            ("/api/word-lookup", serve.MAX_LOOKUP_BODY_BYTES),
            ("/api/page-ocr-chunk", serve.MAX_CHUNK_BODY_BYTES),
        ):
            with self.subTest(path=path):
                conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
                try:
                    conn.putrequest("POST", path)
                    conn.putheader("X-WX-OPENID", "body-limit-user")
                    conn.putheader("Content-Type", "application/json")
                    conn.putheader("Content-Length", str(limit + 1))
                    conn.endheaders()
                    resp = conn.getresponse()
                    self.assertEqual(resp.status, 413)
                    payload = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(payload.get("error"), "请求体过大")
                finally:
                    conn.close()

        # 读 body 的总截止时间：声明 100 字节但只发 1 字节，约 0.2s 后应收到 408 并断开
        old_timeout = serve.BODY_READ_TIMEOUT_SECONDS
        serve.BODY_READ_TIMEOUT_SECONDS = 0.2
        try:
            started = time.monotonic()
            with socket.create_connection(("127.0.0.1", self.port), timeout=5) as sock:
                sock.sendall(
                    (
                        "POST /api/word-lookup HTTP/1.1\r\n"
                        "Host: 127.0.0.1\r\n"
                        "X-WX-OPENID: slow-body-user\r\n"
                        "Content-Type: application/json\r\n"
                        "Content-Length: 100\r\n"
                        "\r\n"
                        "{"
                    ).encode("utf-8")
                )
                data = b""
                while True:
                    part = sock.recv(4096)
                    if not part:
                        break
                    data += part
            elapsed = time.monotonic() - started
            head, _, body = data.partition(b"\r\n\r\n")
            self.assertIn(b" 408 ", head.split(b"\r\n", 1)[0])
            self.assertEqual(json.loads(body.decode("utf-8")).get("error"), "读取请求超时")
            self.assertLess(elapsed, 4.0)
            self.assertGreaterEqual(elapsed, 0.15)
        finally:
            serve.BODY_READ_TIMEOUT_SECONDS = old_timeout

        # 超时只影响那一个慢连接，服务仍可正常响应
        status, _, _ = self.request("GET", "/api/health")
        self.assertEqual(status, 200)

    # ------------------------------------------------------------------ 重推理有界队列 / 超时容量
    def test_heavy_queue_is_bounded_but_light_endpoints_stay_responsive(self):
        engine = DummyEngine()
        engine.block = True
        engine.release.clear()
        server = self.make_server(engine=engine, max_outstanding=4, worker_count=1)
        png = make_png(200, 80)
        encoded = base64.b64encode(png).decode("ascii")

        sync_results = {}

        def run_sync():
            sync_results["first"] = self.request(
                "POST",
                "/api/page-ocr",
                data={"image_base64": encoded, "layout": "wordbook"},
                headers={"X-WX-OPENID": "heavy-a"},
                server=server,
                timeout=30,
            )

        first_thread = threading.Thread(target=run_sync, daemon=True)
        first_thread.start()
        self.assertTrue(engine.started.wait(5), "同步识别未进入 worker")

        # 重推理阻塞期间，词典查询仍能快速返回（不共享 REQUEST_SLOTS）
        started = time.monotonic()
        status, payload, _ = self.request(
            "POST",
            "/api/word-lookup",
            data={"words": ["abide"]},
            headers={"X-WX-OPENID": "light-a"},
            server=server,
            timeout=5,
        )
        self.assertEqual(status, 200, payload)
        self.assertLess(time.monotonic() - started, 3.0)

        # 再排 3 个真实异步整页任务，占满 4 个容量（1 个运行中 + 3 个排队）
        jobs = []
        for index in range(3):
            owner = f"chunk-busy-{index}"
            status, payload, _ = self.request(
                "POST",
                "/api/page-ocr-chunk",
                data=self.chunk_body(f"busy-{index}", 0, 1, png),
                headers={"X-WX-OPENID": owner},
                server=server,
            )
            self.assertEqual(status, 200, payload)
            jobs.append((payload["job_id"], owner))
        with serve.STATE_LOCK:
            self.assertEqual(
                sum(1 for job in serve.JOB_STATE.values() if job.get("status") == "pending"), 3
            )

        # 容量满：新的整页/同步重推理被 429 拒绝，但轻量查询依然可用
        status, payload, _ = self.request(
            "POST",
            "/api/page-ocr-chunk",
            data=self.chunk_body("busy-overflow", 0, 1, png),
            headers={"X-WX-OPENID": "chunk-busy-over"},
            server=server,
        )
        self.assertEqual(status, 429, payload)
        self.assertIn("服务繁忙", payload["error"])
        payload = None
        status, payload, _ = self.request(
            "POST",
            "/api/page-ocr",
            data={"image_base64": encoded},
            headers={"X-WX-OPENID": "heavy-over"},
            server=server,
            timeout=10,
        )
        self.assertEqual(status, 429, payload)
        status, payload, _ = self.request(
            "POST",
            "/api/word-lookup",
            data={"words": ["abide"]},
            headers={"X-WX-OPENID": "light-b"},
            server=server,
        )
        self.assertEqual(status, 200, payload)

        # 放行引擎：阻塞的同步请求恢复；异步任务按序完成且都通过真实 page_job_worker
        engine.release.set()
        engine.block = False
        first_thread.join(timeout=20)
        self.assertIn("first", sync_results, "同步识别线程未结束")
        status, payload, _ = sync_results["first"]
        self.assertEqual(status, 200, payload)
        self.assertEqual(payload["width"], 200)
        for job_id, owner in jobs:
            result = self.wait_job(job_id, owner, server=server, timeout=15)
            self.assertEqual(result.get("status"), "done", result)
            self.assertEqual(result["result"]["width"], 200)
            self.assertEqual(result["result"]["words"][0]["text"], "abide")

        # 所有任务结束后容量恢复（结果由 worker 完成才释放）
        status, payload, _ = self.request(
            "POST",
            "/api/page-ocr",
            data={"image_base64": encoded},
            headers={"X-WX-OPENID": "heavy-after"},
            server=server,
            timeout=15,
        )
        self.assertEqual(status, 200, payload)

    def test_timed_out_job_discards_late_result_and_holds_capacity_until_worker_ends(self):
        engine = DummyEngine()
        engine.block = True
        engine.release.clear()
        server = self.make_server(engine=engine, max_outstanding=1, worker_count=1)
        png = make_png(200, 80)
        owner = "slow-owner"
        status, payload, _ = self.request(
            "POST",
            "/api/page-ocr-chunk",
            data=self.chunk_body("timeout-upload", 0, 1, png),
            headers={"X-WX-OPENID": owner},
            server=server,
        )
        self.assertEqual(status, 200, payload)
        job_id = payload["job_id"]
        self.assertTrue(engine.started.wait(5), "worker 未开始执行旧任务")
        with serve.STATE_LOCK:
            ticket = serve.JOB_TICKETS.get(job_id)
            serve.JOB_STATE[job_id]["created_at"] = (
                time.time() - serve.PENDING_JOB_TIMEOUT_SECONDS - 5
            )
        self.assertIsNotNone(ticket)

        # 轮询会清理超时任务：对外状态变 error，不再声称 pending 或 done
        status, payload, _ = self.request(
            "GET",
            f"/api/page-ocr-result/{job_id}",
            headers={"X-WX-OPENID": owner},
            server=server,
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload.get("status"), "error")
        self.assertEqual(payload.get("error"), "识别超时，请重试")
        self.assertNotIn("result", payload)

        # 旧 worker 仍在 engine.lock 内阻塞：唯一名额不能因为超时而提前释放
        status, payload, _ = self.request(
            "POST",
            "/api/page-ocr-chunk",
            data=self.chunk_body("while-blocked", 0, 1, png),
            headers={"X-WX-OPENID": "other-owner"},
            server=server,
        )
        self.assertEqual(status, 429, payload)
        self.assertIn("服务繁忙", payload["error"])

        # 放行旧 worker：等待它真正结束（ticket 在任务返回后完成）
        engine.release.set()
        engine.block = False
        self.assertTrue(ticket.wait(5), "旧 worker 未在放行后结束")
        # 容量此时才释放：新任务可以受理并完成（极小竞态内重试 429）
        fresh = None
        for _ in range(80):
            status, payload, _ = self.request(
                "POST",
                "/api/page-ocr-chunk",
                data=self.chunk_body("after-release", 0, 1, png),
                headers={"X-WX-OPENID": "after-owner"},
                server=server,
            )
            if status == 200:
                fresh = payload
                break
            self.assertEqual(status, 429, payload)
            time.sleep(0.01)
        self.assertIsNotNone(fresh, "worker 真正结束后容量未释放")
        fresh_result = self.wait_job(fresh["job_id"], "after-owner", server=server, timeout=15)
        self.assertEqual(fresh_result.get("status"), "done", fresh_result)

        # 旧任务的迟到结果必须被丢弃：任务表与 API 都仍是 error，没有 result
        with serve.STATE_LOCK:
            old_job = dict(serve.JOB_STATE[job_id])
        self.assertEqual(old_job.get("status"), "error")
        self.assertNotIn("result", old_job)
        status, payload, _ = self.request(
            "GET",
            f"/api/page-ocr-result/{job_id}",
            headers={"X-WX-OPENID": owner},
            server=server,
        )
        self.assertEqual(payload.get("status"), "error")
        self.assertNotIn("result", payload)

    def test_request_queue_size_applies_before_listen(self):
        self.assertIn("request_queue_size", serve.OcrHTTPServer.__dict__)
        self.assertEqual(serve.OcrHTTPServer.request_queue_size, 64)

        class RecordingServer(serve.OcrHTTPServer):
            def server_activate(self):
                # listen() 发生时读到的就是 64，而不是构造后/启动后才补赋的值
                self.backlog_seen_at_listen = self.request_queue_size
                super().server_activate()

        server = RecordingServer(("127.0.0.1", 0), QuietHandler)
        try:
            self.assertEqual(server.backlog_seen_at_listen, 64)
            self.assertEqual(server.request_queue_size, 64)
        finally:
            server.server_close()


class InferenceQueueTests(unittest.TestCase):
    def test_capacity_covers_running_and_queued_until_real_completion(self):
        queue = serve.InferenceQueue(max_outstanding=2, worker_count=1)
        started = threading.Event()
        release = threading.Event()
        ran = []
        try:
            first = queue.submit(lambda: (started.set(), release.wait(5), "one")[2])
            self.assertTrue(started.wait(5))
            second = queue.submit(lambda: ran.append("second"))
            self.assertTrue(second.cancel_if_queued())
            with self.assertRaises(serve.RateLimitError):
                queue.submit(lambda: ran.append("overflow"))
            # 取消尚在排队的首项不会释放它的容量，直到 worker 真正跳过它
            release.set()
            self.assertTrue(first.wait(5))
            self.assertEqual(first.result(), "one")
            self.assertTrue(second.wait(5))
            third = None
            deadline = time.time() + 5
            while time.time() < deadline:
                try:
                    third = queue.submit(lambda: "third")
                    break
                except serve.RateLimitError:
                    time.sleep(0.01)
            self.assertIsNotNone(third, "worker 跳过取消任务后容量未释放")
            self.assertTrue(third.wait(5))
            self.assertEqual(third.result(), "third")
            self.assertEqual(ran, [])  # 取消的任务体和被拒的任务体都没有执行
        finally:
            release.set()
            queue.stop()


class DependencyPinTests(unittest.TestCase):
    def test_pillow_pin_is_consistent_across_requirements_dockerfile_ci(self):
        paths = [
            os.path.join(CODE_DIR, "requirements.txt"),
            os.path.join(os.path.dirname(CODE_DIR), "Dockerfile"),
            os.path.join(REPO_ROOT, ".github", "workflows", "ci.yml"),
        ]
        for path in paths:
            with self.subTest(path=path):
                text = Path(path).read_text(encoding="utf-8")
                pins = re.findall(r"Pillow==([0-9.]+)", text, flags=re.IGNORECASE)
                self.assertTrue(pins, f"{path} 未钉住 Pillow 版本")
                for version in pins:
                    # 12.3.0 有已知安全公告；只接受 13.0.0 及以上的安全版本
                    self.assertGreaterEqual(tuple(map(int, version.split("."))), (13, 0, 0))

    def test_pillow_13_requires_python_311_in_runtime_and_ci(self):
        # Pillow 13.0.0 的元数据为 requires-python >=3.11（已实测 PyPI：12.x 仅到 12.3.0，无 3.10 修复版）。
        # 因此 Docker 基础镜像与 CI 的 Python 必须一起 >=3.11，否则安装会直接失败。
        dockerfile = Path(os.path.join(os.path.dirname(CODE_DIR), "Dockerfile")).read_text(
            encoding="utf-8"
        )
        match = re.search(r"^FROM\s+python:(\d+)\.(\d+)", dockerfile, flags=re.MULTILINE)
        self.assertIsNotNone(match, "Dockerfile 未找到 FROM python:X.Y")
        self.assertGreaterEqual((int(match.group(1)), int(match.group(2))), (3, 11))

        ci = Path(os.path.join(REPO_ROOT, ".github", "workflows", "ci.yml")).read_text(
            encoding="utf-8"
        )
        versions = re.findall(r"python-version:\s*['\"]?(\d+)\.(\d+)", ci)
        self.assertTrue(versions, "ci.yml 未找到 python-version")
        for major, minor in versions:
            self.assertGreaterEqual((int(major), int(minor)), (3, 11))


if __name__ == "__main__":
    unittest.main()

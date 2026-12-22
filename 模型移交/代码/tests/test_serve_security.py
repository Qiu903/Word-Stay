"""serve.py 安全/幂等回归（不需要加载模型，使用 DummyEngine）。

运行：在 模型移交/代码 目录执行
    D:\\Miniconda2\\envs\\skl_env\\python.exe -m unittest tests.test_serve_security -v
"""

import base64
import json
import os
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

CODE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if CODE_DIR not in sys.path:
    sys.path.insert(0, CODE_DIR)

import serve  # noqa: E402


class DummyValidator:
    def __init__(self):
        self.words = {"abide"}

    def is_valid(self, text):
        return text.strip().lower() in self.words


class DummyEngine:
    def __init__(self):
        self.validator = DummyValidator()
        self.dict_entries = {"abide": ["əˈbaɪd", "遵守"]}

    def resolve_lexicon(self, lexicon_id):
        return None


def fake_worker(engine, job_id, fields, image):
    with serve.STATE_LOCK:
        serve.JOB_STATE[job_id].update(
            {
                "status": "done",
                "ok": True,
                "result": {"ok": True, "words": [], "filtered_count": 0},
                "finished_at": time.time(),
            }
        )


class QuietHandler(serve.OcrHandler):
    def log_message(self, fmt, *args):
        pass


class ServeSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._orig_worker = serve.page_job_worker
        serve.page_job_worker = fake_worker
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        cls.server.daemon_threads = True
        cls.server.engine = DummyEngine()
        cls.server.cors_origin = ""
        cls.server.allow_anonymous = False
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        serve.page_job_worker = cls._orig_worker

    def setUp(self):
        with serve.STATE_LOCK:
            serve.UPLOAD_STATE.clear()
            serve.JOB_STATE.clear()
            serve.RATE_STATE.clear()
        self.server.allow_anonymous = False

    def request(self, method, path, data=None, headers=None):
        body = None
        headers = dict(headers or {})
        if data is not None:
            body = json.dumps(data).encode("utf-8")
            headers.setdefault("Content-Type", "application/json")
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=body,
            method=method,
            headers=headers,
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8")), dict(resp.headers)
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8")), dict(exc.headers)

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

    def test_chunk_last_piece_retry_returns_same_job(self):
        header = {"X-WX-OPENID": "user-a"}
        chunk = base64.b64encode(b"fake-image").decode("ascii")
        body = {
            "upload_id": "upload-idem-1",
            "chunk_index": 0,
            "chunk_total": 1,
            "chunk_base64": chunk,
            "layout": "wordbook",
            "lexicon_id": "cizhuhui",
            "filename": "page.jpg",
        }
        status, first, _ = self.request("POST", "/api/page-ocr-chunk", data=body, headers=header)
        self.assertEqual(status, 200, first)
        self.assertTrue(first.get("job_id"))
        status, second, _ = self.request("POST", "/api/page-ocr-chunk", data=body, headers=header)
        self.assertEqual(status, 200, second)
        self.assertEqual(second.get("job_id"), first["job_id"])
        self.assertEqual(len(serve.JOB_STATE), 1)

        # 轮询到完成（fake_worker 很快），换人查询必须 404 且不泄露任务是否存在
        for _ in range(20):
            status, result, _ = self.request(
                "GET", f"/api/page-ocr-result/{first['job_id']}", headers=header
            )
            if result.get("status") == "done":
                break
            time.sleep(0.05)
        self.assertEqual(status, 200)
        self.assertEqual(result.get("status"), "done")
        status, other, _ = self.request(
            "GET",
            f"/api/page-ocr-result/{first['job_id']}",
            headers={"X-WX-OPENID": "user-b"},
        )
        self.assertEqual(status, 404)
        status, missing, _ = self.request(
            "GET", "/api/page-ocr-result/not-a-real-job", headers=header
        )
        self.assertEqual(status, 404)

    def test_upload_id_belongs_to_one_owner(self):
        # 两片拼起来必须是合法 base64（完整内容 b"abcdef"）
        chunks = ["YWJj", "ZGVm"]
        first = {
            "upload_id": "upload-idem-2",
            "chunk_index": 0,
            "chunk_total": 2,
            "chunk_base64": chunks[0],
        }
        status, payload, _ = self.request(
            "POST", "/api/page-ocr-chunk", data=first, headers={"X-WX-OPENID": "user-a"}
        )
        self.assertEqual(status, 200, payload)
        self.assertEqual(payload.get("received"), 1)

        stolen = dict(first, chunk_index=1, chunk_base64=chunks[1])
        status, payload, _ = self.request(
            "POST", "/api/page-ocr-chunk", data=stolen, headers={"X-WX-OPENID": "user-b"}
        )
        self.assertEqual(status, 400)
        self.assertIn("upload_id 冲突", payload["error"])

        status, payload, _ = self.request(
            "POST", "/api/page-ocr-chunk", data=stolen, headers={"X-WX-OPENID": "user-a"}
        )
        self.assertEqual(status, 200, payload)
        self.assertTrue(payload.get("job_id"))
        self.assertEqual(serve.UPLOAD_STATE["upload-idem-2"]["chunks"], {})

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
        self.assertNotIn("u-1", serve.UPLOAD_STATE)
        self.assertIn("u-2", serve.UPLOAD_STATE)
        self.assertIn("u-3", serve.UPLOAD_STATE)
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


if __name__ == "__main__":
    unittest.main()

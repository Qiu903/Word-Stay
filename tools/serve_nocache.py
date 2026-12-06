# -*- coding: utf-8 -*-
"""本地开发服务器：所有响应禁用缓存，避免改完页面后看到旧版本。

用法：
    python tools/serve_nocache.py
    python tools/serve_nocache.py 8091 prototype

默认监听 127.0.0.1:8090，根目录是 prototype/。
"""

from __future__ import annotations

import functools
import http.server
import os
import sys
from pathlib import Path


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        self.send_header("Clear-Site-Data", '"cache"')
        super().end_headers()

    def send_head(self):
        # 忽略浏览器的条件请求，永远返回完整文件，不返回 304
        for header in ("If-Modified-Since", "If-None-Match"):
            if header in self.headers:
                del self.headers[header]
        return super().send_head()


def main() -> int:
    root = Path(__file__).resolve().parent.parent / "prototype"
    port = 8090
    if len(sys.argv) > 1:
        port = int(sys.argv[1])
    if len(sys.argv) > 2:
        root = Path(sys.argv[2]).resolve()

    handler = functools.partial(NoCacheHandler, directory=str(root))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    print("词住会开发服务器：http://127.0.0.1:%d/  （不缓存）" % port)
    print("目录：%s" % root)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

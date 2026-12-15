"""Run the pinned annotation service and record its actual HTTP traffic."""
from __future__ import annotations

import http.client
import http.server
from contextlib import ExitStack
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
from urllib.parse import parse_qs, urlsplit
import urllib.error
import urllib.request


class RealAnnotationApi:
    def __init__(self, root: Path, work: Path, site, port: int, *, login: str = "browser-check"):
        self.root = root
        self.site = site
        self.work = work / "annotation-api"
        self.work.mkdir(parents=True, exist_ok=True)
        self.requests: list[dict] = []
        self.drop_next_write_response = False
        self.service = None
        self.log = None
        self.http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with ExitStack() as startup:
            self._httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), _AnnotationForwarder)
            startup.callback(self._httpd.server_close)
            self.port = self._httpd.server_port
            self._httpd.owner = self
            startup.callback(self.stop_service)
            self.reset(login)
            self.thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
            self.thread.start()
            startup.pop_all()

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    @property
    def stored(self) -> list[dict]:
        return json.loads((self.data / "store.json").read_text(encoding="utf-8"))["annotations"]

    def reset(self, login: str = "browser-check") -> None:
        self.stop_service()
        self.data = Path(tempfile.mkdtemp(dir=self.work))
        self.start_service(login)
        self.requests.clear()
        self.drop_next_write_response = False

    def restart(self, login: str) -> None:
        self.stop_service()
        self.start_service(login)

    def start_service(self, login: str = "browser-check") -> None:
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", int(os.environ.get("AIPM_TEST_ANNOTATION_SERVICE_PORT", "0"))))
            self.service_port = listener.getsockname()[1]
        self.log = (self.data / "service.log").open("a", encoding="utf-8")
        # 这份环境由用例完全决定,不从启动它的 shell 继承任何变量:继承会把开发机上的
        # ANTHROPIC_API_KEY 这类凭据带进服务,让判分 provider 由「未配置」变成「可用」,
        # 真实调用失败后返回 503 highlight_unavailable,前端据此冷却 30 秒,页面上连续
        # 的自动判分请求就会被压掉。PATH 与 HOME 留给 Node 解析命令与缓存。
        env = {
            "PATH": os.environ.get("PATH", ""),
            "HOME": os.environ.get("HOME", ""),
            "HOST": "127.0.0.1",
            "PORT": str(self.service_port),
            "DATA_DIR": str(self.data),
            "DEV_AUTH_BYPASS": "true",
            "DEV_AUTH_LOGIN": login,
            "SITE_BASE": self.site.base,
            "ALLOWED_ORIGINS": self.site.base,
            "RETURN_ORIGINS": self.site.base,
            "SEARCH_INDEX_URL": self.site.base + "/search/search_index.json",
            "TMPDIR": str(self.work),
            # 判分 provider 显式留空:这一层要的是「未配置」那条通路,前端对它不设冷却。
            # 空串也挡住 annotation-server/.env 里的同名变量(Node 的 loadEnvFile 不覆盖
            # 已存在的环境变量)。
            "HIGHLIGHT_JUDGE_PRIMARY": "llm",
            "HIGHLIGHT_JUDGE_FALLBACK": "none",
            "TYPESAFE_API_KEY": "",
            "ANTHROPIC_API_KEY": "",
            "ANTHROPIC_BASE_URL": "",
        }
        self.service = subprocess.Popen(["node", "--import", "tsx", "src/server.ts"],
                                        cwd=self.root / "annotation-server", env=env,
                                        stdout=self.log, stderr=subprocess.STDOUT)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if self.service.poll() is not None:
                self.stop_service()
                raise RuntimeError((self.data / "service.log").read_text(encoding="utf-8"))
            try:
                with self.http.open(f"http://127.0.0.1:{self.service_port}/healthz", timeout=1):
                    break
            except (urllib.error.URLError, TimeoutError):
                time.sleep(0.1)
        else:
            self.stop_service()
            raise RuntimeError("annotation service readiness timeout")

    def login(self) -> dict:
        request = urllib.request.Request(self.base + "/api/auth/dev", data=b"{}",
                                         headers={"Content-Type": "application/json"})
        with self.http.open(request, timeout=10) as response:
            return json.load(response)

    def writes(self) -> list[dict]:
        return [request for request in self.requests
                if request["method"] == "POST" and request["path"] == "/api/annotations"]

    def logins(self) -> list[dict]:
        return [request for request in self.requests if request["path"] == "/api/auth/github/start"]

    def stop_service(self) -> None:
        if self.service is not None:
            self.service.terminate()
            self.service.wait(timeout=15)
            self.log.close()
            self.service = None

    def close(self) -> None:
        self._httpd.shutdown()
        self._httpd.server_close()
        self.thread.join()
        self.stop_service()


class _AnnotationForwarder(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def forward(self):
        owner = self.server.owner
        payload = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        headers = {name: value for name, value in self.headers.items()
                   if name.lower() not in {"host", "connection", "content-length", "transfer-encoding"}}
        upstream = http.client.HTTPConnection("127.0.0.1", owner.service_port, timeout=30)
        upstream.request(self.command, self.path, payload, headers)
        response = upstream.getresponse()
        body = response.read()
        parts = urlsplit(self.path)
        owner.requests.append({"method": self.command, "path": parts.path,
                               "params": {key: values[0] for key, values in parse_qs(parts.query).items()},
                               "body": json.loads(payload) if payload else {},
                               "authorization": self.headers.get("Authorization", ""),
                               "permit": self.headers.get("X-Annotation-Permit", ""),
                               "status": response.status})
        if self.command == "POST" and parts.path == "/api/annotations" and owner.drop_next_write_response:
            owner.drop_next_write_response = False
            self.close_connection = True
            self.connection.shutdown(socket.SHUT_RDWR)
            self.connection.close()
        else:
            self.send_response(response.status)
            for name, value in response.getheaders():
                if name.lower() not in {"connection", "content-length", "transfer-encoding"}:
                    self.send_header(name, value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        upstream.close()

    do_GET = forward
    do_POST = forward
    do_PUT = forward
    do_PATCH = forward
    do_DELETE = forward
    do_OPTIONS = forward

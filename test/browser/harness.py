"""AI-PM 浏览器用例的公共底座(2026-09-23)。

这些用例跑真实浏览器,文件名不以 `test_` 开头,所以不在 `uv run python3 -m unittest`
的默认发现范围内 —— 默认门禁要保持零浏览器依赖。显式跑:

    uv run python3 test/browser/run.py

底座做三件事:

- **建站**:`mkdocs build` 出一份真的 `site/`(hooks 注入的 `?v=` 都在里面,与线上
  同一条构建路径)。要比对旧版本时,用 `git archive` 取那个提交的源码树另建一份。
- **服务**:一个静态文件服务,根目录可以中途换掉 —— **换根不换端口**,浏览器那边
  始终是同一个 origin。缓存升级那条用例靠的就是这一点。
- **链路**:记录代理将请求发送给明确授权的真实模型端点，响应原样转发。
  Agent 使用站点构建生成的索引，批注服务使用独立目录。
"""
from __future__ import annotations

import hashlib
import http.server
import io
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import unittest
import urllib.request
from contextlib import ExitStack
from http import HTTPStatus
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from bs4 import BeautifulSoup

from model_provider import RealModel
from annotation_service import RealAnnotationApi

ROOT = Path(__file__).resolve().parents[2]
WORK = Path(os.environ.get("AIPM_TEST_WORK_DIR", ROOT / "meta" / "browser")).resolve()
AGENT_SERVER = ROOT / "agent-server"


def trace_http(event: str, **fields) -> None:
    destination = os.environ.get("AIPM_TEST_HTTP_TRACE")
    if destination:
        with Path(destination).open("a", encoding="utf-8") as stream:
            stream.write(json.dumps({"event": event, "time": time.time(),
                                     "pid": os.getpid(), **fields}) + "\n")

def requested_port(name: str) -> int:
    value = os.environ.get(name)
    if value is None:
        return 0
    port = int(value)
    if not 1 <= port <= 65535:
        raise ValueError(f"invalid loopback port: {name}")
    return port


def configured_port(name: str) -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", requested_port(name)))
        return listener.getsockname()[1]


def run(cmd: list[str], cwd: Path = ROOT, **kwargs) -> subprocess.CompletedProcess:
    """跑一条命令,非零退出就地抛出 —— 建站失败要立刻看见。"""
    return subprocess.run(cmd, cwd=str(cwd), check=True, **kwargs)


def build_site(out: Path, ref: str | None = None) -> Path:
    """建一份站到 out。

    ref 为空时建当前工作区;给了 ref(提交号或分支)就先把那个提交的源码树取出来
    另建一份 —— 缓存升级那条用例要先造出「用户升级前已经缓存过的那一版」。
    """
    # 发布检查提供本轮的新构建。每组保留独立副本，测试写入的资源只在组内可见。
    if ref is None and os.environ.get("AIPM_TEST_BUILT_SITE"):
        site = Path(os.environ["AIPM_TEST_BUILT_SITE"]).resolve()
        if not (site / "index.html").is_file() or not (site / "search/search_index.json").is_file():
            raise RuntimeError(f"Incomplete site build: {site}")
        if out.resolve() == site or out.resolve() in site.parents or site in out.resolve().parents:
            raise ValueError(f"Overlapping build directories: {site}, {out}")
        if out.exists():
            shutil.rmtree(out)
        return shutil.copytree(site, out)

    config = ROOT / "mkdocs.yml"
    if ref is not None:
        src = WORK / f"src-{ref[:8]}"
        shutil.rmtree(src, ignore_errors=True)
        src.mkdir(parents=True)
        archive = run(["git", "archive", ref], capture_output=True)
        subprocess.run(["tar", "-x", "-C", str(src)], input=archive.stdout, check=True)
        # 主题是子模块,全量 clone 在每个工作区各一份:旧源码树里链过去即可
        # (git archive 会留下一个空的子模块目录,先让位)
        shutil.rmtree(src / "mkdocs-material", ignore_errors=True)
        (src / "mkdocs-material").symlink_to(ROOT / "mkdocs-material")
        config = src / "mkdocs.yml"

    shutil.rmtree(out, ignore_errors=True)
    run([sys.executable, "-m", "mkdocs", "build", "-q", "-f", str(config), "-d", str(out)])
    if not (out / "index.html").is_file():
        raise RuntimeError(f"建站没有产出 index.html:{out}")
    return out


#: 「读不完的资源」每次往套接字里推多少字节。
STREAM_CHUNK = 64 * 1024


class _Stream:
    """一份「读不完」的响应:交给取源那份远超上限的字节,交给页面自己那次 `<img>`
    加载的是一张正常的图。

    分两次给是为了量得准 —— 浏览器自己那次加载与取源那次请求的是同一个地址,混在
    一起就分不出取源这一步到底读了多少。区分按 `Sec-Fetch-Mode`:取源发的是
    `cors`(页面代码自己发的 fetch),`<img>` 发的是 `no-cors`。

    不按 `Sec-Fetch-Dest` 分,虽然那个头看着更直白:Service Worker 接管之后,
    `<img>` 那次加载是 SW 拿拦截到的请求重新发起的,而**重新发起时 destination
    是空的**(`Sec-Fetch-Dest: empty`)—— 两份内容会发错,而错的那一份(超大的)
    正好让「取源读了多少」量出个假数。`Sec-Fetch-Mode` 在这次重新发起里原样保留。
    """

    def __init__(self, body: bytes, loader: bytes, content_type: str):
        self.body = body
        self.loader = loader
        self.content_type = content_type


class _Truncated:
    """一份「读到一半就断」的响应:`body` 是响应头里 `Content-Length` 声明的那一份,
    实际只写出去一半。取源那边读到的是 `reader.read()` 拒绝 —— 请求成功、头拿到
    了、正文中途失败,与「根本取不到这张图」是两种不同的情形。

    `loader` 与 `_Stream` 同一个用处:页面自己那次 `<img>` 加载拿到的是一张正常的
    图,否则按钮所在的容器量不出尺寸、点不着。"""

    def __init__(self, body: bytes, loader: bytes):
        self.body = body
        self.loader = loader


class _Sequence:
    """同一个地址,第 n 次请求给第 n 份字节(用完之后一直是最后那份)。

    「这份响应是从缓存里拿的,还是从服务端拿的」没有别的接口可问 —— 字节自己就是
    答案:拿到第 n 份,说明服务端被问过第 n 次;拿到旧的那一份,说明它来自缓存。
    Service Worker 的缓存策略是「接没接管一条请求」,量的就是这个。"""

    def __init__(self, bodies: list[bytes], content_type: str):
        self.bodies = bodies
        self.content_type = content_type


#: 站点响应头按**项目部署约定**给:生产站 aipm.ac 走 GitHub Pages,源站把
#: Cache-Control 钉成这一个(docs/service-worker.js 与 netlify.toml 里都记着同一句;
#: Netlify 预览另有 netlify.toml 那张「先宽后窄」的路径表)。这里不把 HTTP 缓存统一
#: 关掉 —— 关掉之后「换个根目录就换一版构建」这件事在测试里根本不存在,量的就不是
#: 线上那条路。
CACHE_CONTROL = "public, max-age=600"

#: 取源那条请求的标记头,与 docs/_static/js/chart-context.js 和 docs/service-worker.js
#: 里的那一对是同一对(头名在 Headers 里不分大小写,这里写小写)。用例按它认出
#: 「页面上真正发出去的那条取源请求」,而不是只在字节上推断。
SOURCE_FETCH_HEADER = "x-aipm-source-fetch"
SOURCE_FETCH_VALUE = "chart-context"


class _Handler(http.server.SimpleHTTPRequestHandler):
    """静态文件。多几处:按路径覆盖 Content-Type(「类型限制」那条用例要一个名字
    像图、内容不是图的东西)、按路径回 302(「跨源重定向」那条用例)、按路径流式
    写一份读不完的响应(「读取过程限额」那条用例)、按路径每次换一份字节(「放行
    范围」与「带着旧缓存升级」那两条用例)。"""

    #: 客户端中途取消时,写阻塞在这个上限上就该放手 —— 不让一条用例把整个跑挂住。
    timeout = 20
    protocol_version = "HTTP/1.1"

    def __init__(self, request, client_address, server):
        super().__init__(request, client_address, server, directory=str(server.root))

    def parse_request(self):
        # 同一连接可能跨越站点升级，每个请求单独选择根目录和响应内容。
        self.directory = str(self.server.root)
        self.local_document_bytes = None
        return super().parse_request()

    def guess_type(self, path):
        override = getattr(self.server, "content_types", {})
        bare = self.path.split("?", 1)[0]
        if bare in override:
            return override[bare]
        return super().guess_type(path)

    def send_head(self):
        target = Path(self.translate_path(self.path))
        if target.is_dir():
            target = target / "index.html"
        if self.server.local_api is None or target.suffix != ".html" or not target.is_file():
            return super().send_head()
        document = BeautifulSoup(target.read_text(encoding="utf-8"), "html.parser")
        if document.head is None:
            raise ValueError("test document has no head")
        bootstrap = document.new_tag("script", attrs={"data-aipm-test-api": ""})
        bootstrap.string = "window.__aipmLocalApi=" + json.dumps(self.server.local_api) + ";"
        document.head.insert(0, bootstrap)
        self.local_document_bytes = str(document).encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(self.local_document_bytes)))
        self.end_headers()
        return io.BytesIO(self.local_document_bytes)

    def send_header(self, keyword, value):
        """`Last-Modified` 不发:它是文件 mtime,而两份构建的 mtime 先后由建站顺序
        决定,与谁新谁旧无关 —— 换根之后新一版的文件完全可能更旧,浏览器按它回来
        一问,服务端就照着回 304,新的那份字节永远换不上。校验符只由内容定(ETag),
        内容变了校验符就变,这正是线上 CDN 的行为。"""
        if keyword.lower() == "last-modified":
            return
        super().send_header(keyword, value)

    def end_headers(self):
        if getattr(self.server, "cors", False):
            self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store" if self.local_document_bytes is not None else CACHE_CONTROL)
        etag = self._etag()
        if etag is not None:
            self.send_header("ETag", etag)
        super().end_headers()

    def _etag(self) -> str | None:
        """这个地址此刻那一份字节的校验符(路径上没有文件就不发)。"""
        if self.local_document_bytes is not None:
            return '"' + hashlib.sha1(self.local_document_bytes).hexdigest() + '"'
        target = Path(self.translate_path(self.path))
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            return None
        return '"' + hashlib.sha1(target.read_bytes()).hexdigest() + '"'

    def log_request(self, code="-", size="-"):
        """每次响应都记一笔(路径 + 状态 + 带回来的校验条件):用例要问的是「这一次
        刷新,服务端有没有被问过、答的是哪一份」。"""
        self.server.requests.append(
            {
                "path": self.path.split("?", 1)[0],
                "query": self.path.split("?", 1)[1] if "?" in self.path else "",
                "status": int(code) if str(code).isdigit() else 0,
                "if_none_match": self.headers.get("If-None-Match"),
                "if_modified_since": self.headers.get("If-Modified-Since"),
                "source_fetch": self.headers.get(SOURCE_FETCH_HEADER),
            }
        )
        trace_http("response", port=self.server.server_address[1],
                   client=self.client_address, path=self.path, status=str(code))

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        target = self.server.redirects.get(path)
        if target is not None:
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", target)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        stream = self.server.streams.get(path)
        if stream is not None:
            self._stream(path, stream)
            return
        truncated = self.server.truncated.get(path)
        if truncated is not None:
            self._truncate(path, truncated)
            return
        sequence = self.server.sequences.get(path)
        if sequence is not None:
            self._sequence(path, sequence)
            return
        super().do_GET()

    def _sequence(self, path: str, sequence: "_Sequence") -> None:
        """第 n 次请求给第 n 份字节 —— 「这份响应是从缓存里拿的,还是从服务端拿的」
        靠字节本身分辨。"""
        served = self.server.sequence_hits.get(path, 0)
        self.server.sequence_hits[path] = served + 1
        self._write_all(sequence.bodies[min(served, len(sequence.bodies) - 1)], sequence.content_type)

    def _stream(self, path: str, stream: _Stream) -> None:
        if self.headers.get("Sec-Fetch-Mode") == "no-cors":
            self._write_all(stream.loader, stream.content_type)
            return
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", stream.content_type)
        self.send_header("Content-Length", str(len(stream.body)))
        self.end_headers()
        written = 0
        try:
            while written < len(stream.body):
                self.wfile.write(stream.body[written : written + STREAM_CHUNK])
                self.wfile.flush()
                written += STREAM_CHUNK
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            # 客户端把这条响应断了 —— 正是「超限就地取消」要留下的证据
            self.server.stream_aborted[path] = True
            self.close_connection = True
        finally:
            self.server.stream_written[path] = written

    def _truncate(self, path: str, truncated: _Truncated) -> None:
        """响应头照发,正文只给一半就断:读的过程中失败的那条路。

        `Content-Length` 说的是整份,实际写出去一半,客户端因此拿到的是
        `ERR_CONTENT_LENGTH_MISMATCH` —— 取源那边 `reader.read()` 会拒绝。
        页面自己那次 `<img>` 加载照旧给 `loader`(见 `_Truncated`)。"""
        if self.headers.get("Sec-Fetch-Mode") == "no-cors":
            self._write_all(truncated.loader, "image/png")
            return
        body = truncated.body
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "image/png")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body[: len(body) // 2])
        self.wfile.flush()
        self.close_connection = True

    def _write_all(self, body: bytes, content_type: str) -> None:
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True

    def log_message(self, *args):  # 用例自己会报关键信息,不必刷访问日志
        pass


class _StaticServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128

    def get_request(self):
        request, address = super().get_request()
        trace_http("accept", port=self.server_address[1], client=address)
        return request, address

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            trace_http("connection_close", port=self.server_address[1], client=client_address)

    def handle_error(self, request, client_address):
        trace_http("handler_error", port=self.server_address[1], client=client_address)
        super().handle_error(request, client_address)


class StaticSite:
    """一个静态文件服务。

    `serve(root)` 换根,端口不动 —— 对浏览器来说还是同一个 origin,Service Worker、
    Cache Storage、localStorage 全都留着。这正是「老用户升级」与「换了个新端口再看
    一眼」的区别所在;HTTP 缓存也照线上那份约定活着(见 CACHE_CONTROL),换根之后
    新一版能不能拿到,由服务和浏览器自己按线上那套规则决定。

    `cors=True` 的实例给每个响应加 `Access-Control-Allow-Origin: *` —— 「同源地址
    重定向到允许 CORS 的跨域资源」那条用例需要一台**真的会放行**的跨域服务器,否则
    挡住那一步的是 CORS,而不是被测的那道判断。"""

    def __init__(
        self,
        root: Path,
        content_types: dict[str, str] | None = None,
        cors: bool = False,
    ):
        self.root = Path(root)
        self.content_types = content_types or {}
        self.cors = cors
        self.redirects: dict[str, str] = {}
        self.streams: dict[str, _Stream] = {}
        self.truncated: dict[str, bytes] = {}
        self.sequences: dict[str, _Sequence] = {}
        self.sequence_hits: dict[str, int] = {}
        self.stream_written: dict[str, int] = {}
        self.stream_aborted: dict[str, bool] = {}
        self.requests: list[dict] = []
        self.httpd = _StaticServer(("127.0.0.1", 0), _Handler)
        self.httpd.root = self.root
        self.httpd.content_types = self.content_types
        self.httpd.cors = self.cors
        self.httpd.redirects = self.redirects
        self.httpd.streams = self.streams
        self.httpd.truncated = self.truncated
        self.httpd.sequences = self.sequences
        self.httpd.sequence_hits = self.sequence_hits
        self.httpd.stream_written = self.stream_written
        self.httpd.stream_aborted = self.stream_aborted
        self.httpd.requests = self.requests
        self.httpd.local_api = None
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        trace_http("listen", port=self.port, root=str(self.root),
                   backlog=self.httpd.request_queue_size, thread=self.thread.ident)

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def serve(self, root: Path) -> None:
        """换根。同一个监听套接字,同一个端口。"""
        self.root = Path(root)
        self.httpd.root = self.root

    def set_local_api(self, endpoints: dict[str, str]) -> None:
        if set(endpoints) != {"agent", "annotation"}:
            raise ValueError("test endpoints require agent and annotation")
        for endpoint in endpoints.values():
            parsed = urlsplit(endpoint)
            if (parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or not parsed.port or
                    parsed.username or parsed.password or parsed.path not in {"", "/"} or
                    parsed.query or parsed.fragment):
                raise ValueError("test endpoint must be a loopback origin")
        self.httpd.local_api = dict(endpoints)

    def write(self, relpath: str, data: bytes, content_type: str | None = None) -> str:
        """往当前根目录里放一份用例素材,返回它的站内路径。"""
        target = self.root / relpath
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        if content_type is not None:
            self.content_types["/" + relpath] = content_type
        return "/" + relpath

    def redirect(self, relpath: str, target: str, content_type: str | None = None) -> str:
        """一个 302 到 target 的站内路径。target 可以是另一个 origin 上的地址。"""
        path = "/" + relpath
        self.redirects[path] = target
        if content_type is not None:
            self.content_types[path] = content_type
        return path

    def stream(self, relpath: str, body: bytes, loader: bytes, content_type: str) -> str:
        """一份「读不完」的资源,返回它的站内路径。

        `loader` 是页面自己那次 `<img>` 加载拿到的内容(一张正常的图):它必须能正常
        显示,否则按钮所在的容器量不出尺寸。"""
        path = "/" + relpath
        self.streams[path] = _Stream(body, loader, content_type)
        return path

    def truncate(self, relpath: str, body: bytes, loader: bytes) -> str:
        """一份「读到一半就断」的资源,返回它的站内路径。

        `body` 是响应头里 `Content-Length` 声明的那一份,实际只写出去一半;`loader`
        是页面自己那次 `<img>` 加载拿到的正常图(见 `_Truncated`)。"""
        path = "/" + relpath
        self.truncated[path] = _Truncated(body, loader)
        return path

    def sequence(self, relpath: str, bodies: list[bytes], content_type: str) -> str:
        """一份「每问一次换一份字节」的资源,返回它的站内路径(见 `_Sequence`)。"""
        path = "/" + relpath
        self.sequences[path] = _Sequence(bodies, content_type)
        return path

    def reset_sequence(self, path: str) -> None:
        """把「问到第几次」归零。同一个类里的几条用例共用这一台服务,计数器会跟着
        串到后一条用例上 —— 每条用例自己开头归零。"""
        self.sequence_hits[path] = 0

    def sequence_count(self, path: str) -> int:
        """这个地址被服务端问到过几次 —— 没被问过就是没被问过,缓存接管了它。"""
        return self.sequence_hits.get(path, 0)

    def requests_for(self, path: str) -> list[dict]:
        """服务端收到的、路径等于 path 的那些请求(带状态与校验条件)。"""
        return [r for r in self.requests if r["path"] == path]

    def bytes_read_by_fetch(self, path: str) -> int:
        """取源那一步从这份响应里实际读走的字节数。"""
        return self.stream_written.get(path, 0)

    def was_cancelled(self, path: str) -> bool:
        """这条响应写到一半被客户端断掉了没有。"""
        return self.stream_aborted.get(path, False)

    def close(self) -> None:
        trace_http("shutdown_begin", port=self.port)
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join()
        trace_http("shutdown_end", port=self.port, thread_alive=self.thread.is_alive())


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class AnnotationApi(RealAnnotationApi):
    def __init__(self, site: StaticSite):
        super().__init__(ROOT, WORK, site, requested_port("AIPM_TEST_ANNOTATION_PORT"))


class AgentServer:
    """Run the actual Agent service with its local index and authorized provider."""

    def __init__(self, site: StaticSite, model: RealModel, max_turns: int = 2,
                 search_index_url: str | None = None, *, port: int | None = None):
        if port is None:
            port = configured_port("AIPM_TEST_AGENT_PORT")
        self.base = f"http://127.0.0.1:{port}"
        self.proc = subprocess.Popen(
            ["node", "--import", "tsx", "src/server.ts"],
            cwd=str(AGENT_SERVER),
            env={
                "PATH": _path_env(),
                "HOME": str(Path.home()),
                "PORT": str(port),
                "HOST": "127.0.0.1",
                "ANTHROPIC_API_KEY": model.api_key,
                "ANTHROPIC_BASE_URL": model.base,
                "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
                "SEARCH_INDEX_URL": search_index_url or f"{site.base}/search/search_index.json",
                "ALLOWED_ORIGINS": f"{site.base},http://localhost:{site.port}",
                "SITE_BASE": site.base,
                "MODEL": model.name,
                "MAX_TURNS": str(max_turns),
                "MAX_BUDGET_USD": "0.1",
                "DAILY_BUDGET_USD": "0",
                "SCRATCH_DIR": str(WORK / "scratch"),
                "TMPDIR": str(WORK),
                "INDEX_REFRESH_MS": "1800000",
            },
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        with ExitStack() as startup:
            startup.callback(self.close)
            self._wait_ready()
            startup.pop_all()

    def _wait_ready(self) -> None:
        for _ in range(600):
            if self.proc.poll() is not None:
                raise RuntimeError(f"agent-server 起不来:\n{self.proc.stdout.read()}")
            try:
                with urllib.request.urlopen(self.base + "/healthz", timeout=1) as res:
                    if res.status == 200:
                        return
            except OSError:
                pass
            threading.Event().wait(0.1)
        raise RuntimeError("agent-server 60 秒内没有就绪")

    def close(self) -> None:
        self.proc.terminate()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(timeout=10)


#: 被挡下来的记录的理由,只有这三种。每条认的都是**出处**:一条第三方错误的出处是
#: 「抛出它的那个脚本」,一条第三方资源失败记录的出处是「浏览器自己报的那个地址」,
#: 主题那句加载提示的出处是「主题自己那几份脚本」。消息里出现了别人的网址不算数 ——
#: 本站脚本抛出的错误里照样可以有别人的网址。
REASON_FOREIGN_SCRIPT = "third-party-script-error"
REASON_FOREIGN_RESOURCE = "third-party-resource-failed"
REASON_THEME_HINT = "theme-script-load-hint"

#: 主题自己那几份脚本在站点里的位置。`Invalid script: <地址>` 那句话由主题的
#: `watchScript` 抛出(mkdocs-material 的 browser/script/index.ts),它编进 bundle,
#: 所以**抛出位置**一定在这里。页面里的内联脚本、`_static/js/` 下我们自己的脚本
#: 都在这个位置之外 —— 它们抛一句形状一样的错,照旧算我们的失败。
THEME_SCRIPT_PREFIX = "/assets/javascripts/"

#: 浏览器自己报「资源没加载成」的那句话的形状(Chromium 的 console.error)。
#: 页面代码弄不出它、也删不掉它 —— 网络层没成,浏览器就报一条。
LOAD_FAILURE_PREFIX = "Failed to load resource: "

#: 主题的脚本加载器取不到脚本时抛的那句话的**全部**内容(见 mkdocs-material 的
#: browser/script/index.ts)。认的是这个形状:`Invalid script: <那个地址>`。
INVALID_SCRIPT_RE = re.compile(r"^Invalid script: (\S+)$")

#: 堆栈里的一帧:`at fn (http://host/path:1:2)` 或 `at http://host/path:1:2`。
_STACK_FRAME_RE = re.compile(r"(https?://[^\s()]+?):\d+:\d+")

#: 没写端口时按协议补上的那个端口。
_DEFAULT_PORTS = {"http": 80, "https": 443}


def origin_of(url: str | None) -> tuple[str, str, int] | None:
    """一个地址的出处:(协议, 主机, 端口)。严格按这三样比,不做字符串前缀比较 ——
    `http://127.0.0.1:1234.example.com/` 与 `http://127.0.0.1:1234` 是两台机器。

    解析不出来的(空串、相对地址、`blob:`、端口不是数字)返回 None:取不到出处也
    就说不出「它在别人那里」,调用方按「出处无法确认」处理。"""
    if not url:
        return None
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return None
    if not parts.scheme or not parts.hostname:
        return None
    if port is None:
        port = _DEFAULT_PORTS.get(parts.scheme.lower())
        if port is None:
            return None
    return (parts.scheme.lower(), parts.hostname.lower(), port)


#: Ancillary endpoint failures remain classified by their exact origin.
#: Each ignored record still verifies its reason and source in assert_no_page_errors.
AMBIENT_ORIGINS = tuple(
    origin
    for origin in (
        origin_of("https://api.github.com"),
        origin_of("https://giscus.app"),
        origin_of("https://umami.nvc.ac"),
    )
    if origin is not None
)


def assert_no_page_errors(
    case: unittest.TestCase,
    browser: "Browser",
    expected_load_failures: tuple[str, ...] = (),
    expected_ignored: tuple[tuple[str, str], ...] = (),
) -> None:
    """这条通路自己这一侧没有异常 —— 连同**被挡下来的那些记录**一起断言。

    挡下来的记录逐项核:理由只有三种;指出的那个地址确实在别人那里(按 origin 比);
    而且那个地址在**这条记录自己身上**找得到 —— 过滤器不能凭空造一个地址出来。
    `expected_ignored` 是这条用例知道会被挡下的那些(地址, 理由),与实际挡下的
    (底座外面那两处服务的记录除外,见 AMBIENT_ORIGINS)逐条对齐,多了少了都报出来:
    挡错一次,一条真实失败就被藏起来了。

    `expected_load_failures` 是**这条用例自己弄坏的那些地址**(「正文读到一半断掉」
    那份素材就是这样):资源没加载成时浏览器自己会报一条 console.error,页面代码
    既弄不出它、也删不掉它。声明的与实际报出来的必须一致 —— 声明了却没报出来,
    同样算这条用例站不住。"""
    errors, ignored, load_failures = browser.classify()

    case.assertEqual(
        tuple(expected_ignored),
        tuple(
            (entry["origin"], entry["reason"])
            for entry in ignored
            if not browser.is_ambient(entry["origin"])
        ),
        f"挡下来的记录与预期对不上;实际挡下的是 {ignored}",
    )
    for entry in ignored:
        case.assertIn(
            entry["reason"],
            (REASON_FOREIGN_SCRIPT, REASON_FOREIGN_RESOURCE, REASON_THEME_HINT),
            f"挡下来的记录理由不认识:{entry}",
        )
        case.assertTrue(
            browser.is_foreign(entry["origin"]),
            f"挡下来的记录指不出一个第三方地址:{entry}",
        )
        case.assertIn(
            entry["origin"],
            entry["line"],
            f"挡下来的记录里找不到它指的那个地址:{entry}",
        )

    broken = set(expected_load_failures)
    reported = {entry["url"] for entry in load_failures}
    case.assertEqual(
        sorted(broken),
        sorted(reported),
        f"用例自己弄坏的地址与实际报出来的对不上;浏览器实际报的是 {load_failures}",
    )
    tolerated = [entry["line"] for entry in load_failures if entry["url"] in broken]
    case.assertEqual(
        errors,
        tolerated,
        f"页面上有异常:{errors};用例自己弄坏的只有 {sorted(broken)},"
        f"它们能留下的是 {tolerated};被挡下的记录:{ignored}",
    )


class Browser:
    """一个 Chromium 与它的一个页面,顺带收页面上的报错。

    收到的异常分三类,分的时候只看**出处**:

    - 出处是本站或问答后端的,或者**根本解析不出出处**的 → 这一侧的真实失败;
      后者按失败计入 —— 「拿不准是不是别人的」不是放行的理由。
    - 出处确实在别人那里的 → 挡下,每条带得住事的地址与理由:
      - **第三方脚本抛出的错误**:堆栈第一帧(抛出它的那个脚本)不在本站与问答
        后端上;
      - **第三方资源加载失败**:浏览器自己报的那条,它报的地址是第三方的。
    - **主题那句加载提示**:出处是主题自己那几份脚本(见 `is_theme_script`),
      说的是别人、也有别人加载不成的证据 → 挡下。

    `also_ours` 是「在这个文件里也算这条通路自己的」那些地址(如自己起了夹具的批注
    服务):它们上面的报错因此计入失败,不再按第三方挡下。

    主题那个 CDN 取不到 mermaid 时抛的 `Invalid script: <CDN 地址>` 是唯一一条
    「出处在我们、说的是别人」的错误 —— 它抛在我们自己的 bundle 里。这一条要三样
    同时成立才挡下:抛出位置在主题自己的脚本里、消息里那个地址确实在别人那里、
    浏览器自己报过它没加载成。少一样就是我们的错误,照旧计入失败。"""

    def __init__(self, engine, base: str, service_workers: str = "allow", also_ours=(),
                 *, agent: str | None = None, annotation: str | None = None):
        agent = agent or f"http://127.0.0.1:{free_port()}"
        annotation = annotation or f"http://127.0.0.1:{free_port()}"
        self.annotation_origin = origin_of(annotation)
        self.context = engine.new_context(service_workers=service_workers)
        self.context.add_init_script(path=str(ROOT / "test/browser/block_external_uploads.js"))
        self.context.add_init_script(
            "window.__aipmLocalApi = " + json.dumps({"agent": agent, "annotation": annotation})
        )
        self.page = self.context.new_page()
        self.base = base
        self.ours = {
            o
            for o in (origin_of(base), origin_of(agent), *(origin_of(u) for u in also_ours))
            if o is not None
        }
        self.page_errors: list[dict] = []
        self.console_errors: list[dict] = []
        self.failed_requests: dict[str, str] = {}
        self.page.on("pageerror", self._on_pageerror)
        self.page.on("console", self._on_console)
        self.page.on("requestfailed", self._on_requestfailed)
        self.chat_bodies: list[dict] = []
        self.marked_requests: list[dict] = []
        self.page.on("request", self._on_request)

    def is_ours(self, url: str | None) -> bool:
        """这个地址是不是这条通路自己的:本站,或问答后端。"""
        origin = origin_of(url)
        return origin is not None and origin in self.ours

    def is_foreign(self, url: str | None) -> bool:
        """这个地址确实在别人那里。解析不出出处的一律不算 —— 那种情况计入失败。"""
        origin = origin_of(url)
        return origin is not None and origin not in self.ours

    def is_ambient(self, url: str | None) -> bool:
        """这个地址属于底座外面还会被碰到的那些服务(见 AMBIENT_ORIGINS)。"""
        origin = origin_of(url)
        return origin is not None and (origin == self.annotation_origin or origin in AMBIENT_ORIGINS)

    def is_theme_script(self, url: str | None) -> bool:
        """这个地址是不是主题自己那几份脚本。

        判的是**抛出位置**:地址得在本站上,并且路径是主题放自己脚本的地方
        (见 `THEME_SCRIPT_PREFIX`)。内联脚本与 `_static/js/` 下我们自己的脚本
        都抛不出堆栈第一帧在这里的错误 —— 页面代码写不出这个位置,所以它是可靠的。
        解析不出出处的(空串、堆栈里没有帧)一律不算,由调用方计入失败。"""
        origin = origin_of(url)
        if origin is None or origin not in self.ours:
            return False
        return urlsplit(url).path.startswith(THEME_SCRIPT_PREFIX)

    def _ignore(self, line: str, origin: str, reason: str) -> dict:
        return {"line": line, "origin": origin, "reason": reason}

    @staticmethod
    def _throw_origin(err) -> str:
        """抛出这条错误的脚本的地址:堆栈里的第一帧。

        只从第二行起找 —— 第一行是消息本身,而消息里可以出现任何网址(一条本站
        脚本抛出的错误里写着一个别人的地址,不能因此就算别人的)。堆栈里没有帧
        (非 Error 的值、被浏览器抹掉细节的跨域脚本)就返回空串,由调用方按「出处
        无法确认」计入失败。"""
        for line in (getattr(err, "stack", "") or "").splitlines()[1:]:
            found = _STACK_FRAME_RE.search(line)
            if found is not None:
                return found.group(1)
        return ""

    def _load_failed(self, url: str) -> bool:
        """浏览器自己报过这个地址没加载成:网络层失败,或者它自己打的那条
        console.error。两条都是浏览器给的,页面代码造不出来。"""
        if url in self.failed_requests:
            return True
        return any(
            entry["url"] == url and entry["text"].startswith(LOAD_FAILURE_PREFIX)
            for entry in self.console_errors
        )

    def _on_pageerror(self, err):
        stack = getattr(err, "stack", "") or ""
        named = INVALID_SCRIPT_RE.match(str(err))
        self.page_errors.append(
            {
                "line": f"pageerror: {err}\n{stack}" if stack else f"pageerror: {err}",
                "throw_origin": self._throw_origin(err),
                "named_url": named.group(1) if named is not None else "",
            }
        )

    def _on_requestfailed(self, request):
        self.failed_requests[request.url] = str(request.failure or "")
        trace_http("browser_request_failed", url=request.url,
                   failure=request.failure, timing=request.timing)

    def _on_console(self, msg):
        if msg.type != "error":
            return
        url = (msg.location or {}).get("url") or ""
        self.console_errors.append(
            {"line": f"console.error: {msg.text} [{url}]", "url": url, "text": msg.text}
        )

    def classify(self) -> tuple[list[str], list[dict], list[dict]]:
        """把收到的异常分成三份:这一侧的真实失败、挡下来的记录、浏览器自己报的
        「资源没加载成」。每次调用都从原始记录重算,判据只依赖记录本身。"""
        errors: list[str] = []
        ignored: list[dict] = []
        load_failures: list[dict] = []
        for entry in self.page_errors:
            if self.is_foreign(entry["throw_origin"]):
                ignored.append(
                    self._ignore(entry["line"], entry["throw_origin"], REASON_FOREIGN_SCRIPT)
                )
                continue
            if (
                self.is_theme_script(entry["throw_origin"])
                and self.is_foreign(entry["named_url"])
                and self._load_failed(entry["named_url"])
            ):
                ignored.append(
                    self._ignore(entry["line"], entry["named_url"], REASON_THEME_HINT)
                )
                continue
            errors.append(entry["line"])
        for entry in self.console_errors:
            if self.is_foreign(entry["url"]):
                ignored.append(
                    self._ignore(entry["line"], entry["url"], REASON_FOREIGN_RESOURCE)
                )
                continue
            if entry["text"].startswith(LOAD_FAILURE_PREFIX):
                load_failures.append(entry)
            errors.append(entry["line"])
        return errors, ignored, load_failures

    def _on_request(self, request):
        if request.method == "POST" and request.url.endswith("/api/chat"):
            payload = request.post_data
            if payload:
                self.chat_bodies.append(json.loads(payload))
            return
        marker = request.headers.get(SOURCE_FETCH_HEADER)
        if marker:
            self.marked_requests.append({"url": request.url, "value": marker})

    def goto(self, path: str):
        self.page.goto(self.base + path, wait_until="load")
        return self.page

    def close(self) -> None:
        self.context.close()


def _path_env() -> str:
    return os.environ.get("PATH", "/usr/bin:/bin:/usr/local/bin")

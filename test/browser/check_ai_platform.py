"""Exercise the unified server, its public model catalog and personal services."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from harness import ROOT, WORK, StaticSite, build_site
from service_ports import configured_port


class ReadingPlatformCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = WORK / "reading-platform"
        directory.mkdir(parents=True, exist_ok=True)
        data = Path(tempfile.mkdtemp(dir=directory))
        site = StaticSite(build_site(directory / "site"))
        cls.addClassCleanup(site.close)
        port = configured_port("AIPM_TEST_PLATFORM_PORT")
        cls.env = dict(os.environ, PREVIEW_SITE=site.base, PREVIEW_PORT=str(port))
        origin = f"http://127.0.0.1:{port}"
        env = {k: v for k, v in os.environ.items() if k in {
            "PATH", "HOME", "NODE_USE_ENV_PROXY", "NO_PROXY", "HTTP_PROXY", "HTTPS_PROXY",
            "AIPM_PROVIDER_DNS", "NODE_EXTRA_CA_CERTS", "LANG",
        }}
        env.update(HOST="127.0.0.1", PORT=str(port), DATA_DIR=str(data), TMPDIR=str(data),
                   DEV_AUTH_BYPASS="true", SITE_BASE=site.base, RETURN_ORIGINS=site.base,
                   ALLOWED_ORIGINS=site.base, SEARCH_INDEX_URL=site.base + "/search/search_index.json",
                   ANTHROPIC_API_KEY=os.environ["AIPM_REAL_MODEL_API_KEY"],
                   ANTHROPIC_BASE_URL=os.environ["AIPM_REAL_MODEL_BASE_URL"],
                   MODEL=os.environ["AIPM_REAL_MODEL_NAME"])
        log = (data / "service.log").open("w", encoding="utf-8")
        cls.addClassCleanup(log.close)
        service = subprocess.Popen(["node", str(ROOT / "aipm-server/main.ts")], cwd=data, env=env,
                                   stdout=log, stderr=subprocess.STDOUT)
        cls.addClassCleanup(service.wait, timeout=30)
        cls.addClassCleanup(service.terminate)
        http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if service.poll() is not None:
                raise RuntimeError(f"Unified server failed to start. See {log.name}")
            try:
                with http.open(origin + "/healthz", timeout=1) as response:
                    if not json.load(response)["ok"]:
                        raise RuntimeError("Unified server index unavailable")
                break
            except (urllib.error.URLError, TimeoutError):
                time.sleep(0.1)
        else:
            raise RuntimeError("Unified server readiness timeout")
        cls.http, cls.origin = http, origin

    def test_regular_session_cannot_manage_site(self):
        with self.http.open(self.origin + "/api/auth/dev", data=b"{}", timeout=5) as response:
            session = json.load(response)
        self.assertFalse(session["admin"])
        for method in ("GET", "POST"):
            request = urllib.request.Request(self.origin + "/api/admin/config", method=method,
                                             headers={"Authorization": "Bearer " + session["token"]})
            with self.assertRaises(urllib.error.HTTPError) as rejected:
                self.http.open(request, timeout=5)
            self.assertEqual(rejected.exception.code, 403)
            rejected.exception.close()

    def test_reading_features(self):
        subprocess.run([sys.executable, "test/browser/platform_acceptance.py"], cwd=ROOT,
                       env=self.env, timeout=540, check=True)

    def test_personal_service(self):
        subprocess.run([sys.executable, "test/browser/platform_personal.py"], cwd=ROOT,
                       env=self.env, timeout=300, check=True)

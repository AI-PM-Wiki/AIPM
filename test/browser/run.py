#!/usr/bin/env python3
"""跑 test/browser/ 下的浏览器用例。

    uv run python3 test/browser/run.py            # 全部
    uv run python3 test/browser/run.py chart      # 只跑名字里带 chart 的

浏览器用例刻意不进 `uv run python3 -m unittest` 的默认发现范围(那里的门禁是零浏览器
依赖的),所以要显式跑这一条。缺 Chromium 时先 `uv run playwright install chromium`。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


MODEL_CONFIG = ("AIPM_REAL_MODEL_API_KEY", "AIPM_REAL_MODEL_BASE_URL", "AIPM_REAL_MODEL_NAME")
OAUTH_CONFIG = ("AIPM_REAL_GITHUB_CLIENT_ID", "AIPM_REAL_GITHUB_CLIENT_SECRET", "AIPM_REAL_GITHUB_ID")
MODEL_MODULES = {
    "check_agent_annotation", "check_agent_confirmation", "check_agent_confirmation_real", "check_chart_flow",
    "check_ai_platform",
}
MODEL_DRAFT_METHODS = {
    "test_unsent_proposal_with_request_id_remains_editable_after_login_failure",
    "test_unknown_proposal_login_failure_retains_original_request",
    "test_unknown_proposal_retry_login_failure_keeps_text_selection",
}


def cases(suite):
    for test in suite:
        if isinstance(test, unittest.TestSuite):
            yield from cases(test)
        else:
            yield test


def discover(pattern="", *, module=None):
    loader = unittest.TestLoader()
    files = f"{module}.py" if module else f"check_*{pattern}*.py"
    suite = loader.discover(str(HERE), pattern=files, top_level_dir=str(HERE))
    if loader.errors:
        raise RuntimeError("\n".join(loader.errors))
    return list(cases(suite))


def requirements(test):
    module = type(test).__module__
    if module == "check_annotation_cache_consent":
        return "oauth", OAUTH_CONFIG
    if module in MODEL_MODULES or (module == "check_annotation_draft_real" and
                                  test._testMethodName in MODEL_DRAFT_METHODS):
        names = MODEL_CONFIG
        if test._testMethodName == "test_rejected_image_gets_actionable_feedback":
            names += ("AIPM_REAL_TEXT_ONLY_MODEL",)
        return "model", names
    return "independent", ()


def select_cases(tests, group, methods=()):
    selected = [test for test in tests if group in ("all", requirements(test)[0])
                and (not methods or test._testMethodName in methods)]
    missing = set(methods) - {test._testMethodName for test in selected}
    if missing:
        raise ValueError("Missing browser methods: " + ", ".join(sorted(missing)))
    return selected


class RecordingResult(unittest.TextTestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.records = []

    def addSuccess(self, test):
        super().addSuccess(test)
        self.records.append({"test": test.id(), "status": "passed"})

    def addFailure(self, test, err):
        super().addFailure(test, err)
        self.records.append({"test": test.id(), "status": "failed", "reason": str(err[1])})

    def addError(self, test, err):
        super().addError(test, err)
        self.records.append({"test": test.id(), "status": "failed", "reason": str(err[1])})

    def addSubTest(self, test, subtest, err):
        super().addSubTest(test, subtest, err)
        if err is not None:
            self.records.append({"test": test.id(), "subtest": subtest.id(), "status": "failed",
                                 "reason": str(err[1])})

    def addSkip(self, test, reason):
        super().addSkip(test, reason)
        self.records.append({"test": test.id(), "status": "skipped", "reason": reason})

    def report(self, group, pending):
        records = self.records + pending
        return {
            "group": group,
            "testsRun": self.testsRun,
            "successful": self.wasSuccessful() and not self.skipped and not pending,
            "counts": {status: sum(row["status"] == status for row in records)
                       for status in ("passed", "failed", "not_run", "skipped")},
            "records": records,
        }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("pattern", nargs="?", default="")
    parser.add_argument("--module", choices=sorted(path.stem for path in HERE.glob("check_*.py")))
    parser.add_argument("--method", action="append", default=[], help="Exact method in the selected module")
    parser.add_argument("--group", choices=("all", "independent", "model", "oauth"), default="all")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if args.module and args.pattern:
        parser.error("--module and pattern cannot be combined")
    if args.method and not args.module:
        parser.error("--method requires --module")
    selected = []
    pending = []
    tests = discover(args.pattern, module=args.module)
    for test in select_cases(tests, args.group, args.method):
        group, names = requirements(test)
        missing = [name for name in names if not os.environ.get(name)]
        if missing:
            pending.append({"test": test.id(), "group": group, "status": "not_run", "missing": missing})
        else:
            selected.append(test)
    if not selected and not pending:
        parser.error("No matching browser tests")
    result = unittest.TextTestRunner(verbosity=2, resultclass=RecordingResult).run(unittest.TestSuite(selected))
    recorded = {row["test"] for row in result.records}
    pending.extend({"test": test.id(), "status": "not_run", "reason": "no result from test fixture"}
                   for test in selected if test.id() not in recorded)
    for record in pending:
        reason = "missing " + ", ".join(record["missing"]) if "missing" in record else record["reason"]
        print(f"NOT RUN {record['test']}: {reason}")
    report = result.report(args.group, pending)
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({key: report[key] for key in ("group", "testsRun", "successful", "counts")}))
    return 0 if report["successful"] else 1


if __name__ == "__main__":
    sys.exit(main())

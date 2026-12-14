"""Run local PR checks and share successful browser results between identical Git trees."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, as_completed, wait
from importlib.metadata import version
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from test.browser import run as browser


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def fingerprint():
    config = {name: value for name, value in os.environ.items()
              if name.startswith(("AIPM_REAL_", "AIPM_TEST_", "PLAYWRIGHT_"))}
    runtime = [sys.version, subprocess.check_output(["node", "--version"], text=True),
               version("playwright"), version("mkdocs"), config]
    return hashlib.sha256(json.dumps(runtime, sort_keys=True).encode()).hexdigest()


def complete(report, expected):
    return (bool(expected) and report["successful"] and report["testsRun"] == len(expected)
            and len(report["records"]) == len(expected)
            and sorted(row["test"] for row in report["records"] if row["status"] == "passed")
            == sorted(expected))


def reusable(previous, tree, environment, group, now):
    return (previous["target"] == "dev" and previous["tree"] == tree
            and previous["environment"] == environment and previous["group"] == group
            and 0 <= now - previous["finished"] < 24 * 3600)


def reusable_modules(directory, previous, modules):
    passed = {}
    for name, expected in modules.items():
        report = directory / previous["run"] / f"{name}.json"
        if not previous["passed"].get(name) or not report.is_file():
            continue
        data = json.loads(report.read_text())
        if data["group"] == previous["group"] and complete(data, expected):
            passed[name] = True
            print(f"REUSE  {name}  {previous['commit'][:10]}", flush=True)
    return passed


def select_tests(group):
    modules = {}
    missing = set()
    variables_by_module = {}
    for test in browser.discover():
        category, variables = browser.requirements(test)
        if group in ("all", category):
            missing.update(name for name in variables if not os.environ.get(name))
            name = type(test).__module__
            modules.setdefault(name, []).append(test.id())
            variables_by_module.setdefault(name, set()).update(variables)
    if not modules:
        raise SystemExit("No browser tests discovered")
    if missing:
        raise SystemExit("Browser checks not run. Missing configuration: " + ", ".join(sorted(missing)))
    return modules, variables_by_module


def run_command(name, command, output, env):
    start = time.monotonic()
    log = output / f"{name}.log"
    with log.open("w") as stream:
        result = subprocess.run(command, cwd=ROOT, env=env, stdout=stream, stderr=subprocess.STDOUT)
    elapsed = time.monotonic() - start
    status = "PASS" if result.returncode == 0 else f"FAIL ({log})"
    print(f"{status}  {name}  {elapsed:.1f}s", flush=True)
    return result.returncode


def check_sources(base, output, env, oauth):
    checks = {
        "build": [sys.executable, "-m", "mkdocs", "build", "-q"],
        "whitespace": ["git", "diff", "--check", f"{base}...HEAD"],
        "characters": [sys.executable, "scripts/check-characters.py"],
        "upstream": ["bash", "scripts/check-upstream-remnants.sh"],
        "navigation": [sys.executable, "scripts/check-nav.py"],
        "links": [sys.executable, "scripts/check-doc-links.py"],
    }
    if oauth:
        checks["annotation-build"] = ["npm", "--prefix", "annotation-server", "run", "build"]
    with ThreadPoolExecutor(max_workers=5) as pool:
        jobs = [pool.submit(run_command, name, command, output, env) for name, command in checks.items()]
        if any(job.result() for job in as_completed(jobs)):
            raise SystemExit("Local checks failed")


def check_browsers(modules, variables, group, jobs, output, env):
    def check(name):
        work = ROOT / "meta/browser" / output.name / name
        work.mkdir(parents=True)
        report = output / f"{name}.json"
        command = [sys.executable, "test/browser/run.py", "--module", name,
                   "--group", group, "--report", str(report)]
        credentials = {key: os.environ[key] for key in variables[name]}
        child = dict(env, **credentials, AIPM_TEST_WORK_DIR=str(work), AIPM_TEST_BUILT_SITE=str(ROOT / "site"))
        status = run_command(name, command, output, child)
        if status:
            return False
        if not complete(json.loads(report.read_text()), modules[name]):
            raise RuntimeError(f"Incomplete browser report: {report}")
        return True

    waiting = list(modules)
    running = {}
    passed = {}
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        while waiting or running:
            while waiting and len(running) < jobs:
                name = next_module(waiting, running.values(), variables)
                if name is None:
                    break
                waiting.remove(name)
                running[pool.submit(check, name)] = name
            finished, _ = wait(running, return_when=FIRST_COMPLETED)
            for task in finished:
                passed[running.pop(task)] = task.result()
    return passed


def next_module(waiting, running, variables):
    # 先启动耗时长的检查。某组达到并行上限时，让其他组使用剩余名额。
    priority = ["check_chart_flow", "check_agent_annotation", "check_annotation_cache_consent",
                "check_article_navigation", "check_annotation_draft_real", "check_agent_confirmation_real",
                "check_agent_confirmation", "check_reading_style", "check_mathjax", "check_cache_upgrade",
                "check_smart_annotation", "check_book_navigation", "check_error_filter"]
    model = {name for name, keys in variables.items() if keys.intersection(browser.MODEL_CONFIG)}
    ego = {"check_annotation_likes", "check_annotation_ui"}
    blocked = model.copy() if len(model.intersection(running)) >= 2 else set()
    if ego.intersection(running):
        blocked.update(ego)
    available = [name for name in waiting if name not in blocked]
    return min(available, key=lambda name: priority.index(name) if name in priority else len(priority), default=None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=("dev", "main"))
    parser.add_argument("--group", choices=("all", "independent", "oauth", "model"), default="all",
                        help="A single group is diagnostic only and cannot supply PR results")
    parser.add_argument("--fresh", action="store_true", help="Run even previously verified modules")
    parser.add_argument("--jobs", type=int, default=4)
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be positive")
    if args.jobs > 1 and any(k.startswith("AIPM_TEST_") and k.endswith("_PORT")
                             and k != "AIPM_TEST_LEGACY_ANNOTATION_PORT" for k in os.environ):
        parser.error("Use --jobs 1 with fixed service ports")

    start = time.monotonic()
    base = git("rev-parse", "--verify", f"origin/{args.target}^{{commit}}")
    commit = git("rev-parse", "HEAD")
    tree = git("rev-parse", "HEAD^{tree}")
    clean = not git("status", "--porcelain", "--ignore-submodules=none")
    if args.group == "all" and not clean:
        parser.error("Commit changes in the worktree before checking a PR")
    for module in ("mkdocs-material", "annotation-server", "agent-server"):
        if git("-C", module, "rev-parse", "HEAD") != git("rev-parse", f"HEAD:{module}"):
            parser.error(f"Initialize {module} at the revision recorded in Git")
    modules, variables = select_tests(args.group)
    environment = fingerprint()
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir"))
    directory = common.parent / "meta/development/release-checks"
    directory.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(dir=directory, prefix=f"{args.target}-{tree[:10]}-"))
    print(f"{args.target}  {commit[:10]}  {args.group}  {output}", flush=True)
    runtime = ROOT / "meta/runtime"
    runtime.mkdir(parents=True, exist_ok=True)
    env = {key: value for key, value in os.environ.items() if not key.startswith("AIPM_REAL_")}
    env["TMPDIR"] = str(runtime)
    cached = {}
    proof = directory / f"{tree}-{args.group}.json"
    if args.target == "main" and clean and not args.fresh and proof.is_file():
        previous = json.loads(proof.read_text())
        if (reusable(previous, tree, environment, args.group, time.time())
                and git("merge-base", previous["commit"], commit) == previous["commit"]):
            cached = reusable_modules(directory, previous, modules)

    pending = {key: value for key, value in modules.items() if key not in cached}
    check_sources(base, output, env, "check_annotation_cache_consent" in pending)
    passed = cached | check_browsers(pending, variables, args.group, args.jobs, output, env)
    if clean and (git("rev-parse", "HEAD") != commit or git("status", "--porcelain", "--ignore-submodules=none")):
        raise SystemExit("Worktree changed during checks")
    summary = {"target": args.target, "base": base, "commit": commit, "tree": tree, "environment": environment,
               "group": args.group, "finished": time.time(), "seconds": round(time.monotonic() - start, 2),
               "run": output.name, "passed": passed, "reused": list(cached),
               "source": previous["run"] if cached else None}
    result = output / "summary.json"
    result.write_text(json.dumps(summary, indent=2) + "\n")
    if args.target == "dev" and clean:
        (output / "proof.json").write_bytes(result.read_bytes())
        (output / "proof.json").replace(proof)
    failures = [name for name, ok in passed.items() if not ok]
    print(f"{args.group}: {sum(map(len, modules.values()))} tests selected, {len(cached)} modules reused, "
          f"{len(failures)} modules failed, {summary['seconds']}s")
    if failures:
        raise SystemExit("Failed: " + ", ".join(failures))


if __name__ == "__main__":
    main()

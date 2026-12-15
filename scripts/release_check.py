"""Run checks for the committed PR diff and verify exact browser coverage."""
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
from scripts.ci_scope import python_tests, unit_submodules
from scripts.release_scope import BACKEND, METADATA, OAUTH, USES_ANNOTATION_SERVER, git, scope_for_diff
from test.browser import run as browser

OWN_SITE = {"check_smart_annotation", "check_article_navigation", "check_mathjax"}
DEFAULT_JOBS = 3 if sys.platform == "darwin" else 4
MAX_AGE = 24 * 3600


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
            and 0 <= now - previous["finished"] < MAX_AGE)


def retrying_dev(previous, plan):
    return (plan["target"] == previous["target"] == "dev" and not all(previous["passed"].values())
            and all(plan[key] == previous[key] for key in ("commit", "base", "scope", "tests", "groups")))


def reusable_modules(directory, previous, modules, groups, *, now=None):
    now = time.time() if now is None else now
    sources = {}
    for name, expected in modules.items():
        if not previous["passed"].get(name):
            continue
        # Repeated checks must point to the original result and retain its expiry.
        source = (previous["reused_from"][name] if name in previous["reused"]
                  else {"run": previous["run"], "finished": previous["finished"]})
        report = directory / source["run"] / f"{name}.json"
        if not 0 <= now - source["finished"] < MAX_AGE or not report.is_file():
            continue
        data = json.loads(report.read_text())
        if data["group"] == groups[name] and complete(data, expected):
            sources[name] = source
            print(f"REUSE  {name}  {source['run']}", flush=True)
    return sources


def select_tests(requested, group):
    modules = {}
    variables_by_module = {}
    groups = {}
    for name, scope in sorted(requested.items()):
        methods = scope if isinstance(scope, tuple) else ()
        selected = group if methods or group != "all" else scope
        tests = browser.discover(module=name)
        if not tests:
            raise RuntimeError(f"No browser tests discovered in {name}")
        for test in browser.select_cases(tests, selected, methods):
            _, variables = browser.requirements(test)
            groups[name] = selected
            modules.setdefault(name, []).append(test.id())
            variables_by_module.setdefault(name, set()).update(variables)
        if group == "all" and name not in modules:
            raise RuntimeError(f"No {scope} tests discovered in {name}")
    if group != "all" and not modules:
        raise SystemExit(f"No {group} browser tests discovered")
    return modules, variables_by_module, groups


def required_submodules(build, variables):
    required = set()
    if build:
        required.add("mkdocs-material")
    if USES_ANNOTATION_SERVER & variables.keys() or any(
            keys.intersection(browser.MODEL_CONFIG) for keys in variables.values()):
        required.add(BACKEND)
    return sorted(required)


def run_command(name, command, output, env):
    start = time.monotonic()
    log = output / f"{name}.log"
    with log.open("w") as stream:
        result = subprocess.run(command, cwd=ROOT, env=env, stdout=stream, stderr=subprocess.STDOUT)
    elapsed = time.monotonic() - start
    status = "PASS" if result.returncode == 0 else f"FAIL ({log})"
    print(f"{status}  {name}  {elapsed:.1f}s", flush=True)
    return result.returncode


def source_commands(base, commit, build, oauth):
    checks = {
        "whitespace": ["git", "diff", "--check", base, commit, "--"],
        "upstream": ["bash", "scripts/check-upstream-remnants.sh"],
    }
    if build:
        checks.update({
            "build": [sys.executable, "-m", "mkdocs", "build", "-q"],
            "characters": [sys.executable, "scripts/check-characters.py"],
            "navigation": [sys.executable, "scripts/check-nav.py"],
            "links": [sys.executable, "scripts/check-doc-links.py"],
        })
    if oauth:
        checks["annotation-build"] = ["npm", "--prefix", f"{BACKEND}/annotation-server", "run", "build"]
    return checks


def local_checks(base, commit, changes, full, variables):
    tests = [path for path in changes if path.startswith(("test/test_", "test/js/"))]
    build = full or bool(variables) or bool(changes.keys() - METADATA - set(tests))
    checks = source_commands(base, commit, build, OAUTH in variables)
    submodules = set(required_submodules(build, variables))
    if full or BACKEND in changes:
        checks["backend-typecheck"] = ["npm", "--prefix", BACKEND, "run", "typecheck"]
        checks["backend-tests"] = ["npm", "--prefix", BACKEND, "test"]
        submodules.add(BACKEND)
    python = [path for path in tests if path.endswith(".py") or path == "test/js/context-item-check.mjs"]
    if python:
        names = python_tests(python)
        checks["python"] = [sys.executable, "-m", "unittest", *("test." + name for name in names)]
        submodules.update(unit_submodules(names))
    if any(path.startswith("test/js/") and path not in python for path in tests):
        checks["javascript"] = ["npm", "run", "test:js"]
    return checks, sorted(submodules)


def run_checks(checks, modules, variables, groups, jobs, output, env):
    def check(name):
        work = ROOT / "meta/browser" / output.name / name
        work.mkdir(parents=True)
        report = output / f"{name}.json"
        command = [sys.executable, "test/browser/run.py", "--module", name,
                   "--group", groups[name], "--report", str(report)]
        for method in sorted({test.rsplit(".", 1)[1] for test in modules[name]}):
            command.extend(["--method", method])
        credentials = {key: os.environ[key] for key in variables[name]}
        child = dict(env, **credentials, AIPM_TEST_WORK_DIR=str(work), AIPM_TEST_BUILT_SITE=str(ROOT / "site"))
        status = run_command(name, command, output, child)
        if status:
            return False
        data = json.loads(report.read_text())
        if data["group"] != groups[name] or not complete(data, modules[name]):
            raise RuntimeError(f"Incomplete browser report: {report}")
        return True

    waiting = list(modules)
    passed = {}
    with ThreadPoolExecutor(max_workers=max(jobs, 6)) as pool:
        sources = {name: pool.submit(run_command, name, command, output, env)
                   for name, command in checks.items()}
        running = {sources.pop("build"): "build"} if "build" in sources else {}
        if any(job.result() for job in as_completed(sources.values())):
            raise SystemExit("Local checks failed")
        while waiting or running:
            while waiting and len(running) < jobs:
                name = next_module(waiting, running.values(), variables)
                if name is None:
                    break
                waiting.remove(name)
                running[pool.submit(check, name)] = name
            finished, _ = wait(running, return_when=FIRST_COMPLETED)
            for task in finished:
                name = running.pop(task)
                if name == "build":
                    if task.result():
                        raise SystemExit("Site build failed")
                else:
                    passed[name] = task.result()
    return passed


def next_module(waiting, running, variables):
    if "build" in running:
        waiting = [name for name in waiting if name in OWN_SITE]
    # 先启动耗时长的检查。某组达到并行上限时，让其他组使用剩余名额。
    priority = ["check_chart_flow", "check_agent_annotation", "check_annotation_cache_consent",
                "check_article_navigation", "check_annotation_draft_real", "check_agent_confirmation_real",
                "check_agent_confirmation", "check_annotation_ui", "check_annotation_likes",
                "check_reading_style", "check_mathjax", "check_cache_upgrade",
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
    parser.add_argument("--full", action="store_true", help="Select every browser test")
    parser.add_argument("--plan", "--dry-run", action="store_true", help="Print the selection without running checks")
    parser.add_argument("--base", help="Base revision for a read-only historical plan")
    parser.add_argument("--head", help="Head revision for a read-only historical plan")
    parser.add_argument("--fresh", action="store_true", help="Run even previously verified modules")
    parser.add_argument("--jobs", type=int, default=DEFAULT_JOBS)
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be positive")
    if not args.plan and (args.base is not None or args.head is not None):
        parser.error("--base and --head require --plan")
    if args.full and args.group != "all":
        parser.error("--group is diagnostic only and cannot be combined with --full")

    start = time.monotonic()
    base = git("rev-parse", "--verify", "--end-of-options", f"{args.base or 'origin/' + args.target}^{{commit}}")
    commit = git("rev-parse", "--verify", "--end-of-options", f"{args.head or 'HEAD'}^{{commit}}")
    fork = git("merge-base", "--all", base, commit)
    if len(fork.splitlines()) != 1:
        parser.error("PR needs one unambiguous merge base")
    tree = git("rev-parse", f"{commit}^{{tree}}")
    clean = not git("status", "--porcelain", "--ignore-submodules=none")
    if not args.plan and args.group == "all" and not clean:
        parser.error("Commit changes in the worktree before checking a PR")
    requested, reasons, full = scope_for_diff(fork, commit, full=args.full or args.group != "all")
    modules, variables, groups = select_tests(requested, args.group)
    checks, submodules = local_checks(fork, commit, reasons, full, variables)
    needed = sorted(set().union(*variables.values()))
    plan = {"target": args.target, "base": base, "merge_base": fork, "commit": commit, "tree": tree,
            "group": args.group, "scope": "diagnostic" if args.group != "all" else "full" if full else "affected",
            "changes": reasons, "checks": list(checks), "submodules": submodules,
            "configuration": needed, "groups": groups, "tests": modules,
            "selected": sum(map(len, modules.values()))}
    if args.plan:
        print(json.dumps(plan, indent=2, ensure_ascii=False))
        return
    print(f"{plan['scope']}: {len(reasons)} files, {plan['selected']} browser tests "
          f"({', '.join(groups) or 'none'})", flush=True)
    if modules and args.jobs > 1 and any(k.startswith("AIPM_TEST_") and k.endswith("_PORT")
                                         and k != "AIPM_TEST_LEGACY_ANNOTATION_PORT" for k in os.environ):
        parser.error("Use --jobs 1 with fixed service ports")
    for module in submodules:
        if git("-C", module, "rev-parse", "HEAD") != git("rev-parse", f"HEAD:{module}"):
            parser.error(f"Initialize {module} at the revision recorded in Git")
    missing = [name for name in needed if not os.environ.get(name)]
    if missing:
        raise SystemExit("Browser checks not run. Missing configuration: " + ", ".join(missing))
    environment = fingerprint() if modules else None
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir"))
    directory = common.parent / "meta/development/release-checks"
    directory.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(dir=directory, prefix=f"{args.target}-{tree[:10]}-"))
    print(f"{args.target}  {commit[:10]}  {args.group}  {output}", flush=True)
    runtime = ROOT / "meta/runtime"
    runtime.mkdir(parents=True, exist_ok=True)
    env = {key: value for key, value in os.environ.items()
           if not key.startswith("AIPM_REAL_") and key != "CHANGED_FILES"}
    env["TMPDIR"] = str(runtime)
    cached = {}
    proof = directory / f"{tree}-{args.group}.json"
    if modules and clean and not args.fresh and proof.is_file():
        previous = json.loads(proof.read_text())
        if ((args.target == "main" or retrying_dev(previous, plan))
                and reusable(previous, tree, environment, args.group, time.time())
                and git("merge-base", previous["commit"], commit) == previous["commit"]):
            cached = reusable_modules(directory, previous, modules, groups)

    pending = {key: value for key, value in modules.items() if key not in cached}
    if OAUTH in cached:
        del checks["annotation-build"]
    passed = dict.fromkeys(cached, True) | run_checks(checks, pending, variables, groups, args.jobs, output, env)
    if clean and (git("rev-parse", "HEAD") != commit or git("status", "--porcelain", "--ignore-submodules=none")):
        raise SystemExit("Worktree changed during checks")
    summary = {**plan, "checks": list(checks), "environment": environment,
               "finished": time.time(), "seconds": round(time.monotonic() - start, 2),
               "run": output.name, "passed": passed, "reused": list(cached),
               "source": previous["run"] if cached else None, "reused_from": cached}
    result = output / "summary.json"
    result.write_text(json.dumps(summary, indent=2) + "\n")
    if modules and args.target == "dev" and clean:
        (output / "proof.json").write_bytes(result.read_bytes())
        (output / "proof.json").replace(proof)
    failures = [name for name, ok in passed.items() if not ok]
    print(f"{plan['scope']}: {plan['selected']} tests selected, {len(cached)} modules reused, "
          f"{len(failures)} modules failed, {summary['seconds']}s")
    if failures:
        raise SystemExit("Failed: " + ", ".join(failures))


if __name__ == "__main__":
    main()

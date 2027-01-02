"""Check release reuse against actual unittest results and the checked-out Git tree."""

import ast
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest

from scripts.ci_scope import python_tests, unit_checks, unit_submodules
from scripts.release_check import (
    MAX_AGE, browser, complete, git, local_checks, next_module, required_submodules, retrying_dev,
    reusable, reusable_modules, select_tests,
)
from scripts.release_scope import (
    DRAFT, FIXTURES, OAUTH, PANEL, ROOT, RULES, combined_groups, modules, nav_only, rule, scope_for_diff,
)


class ReleaseChecks(unittest.TestCase):
    def test_exact_coverage_required(self):
        suite = unittest.defaultTestLoader.loadTestsFromName("test.test_check_characters.TestStr2Unicode")
        names = [test.id() for test in browser.cases(suite)]
        result = unittest.TextTestRunner(stream=io.StringIO(), resultclass=browser.RecordingResult).run(suite)
        report = result.report("independent", [])
        self.assertTrue(complete(report, names))
        self.assertFalse(complete(report, []))
        self.assertFalse(complete(report, names[:-1]))
        self.assertFalse(complete(report, names[1:] + [names[-1]]))

    def test_scope_environment_and_expiration(self):
        now = time.time()
        tree = git("rev-parse", "HEAD^{tree}")
        run = dict(target="dev", tree=tree, environment=sys.version, group="independent", finished=now)
        self.assertTrue(reusable(run, tree, sys.version, "independent", now))
        self.assertFalse(reusable(run, tree, sys.version, "all", now))
        self.assertFalse(reusable(run, git("rev-parse", "HEAD:docs"), sys.version, "independent", now))
        self.assertFalse(reusable(run, tree, sys.executable, "independent", now))
        self.assertFalse(reusable(run, tree, sys.version, "independent", now + 86400))
        self.assertFalse(reusable(run, tree, sys.version, "independent", now - 1))

    def test_module_selector_excludes_similarly_named_modules(self):
        self.assertEqual(browser.discover(module="check_agent_confirm"), [])

    def test_retry_keeps_original_report_and_expiration(self):
        name = "test_check_characters"
        suite = unittest.defaultTestLoader.loadTestsFromName("test.test_check_characters.TestStr2Unicode")
        tests = {name: [test.id() for test in browser.cases(suite)]}
        result = unittest.TextTestRunner(stream=io.StringIO(), resultclass=browser.RecordingResult).run(suite)
        report = result.report("independent", [])
        groups = {name: "independent"}
        runtime = ROOT / "meta" / "runtime"
        runtime.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=runtime) as folder, redirect_stdout(io.StringIO()):
            directory = Path(folder)
            original = directory / "original"
            original.mkdir()
            path = original / f"{name}.json"
            path.write_text(json.dumps(report))
            finished = time.time()
            first = dict(run=original.name, finished=finished, reused=[],
                         passed={name: complete(report, tests[name])})
            sources = reusable_modules(directory, first, tests, groups)
            self.assertEqual(sources[name], {"run": original.name, "finished": finished})
            retry = dict(first, run="retry", finished=time.time(), reused=list(sources), reused_from=sources)
            self.assertEqual(reusable_modules(directory, retry, tests, groups), sources)
            self.assertFalse(reusable_modules(directory, retry, tests, groups, now=finished + MAX_AGE))
            self.assertFalse(reusable_modules(directory, retry, {name: tests[name][:-1]}, groups))
            self.assertFalse(reusable_modules(directory, retry, tests, {name: "all"}))
            path.unlink()
            self.assertFalse(reusable_modules(directory, retry, tests, groups))

    def test_dev_retry_requires_a_failed_run_and_the_same_plan(self):
        head = git("rev-parse", "HEAD")
        tests = {"test_check_characters": [test.id() for test in browser.cases(
            unittest.defaultTestLoader.loadTestsFromName("test.test_check_characters.TestStr2Unicode"))]}
        plan = dict(target="dev", commit=head, base=head, scope="diagnostic", tests=tests,
                    groups=dict.fromkeys(tests, "independent"))
        failed = dict(plan, passed=dict.fromkeys(tests, False))
        self.assertTrue(retrying_dev(failed, plan))
        self.assertFalse(retrying_dev(dict(plan, passed=dict.fromkeys(tests, True)), plan))
        for key, value in (("base", None), ("commit", None), ("scope", "full"), ("tests", {}),
                           ("groups", {}), ("target", "main")):
            with self.subTest(key=key):
                self.assertFalse(retrying_dev(failed, plan | {key: value}))

    def test_busy_groups_do_not_hold_other_workers(self):
        models = {name: set(browser.MODEL_CONFIG) for name in browser.MODEL_MODULES}
        running = ["check_agent_annotation", "check_chart_flow", "check_annotation_ui"]
        waiting = ["check_agent_confirmation", "check_annotation_likes", "check_search"]
        self.assertEqual(next_module(waiting, running, models), "check_search")
        self.assertIsNone(next_module(waiting[:-1], running, models))
        self.assertEqual(next_module(waiting, running[1:], models), "check_agent_confirmation")
        self.assertEqual(next_module(waiting, running[:-1], models), "check_annotation_likes")

    def test_build_blocks_only_modules_using_shared_site(self):
        self.assertEqual(next_module(["check_annotation_ui", "check_mathjax"], ["build"], {}), "check_mathjax")
        self.assertIsNone(next_module(["check_search"], ["build"], {}))
        self.assertEqual(next_module(["check_search"], [], {}), "check_search")

    def test_exact_method_selection_and_missing_method(self):
        suite = unittest.defaultTestLoader.loadTestsFromName("test.test_check_characters.TestStr2Unicode")
        cases = list(browser.cases(suite))
        selection = browser.select_cases(cases, "independent", ["test_cjk_comma"])
        result = unittest.TextTestRunner(stream=io.StringIO(), resultclass=browser.RecordingResult).run(
            unittest.TestSuite(selection))
        report = result.report("independent", [])
        self.assertTrue(complete(report, ["test.test_check_characters.TestStr2Unicode.test_cjk_comma"]))
        self.assertFalse(complete(report, [test.id() for test in cases]))
        with self.assertRaisesRegex(ValueError, "Missing browser methods"):
            browser.select_cases(cases, "independent", ["test_cjk"])


class ReleaseScope(unittest.TestCase):
    available = {path.stem for path in browser.HERE.glob("check_*.py")}

    def affected(self, *paths):
        return combined_groups(rule(path, self.available)[1] for path in paths)

    def test_content_and_metadata_need_no_browser_or_services(self):
        requested = self.affected("docs/ai/rag-advanced.md", "scripts/README.md", "AGENTS.md")
        self.assertEqual(select_tests(requested, "all"), ({}, {}, {}))
        self.assertEqual(required_submodules(True, {}), ["mkdocs-material"])
        self.assertEqual(required_submodules(False, {}), [])

    def test_specific_content_exercises_dependent_fixtures(self):
        self.assertIn("check_mathjax", self.affected("docs/ai/theorems.md"))
        self.assertIn("check_book_figures", self.affected("docs/product-manager/02/01/index.md"))
        self.assertIn("check_chart_flow", self.affected("docs/ai/rag.md"))
        self.assertIn("check_search", self.affected("docs/pm/requirements.md"))
        self.assertIn("test_toc_direct_link_and_mobile_drawer",
                      self.affected("docs/pm/strategy.md")["check_reading_style"])
        self.assertIn("test_smart_toc_tracks_available_space_and_navigation",
                      self.affected("docs/pm/strategy.md")["check_reading_style"])
        self.assertIn("test_smart_toc_uses_drawer_height",
                      self.affected("docs/ai/architecture.md")["check_reading_style"])
        self.assertIn("test_smart_toc_resolves_each_window_independently",
                      self.affected("docs/ai/architecture.md")["check_reading_style"])
        self.assertIn("test_brand_icons_use_the_reading_palette",
                      self.affected("docs/intro/htc.md")["check_reading_style"])

    def test_system_design_selects_section_previews(self):
        for path in ("docs/system-design/03-cases/01-pastebin.md", "docs/system-design/03-cases/.shared.inc",
                     "docs/system-design/images/database.png", "docs/_static/js/section-preview.js",
                     "docs/_static/css/section-preview.css", "hooks/book_layout.py",
                     "hooks/templates/partials/section-preview.html"):
            with self.subTest(path=path):
                self.assertEqual(self.affected(path)["check_section_preview"], "all")
        self.assertEqual(unit_checks(["docs/system-design/03-cases/.shared.inc"]), set())
        self.assertIn("test_site_navigation", python_tests(["hooks/book_layout.py"]))

    def test_brand_assets_select_cache_and_appearance_tests(self):
        for path in ("docs/favicon.svg", "docs/favicon.ico", "docs/favicon_192x192.png", "docs/favicon_512x512.png",
                     "scripts/gen-favicon.py"):
            with self.subTest(path=path):
                self.assertEqual(self.affected(path)["check_reading_style"], "all")
                self.assertIn("test_static_cache", python_tests([path]))
                self.assertEqual(unit_checks([path]), {"python"})

    def test_shared_pages_include_their_specific_cross_feature_cases(self):
        requirements = self.affected("docs/pm/requirements.md")
        self.assertEqual(requirements["check_book_navigation"], ("test_main_site_metadata_is_preserved",))
        introduction = self.affected("docs/product-manager/00/index.md")
        self.assertIn("test_search_overlay_dims_the_docked_panel_and_header_entries", introduction["check_search"])
        chapter = self.affected("docs/product-manager/02/index.md")
        self.assertEqual(chapter["check_reading_style"], ("test_sidebar_controls_follow_the_page_and_drawer",))

    def test_targeted_methods_exist_in_browser_sources(self):
        expected = {DRAFT: set(browser.MODEL_DRAFT_METHODS)}
        for selection in (RULES | FIXTURES).values():
            for name, methods in selection.items():
                if isinstance(methods, tuple):
                    expected.setdefault(name, set()).update(methods)
        for name, methods in expected.items():
            with self.subTest(module=name):
                source = (browser.HERE / f"{name}.py").read_text(encoding="utf-8")
                existing = {node.name for node in ast.walk(ast.parse(source)) if isinstance(node, ast.FunctionDef)}
                self.assertFalse(methods - existing)

    def test_panel_style_selects_manual_drafts_and_relevant_interactions(self):
        requested = self.affected("docs/_static/css/annotation.css", "test/browser/check_action_menu_ego.mjs")
        self.assertEqual(requested[DRAFT], "independent")
        self.assertIn("check_annotation_ui", requested)
        self.assertIn("test_settings_keyboard_preserves_background_panels", requested["check_reading_style"])
        self.assertIn("test_picker_focus_in_panels_and_account", requested["check_reading_style"])
        self.assertFalse(requested.keys() & (browser.MODEL_MODULES | {OAUTH}))

    def test_union_expands_partial_module_in_either_order(self):
        panel = "docs/_static/css/annotation.css"
        agent = "docs/_static/js/annotation-agent-entry.js"
        reading = "test/browser/check_reading_style.py"
        requested = self.affected(panel, agent, reading)
        self.assertEqual(requested, self.affected(reading, agent, panel))
        self.assertEqual(requested[DRAFT], "all")
        self.assertEqual(requested["check_reading_style"], "all")
        self.assertIn(OAUTH, requested)
        self.assertIn("check_agent_confirmation_real", requested)
        self.assertNotIn("check_chart_flow", requested)

    def test_auth_and_backend_paths_protect_writes(self):
        for path in (PANEL, "docs/_static/js/annotation-auth.js", "annotation-server", "aipm-server",
                     "docs/_static/js/ai-settings.js", "docs/_static/js/user-center.js",
                     "docs/_static/js/site-admin.js", "docs/account/index.md",
                     "docs/_static/js/panel-shared.js", "docs/ai/rag.md"):
            with self.subTest(path=path):
                requested = self.affected(path)
                self.assertIn(OAUTH, requested)
                self.assertIn("check_agent_confirmation_real", requested)
                self.assertEqual(requested[DRAFT], "all")
        self.assertIn("check_chart_flow", self.affected("agent-server"))
        self.assertEqual(self.affected("agent-server")[DRAFT], "model")

    def test_unified_backend_combines_service_checks(self):
        both = self.affected("agent-server", "annotation-server")
        self.assertEqual(self.affected("aipm-server"), both)
        self.assertIn("check_ai_platform", both)
        self.assertIn("check_ai_platform", browser.MODEL_MODULES)
        self.assertEqual(self.affected("test/browser/platform_personal.py"), modules("check_ai_platform"))
        self.assertEqual(required_submodules(False, {OAUTH: set(browser.OAUTH_CONFIG)}), ["aipm-server"])
        self.assertEqual(required_submodules(False, {"check_chart_flow": set(browser.MODEL_CONFIG)}),
                         ["aipm-server"])
        variables = {OAUTH: set(browser.OAUTH_CONFIG), "check_chart_flow": set(browser.MODEL_CONFIG)}
        head = git("rev-parse", "HEAD")
        checks, submodules = local_checks(head, head, {"aipm-server": {}}, False, variables)
        self.assertEqual(submodules, ["aipm-server", "mkdocs-material"])
        self.assertEqual(checks["backend-typecheck"], ["npm", "--prefix", "aipm-server", "run", "typecheck"])
        self.assertEqual(checks["annotation-build"],
                         ["npm", "--prefix", "aipm-server/annotation-server", "run", "build"])

    def test_browser_helpers_and_inherited_tests(self):
        for path in ("hooks/templates/account.html", "hooks/site_navigation.py"):
            self.assertIn("test_site_navigation", python_tests([path]))
            self.assertIn("check_annotation_ui", self.affected(path))
            self.assertIn("check_ai_platform", self.affected(path))
        for helper in ("check_comment_composer_ego.mjs", "check_author_profile_ego.mjs"):
            path = "test/browser/" + helper
            self.assertEqual(self.affected(path), modules("check_annotation_ui"))
            self.assertIn("test_annotation", python_tests([path]))
        self.assertEqual(self.affected("test/browser/check_selection_toolbar_ego.mjs"),
                         modules("check_annotation_ui"))
        self.assertEqual(self.affected("test/browser/check_agent_confirmation.py"),
                         modules("check_agent_confirmation", "check_agent_confirmation_real"))
        self.assertEqual(self.affected("test/browser/check_annotation_draft_real.py")[DRAFT], "all")

    def test_shared_infrastructure_and_unknown_files_require_full_suite(self):
        for path in ("mkdocs-material", "mkdocs.yml", "docs/service-worker.js", "hooks/on_env.py",
                     "scripts/release_check.py", "test/browser/run.py", "test/browser/harness.py",
                     "docs/_static/js/umami.js", "docs/_static/css/extra.css"):
            with self.subTest(path=path):
                self.assertIsNone(rule(path, self.available)[1])

    def test_registered_modules_exist_and_full_override_covers_every_module(self):
        tracked = set(git("ls-files", "-z").split("\0"))
        for path, request in (RULES | FIXTURES).items():
            with self.subTest(path=path):
                self.assertIn(path, tracked)
                self.assertFalse(request.keys() - self.available)
        head = git("rev-parse", "HEAD")
        self.assertEqual(scope_for_diff(head, head), ({}, {}, False))
        requested, _, full = scope_for_diff(head, head, full=True)
        self.assertTrue(full)
        self.assertEqual(requested, modules(*self.available))

    def test_real_mkdocs_configuration_can_be_compared_without_loading_hooks(self):
        config = (ROOT / "mkdocs.yml").read_text(encoding="utf-8")
        self.assertTrue(nav_only((config, config)))

    def test_ci_selects_checks_by_inputs(self):
        for path in ("docs/_static/js/reading-style.js", "test/browser/check_reading_style.py"):
            self.assertIn("test_perf_assets", python_tests([path]))
            self.assertIn("test_static_cache", python_tests([path]))
        self.assertEqual(unit_checks(["scripts/post-build/html-postprocess.ts"]), {"typescript"})
        self.assertEqual(unit_checks(["docs/_static/css/annotation.css"]), {"python"})
        self.assertEqual(unit_checks([PANEL, "test/browser/check_annotation_ui_ego.mjs"]), {"javascript", "python"})
        self.assertEqual(unit_checks(["package.json"]), {"typescript", "javascript", "python"})

    def test_ci_uses_the_runner_that_executes_each_javascript_test(self):
        context = "test/js/context-item-check.mjs"
        visibility = "test/js/annotation-visibility.test.mjs"
        self.assertEqual(unit_checks([context]), {"python"})
        self.assertIn("test_agent_native", python_tests([context]))
        self.assertEqual(unit_checks([visibility]), {"javascript"})
        self.assertEqual(unit_checks([context, visibility]), {"python", "javascript"})
        self.assertEqual(unit_submodules(python_tests(["test/browser/check_annotation_ui_ego.mjs"])), [])

    def test_unit_submodules_follow_selected_tests(self):
        css = python_tests(["docs/_static/css/annotation.css"])
        self.assertIn("test_annotation", css)
        self.assertIn("test_chat_widget", css)
        self.assertEqual(unit_submodules(css), ["aipm-server"])
        backend = python_tests(["aipm-server"])
        self.assertEqual(backend, python_tests(["agent-server", "annotation-server"]))
        self.assertEqual(unit_submodules(backend), ["aipm-server"])
        for asset in ("ai-settings", "site-admin", "user-center"):
            path = f"docs/_static/js/{asset}.js"
            self.assertEqual(unit_checks([path]), {"javascript", "python"})
            self.assertIn("test_annotation", python_tests([path]))
        self.assertEqual(unit_submodules(python_tests(["hooks/site_navigation.py"])), ["mkdocs-material"])
        self.assertEqual(unit_submodules(python_tests(["docs/_static/css/reading-style.css"])), [])
        self.assertEqual(unit_submodules(python_tests(["hooks/on_env.py"])),
                         ["aipm-server", "mkdocs-material"])

    def test_unit_test_only_change_runs_the_test_without_site_build(self):
        head = git("rev-parse", "HEAD")
        checks, submodules = local_checks(head, head, {"test/test_release_check.py": {}}, False, {})
        self.assertEqual(submodules, [])
        self.assertIn("test.test_release_check", checks["python"])
        self.assertNotIn("build", checks)

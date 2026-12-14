"""Check release reuse against actual unittest results and the checked-out Git tree."""

import io
import sys
import time
import unittest

from scripts.ci_scope import python_tests, unit_checks, unit_submodules
from scripts.release_check import (
    browser, complete, git, local_checks, next_module, required_submodules, reusable, select_tests,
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

    def test_panel_style_selects_manual_drafts_and_relevant_interactions(self):
        requested = self.affected("docs/_static/css/annotation.css", "test/browser/check_action_menu_ego.mjs")
        self.assertEqual(requested[DRAFT], "independent")
        self.assertIn("check_annotation_ui", requested)
        self.assertIn("test_settings_keyboard_preserves_background_panels", requested["check_reading_style"])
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
        for path in (PANEL, "docs/_static/js/annotation-auth.js", "annotation-server",
                     "docs/_static/js/panel-shared.js", "docs/ai/rag.md"):
            with self.subTest(path=path):
                requested = self.affected(path)
                self.assertIn(OAUTH, requested)
                self.assertIn("check_agent_confirmation_real", requested)
                self.assertEqual(requested[DRAFT], "all")
        self.assertIn("check_chart_flow", self.affected("agent-server"))
        self.assertEqual(self.affected("agent-server")[DRAFT], "model")

    def test_browser_helpers_and_inherited_tests(self):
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
        self.assertEqual(unit_checks(["scripts/post-build/html-postprocess.ts"]), {"typescript"})
        self.assertEqual(unit_checks(["docs/_static/css/annotation.css"]), {"python"})
        self.assertEqual(unit_checks([PANEL, "test/browser/check_annotation_ui_ego.mjs"]), {"javascript", "python"})
        self.assertEqual(unit_checks(["package.json"]), {"typescript", "javascript", "python"})

    def test_unit_submodules_follow_selected_tests(self):
        css = python_tests(["docs/_static/css/annotation.css"])
        self.assertIn("test_annotation", css)
        self.assertIn("test_chat_widget", css)
        self.assertEqual(unit_submodules(css), ["annotation-server"])
        self.assertEqual(unit_submodules(python_tests(["hooks/site_navigation.py"])), ["mkdocs-material"])
        self.assertEqual(unit_submodules(python_tests(["docs/_static/css/reading-style.css"])), [])
        self.assertEqual(unit_submodules(python_tests(["hooks/on_env.py"])),
                         ["agent-server", "annotation-server", "mkdocs-material"])

    def test_unit_test_only_change_runs_the_test_without_site_build(self):
        head = git("rev-parse", "HEAD")
        checks, submodules = local_checks(head, head, {"test/test_release_check.py": {}}, False, {})
        self.assertEqual(submodules, [])
        self.assertIn("test.test_release_check", checks["python"])
        self.assertNotIn("build", checks)

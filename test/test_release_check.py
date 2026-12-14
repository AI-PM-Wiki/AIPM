"""Check release reuse against actual unittest results and the checked-out Git tree."""

import io
import sys
import time
import unittest

from scripts.release_check import browser, complete, git, next_module, reusable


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

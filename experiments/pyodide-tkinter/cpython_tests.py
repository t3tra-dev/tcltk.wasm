"""Run upstream tests in Pyodide with the same sources as the extension."""
import json
import os
import unittest
from pathlib import Path

from test import support

support.use_resources = ["gui"]
test_dir = Path(support.__file__).resolve().parents[1]
modules = ["test.test_tcl", "test.test_ttk_textonly", "test.test_turtle"]
for pkg in ("test_tkinter", "test_ttk"):
    modules.extend(f"test.{pkg}.{p.stem}" for p in sorted((test_dir / pkg).glob("test_*.py")))


class BrowserResult(unittest.TestResult):
    def startTest(self, test):
        # Exercise the no-display case with DISPLAY already absent. The upstream
        # test otherwise launches a shell to check whether unsetenv worked.
        self.display = None
        if test.id() == "test.test_tkinter.test_loadtk.TkLoadTest.testLoadTkFailure":
            self.display = os.environ.pop("DISPLAY", None)
        super().startTest(test)

    def stopTest(self, test):
        if self.display is not None:
            os.environ["DISPLAY"] = self.display
        super().stopTest(test)


def run_tests():
    failures = []
    skipped = []
    total = 0
    for module in modules:
        suite = unittest.defaultTestLoader.loadTestsFromName(module)
        result = BrowserResult()
        suite.run(result)
        total += result.testsRun
        print(module, result.testsRun, "tests,", len(result.failures) + len(result.errors), "failed", flush=True)
        for case, traceback in result.failures + result.errors:
            print(traceback, flush=True)
            failures.append((str(case), traceback))
        skipped.extend((str(case), reason) for case, reason in result.skipped)
    return json.dumps(dict(tests=total, skipped=skipped, failures=failures))


run_tests()

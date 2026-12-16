import os
import subprocess
import sys
import unittest
from pathlib import Path


class CommandTests(unittest.TestCase):
    def run_cli(self, *args, url="", inline_ai="0"):
        return subprocess.run(
            [sys.executable, "-B", "-m", "proof_reader", *args],
            cwd=Path(__file__).resolve().parents[2],
            env={**os.environ, "TEST_DATABASE_URL": url, "ANTE_PROOF_AI_ENABLED": inline_ai},
            text=True, capture_output=True, timeout=20,
        )

    def test_no_flag_and_help_are_inactive(self):
        for args in ((), ("--help",)):
            with self.subTest(args=args):
                result = self.run_cli(*args)
                self.assertEqual(result.returncode, 0)
                self.assertIn("--once", result.stdout)
                self.assertNotIn("confirmed=", result.stdout + result.stderr)

    def test_unknown_and_abbreviated_flags_are_rejected(self):
        for flag in ("--continuous", "--on"):
            with self.subTest(flag=flag):
                self.assertEqual(self.run_cli(flag).returncode, 2)

    def test_once_requires_local_test_database_without_disclosing_url(self):
        for url in ("", "postgresql://user:secret@127.0.0.1:55432/ante"):
            result = self.run_cli("--once", url=url)
            self.assertEqual(result.returncode, 2)
            self.assertIn("TEST_DATABASE_URL", result.stderr)
            self.assertNotIn("secret", result.stdout + result.stderr)
            self.assertNotIn("Traceback", result.stderr)

    def test_inline_ai_prevents_starting_a_trial(self):
        result = self.run_cli("--once", inline_ai="1")
        self.assertEqual(result.returncode, 2)
        self.assertIn("ANTE_PROOF_AI_ENABLED", result.stderr)

    @unittest.skipUnless(os.getenv("TEST_DATABASE_URL"), "Set TEST_DATABASE_URL to local ante_test")
    def test_once_confirms_one_synthetic_job_and_exits(self):
        result = self.run_cli("--once", url=os.environ["TEST_DATABASE_URL"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.count("confirmed="), 1)
        self.assertIn("local-simulation", result.stdout)
        self.assertIn("confirmed=1 ", result.stdout)
        self.assertIn("elapsed_ms=", result.stdout)
        self.assertNotIn("job_id", result.stdout + result.stderr)

import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch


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

    @unittest.skipUnless(os.getenv("TEST_DATABASE_URL"), "Set TEST_DATABASE_URL to local ante_test")
    def test_worker_simulation_is_local_and_replays_one_delivery(self):
        result = self.run_cli("--once", "--simulate-worker", url=os.environ["TEST_DATABASE_URL"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("deliveries=2 simulated_reviews=1", result.stdout)
        self.assertNotIn("job_id", result.stdout + result.stderr)
        for args in [("--simulate-worker",), ("--once", "--simulate-worker", "--preview-sqs")]:
            result = self.run_cli(*args)
            self.assertEqual(result.returncode, 2)
            self.assertIn("--simulate-worker", result.stderr)

    @unittest.skipUnless(os.getenv("TEST_DATABASE_URL"), "Set TEST_DATABASE_URL to local ante_test")
    def test_media_rehearsal_replays_each_capture_without_real_credentials(self):
        result = self.run_cli("--once", "--simulate-media", url=os.environ["TEST_DATABASE_URL"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("captures=3 deliveries=6 simulated_reviews=3 samples=13", result.stdout)
        self.assertNotRegex(result.stdout + result.stderr, "job_id|proofs/|fixture-photo|@example")
        for flags in [(), ("--once", "--preview-sqs"), ("--once", "--simulate-worker")]:
            rejected = self.run_cli("--simulate-media", *flags)
            self.assertEqual(rejected.returncode, 2)
            self.assertIn("--simulate-media", rejected.stderr)

    def test_preview_requires_once(self):
        result = self.run_cli("--preview-sqs")
        self.assertEqual(result.returncode, 2)
        self.assertIn("requires --once", result.stderr)

    def test_preview_requires_dedicated_settings_before_contacting_aws(self):
        env = {
            "ANTE_PREVIEW_DATABASE_URL": "",
            "ANTE_PREVIEW_SQS_QUEUE_URL": "",
            "ANTE_PREVIEW_SYNTHETIC_PACT_IDS": "",
            "AWS_EC2_METADATA_DISABLED": "true",
        }
        for key, value in [
            ("ANTE_PREVIEW_DATABASE_URL", "postgresql://test:private@127.0.0.1:1/preview"),
            ("ANTE_PREVIEW_SYNTHETIC_PACT_IDS", "5"),
            ("ANTE_PREVIEW_SQS_QUEUE_URL", "https://sqs.us-east-2.amazonaws.com/123456789012/live"),
            ("ANTE_PREVIEW_SQS_QUEUE_URL", ""),
        ]:
            with patch.dict(os.environ, env):
                result = self.run_cli("--once", "--preview-sqs")
            self.assertEqual(result.returncode, 2)
            self.assertIn(key, result.stderr)
            self.assertNotIn("private", result.stderr)
            env[key] = value

    def test_preview_rejects_implicit_database_and_ambiguous_pact_ids(self):
        settings = {
            "ANTE_PREVIEW_DATABASE_URL": "postgresql://",
            "ANTE_PREVIEW_SYNTHETIC_PACT_IDS": "1_0",
            "ANTE_PREVIEW_SQS_QUEUE_URL": "",
        }
        with patch.dict(os.environ, settings):
            result = self.run_cli("--once", "--preview-sqs")
            self.assertEqual(result.returncode, 2)
            self.assertIn("ANTE_PREVIEW_DATABASE_URL", result.stderr)
            os.environ["ANTE_PREVIEW_DATABASE_URL"] = "postgresql://127.0.0.1/preview"
            result = self.run_cli("--once", "--preview-sqs")
            self.assertEqual(result.returncode, 2)
            self.assertIn("ANTE_PREVIEW_SYNTHETIC_PACT_IDS", result.stderr)

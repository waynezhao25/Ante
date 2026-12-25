import os
import subprocess
import sys
import unittest
from pathlib import Path

from proof_reader.backlog import read_backlog
from proof_reader.local_trial import synthetic_database
from proof_reader.tests.test_database import DatabaseTestCase, reserve


def run_cli(*args, url="", pact_ids=""):
    # No TEST_DATABASE_URL, AWS or libpq settings, so nothing can act as a fallback.
    env = {key: value for key, value in os.environ.items()
           if key != "TEST_DATABASE_URL" and not key.startswith(("AWS_", "PG", "ANTE_"))}
    return subprocess.run(
        [sys.executable, "-B", "-m", "proof_reader.backlog", *args],
        cwd=Path(__file__).resolve().parents[2],
        env={**env, "ANTE_PREVIEW_DATABASE_URL": url, "ANTE_PREVIEW_SYNTHETIC_PACT_IDS": pact_ids},
        text=True, capture_output=True, timeout=20,
    )


class BacklogCommandTests(unittest.TestCase):
    def test_help_needs_no_settings_and_unknown_flags_are_rejected(self):
        self.assertEqual(run_cli("--help").returncode, 0)
        self.assertEqual(run_cli("--once").returncode, 2)

    def test_requires_explicit_settings_without_disclosing_them(self):
        url = "postgresql://user:private@127.0.0.1:1/preview"
        for database, ids, setting in [
            ("", "5", "ANTE_PREVIEW_DATABASE_URL"),
            ("postgresql://", "5", "ANTE_PREVIEW_DATABASE_URL"),
            (url, "", "ANTE_PREVIEW_SYNTHETIC_PACT_IDS"),
            (url, "1_0", "ANTE_PREVIEW_SYNTHETIC_PACT_IDS"),
            (url, "5,", "ANTE_PREVIEW_SYNTHETIC_PACT_IDS"),
        ]:
            with self.subTest(database=database, ids=ids):
                result = run_cli(url=database, pact_ids=ids)
                self.assertEqual(result.returncode, 2)
                self.assertIn(setting, result.stderr)
                self.assertNotIn("private", result.stderr)
                self.assertEqual(result.stdout, "")

    def test_connection_failure_shows_only_the_error_category(self):
        result = run_cli(url="postgresql://user:private@127.0.0.1:1/preview", pact_ids="5")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, "")
        self.assertEqual(result.stderr, "preview-backlog failed (OperationalError).\n")


class BacklogDatabaseTests(DatabaseTestCase):
    def snapshot(self):
        return self.db.execute("SELECT * FROM proof_review_jobs ORDER BY id").fetchall()

    def backlog(self, pact_ids=(1,)):
        with self.connect() as conn:
            return read_backlog(conn, pact_ids)

    def test_reports_count_and_oldest_age_without_writes_or_waiting_for_locks(self):
        self.add_jobs(2)
        self.db.execute("""
            UPDATE proof_review_jobs SET next_publish_at = clock_timestamp() -
                CASE WHEN proof_id = 101 THEN interval '10 minutes' ELSE interval '1 minute' END
        """)
        before = self.snapshot()
        with self.connect() as blocker, blocker.transaction():
            blocker.execute("SELECT 1 FROM proofs p JOIN proof_review_jobs j ON j.proof_id=p.id FOR UPDATE")
            count, oldest = self.backlog()
        self.assertEqual(count, 3)
        self.assertAlmostEqual(oldest, 600, delta=5)
        self.assertEqual(self.snapshot(), before)

    def test_query_runs_in_a_read_only_transaction(self):
        with self.connect() as conn:
            read_backlog(conn, [1])
            with conn.transaction():
                self.assertEqual(conn.execute("SHOW transaction_read_only").fetchone(), ("on",))

    def test_excludes_jobs_the_publisher_would_not_send(self):
        for change in [
            "UPDATE proof_review_jobs SET published_at=clock_timestamp()",
            "UPDATE proof_review_jobs SET next_publish_at=clock_timestamp()+interval '1 hour'",
            "UPDATE proof_review_jobs SET attempt_count=1",
            "UPDATE proof_review_jobs SET state='skipped', stop_code='expired', finished_at=clock_timestamp()",
            "UPDATE proof_review_jobs SET pipeline_version='other-v1'",
            "INSERT INTO reviews VALUES (101, 20, 'approved', '', 1)",
            "UPDATE proofs SET clarification='Clarified', clarified_at=1",
            "UPDATE proofs SET review_deadline=0",
            "UPDATE proofs SET review_deadline=NULL",
            "UPDATE proofs SET scheduled_day=NULL",
            "UPDATE proofs SET assessment='pending'",
            "UPDATE proofs SET assessment=NULL",
            """UPDATE proofs SET image_key=NULL, media_content_type=NULL,
               submission_id=NULL, explanation='Text only'""",
        ]:
            with self.subTest(change=change), synthetic_database() as connect:
                with connect() as db:
                    db.execute(change)
                with connect() as reader:
                    self.assertEqual(read_backlog(reader, [1]), (0, None))
                with connect() as publisher:
                    self.assertIsNone(reserve(publisher))
        self.assertEqual(self.backlog([2]), (0, None))
        self.assertEqual(self.backlog([2, 1])[0], 1)

    def test_reserved_job_returns_to_backlog_when_its_retry_is_due(self):
        self.assertIsNotNone(reserve(self.db))
        self.assertEqual(self.backlog(), (0, None))
        self.db.execute("UPDATE proof_review_jobs SET next_publish_at=clock_timestamp()")
        self.assertEqual(self.backlog()[0], 1)

    def test_command_prints_only_aggregates(self):
        schema, = self.db.execute("SELECT current_schema()").fetchone()
        url = f"{os.environ['TEST_DATABASE_URL']}?options=-csearch_path%3D{schema}"
        self.db.execute("UPDATE proof_review_jobs SET next_publish_at=clock_timestamp()-interval '1 hour'")
        before = self.snapshot()
        result = run_cli(url=url, pact_ids="1")
        self.assertEqual((result.returncode, result.stderr), (0, ""))
        self.assertRegex(
            result.stdout,
            r"\Apreview-backlog due_unconfirmed=1 oldest_overdue_seconds=36\d\d\.\d\n\Z",
        )
        self.assertEqual(self.snapshot(), before)

        result = run_cli(url=url, pact_ids="2")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "preview-backlog due_unconfirmed=0 oldest_overdue_seconds=none\n")


if __name__ == "__main__":
    unittest.main()

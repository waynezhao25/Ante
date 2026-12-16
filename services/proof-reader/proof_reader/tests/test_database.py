import json
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from unittest.mock import patch
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import psycopg
from psycopg import sql

from proof_reader.database import mark_published, reserve_next
from proof_reader.publisher import publish_due, publish_one, send_job
from proof_reader.tests.test_publisher import FakeSender


HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parents[3] / "app" / "database" / "migrations"
JOB_ID = UUID("bcea1b70-6265-4d35-a81c-4c2a5a5ca3cd")


def reserve(conn):
    return reserve_next(conn, enabled=True, synthetic_pact_ids=[1])


@unittest.skipUnless(os.getenv("TEST_DATABASE_URL"), "Set TEST_DATABASE_URL to local ante_test")
class DatabaseTestCase(unittest.TestCase):
    def setUp(self):
        self.url = os.environ["TEST_DATABASE_URL"]
        target = urlsplit(self.url)
        if (target.scheme not in {"postgresql", "postgres"}
                or target.hostname != "127.0.0.1" or target.port != 55432
                or target.path != "/ante_test" or target.query or target.fragment):
            self.fail("Use local ante_test at 127.0.0.1:55432")

        self.enterContext(patch.dict(os.environ, ANTE_PROOF_AI_ENABLED="0"))
        self.schema = "ante_fixture_" + uuid4().hex
        name = sql.Identifier(self.schema)
        self.db = self.enterContext(self.connect())
        self.assertEqual(self.db.execute("SELECT current_database()").fetchone(), ("ante_test",))
        self.db.execute(sql.SQL("CREATE SCHEMA {}").format(name))
        self.addCleanup(self.db.execute, sql.SQL("DROP SCHEMA {} CASCADE").format(name))
        with self.db.transaction():
            for migration in sorted(MIGRATIONS.glob("[0-9][0-9][0-9]-*.sql")):
                self.db.execute(migration.read_text())
            self.db.execute((HERE / "synthetic-proof.sql").read_text())

    def connect(self):
        return psycopg.connect(
            self.url, autocommit=True, connect_timeout=4,
            options=f"-c search_path={self.schema} -c lock_timeout=1500 -c statement_timeout=5000",
        )

    def add_jobs(self, count):
        # Fresh submission IDs and object references, with the same schedule as proof 101.
        rows = self.db.execute("""
            WITH media AS (
                INSERT INTO proof_media (id, object_key)
                SELECT gen_random_uuid(), 'proofs/' || gen_random_uuid()
                FROM generate_series(1, %s) RETURNING id
            ), submitted AS (
                INSERT INTO proofs (pact, author, title, explanation, submitted_at,
                    submission_id, image_key, media_content_type, pact_day, scheduled_day,
                    cutoff_at, review_deadline, assessment)
                SELECT p.pact, p.author, p.title, '', p.submitted_at, gen_random_uuid(),
                    m.id, p.media_content_type, p.pact_day, p.scheduled_day,
                    p.cutoff_at, p.review_deadline, p.assessment
                FROM proofs p CROSS JOIN media m WHERE p.id=101 RETURNING id
            )
            INSERT INTO proof_review_jobs (proof_id, pipeline_version)
            SELECT id, 'synthetic-v1' FROM submitted RETURNING id
        """, (count,)).fetchall()
        return [row[0] for row in rows]


class ReservationTests(DatabaseTestCase):
    def test_reservation_commits_before_send_and_leaves_proof_unchanged(self):
        before = self.db.execute("SELECT * FROM proofs").fetchone()
        job = reserve(self.db)
        self.assertEqual(job, JOB_ID)
        with self.connect() as observer:
            with observer.transaction():
                observer.execute("SELECT id FROM proofs FOR UPDATE NOWAIT")
                row = observer.execute("""
                    SELECT state, publish_attempts, next_publish_at > clock_timestamp(),
                           published_at, attempt_count, lease_token
                    FROM proof_review_jobs FOR UPDATE NOWAIT
                """).fetchone()
                self.assertEqual(row, ("ready", 1, True, None, 0, None))
        self.assertIsNone(reserve(self.db))
        self.assertEqual(self.db.execute("SELECT * FROM proofs").fetchone(), before)
        self.assertEqual(self.db.execute("SELECT count(*) FROM proof_analysis_runs").fetchone(), (0,))

    def test_disabled_empty_wrong_pact_and_inline_ai_leave_job_untouched(self):
        self.assertIsNone(reserve_next(self.db, synthetic_pact_ids=[1]))
        self.assertIsNone(reserve_next(self.db, enabled=True))
        self.assertIsNone(reserve_next(self.db, enabled=True, synthetic_pact_ids=[2]))
        with patch.dict(os.environ, ANTE_PROOF_AI_ENABLED="1"):
            self.assertIsNone(reserve(self.db))
        self.assertEqual(reserve(self.db), JOB_ID)

    def test_excludes_published_deferred_started_and_other_pipelines(self):
        for change in [
            "UPDATE proof_review_jobs SET published_at=clock_timestamp()",
            "UPDATE proof_review_jobs SET next_publish_at=clock_timestamp()+interval '1 hour'",
            "UPDATE proof_review_jobs SET attempt_count=1",
            "UPDATE proof_review_jobs SET state='completed', attempt_count=1, finished_at=clock_timestamp()",
            "UPDATE proof_review_jobs SET pipeline_version='other-v1'",
        ]:
            with self.subTest(change=change):
                self.db.execute(change)
                self.assertIsNone(reserve(self.db))
                self.assertEqual(self.db.execute(
                    "SELECT publish_attempts FROM proof_review_jobs"
                ).fetchone(), (0,))
                self.db.execute("""
                    UPDATE proof_review_jobs SET state='ready', published_at=NULL,
                        next_publish_at=clock_timestamp(), attempt_count=0,
                        finished_at=NULL, pipeline_version='synthetic-v1'
                """)
        self.assertEqual(reserve(self.db), JOB_ID)

    def test_obsolete_proofs_are_skipped_without_a_send_attempt(self):
        self.add_jobs(4)
        self.db.execute("""
            INSERT INTO reviews VALUES (101, 20, 'approved', '', 1), (3, 20, 'rejected', 'Try again', 1);
            UPDATE proofs SET review_deadline=0 WHERE id=1;
            UPDATE proofs SET review_deadline=NULL WHERE id=2;
            UPDATE proofs SET clarification='Clarified', clarified_at=1 WHERE id=3;
            UPDATE proofs SET scheduled_day=NULL WHERE id=4;
        """)
        self.assertIsNone(reserve(self.db))
        rows = self.db.execute("""
            SELECT stop_code FROM proof_review_jobs WHERE state='skipped'
              AND finished_at IS NOT NULL AND publish_attempts=0 AND published_at IS NULL
        """).fetchall()
        self.assertCountEqual([row[0] for row in rows],
                              ["peer_decided", "expired", "expired", "clarified", "ineligible"])

    def test_skips_stale_job_then_reserves_next_eligible_job(self):
        other, = self.add_jobs(1)
        self.db.execute("UPDATE proofs SET assessment='pending' WHERE id=101")
        self.assertEqual(reserve(self.db), other)
        self.assertEqual(self.db.execute(
            "SELECT stop_code FROM proof_review_jobs WHERE proof_id=101"
        ).fetchone(), ("ineligible",))

    def test_failed_send_is_recoverable_after_restart_with_capped_backoff(self):
        def timeout(body):
            raise TimeoutError("Simulated outage")

        with self.assertRaises(TimeoutError):
            send_job(reserve(self.db), timeout)
        with self.connect() as restarted:
            self.assertIsNone(reserve(restarted))
            for count, delay in enumerate([30, 60, 120, 240, 300, 300], start=1):
                attempts, worker_attempts, remaining = restarted.execute("""
                    SELECT publish_attempts, attempt_count,
                           extract(epoch FROM next_publish_at - clock_timestamp())
                    FROM proof_review_jobs
                """).fetchone()
                self.assertEqual((attempts, worker_attempts), (count, 0))
                self.assertAlmostEqual(float(remaining), delay, delta=3)
                if count < 6:
                    restarted.execute("UPDATE proof_review_jobs SET next_publish_at=clock_timestamp()")
                    self.assertEqual(reserve(restarted), JOB_ID)

    def test_peer_decision_during_backoff_stops_a_retry(self):
        self.assertEqual(reserve(self.db), JOB_ID)
        with self.connect() as peer:
            peer.execute("INSERT INTO reviews VALUES (101, 20, 'approved', '', 1)")
        self.db.execute("UPDATE proof_review_jobs SET next_publish_at=clock_timestamp()")
        self.assertIsNone(reserve(self.db))
        self.assertEqual(self.db.execute("""
            SELECT state, stop_code, publish_attempts, attempt_count FROM proof_review_jobs
        """).fetchone(), ("skipped", "peer_decided", 1, 0))

    def test_accepts_video_and_skips_proof_without_media(self):
        video, = self.add_jobs(1)
        self.db.execute("""
            UPDATE proofs SET image_key=NULL, media_content_type=NULL,
                submission_id=NULL, explanation='Text only' WHERE id=101;
            UPDATE proofs SET video_key=image_key, image_key=NULL,
                media_content_type='video/mp4' WHERE id<>101;
        """)
        self.assertEqual(reserve(self.db), video)
        self.assertIsNone(reserve(self.db))
        self.assertEqual(self.db.execute("""
            SELECT stop_code, publish_attempts FROM proof_review_jobs WHERE proof_id=101
        """).fetchone(), ("ineligible", 0))

    def test_failed_reservation_rolls_back_and_can_be_retried(self):
        self.db.execute("""
            ALTER TABLE proof_review_jobs ADD CONSTRAINT fail_publish CHECK (publish_attempts = 0)
        """)
        with self.assertRaises(psycopg.errors.CheckViolation):
            reserve(self.db)
        self.assertEqual(self.db.execute("""
            SELECT publish_attempts, next_publish_at <= clock_timestamp() FROM proof_review_jobs
        """).fetchone(), (0, True))
        self.db.execute("ALTER TABLE proof_review_jobs DROP CONSTRAINT fail_publish")
        self.assertEqual(reserve(self.db), JOB_ID)

    def test_ten_jobs_are_reserved_by_due_time_then_id(self):
        others = self.add_jobs(9)
        self.db.execute("""
            UPDATE proof_review_jobs
            SET next_publish_at = statement_timestamp() - interval '1 minute'
            WHERE proof_id <> 101
        """)
        self.assertEqual([reserve(self.db) for _ in range(10)], sorted(others) + [JOB_ID])
        self.assertIsNone(reserve(self.db))

    def test_two_publishers_race_for_one_job(self):
        barrier = Barrier(2, timeout=5)

        def compete():
            with self.connect() as conn:
                barrier.wait()
                return reserve(conn)

        with ThreadPoolExecutor(max_workers=2) as pool:
            calls = [pool.submit(compete) for _ in range(2)]
            self.assertCountEqual([call.result() for call in calls], [JOB_ID, None])
        self.assertEqual(self.db.execute("SELECT publish_attempts FROM proof_review_jobs").fetchone(), (1,))

    def test_skips_locks_on_either_proof_or_job(self):
        second, third = self.add_jobs(2)
        self.db.execute("""
            UPDATE proof_review_jobs SET next_publish_at = statement_timestamp() -
                CASE WHEN proof_id = 101 THEN interval '1 minute' ELSE interval '1 second' END
        """)
        with self.connect() as blocker, blocker.transaction():
            blocker.execute("SELECT id FROM proofs WHERE id=101 FOR UPDATE")
            blocker.execute("SELECT id FROM proof_review_jobs WHERE id=%s FOR UPDATE", (second,))
            self.assertEqual(reserve(self.db), third)
            self.assertIsNone(reserve(self.db))
        self.assertEqual(reserve(self.db), JOB_ID)
        self.assertEqual(reserve(self.db), second)

    def test_concurrent_publishers_reserve_each_of_50_jobs_once(self):
        expected = [JOB_ID] + self.add_jobs(49)
        barrier = Barrier(3, timeout=5)

        def drain():
            with self.connect() as conn:
                barrier.wait()
                return list(iter(lambda: reserve(conn), None))

        with ThreadPoolExecutor(max_workers=3) as pool:
            calls = [pool.submit(drain) for _ in range(3)]
            self.assertCountEqual([job for call in calls for job in call.result()], expected)
        self.assertEqual(self.db.execute("""
            SELECT count(*) FROM proof_review_jobs WHERE publish_attempts=1 AND attempt_count=0
        """).fetchone(), (50,))

    def test_refuses_a_nested_transaction_that_would_hold_locks_during_send(self):
        with self.db.transaction():
            with self.assertRaises(RuntimeError):
                reserve(self.db)
        self.assertEqual(reserve(self.db), JOB_ID)

    def test_mark_published_commits_only_the_reserved_job(self):
        self.assertEqual(reserve(self.db), JOB_ID)
        other, = self.add_jobs(1)
        self.assertIs(mark_published(self.db, JOB_ID), True)

        with self.connect() as observer:
            rows = observer.execute("""
                SELECT id, published_at IS NOT NULL, publish_attempts, attempt_count
                FROM proof_review_jobs
            """).fetchall()
            self.assertCountEqual(rows, [(JOB_ID, True, 1, 0), (other, False, 0, 0)])

    def test_mark_published_twice_preserves_first_timestamp(self):
        self.assertEqual(reserve(self.db), JOB_ID)
        self.assertIs(mark_published(self.db, JOB_ID), True)
        query = "SELECT published_at FROM proof_review_jobs WHERE id=%s"
        first, = self.db.execute(query, (JOB_ID,)).fetchone()
        self.assertIsNotNone(first)

        self.assertIs(mark_published(self.db, JOB_ID), False)
        self.assertEqual(self.db.execute(query, (JOB_ID,)).fetchone(), (first,))

    def test_mark_published_unknown_id_leaves_existing_job_untouched(self):
        self.assertEqual(reserve(self.db), JOB_ID)
        before = self.db.execute("SELECT * FROM proof_review_jobs").fetchall()
        self.assertIs(mark_published(self.db, uuid4()), False)
        self.assertEqual(self.db.execute("SELECT * FROM proof_review_jobs").fetchall(), before)

    def test_mark_published_preserves_running_worker_and_lease(self):
        self.assertEqual(reserve(self.db), JOB_ID)
        # The worker can claim a message before the publisher records its receipt.
        with self.connect() as worker:
            claim = worker.execute("""
                UPDATE proof_review_jobs
                SET state='running', attempt_count=1, lease_token=gen_random_uuid(),
                    lease_until=clock_timestamp() + interval '5 minutes'
                WHERE id=%s
                RETURNING state, attempt_count, lease_token, lease_until
            """, (JOB_ID,)).fetchone()

            self.assertIs(mark_published(self.db, JOB_ID), True)
            row = worker.execute("""
                SELECT state, attempt_count, lease_token, lease_until, published_at IS NOT NULL
                FROM proof_review_jobs WHERE id=%s
            """, (JOB_ID,)).fetchone()
            self.assertEqual(row, (*claim, True))

    def test_mark_published_prevents_reservation_after_retry_is_due(self):
        self.assertEqual(reserve(self.db), JOB_ID)
        self.assertIs(mark_published(self.db, JOB_ID), True)
        self.db.execute("""
            UPDATE proof_review_jobs SET next_publish_at=clock_timestamp() - interval '1 minute'
            WHERE id=%s
        """, (JOB_ID,))

        self.assertIsNone(reserve(self.db))
        self.assertEqual(self.db.execute(
            "SELECT publish_attempts FROM proof_review_jobs WHERE id=%s", (JOB_ID,)
        ).fetchone(), (1,))


class PublishOneTests(DatabaseTestCase):
    def publish(self, send):
        return publish_one(self.connect, send, enabled=True, synthetic_pact_ids=[1])

    def test_disabled_trial_does_not_connect_or_send(self):
        self.assertIsNone(publish_one(self.fail, self.fail, synthetic_pact_ids=[1]))
        self.assertIsNone(publish_one(self.fail, self.fail, enabled=True))
        with patch.dict(os.environ, ANTE_PROOF_AI_ENABLED="1"):
            self.assertIsNone(publish_one(self.fail, self.fail, enabled=True, synthetic_pact_ids=[1]))

    def test_ignores_a_job_outside_the_enrolled_pacts(self):
        self.assertIsNone(publish_one(self.connect, self.fail, enabled=True, synthetic_pact_ids=[2]))
        self.assertEqual(reserve(self.db), JOB_ID)

    def test_only_sends_one_job_after_releasing_the_reservation(self):
        other, = self.add_jobs(1)
        connections = []
        queue = FakeSender()

        def connect():
            conn = self.connect()
            connections.append(conn)
            return conn

        def send(body):
            self.assertTrue(connections[0].closed)
            with self.db.transaction():
                self.db.execute("SELECT id FROM proofs FOR UPDATE NOWAIT")
                row = self.db.execute("""
                    SELECT publish_attempts, published_at FROM proof_review_jobs
                    WHERE id=%s FOR UPDATE NOWAIT
                """, (JOB_ID,)).fetchone()
                self.assertEqual(row, (1, None))
            return queue.send(body)

        result = publish_one(connect, send, enabled=True, synthetic_pact_ids=[1])
        self.assertEqual(result, JOB_ID)
        self.assertTrue(all(conn.closed for conn in connections))
        self.assertEqual([json.loads(body) for body in queue.messages], [{"job_id": str(JOB_ID)}])
        rows = self.db.execute("""
            SELECT id, published_at IS NOT NULL, publish_attempts, attempt_count FROM proof_review_jobs
        """).fetchall()
        self.assertCountEqual(rows, [(JOB_ID, True, 1, 0), (other, False, 0, 0)])

    def test_timeout_then_retry_confirms_same_job_without_resubmission(self):
        before = self.db.execute("SELECT * FROM proofs").fetchall()
        sent = []

        def timeout(body):
            sent.append(json.loads(body))
            raise TimeoutError("No receipt")

        with self.assertRaises(TimeoutError):
            self.publish(timeout)
        self.assertIsNone(self.publish(self.fail))
        self.assertEqual(self.db.execute("""
            SELECT published_at, publish_attempts, next_publish_at > clock_timestamp()
            FROM proof_review_jobs
        """).fetchone(), (None, 1, True))

        self.db.execute("UPDATE proof_review_jobs SET next_publish_at=clock_timestamp()")
        queue = FakeSender()
        self.assertEqual(self.publish(queue.send), JOB_ID)
        self.assertEqual(sent, [{"job_id": str(JOB_ID)}])
        self.assertEqual([json.loads(body) for body in queue.messages], sent)
        self.assertEqual(self.db.execute("""
            SELECT published_at IS NOT NULL, publish_attempts, attempt_count FROM proof_review_jobs
        """).fetchone(), (True, 2, 0))
        self.assertEqual(self.db.execute("SELECT * FROM proofs").fetchall(), before)
        self.assertEqual(self.db.execute("SELECT count(*) FROM proof_analysis_runs").fetchone(), (0,))

    def test_missing_receipt_leaves_delivery_unconfirmed(self):
        with self.assertRaises(RuntimeError):
            self.publish(lambda body: {})
        self.assertEqual(self.db.execute("""
            SELECT published_at, publish_attempts FROM proof_review_jobs
        """).fetchone(), (None, 1))

    def test_confirmation_write_failure_allows_redelivery_of_same_id(self):
        queue = FakeSender()
        self.db.execute("""
            ALTER TABLE proof_review_jobs ADD CONSTRAINT fail_confirmation CHECK (published_at IS NULL)
        """)
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.publish(queue.send)
        self.assertEqual(self.db.execute("""
            SELECT published_at, publish_attempts FROM proof_review_jobs
        """).fetchone(), (None, 1))

        self.db.execute("ALTER TABLE proof_review_jobs DROP CONSTRAINT fail_confirmation")
        self.db.execute("UPDATE proof_review_jobs SET next_publish_at=clock_timestamp()")
        self.assertEqual(self.publish(queue.send), JOB_ID)
        self.assertEqual([json.loads(body) for body in queue.messages], [{"job_id": str(JOB_ID)}] * 2)
        self.assertIsNone(self.publish(self.fail))

    def test_concurrent_confirmation_is_successful(self):
        def send(body):
            self.assertTrue(mark_published(self.db, JOB_ID))
            return {"MessageId": "late-receipt"}

        self.assertEqual(self.publish(send), JOB_ID)

    def test_job_removed_during_send_is_not_reported_as_confirmed(self):
        def send(body):
            self.db.execute("DELETE FROM proof_review_jobs WHERE id=%s", (JOB_ID,))
            return {"MessageId": "late-receipt"}

        with self.assertRaises(RuntimeError):
            self.publish(send)


class PublishDueTests(DatabaseTestCase):
    def sweep(self, send, **options):
        return publish_due(self.connect, send, enabled=True, synthetic_pact_ids=[1], **options)

    def test_fifty_jobs_take_five_default_batches_without_duplicates(self):
        expected = [JOB_ID] + self.add_jobs(49)
        timestamps = "SELECT id, submitted_at FROM proofs ORDER BY id"
        original = self.db.execute(timestamps).fetchall()
        queue = FakeSender()
        for batch in range(1, 6):
            self.assertEqual(self.sweep(queue.send), 10)
            self.assertEqual(len(queue.messages), batch * 10)
        self.assertEqual(self.sweep(self.fail), 0)
        self.assertCountEqual([UUID(json.loads(body)["job_id"]) for body in queue.messages], expected)
        self.assertEqual(self.db.execute("""
            SELECT count(*) FROM proof_review_jobs
            WHERE published_at IS NOT NULL AND publish_attempts=1 AND attempt_count=0
        """).fetchone(), (50,))
        self.assertEqual(self.db.execute(timestamps).fetchall(), original)
        self.assertEqual(self.db.execute("SELECT count(*) FROM proof_analysis_runs").fetchone(), (0,))

    def test_custom_limit_leaves_extra_job_unreserved_then_stops_early(self):
        self.add_jobs(2)
        queue = FakeSender()
        self.assertEqual(self.sweep(queue.send, limit=2), 2)
        self.assertEqual(self.db.execute("""
            SELECT count(*) FROM proof_review_jobs WHERE publish_attempts=0
        """).fetchone(), (1,))
        self.assertEqual(self.sweep(queue.send, limit=2), 1)
        self.assertEqual(len(queue.messages), 3)

    def test_disabled_empty_and_unenrolled_trials_do_no_work(self):
        self.assertEqual(publish_due(self.fail, self.fail, synthetic_pact_ids=[1]), 0)
        self.assertEqual(publish_due(self.fail, self.fail, enabled=True), 0)
        self.assertEqual(publish_due(self.connect, self.fail, enabled=True, synthetic_pact_ids=[2]), 0)
        self.assertEqual(reserve(self.db), JOB_ID)

    def test_invalid_limits_fail_before_reservation(self):
        for limit in (0, -1, True, 1.5):
            with self.subTest(limit=limit), self.assertRaises(ValueError):
                self.sweep(self.fail, limit=limit)
        self.assertEqual(reserve(self.db), JOB_ID)

    def test_skips_expired_reviewed_and_confirmed_jobs(self):
        self.add_jobs(3)
        self.db.execute("""
            UPDATE proofs SET review_deadline=0 WHERE id=101;
            INSERT INTO reviews VALUES (1, 20, 'approved', '', 1);
            UPDATE proof_review_jobs SET published_at=clock_timestamp() WHERE proof_id=2;
        """)
        queue = FakeSender()
        self.assertEqual(self.sweep(queue.send), 1)
        self.assertEqual(self.db.execute("""
            SELECT proof_id FROM proof_review_jobs WHERE publish_attempts>0
        """).fetchall(), [(3,)])

    def test_mid_batch_timeout_stops_and_retries_only_after_due(self):
        self.add_jobs(2)
        queue = FakeSender()
        failed = []

        def send(body):
            if queue.messages:
                failed.append(body)
                raise TimeoutError("Private payload " + body)
            return queue.send(body)

        with self.assertLogs("proof_reader.publisher", level="ERROR") as log:
            with self.assertRaises(TimeoutError):
                self.sweep(send)
        self.assertEqual(len(failed), 1)
        self.assertIn("confirmed=1", log.output[0])
        self.assertIn("elapsed_ms=", log.output[0])
        self.assertIn("TimeoutError", log.output[0])
        self.assertNotIn("Private payload", log.output[0])
        self.assertNotIn(failed[0], log.output[0])
        self.assertCountEqual(self.db.execute("""
            SELECT published_at IS NOT NULL, publish_attempts FROM proof_review_jobs
        """).fetchall(), [(True, 1), (False, 1), (False, 0)])

        # The untouched job can publish immediately. The failed job must wait.
        self.assertEqual(self.sweep(queue.send), 1)
        self.assertNotIn(failed[0], queue.messages)
        self.db.execute("""
            UPDATE proof_review_jobs SET next_publish_at=clock_timestamp() WHERE published_at IS NULL
        """)
        self.assertEqual(self.sweep(queue.send), 1)
        self.assertEqual(queue.messages[-1], failed[0])
        self.assertEqual(len(set(queue.messages)), 3)

    def test_ten_jobs_report_only_aggregate_results(self):
        self.add_jobs(9)
        queue = FakeSender()
        with self.assertLogs("proof_reader.publisher", level="INFO") as log:
            self.assertEqual(self.sweep(queue.send), 10)
        self.assertEqual(len(log.output), 1)
        self.assertIn("confirmed=10", log.output[0])
        self.assertIn("elapsed_ms=", log.output[0])
        self.assertNotIn(str(JOB_ID), log.output[0])
        self.assertEqual(self.sweep(self.fail), 0)

    def test_failed_database_confirmation_stops_before_next_job(self):
        self.add_jobs(1)
        self.db.execute("""
            ALTER TABLE proof_review_jobs ADD CONSTRAINT reject_receipt CHECK (published_at IS NULL)
        """)
        queue = FakeSender()
        with self.assertLogs("proof_reader.publisher", level="ERROR") as log:
            with self.assertRaises(psycopg.errors.CheckViolation):
                self.sweep(queue.send)
        self.assertIn("confirmed=0", log.output[0])
        self.assertEqual(len(queue.messages), 1)
        self.assertCountEqual(self.db.execute("""
            SELECT published_at, publish_attempts FROM proof_review_jobs
        """).fetchall(), [(None, 1), (None, 0)])

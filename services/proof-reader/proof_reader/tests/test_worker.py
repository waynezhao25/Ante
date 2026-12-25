import json
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from time import sleep
from unittest.mock import patch
from uuid import uuid4

from proof_reader.publisher import encode_job
from proof_reader.tests.test_database import DatabaseTestCase, JOB_ID
from proof_reader.worker import Result, claim, consume, decode_job, finish, renew


SUPPORTED = Result((0,), "supported", "rule_visible", (0,))
SETTINGS = dict(enabled=True, synthetic_pact_ids=[1], provider="local", model="simulated")


class MessageTests(unittest.TestCase):
    def test_only_one_canonical_uuid(self):
        self.assertEqual(decode_job(encode_job(JOB_ID)), JOB_ID)
        for body in [
            '[]', 'null', '{}', 'bad', '{"job_id":1}', '{"job_id":null}',
            '{"job_id":"%s","job_id":"%s"}' % (JOB_ID, JOB_ID),
            json.dumps(dict(job_id=str(JOB_ID), token="extra")),
            json.dumps(dict(job_id=str(JOB_ID).upper())),
            json.dumps(dict(job_id=JOB_ID.hex)),
        ]:
            with self.subTest(body=body), self.assertRaises(ValueError):
                decode_job(body)


class WorkerTests(DatabaseTestCase):
    def take(self):
        return claim(self.connect, JOB_ID, **SETTINGS)

    def consume(self, reader=lambda _: SUPPORTED, body=encode_job(JOB_ID)):
        return consume(self.connect, body, reader, **SETTINGS)

    def expire(self):
        self.db.execute("UPDATE proof_review_jobs SET lease_until=clock_timestamp()-interval '1 second'")

    def block_until_expiry(self, lock_sql, operation, *, review_deadline=False):
        # Hold a row without changing its version. Verify the worker is actually
        # waiting before the cutoff, then release it using the database clock.
        with self.connect() as waiter, ThreadPoolExecutor(1) as pool:
            pid = waiter.info.backend_pid
            expiry, = self.db.execute("SELECT clock_timestamp() + interval '600 milliseconds'").fetchone()
            if review_deadline:
                self.db.execute("UPDATE proofs SET review_deadline=floor(extract(epoch FROM %s::timestamptz)*1000)",
                                (expiry,))
            else:
                self.db.execute("UPDATE proof_review_jobs SET lease_until=%s", (expiry,))
            with self.db.transaction():
                self.db.execute(lock_sql)
                pending = pool.submit(operation, lambda: waiter)
                while True:
                    blocked, before = self.db.execute("""
                        SELECT pg_backend_pid()=ANY(pg_blocking_pids(%s)), clock_timestamp() < %s
                    """, (pid, expiry)).fetchone()
                    self.assertTrue(before, "Worker didn't wait for the lock before expiry")
                    if blocked:
                        break
                    sleep(0.005)
                self.db.execute("SELECT pg_sleep_until(%s)", (expiry,))
            return pending.result(timeout=5)

    def runs(self):
        return self.db.execute("""
            SELECT outcome, error_code, finding FROM proof_analysis_runs ORDER BY attempt_no
        """).fetchall()

    def peer(self):
        self.db.execute("INSERT INTO reviews VALUES (101,20,'approved','',1)")

    def test_success_is_hidden_and_duplicate_cannot_invoke_reader_twice(self):
        before = self.db.execute("SELECT * FROM proofs").fetchall()
        def reader(work):
            self.assertEqual(work.attempt, 1)
            self.assertEqual(work.rule, "Solve one coding problem")
            self.assertEqual(work.content_type, "image/jpeg")
            self.db.execute("SELECT id FROM proofs FOR UPDATE NOWAIT")
            self.db.execute("SELECT id FROM proof_review_jobs FOR UPDATE NOWAIT")
            self.assertEqual(self.consume(self.fail), "defer")
            return SUPPORTED
        self.assertEqual(self.consume(reader), "ack")
        self.assertEqual(self.consume(self.fail), "ack")
        self.assertEqual(self.runs(), [("succeeded", None, "supported")])
        self.assertEqual(self.db.execute("SELECT * FROM proofs").fetchall(), before)
        self.assertEqual(self.db.execute("SELECT count(*) FROM reviews").fetchone(), (0,))

    def test_two_claims_and_a_stale_owner(self):
        with ThreadPoolExecutor(2) as pool:
            pair = list(pool.map(lambda _: self.take(), range(2)))
        self.assertEqual(pair.count("defer"), 1)
        old = next(x for x in pair if x != "defer")
        self.assertTrue(renew(self.connect, old))
        self.expire()
        new = self.take()
        self.assertFalse(renew(self.connect, old))
        self.assertEqual(finish(self.connect, old, SUPPORTED, **SETTINGS), "defer")
        self.assertEqual(finish(self.connect, new, SUPPORTED, **SETTINGS), "ack")
        self.assertEqual(self.runs(), [("error", "lease_expired", None), ("succeeded", None, "supported")])

    def test_peer_wins_during_inference(self):
        def reader(_):
            self.peer()
            return SUPPORTED
        self.assertEqual(self.consume(reader), "ack")
        self.assertEqual(self.runs(), [("discarded", None, None)])
        self.assertEqual(self.db.execute("SELECT state, stop_code FROM proof_review_jobs").fetchone(),
                         ("skipped", "peer_decided"))

    def test_renew_cannot_revive_a_lease_that_expired_while_waiting(self):
        work = self.take()
        renewed = self.block_until_expiry(
            "SELECT id FROM proof_review_jobs FOR UPDATE", lambda connect: renew(connect, work))
        self.assertFalse(renewed)
        self.assertEqual(self.take().attempt, 2)

    def test_deadline_passed_while_waiting_for_analysis_row_discards_result(self):
        work = self.take()
        status = self.block_until_expiry(
            "SELECT job_id FROM proof_analysis_runs FOR UPDATE",
            lambda connect: finish(connect, work, SUPPORTED, **SETTINGS), review_deadline=True)
        self.assertEqual(status, "ack")
        self.assertEqual(self.runs(), [("discarded", None, None)])
        self.assertEqual(self.db.execute("SELECT state, stop_code FROM proof_review_jobs").fetchone(),
                         ("skipped", "expired"))

    def test_lease_lost_while_waiting_for_analysis_row_cannot_finish(self):
        work = self.take()
        status = self.block_until_expiry(
            "SELECT job_id FROM proof_analysis_runs FOR UPDATE",
            lambda connect: finish(connect, work, SUPPORTED, **SETTINGS))
        self.assertEqual(status, "defer")
        self.assertEqual(self.consume(), "ack")
        self.assertEqual(self.runs(), [("error", "lease_expired", None), ("succeeded", None, "supported")])

    def test_synthetic_pipeline_refuses_an_unconfigured_reader_before_claim(self):
        for field in ("provider", "model"):
            with self.subTest(field=field):
                changed = {**SETTINGS, field: "different"}
                self.assertEqual(claim(self.connect, JOB_ID, **changed), "defer")
        self.assertEqual(self.runs(), [])
        self.assertEqual(self.take().attempt, 1)

    def test_retry_defers_if_the_persisted_first_attempt_used_a_different_reader(self):
        work = self.take()
        finish(self.connect, work, None, error="timeout", **SETTINGS)
        self.db.execute("UPDATE proof_review_jobs SET next_attempt_at=clock_timestamp()")
        self.db.execute("UPDATE proof_analysis_runs SET model='earlier-deployment'")
        self.assertEqual(self.take(), "defer")
        self.assertEqual(self.runs(), [("error", "timeout", None)])

    def test_retry_requires_original_provider_and_model_without_spending_attempts(self):
        work = self.take()
        self.assertEqual(finish(self.connect, work, None, error="timeout", **SETTINGS), "defer")
        self.db.execute("UPDATE proof_review_jobs SET next_attempt_at=clock_timestamp()")
        for field in ("provider", "model"):
            with self.subTest(field=field):
                changed = {**SETTINGS, field: "different"}
                self.assertEqual(consume(self.connect, encode_job(JOB_ID), self.fail, **changed), "defer")
        self.assertEqual(self.runs(), [("error", "timeout", None)])
        self.assertEqual(self.consume(), "ack")
        self.assertEqual(self.runs(), [("error", "timeout", None), ("succeeded", None, "supported")])

    def test_model_mismatch_does_not_close_abandoned_run_before_valid_reclaim(self):
        self.take()
        self.expire()
        changed = {**SETTINGS, "model": "different"}
        self.assertEqual(claim(self.connect, JOB_ID, **changed), "defer")
        self.assertEqual(self.runs(), [("running", None, None)])
        self.assertEqual(self.consume(), "ack")
        self.assertEqual(self.runs(), [("error", "lease_expired", None), ("succeeded", None, "supported")])

    def test_oversized_video_response_is_retryable_without_a_database_error(self):
        self.db.execute("UPDATE proofs SET video_key=image_key, image_key=NULL, media_content_type='video/mp4'")
        oversized = Result(tuple(range(32769)), "supported", "rule_visible", (32768,))
        self.assertEqual(self.consume(lambda _: oversized), "defer")
        self.assertEqual(self.runs(), [("error", "invalid_response", None)])
        self.assertEqual(self.db.execute("SELECT state, lease_token, lease_until FROM proof_review_jobs").fetchone(),
                         ("ready", None, None))
        self.db.execute("UPDATE proof_review_jobs SET next_attempt_at=clock_timestamp()")
        valid = Result((0, 1200, 2400, 3600), "supported", "rule_visible", (1, 3))
        self.assertEqual(self.consume(lambda _: valid), "ack")
        self.assertEqual(self.runs()[-1], ("succeeded", None, "supported"))

    def test_changed_media_discards_finding(self):
        self.add_jobs(1)
        work = self.take()
        self.db.execute("UPDATE proofs SET image_key=(SELECT image_key FROM proofs WHERE id<>101 LIMIT 1) WHERE id=101")
        self.assertEqual(finish(self.connect, work, SUPPORTED, **SETTINGS), "ack")
        self.assertEqual(self.runs(), [("discarded", None, None)])

    def test_same_media_id_cannot_hide_a_replaced_object_during_analysis(self):
        work = self.take()
        self.db.execute("UPDATE proof_media SET object_key='proofs/' || gen_random_uuid()")
        self.assertEqual(finish(self.connect, work, SUPPORTED, **SETTINGS), "ack")
        self.assertEqual(self.runs(), [("discarded", None, None)])
        self.assertEqual(self.db.execute("SELECT stop_code FROM proof_review_jobs").fetchone(), ("ineligible",))

    def test_claimed_work_does_not_print_sensitive_inputs(self):
        work = self.take()
        for value in (str(work.token), work.rule, "proofs/fixture-photo.jpg"):
            self.assertNotIn(value, repr(work))

    def test_expired_deadline_discards_finding(self):
        work = self.take()
        self.db.execute("UPDATE proofs SET review_deadline=1")
        self.assertEqual(finish(self.connect, work, SUPPORTED, **SETTINGS), "ack")
        self.assertEqual(self.runs(), [("discarded", None, None)])

    def test_no_work_outside_the_trial(self):
        self.assertEqual(consume(self.fail, "{}", self.fail, **SETTINGS), "reject")
        self.assertEqual(self.consume(self.fail, encode_job(uuid4())), "ack")
        self.assertEqual(claim(self.connect, JOB_ID, **{**SETTINGS, "synthetic_pact_ids":[2]}), "defer")
        with patch.dict(os.environ, ANTE_PROOF_AI_ENABLED="1"):
            self.assertEqual(self.consume(self.fail), "defer")
        self.peer()
        self.assertEqual(self.consume(self.fail), "ack")
        self.assertEqual(self.runs(), [])

    def test_three_crashes_exhaust_budget(self):
        for i in range(3):
            self.assertEqual(self.take().attempt, i + 1)
            self.expire()
        self.assertEqual(self.consume(self.fail), "ack")
        self.assertEqual(len(self.runs()), 3)
        self.assertEqual(self.db.execute("SELECT state, stop_code FROM proof_review_jobs").fetchone(),
                         ("failed", "attempt_limit"))

    def test_invalid_evidence_and_timeouts_retry_without_losing_delivery(self):
        self.db.execute("UPDATE proof_review_jobs SET published_at=clock_timestamp()")
        def timeout(_):
            raise TimeoutError("sensitive details")
        for reader in [timeout, lambda _: Result((0,), "supported", "rule_visible", (1,)),
                       lambda _: Result((0,), "supported", "different_activity", (0,))]:
            status = self.consume(reader)
            if status == "defer":
                self.assertEqual(self.consume(self.fail), "defer")
                self.db.execute("UPDATE proof_review_jobs SET next_attempt_at=clock_timestamp()")
        self.assertEqual(status, "ack")
        self.assertEqual([r[1] for r in self.runs()], ["timeout", "invalid_response", "invalid_response"])
        self.assertEqual(self.db.execute("SELECT state,published_at IS NOT NULL FROM proof_review_jobs").fetchone(),
                         ("failed", True))

    def test_database_outage_never_acknowledges_delivery(self):
        def unavailable():
            raise ConnectionError("database unavailable")
        with self.assertRaises(ConnectionError):
            consume(unavailable, encode_job(JOB_ID), self.fail, **SETTINGS)

    def test_revoked_trial_discards_result(self):
        work = self.take()
        revoked = {**SETTINGS, "synthetic_pact_ids": []}
        self.assertEqual(finish(self.connect, work, SUPPORTED, **revoked), "ack")
        self.assertEqual(self.runs(), [("discarded", None, None)])

    def test_fifty_duplicate_deliveries_only_analyze_each_job_once(self):
        from proof_reader.local_trial import FakeSender
        from proof_reader.publisher import publish_due
        self.add_jobs(49)
        queue = FakeSender()
        for _ in range(5):
            self.assertEqual(publish_due(self.connect, queue.send, enabled=True, synthetic_pact_ids=[1]), 10)
        with ThreadPoolExecutor(6) as pool:
            outcomes = list(pool.map(lambda body: self.consume(body=body), queue.messages * 2))
        self.assertEqual(outcomes, ["ack"] * 100)
        self.assertEqual(self.runs(), [("succeeded", None, "supported")] * 50)

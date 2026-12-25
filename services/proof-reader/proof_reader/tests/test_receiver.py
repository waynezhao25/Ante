"""One-delivery SQS contract using Botocore Stubber and isolated PostgreSQL."""

import unittest
from threading import Event
from unittest.mock import patch

import boto3
from botocore.exceptions import ClientError
from botocore.stub import Stubber

from proof_reader import receiver
from proof_reader.publisher import encode_job
from proof_reader.tests.test_database import DatabaseTestCase, JOB_ID
from proof_reader.tests.test_sqs import QUEUE_URL
from proof_reader.worker import Result, claim


SETTINGS = dict(enabled=True, synthetic_pact_ids=[1], provider="local", model="simulated")
POLL = dict(QueueUrl=QUEUE_URL, MaxNumberOfMessages=1, WaitTimeSeconds=20, VisibilityTimeout=90)
RECEIPT = dict(QueueUrl=QUEUE_URL, ReceiptHandle="test-handle")
SUPPORTED = Result((0,), "supported", "rule_visible", (0,))


def stub_queue(test):
    client = boto3.Session(aws_access_key_id="test", aws_secret_access_key="test").client(
        "sqs", region_name="us-east-2")
    test.addCleanup(client.close)
    stub = test.enterContext(Stubber(client))
    test.addCleanup(stub.assert_no_pending_responses)
    return client, stub


def deliver(stub, body=encode_job(JOB_ID)):
    message = {"Body": body, "ReceiptHandle": RECEIPT["ReceiptHandle"]}
    stub.add_response("receive_message", {"Messages": [message]}, POLL)


@patch.dict("os.environ", ANTE_PROOF_AI_ENABLED="0")
class PollTests(unittest.TestCase):
    def test_disabled_trial_does_not_use_a_receive(self):
        client, _ = stub_queue(self)
        self.assertEqual(receiver.receive_once(client, QUEUE_URL, self.fail, self.fail), "idle")

    def test_empty_poll_and_malformed_delivery_never_touch_database_or_delete(self):
        client, stub = stub_queue(self)
        stub.add_response("receive_message", {}, POLL)
        deliver(stub, '{"wrong":"field"}')
        stub.add_response("receive_message", {"Messages": [{"Body": encode_job(JOB_ID)}]}, POLL)
        for status in ("idle", "reject", "reject"):
            self.assertEqual(receiver.receive_once(client, QUEUE_URL, self.fail, self.fail, **SETTINGS), status)

    def test_database_failure_leaves_delivery_unacknowledged(self):
        client, stub = stub_queue(self)
        deliver(stub)

        def unavailable():
            raise ConnectionError("offline")

        with self.assertRaises(ConnectionError):
            receiver.receive_once(client, QUEUE_URL, unavailable, self.fail, **SETTINGS)


class ReceiverTests(DatabaseTestCase):
    def setUp(self):
        super().setUp()
        self.client, self.stub = stub_queue(self)
        deliver(self.stub)

    def receive(self, reader):
        return receiver.receive_once(self.client, QUEUE_URL, self.connect, reader, **SETTINGS)

    def job(self):
        return self.db.execute("SELECT state, attempt_count FROM proof_review_jobs").fetchone()

    def test_delete_failure_after_commit_replays_without_another_review(self):
        self.stub.add_client_error("delete_message", service_error_code="AccessDenied",
                                   http_status_code=403, expected_params=RECEIPT)
        with self.assertRaises(ClientError):
            self.receive(lambda _: SUPPORTED)
        self.assertEqual(self.job(), ("completed", 1))

        deliver(self.stub)
        self.stub.add_response("delete_message", {}, RECEIPT)
        self.assertEqual(self.receive(self.fail), "ack")
        self.assertEqual(self.job(), ("completed", 1))

    def test_active_owner_defers_without_consuming_an_attempt(self):
        claim(self.connect, JOB_ID, **SETTINGS)
        self.stub.add_response("change_message_visibility", {}, {**RECEIPT, "VisibilityTimeout": 60})
        self.assertEqual(self.receive(self.fail), "defer")
        self.assertEqual(self.job(), ("running", 1))

    def test_provider_timeout_delays_the_same_delivery(self):
        def timeout(_):
            raise TimeoutError

        self.stub.add_response("change_message_visibility", {}, {**RECEIPT, "VisibilityTimeout": 60})
        self.assertEqual(self.receive(timeout), "defer")
        self.assertEqual(self.job(), ("ready", 1))

    @patch("proof_reader.receiver.HEARTBEAT_SECONDS", 0.05)
    def test_slow_reader_extends_both_lease_and_queue_visibility(self):
        self.stub.add_response("change_message_visibility", {}, {**RECEIPT, "VisibilityTimeout": 90})
        self.stub.add_response("delete_message", {}, RECEIPT)
        extended = Event()
        change = self.client.change_message_visibility

        def signal(**kwargs):
            result = change(**kwargs)
            extended.set()
            return result

        def reader(_):
            before, = self.db.execute("SELECT lease_until FROM proof_review_jobs").fetchone()
            self.assertTrue(extended.wait(3))
            after, = self.db.execute("SELECT lease_until FROM proof_review_jobs").fetchone()
            self.assertGreater(after, before)
            return SUPPORTED

        with patch.object(self.client, "change_message_visibility", signal):
            self.assertEqual(self.receive(reader), "ack")
        self.assertEqual(self.job(), ("completed", 1))

    @patch("proof_reader.receiver.HEARTBEAT_SECONDS", 0.05)
    def test_failed_visibility_renewal_suppresses_late_reader_error(self):
        failed = Event()

        def outage(**kwargs):
            failed.set()
            raise ConnectionError("sensitive queue failure")

        def reader(_):
            self.assertTrue(failed.wait(3))
            raise TimeoutError("sensitive reader failure")

        with patch.object(self.client, "change_message_visibility", outage):
            self.assertEqual(self.receive(reader), "defer")
        self.assertTrue(failed.is_set())
        self.assertEqual(self.job(), ("running", 1))

    @patch("proof_reader.receiver.HEARTBEAT_SECONDS", 0.05)
    def test_lost_lease_prevents_visibility_renewal_and_finish(self):
        expired = Event()

        def reader(_):
            self.db.execute("UPDATE proof_review_jobs SET lease_until=clock_timestamp()-interval '1 second'")
            self.assertTrue(expired.wait(3))
            return SUPPORTED

        def connect():
            if self.db.execute("SELECT lease_until <= clock_timestamp() FROM proof_review_jobs").fetchone()[0]:
                expired.set()
            return self.connect()

        with patch.object(self.client, "change_message_visibility", side_effect=AssertionError):
            status = receiver.receive_once(self.client, QUEUE_URL, connect, reader, **SETTINGS)
        self.assertTrue(expired.is_set())
        self.assertEqual(status, "defer")
        self.assertEqual(self.job(), ("running", 1))

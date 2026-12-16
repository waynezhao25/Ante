import os
import unittest
from unittest.mock import patch
from urllib.parse import quote, urlencode
from uuid import UUID

import boto3
from botocore.exceptions import ClientError
from botocore.stub import Stubber

from proof_reader.__main__ import main
from proof_reader.publisher import publish_due, send_job
from proof_reader.sqs import SqsSender
from proof_reader.tests.test_database import DatabaseTestCase


QUEUE_URL = "https://sqs.us-east-2.amazonaws.com/123456789012/ante-preview-proof-review-v1"
JOB_ID = UUID("bcea1b70-6265-4d35-a81c-4c2a5a5ca3cd")
REQUEST = {
    "QueueUrl": QUEUE_URL,
    "MessageBody": '{"job_id": "bcea1b70-6265-4d35-a81c-4c2a5a5ca3cd"}',
}


def stubbed_sender(test):
    # Explicit test credentials prevent any lookup of a developer's AWS session.
    session = boto3.Session(aws_access_key_id="testing", aws_secret_access_key="testing")
    sender = SqsSender(QUEUE_URL, session=session)
    test.addCleanup(sender.client.close)
    stub = test.enterContext(Stubber(sender.client))
    test.addCleanup(stub.assert_no_pending_responses)
    return sender, stub


class SqsSenderTests(unittest.TestCase):
    def test_sends_only_the_encoded_job_and_reuses_the_client(self):
        sender, stub = stubbed_sender(self)
        for receipt in ("first", "second"):
            stub.add_response("send_message", {"MessageId": receipt}, REQUEST)
            self.assertEqual(send_job(JOB_ID, sender.send), receipt)

    def test_rejects_a_response_without_message_id(self):
        sender, stub = stubbed_sender(self)
        stub.add_response("send_message", {}, REQUEST)
        with self.assertRaises(RuntimeError):
            send_job(JOB_ID, sender.send)

    def test_preview_client_has_a_bounded_retry_budget(self):
        sender, _ = stubbed_sender(self)
        config = sender.client.meta.config
        self.assertEqual(config.region_name, "us-east-2")
        self.assertLess((config.connect_timeout + config.read_timeout)
                        * config.retries["total_max_attempts"], 30)


class SqsDatabaseTests(DatabaseTestCase):
    def test_receipt_confirms_the_reserved_job(self):
        sender, stub = stubbed_sender(self)
        stub.add_response("send_message", {"MessageId": "accepted"}, REQUEST)
        count = publish_due(self.connect, sender.send, enabled=True, synthetic_pact_ids=[1])
        self.assertEqual(count, 1)
        self.assertEqual(self.db.execute("""
            SELECT published_at IS NOT NULL, publish_attempts, attempt_count FROM proof_review_jobs
        """).fetchone(), (True, 1, 0))

    def test_denied_send_is_not_confirmed_and_can_recover(self):
        sender, stub = stubbed_sender(self)
        stub.add_client_error("send_message", service_error_code="AccessDenied",
                              http_status_code=403, expected_params=REQUEST)
        with self.assertLogs("proof_reader.publisher", level="ERROR"), self.assertRaises(ClientError):
            publish_due(self.connect, sender.send, enabled=True, synthetic_pact_ids=[1])
        self.assertEqual(self.db.execute("""
            SELECT published_at, publish_attempts, attempt_count FROM proof_review_jobs
        """).fetchone(), (None, 1, 0))
        self.assertEqual(publish_due(self.connect, sender.send, enabled=True, synthetic_pact_ids=[1]), 0)

        self.db.execute("UPDATE proof_review_jobs SET next_publish_at=clock_timestamp()")
        stub.add_response("send_message", {"MessageId": "retry-accepted"}, REQUEST)
        self.assertEqual(publish_due(self.connect, sender.send, enabled=True, synthetic_pact_ids=[1]), 1)
        self.assertEqual(self.db.execute("""
            SELECT published_at IS NOT NULL, publish_attempts, attempt_count FROM proof_review_jobs
        """).fetchone(), (True, 2, 0))

    def test_preview_command_publishes_only_the_configured_pact(self):
        # Use the real CLI connection factory with this test's isolated schema.
        schema, = self.db.execute("SELECT current_schema()").fetchone()
        query = urlencode({"options": f"-c search_path={schema}"}, quote_via=quote)
        settings = {
            "ANTE_PREVIEW_DATABASE_URL": os.environ["TEST_DATABASE_URL"] + "?" + query,
            "ANTE_PREVIEW_SQS_QUEUE_URL": QUEUE_URL,
        }
        for pacts, expected in [("2", 0), ("1,2", 1)]:
            sender, stub = stubbed_sender(self)
            if expected:
                stub.add_response("send_message", {"MessageId": "preview-receipt"}, REQUEST)
            settings["ANTE_PREVIEW_SYNTHETIC_PACT_IDS"] = pacts
            with (
                patch.dict(os.environ, settings),
                patch("sys.argv", ["proof_reader", "--once", "--preview-sqs"]),
                patch("proof_reader.sqs.boto3.Session") as session,
                self.assertLogs("proof_reader.publisher", level="INFO"),
            ):
                session.return_value.client.return_value = sender.client
                self.assertEqual(main(), 0)
            self.assertEqual(self.db.execute("""
                SELECT published_at IS NOT NULL, publish_attempts, attempt_count
                FROM proof_review_jobs
            """).fetchone(), (bool(expected), expected, 0))

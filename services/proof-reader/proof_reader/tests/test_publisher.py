import json
import unittest
from uuid import UUID

from proof_reader.publisher import send_job

JOB_ID = UUID("bcea1b70-6265-4d35-a81c-4c2a5a5ca3cd")

class FakeSender:
    def __init__(self):
        self.messages = []
        self.offline = False

    def send(self,body):
        if self.offline:
            raise ConnectionError("Simulated Outage")

        self.messages.append(body)
        return {
            "MessageId" : f"fake-{len(self.messages)}"
        }

class PublisherTests(unittest.TestCase):
    def test_send_job_job_id(self):
        queue = FakeSender()

        receipt = send_job(JOB_ID, queue.send)

        self.assertEqual(receipt, "fake-1")
        self.assertEqual(len(queue.messages), 1)

        self.assertEqual(
            json.loads(queue.messages[0]),
            {"job_id": str(JOB_ID)}
        )

    def test_outage_then_manual_retry(self):
        queue = FakeSender()
        queue.offline = True

        with self.assertRaises(ConnectionError):
            send_job(JOB_ID, queue.send)

        self.assertEqual(queue.messages, [])
        queue.offline = False

        self.assertEqual(
            send_job(JOB_ID, queue.send),
            "fake-1"
        )

    def test_missing_confirmation(self):
        with self.assertRaises(RuntimeError):
            send_job(JOB_ID, lambda body: {})

    def test_invalid_receipts_do_not_count_as_confirmation(self):
        for response in (None, {"MessageId": "  "}, {"MessageId": 123}):
            with self.subTest(response=response):
                with self.assertRaises(RuntimeError):
                    send_job(JOB_ID, lambda body: response)

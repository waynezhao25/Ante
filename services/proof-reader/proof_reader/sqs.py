"""Amazon SQS sender for the Ante Preview publisher."""

import boto3
from botocore.config import Config


class SqsSender:
    def __init__(self, queue_url: str, *, session: boto3.Session | None = None):
        self.queue_url = queue_url
        # Reuse one client across the batch. PostgreSQL schedules later retries.
        self.client = (session or boto3.Session()).client(
            "sqs",
            region_name="us-east-2",
            config=Config(
                connect_timeout=2,
                read_timeout=5,
                retries={"mode": "standard", "total_max_attempts": 2},
                ignore_configured_endpoint_urls=True,
            ),
        )

    def send(self, body: str) -> dict:
        # send_job already encoded the UUID and will check the returned MessageId.
        return self.client.send_message(QueueUrl=self.queue_url, MessageBody=body)

"""Consume one SQS delivery using a client with a read timeout exceeding 20s."""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from typing import Literal

from botocore.exceptions import BotoCoreError, ClientError

from .database import trial_enabled
from .worker import LEASE_SECONDS, Disposition, consume, renew


HEARTBEAT_SECONDS = LEASE_SECONDS // 3
VISIBILITY_SECONDS = LEASE_SECONDS + 30


class _DeliveryLost(Exception):
    """Do not finalize the attempt or touch its receipt after a lost heartbeat."""


def _read(client, receipt, connect, reader, work):
    stop = Event()

    def heartbeat():
        while not stop.wait(HEARTBEAT_SECONDS):
            if not renew(connect, work):
                raise _DeliveryLost
            client.change_message_visibility(**receipt, VisibilityTimeout=VISIBILITY_SECONDS)

    # Keep the bounded reader on the caller's thread. Join any in-flight renewal
    # before returning a result or letting the worker handle a reader failure.
    with ThreadPoolExecutor(max_workers=1) as pool:
        pulse = pool.submit(heartbeat)
        try:
            return reader(work)
        finally:
            stop.set()
            try:
                pulse.result()
            except (ConnectionError, TimeoutError, BotoCoreError, ClientError):
                # Transport errors must never be recorded as provider failures.
                raise _DeliveryLost from None


def receive_once(client, queue_url, connect, reader, **settings) -> Literal["idle"] | Disposition:
    """Poll only while the synthetic trial is enabled. The caller owns the client."""
    if not trial_enabled(settings.get("enabled", False), settings.get("synthetic_pact_ids", ())):
        return "idle"

    response = client.receive_message(
        QueueUrl=queue_url, MaxNumberOfMessages=1, WaitTimeSeconds=20,
        VisibilityTimeout=VISIBILITY_SECONDS,
    )
    messages = response.get("Messages", [])
    if not messages:
        return "idle"
    message, = messages
    if not message.get("ReceiptHandle"):
        return "reject"
    receipt = dict(QueueUrl=queue_url, ReceiptHandle=message["ReceiptHandle"])

    def read(work):
        return _read(client, receipt, connect, reader, work)

    try:
        status = consume(connect, message.get("Body"), read, **settings)
    except _DeliveryLost:
        # The receipt may now belong to a different delivery. Let it expire.
        return "defer"

    if status == "ack":
        # consume returns only after PostgreSQL commits. A failed delete can replay.
        client.delete_message(**receipt)
    elif status == "defer":
        # Cover a live claim and both 30s and 60s worker retry windows.
        client.change_message_visibility(**receipt, VisibilityTimeout=LEASE_SECONDS)
    return status

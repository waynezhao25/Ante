import json
import logging
from collections.abc import Callable, Mapping, Sequence
from contextlib import AbstractContextManager
from time import monotonic
from uuid import UUID


logger = logging.getLogger(__name__)
Sender = Callable[[str], Mapping[str, object] | None]


def encode_job(job_id: UUID) -> str:
    return json.dumps({"job_id": str(job_id)})


def send_job(job_id: UUID, send: Sender) -> str:
    response = send(encode_job(job_id))

    message_id = response.get("MessageId") if isinstance(response, Mapping) else None
    if not isinstance(message_id, str) or not message_id.strip():
        raise RuntimeError("Queue did not confirm delivery")

    return message_id


def publish_one(
    connect: Callable[[], AbstractContextManager],
    send: Sender,
    *,
    enabled: bool = False,
    synthetic_pact_ids: Sequence[int] = (),
) -> UUID | None:
    """Return one confirmed job ID, or None if idle. Delivery errors propagate."""
    # Keep the standalone sender usable without installing the database driver.
    from .database import is_published, mark_published, reserve_next, trial_enabled

    if not trial_enabled(enabled, synthetic_pact_ids):
        return None

    with connect() as conn:
        job_id = reserve_next(conn, enabled=enabled, synthetic_pact_ids=synthetic_pact_ids)
    if job_id is None:
        return None

    # The reservation is committed and the connection released before network I/O.
    send_job(job_id, send)

    with connect() as conn:
        # A late receipt may race with another publisher confirming the same job.
        if not mark_published(conn, job_id) and not is_published(conn, job_id):
            raise RuntimeError("Could not confirm publication for a missing job")
    return job_id


def publish_due(
    connect: Callable[[], AbstractContextManager],
    send: Sender,
    *,
    limit: int = 10,
    enabled: bool = False,
    synthetic_pact_ids: Sequence[int] = (),
) -> int:
    """Publish up to limit jobs and return the confirmed count. Stop on the first error."""
    if type(limit) is not int or limit < 1:
        raise ValueError("limit must be a positive integer")

    started = monotonic()
    confirmed = 0
    try:
        for _ in range(limit):
            job_id = publish_one(
                connect, send, enabled=enabled, synthetic_pact_ids=synthetic_pact_ids
            )
            if job_id is None:
                break
            confirmed += 1
    except Exception as error:
        # Report partial progress without logging the message or exception text.
        logger.error(
            "publish_due confirmed=%d elapsed_ms=%.1f error=%s",
            confirmed, (monotonic() - started) * 1000, type(error).__name__,
        )
        raise

    logger.info("publish_due confirmed=%d elapsed_ms=%.1f", confirmed, (monotonic() - started) * 1000)
    return confirmed

import os
from collections.abc import Sequence
from uuid import UUID

import psycopg
from psycopg.pq import TransactionStatus


_RETRY_SECONDS = (30, 60, 120, 240, 300)


def trial_enabled(enabled: bool, synthetic_pact_ids: Sequence[int]) -> bool:
    return enabled is True and bool(synthetic_pact_ids) and os.getenv("ANTE_PROOF_AI_ENABLED") != "1"


def reserve_next(
    conn: psycopg.Connection,
    *,
    enabled: bool = False,
    synthetic_pact_ids: Sequence[int] = (),
) -> UUID | None:
    """Commit one publish reservation and return its job ID, or None if none is due.

    The caller supplies an idle connection and a server-controlled trial list.
    Release the connection before contacting the queue.
    """
    if not trial_enabled(enabled, synthetic_pact_ids):
        return None
    if conn.info.transaction_status != TransactionStatus.IDLE:
        raise RuntimeError("reserve_next must own its transaction")

    while True:
        # Each obsolete job gets its own short transaction. Release its locks
        # before looking for the next candidate.
        with conn.transaction(), conn.cursor() as cur:
            cur.execute("""
                SELECT j.id, p.id, j.publish_attempts
                FROM proofs p JOIN proof_review_jobs j ON j.proof_id = p.id
                WHERE p.pact = ANY(%s::int[])
                  AND j.mode = 'shadow' AND j.pipeline_version = 'synthetic-v1'
                  AND j.state = 'ready' AND j.published_at IS NULL
                  AND j.attempt_count = 0 AND j.next_publish_at <= statement_timestamp()
                ORDER BY j.next_publish_at, j.id
                LIMIT 1
                FOR UPDATE OF p, j SKIP LOCKED
            """, (list(synthetic_pact_ids),))
            candidate = cur.fetchone()
            if candidate is None:
                return None

            job_id, proof_id, attempts = candidate
            # Read peer decisions in a fresh statement after locking the proof.
            cur.execute("""
                SELECT CASE
                    WHEN p.clarification IS NOT NULL THEN 'clarified'
                    WHEN EXISTS (SELECT 1 FROM reviews WHERE proof = p.id) THEN 'peer_decided'
                    WHEN p.review_deadline IS NULL OR
                         p.review_deadline <= extract(epoch FROM clock_timestamp()) * 1000
                        THEN 'expired'
                    WHEN p.scheduled_day IS NULL OR p.assessment IS DISTINCT FROM 'unavailable'
                      OR NOT EXISTS (
                          SELECT 1 FROM members WHERE pact = p.pact AND user_id = p.author
                      )
                      OR NOT EXISTS (
                          SELECT 1 FROM proof_media WHERE id = coalesce(p.image_key, p.video_key)
                      )
                        THEN 'ineligible'
                END
                FROM proofs p WHERE p.id = %s
            """, (proof_id,))
            stop_code, = cur.fetchone()
            if stop_code:
                cur.execute("""
                    UPDATE proof_review_jobs
                    SET state = 'skipped', stop_code = %s, finished_at = clock_timestamp()
                    WHERE id = %s
                """, (stop_code, job_id))
                continue

            # Reserve recovery time before sending, even if the process crashes.
            delay = _RETRY_SECONDS[min(attempts, len(_RETRY_SECONDS) - 1)]
            cur.execute("""
                UPDATE proof_review_jobs
                SET publish_attempts = publish_attempts + 1,
                    next_publish_at = clock_timestamp() + %s * interval '1 second'
                WHERE id = %s
            """, (delay, job_id))
            return job_id


def mark_published(conn: psycopg.Connection, job_id: UUID) -> bool:
    if conn.info.transaction_status != TransactionStatus.IDLE:
        raise RuntimeError("mark_published must own its transaction")

    with conn.transaction(), conn.cursor() as cur:
        cur.execute("""
            UPDATE proof_review_jobs
            SET published_at = clock_timestamp()
            WHERE id = %s
              AND published_at IS NULL
        """, (job_id,))

        return cur.rowcount == 1


def is_published(conn: psycopg.Connection, job_id: UUID) -> bool:
    """Distinguish an already confirmed job from a job removed during delivery."""
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("""
            SELECT 1 FROM proof_review_jobs WHERE id = %s AND published_at IS NOT NULL
        """, (job_id,))
        return cur.fetchone() is not None


def test_connection():
    conn_string = os.environ["TEST_DATABASE_URL"]

    with psycopg.connect(conn_string) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT current_database();")
            db_name = cur.fetchone()[0]
            print("Connected to", db_name)


if __name__ == "__main__":
    test_connection()

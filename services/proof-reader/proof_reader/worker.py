"""One shadow review per delivery. The transport owns acknowledgement and visibility."""

import json
from dataclasses import dataclass, field
from enum import Enum
from typing import Literal
from uuid import UUID, uuid4

from psycopg.rows import dict_row

from .database import trial_enabled


Disposition = Literal["ack", "defer", "reject"]
LEASE_SECONDS = 60
MAX_ATTEMPTS = 3
# A new reader requires a new pipeline version, including for synthetic trials.
PIPELINE_READERS = {"synthetic-v1": ("local", "simulated")}
MAX_SAMPLES = 32_768  # Zero-based evidence indices are PostgreSQL SMALLINTs.
REASONS = {
    "supported": "rule_visible",
    "unclear": "insufficient_detail",
    "unrelated": "different_activity",
}


@dataclass(frozen=True)
class Work:
    job_id: UUID = field(repr=False)
    token: UUID = field(repr=False)
    attempt: int
    media_id: UUID = field(repr=False)
    content_type: str
    rule: str = field(repr=False)
    object_key: str | None = field(default=None, repr=False)


class ReaderFailure(Enum):
    MEDIA_READ = "media_read"
    DECODE = "decode"


@dataclass(frozen=True)
class Result:
    sample_ms: tuple[int, ...]
    finding: str
    reason: str
    evidence: tuple[int, ...]


def decode_job(body: str) -> UUID:
    def only_job_id(pairs):
        if len(pairs) != 1 or pairs[0][0] != "job_id":
            raise ValueError("Invalid job envelope")
        return dict(pairs)

    if not isinstance(body, str) or len(body) > 256:
        raise ValueError("Invalid job envelope")
    message = json.loads(body, object_pairs_hook=only_job_id)
    if not isinstance(message, dict) or not isinstance(message["job_id"], str):
        raise ValueError("Invalid job envelope")
    job_id = UUID(message["job_id"])
    if str(job_id) != message["job_id"]:
        raise ValueError("Non-canonical job ID")
    return job_id


def _valid(result, content_type):
    if not isinstance(result, Result) or not isinstance(result.finding, str):
        return False
    if result.finding not in REASONS or REASONS[result.finding] != result.reason:
        return False
    times, indices = result.sample_ms, result.evidence
    return (
        isinstance(times, tuple) and isinstance(indices, tuple)
        and 0 < len(times) <= MAX_SAMPLES and len(indices) <= len(times)
        and all(type(t) is int and 0 <= t <= 2_147_483_647 for t in times)
        and all(a < b for a, b in zip(times, times[1:]))
        and (not content_type.startswith("image/") or times == (0,))
        and all(type(i) is int and 0 <= i < len(times) for i in indices)
        and len(indices) == len(set(indices))
        and (result.finding != "supported" or bool(indices))
    )


def _lock(cur, job_id):
    # Lock proof, job and any active attempt in order. Read decisions and the
    # database clock only after waiting for every row we may need to update.
    cur.execute("""
        SELECT p.id FROM proofs p JOIN proof_review_jobs j ON j.proof_id=p.id
        WHERE j.id=%s FOR UPDATE OF p
    """, (job_id,))
    proof = cur.fetchone()
    if not proof:
        return None
    cur.execute("SELECT state FROM proof_review_jobs WHERE id=%s FOR UPDATE", (job_id,))
    job = cur.fetchone()
    if not job:
        return None
    if job["state"] == "running":
        cur.execute("""
            SELECT 1 FROM proof_analysis_runs
            WHERE job_id=%s AND outcome='running' FOR UPDATE
        """, (job_id,))
        if not cur.fetchone():
            raise RuntimeError("Missing active analysis attempt")
    cur.execute("""
        SELECT j.state, j.mode, j.pipeline_version, j.attempt_count, j.lease_token,
               initial.provider AS first_provider, initial.model AS first_model,
               j.lease_until > clock_timestamp() AS live,
               j.next_attempt_at > clock_timestamp() AS early,
               p.pact, a.activity, p.media_content_type, m.id AS media_id, m.object_key,
               CASE
                 WHEN p.clarification IS NOT NULL THEN 'clarified'
                 WHEN EXISTS (SELECT 1 FROM reviews WHERE proof=p.id) THEN 'peer_decided'
                 WHEN p.review_deadline IS NULL OR
                      p.review_deadline <= extract(epoch FROM clock_timestamp())*1000 THEN 'expired'
                 WHEN p.scheduled_day IS NULL OR p.assessment IS DISTINCT FROM 'unavailable'
                      OR m.id IS NULL OR NOT EXISTS (
                          SELECT 1 FROM members WHERE pact=p.pact AND user_id=p.author
                      ) THEN 'ineligible'
               END AS stop
        FROM proof_review_jobs j JOIN proofs p ON p.id=j.proof_id
        JOIN pacts a ON a.id=p.pact
        LEFT JOIN proof_analysis_runs initial ON initial.job_id=j.id AND initial.attempt_no=1
        LEFT JOIN proof_media m ON m.id=coalesce(p.image_key,p.video_key)
        WHERE j.id=%s AND p.id=%s
    """, (job_id, proof["id"]))
    row = cur.fetchone()
    if row is None:
        raise RuntimeError("Job changed proof while locking")
    return row


def _enrolled(row, ids):
    return row["pact"] in ids and row["mode"] == "shadow" and row["pipeline_version"] in PIPELINE_READERS


def _end(cur, job_id, state, stop=None):
    cur.execute("""
        UPDATE proof_review_jobs SET state=%s, stop_code=%s, finished_at=clock_timestamp(),
            lease_token=NULL, lease_until=NULL WHERE id=%s
    """, (state, stop, job_id))
    return "ack"


def _close_run(cur, job_id, attempt, outcome, error=None, result=None):
    cur.execute("""
        UPDATE proof_analysis_runs SET outcome=%s, error_code=%s, finished_at=clock_timestamp(),
            sample_ms=%s, finding=%s, reason_code=%s, evidence_indices=%s
        WHERE job_id=%s AND attempt_no=%s AND outcome='running'
    """, (outcome, error, list(result.sample_ms) if result else [],
          result.finding if result else None, result.reason if result else None,
          list(result.evidence) if result else [], job_id, attempt))
    if cur.rowcount != 1:
        raise RuntimeError("Missing active analysis attempt")


def claim(connect, job_id, *, enabled=False, synthetic_pact_ids=(), provider, model) -> Work | Disposition:
    if not trial_enabled(enabled, synthetic_pact_ids):
        return "defer"
    with connect() as conn, conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        row = _lock(cur, job_id)
        if row is None or row["state"] in ("completed", "skipped", "failed"):
            return "ack"
        if not _enrolled(row, synthetic_pact_ids) or row["live"]:
            return "defer"
        count = row["attempt_count"]
        # A mismatched worker must leave the attempt available to the right
        # reader, even when reclaiming after a crash. Terminal cleanup can proceed.
        if not row["stop"] and count < MAX_ATTEMPTS:
            reader = PIPELINE_READERS[row["pipeline_version"]]
            if (provider, model) != reader or (count and (row["first_provider"], row["first_model"]) != reader):
                return "defer"
        if row["state"] == "running":
            _close_run(cur, job_id, count, "error", "lease_expired")
        if row["stop"]:
            return _end(cur, job_id, "skipped", row["stop"])
        if count >= MAX_ATTEMPTS:
            return _end(cur, job_id, "failed", "attempt_limit")
        if row["state"] == "ready" and row["early"]:
            return "defer"

        token = uuid4()
        cur.execute("""
            UPDATE proof_review_jobs SET state='running', attempt_count=attempt_count+1,
                lease_token=%s, lease_until=clock_timestamp()+%s*interval '1 second' WHERE id=%s
        """, (token, LEASE_SECONDS, job_id))
        cur.execute("""
            INSERT INTO proof_analysis_runs (job_id, attempt_no, provider, model)
            VALUES (%s, %s, %s, %s)
        """, (job_id, count + 1, provider, model))
        return Work(job_id, token, count + 1, row["media_id"], row["media_content_type"],
                    row["activity"], row["object_key"])


def renew(connect, work: Work) -> bool:
    with connect() as conn, conn.transaction():
        # UPDATE can evaluate its time predicate before waiting for a row lock.
        conn.execute("SELECT id FROM proof_review_jobs WHERE id=%s FOR UPDATE", (work.job_id,))
        return conn.execute("""
            UPDATE proof_review_jobs SET lease_until=clock_timestamp()+%s*interval '1 second'
            WHERE id=%s AND state='running' AND attempt_count=%s AND lease_token=%s
              AND lease_until>clock_timestamp()
        """, (LEASE_SECONDS, work.job_id, work.attempt, work.token)).rowcount == 1


def finish(connect, work: Work, result, *, enabled=False, synthetic_pact_ids=(),
           error=None, **_metadata) -> Disposition:
    valid_result = error is None and _valid(result, work.content_type)
    with connect() as conn, conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        row = _lock(cur, work.job_id)
        if not row or not row["live"] or row["lease_token"] != work.token or row["attempt_count"] != work.attempt:
            return "defer"
        stop = row["stop"]
        if not trial_enabled(enabled, synthetic_pact_ids) or not _enrolled(row, synthetic_pact_ids):
            stop = "withdrawn"
        elif (row["media_id"] != work.media_id or row["object_key"] != work.object_key
              or row["media_content_type"] != work.content_type or row["activity"] != work.rule):
            stop = "ineligible"
        if stop:
            _close_run(cur, work.job_id, work.attempt, "discarded")
            return _end(cur, work.job_id, "skipped", stop)
        if valid_result:
            _close_run(cur, work.job_id, work.attempt, "succeeded", result=result)
            return _end(cur, work.job_id, "completed")
        _close_run(cur, work.job_id, work.attempt, "error", error or "invalid_response")
        if work.attempt >= MAX_ATTEMPTS:
            return _end(cur, work.job_id, "failed", "attempt_limit")
        cur.execute("""
            UPDATE proof_review_jobs SET state='ready', lease_token=NULL, lease_until=NULL,
                next_attempt_at=clock_timestamp()+%s*interval '1 second' WHERE id=%s
        """, (30 * work.attempt, work.job_id))
        return "defer"


def consume(connect, body, reader, **settings) -> Disposition:
    """Only 'ack' permits deletion. Database exceptions propagate to the transport."""
    try:
        job_id = decode_job(body)
    except ValueError:
        return "reject"
    work = claim(connect, job_id, **settings)
    if not isinstance(work, Work):
        return work
    try:
        result = reader(work)
    except TimeoutError:
        return finish(connect, work, None, error="timeout", **settings)
    except ConnectionError:
        return finish(connect, work, None, error="provider_error", **settings)
    if isinstance(result, ReaderFailure):
        return finish(connect, work, None, error=result.value, **settings)
    return finish(connect, work, result, **settings)

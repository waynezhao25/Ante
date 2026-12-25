"""Read-only check for synthetic jobs the Preview publisher has not confirmed."""

import argparse
import sys
from collections.abc import Sequence

from .local_trial import TrialConfigError
from .preview import preview_target


def read_backlog(conn, synthetic_pact_ids: Sequence[int]) -> tuple[int, float | None]:
    """Return the due job count and the oldest seconds past due, or None if idle.

    Eligibility matches reserve_next, which skips obsolete jobs instead of sending them.
    The caller supplies an idle connection.
    """
    conn.read_only = True
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("SET LOCAL statement_timeout = '5s'")
        cur.execute("""
            SELECT count(*),
                   extract(epoch FROM statement_timestamp() - min(j.next_publish_at))::float8
            FROM proofs p JOIN proof_review_jobs j ON j.proof_id = p.id
            WHERE p.pact = ANY(%s::int[])
              AND j.mode = 'shadow' AND j.pipeline_version = 'synthetic-v1'
              AND j.state = 'ready' AND j.published_at IS NULL
              AND j.attempt_count = 0 AND j.next_publish_at <= statement_timestamp()
              AND p.clarification IS NULL
              AND p.review_deadline > extract(epoch FROM statement_timestamp()) * 1000
              AND p.scheduled_day IS NOT NULL AND p.assessment = 'unavailable'
              AND NOT EXISTS (SELECT 1 FROM reviews WHERE proof = p.id)
              AND EXISTS (SELECT 1 FROM members WHERE pact = p.pact AND user_id = p.author)
              AND EXISTS (SELECT 1 FROM proof_media WHERE id = coalesce(p.image_key, p.video_key))
        """, (list(synthetic_pact_ids),))
        return cur.fetchone()


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="python -m proof_reader.backlog",
        description="Report due, unconfirmed synthetic jobs in persistent Preview PostgreSQL. Read-only.",
        allow_abbrev=False,
    )
    parser.parse_args()
    try:
        url, pact_ids = preview_target()
        import psycopg

        with psycopg.connect(url, connect_timeout=5) as conn:
            count, oldest = read_backlog(conn, pact_ids)
    except TrialConfigError as error:
        parser.error(str(error))
    except Exception as error:
        # Driver errors may contain connection details. Only show the category.
        print(f"preview-backlog failed ({type(error).__name__}).", file=sys.stderr)
        return 1

    age = "none" if oldest is None else f"{oldest:.1f}"
    print(f"preview-backlog due_unconfirmed={count} oldest_overdue_seconds={age}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

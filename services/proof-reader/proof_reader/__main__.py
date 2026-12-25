import argparse
import logging
import os
import re
import sys
from contextlib import closing

from .local_trial import FakeSender, TrialConfigError, synthetic_database
from .preview import preview_target
from .publisher import publish_due


def publish_preview() -> int:
    # Never send an ID from the disposable local schema to a persistent queue.
    url, pact_ids = preview_target()

    queue_url = os.getenv("ANTE_PREVIEW_SQS_QUEUE_URL", "").strip()
    if not re.fullmatch(
        r"https://sqs\.us-east-2\.amazonaws\.com/[0-9]{12}/ante-preview-proof-review-v1", queue_url
    ):
        raise TrialConfigError("Set ANTE_PREVIEW_SQS_QUEUE_URL to the Ohio Preview queue URL.")

    import psycopg
    from .sqs import SqsSender

    def connect():
        return psycopg.connect(url, connect_timeout=5)

    queue = SqsSender(queue_url)
    with closing(queue.client):
        return publish_due(connect, queue.send, enabled=True, synthetic_pact_ids=pact_ids, limit=10)


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="python -m proof_reader",
        description="Run one publisher batch. The default uses disposable local data and a fake queue.",
        allow_abbrev=False,
    )
    parser.add_argument("--once", action="store_true", help="Run one batch of up to 10 jobs and exit.")
    simulation = parser.add_mutually_exclusive_group()
    simulation.add_argument("--simulate-worker", action="store_true",
                            help="Replay a local delivery twice with a simulated reader.")
    simulation.add_argument("--simulate-media", action="store_true",
                            help="Run generated photo and video captures through FFmpeg and a local reviewer.")
    parser.add_argument(
        "--preview-sqs", action="store_true",
        help="Send enrolled synthetic jobs from persistent Preview PostgreSQL to the real Preview queue.",
    )
    args = parser.parse_args()
    if args.simulate_media and (args.preview_sqs or not args.once):
        parser.error("--simulate-media requires --once and cannot use --preview-sqs.")
    if args.simulate_worker and (args.preview_sqs or not args.once):
        parser.error("--simulate-worker requires --once and cannot use --preview-sqs.")
    if args.preview_sqs and not args.once:
        parser.error("--preview-sqs requires --once.")
    if not args.once:
        parser.print_help()
        return 0
    if os.getenv("ANTE_PROOF_AI_ENABLED") == "1":
        parser.error("Disable ANTE_PROOF_AI_ENABLED before running the trial.")

    mode = "preview-sqs" if args.preview_sqs else "local-simulation"
    logging.basicConfig(stream=sys.stdout, format=f"{mode} %(message)s")
    logging.getLogger("proof_reader.publisher").setLevel(logging.INFO)
    try:
        if args.preview_sqs:
            publish_preview()
        elif args.simulate_media:
            from .rehearsal import simulate_media
            simulate_media()
        else:
            with synthetic_database() as connect:
                queue = FakeSender()
                publish_due(connect, queue.send, enabled=True, synthetic_pact_ids=[1], limit=10)
                if args.simulate_worker:
                    from .local_trial import simulate_worker
                    simulate_worker(connect, queue.messages)
    except TrialConfigError as error:
        parser.error(str(error))
    except Exception as error:
        # Driver errors may contain connection details. Only show the category.
        print(f"{mode} failed ({type(error).__name__}).", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

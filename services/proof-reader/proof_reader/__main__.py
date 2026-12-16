import argparse
import logging
import os
import sys

from .local_trial import FakeSender, TrialConfigError, synthetic_database
from .publisher import publish_due


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="python -m proof_reader",
        description="Run the publisher locally with synthetic data and an in-memory queue.",
        allow_abbrev=False,
    )
    parser.add_argument(
        "--once", action="store_true",
        help="Run one batch in a disposable ante_test schema, then exit.",
    )
    args = parser.parse_args()
    if not args.once:
        parser.print_help()
        return 0
    if os.getenv("ANTE_PROOF_AI_ENABLED") == "1":
        parser.error("Disable ANTE_PROOF_AI_ENABLED before running the local trial.")

    logging.basicConfig(stream=sys.stdout, format="local-simulation %(message)s")
    logging.getLogger("proof_reader.publisher").setLevel(logging.INFO)
    try:
        with synthetic_database() as connect:
            queue = FakeSender()
            publish_due(connect, queue.send, enabled=True, synthetic_pact_ids=[1], limit=10)
    except TrialConfigError as error:
        parser.error(str(error))
    except Exception as error:
        # Driver errors may contain connection details. Only show the category.
        print(f"Local trial failed ({type(error).__name__}).", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

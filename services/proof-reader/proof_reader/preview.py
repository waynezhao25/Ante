"""Explicit settings for commands that use the persistent Preview database."""

import os
import re
from urllib.parse import urlsplit

from .local_trial import TrialConfigError


def preview_target() -> tuple[str, list[int]]:
    """Return the Preview database URL and enrolled synthetic pact IDs."""
    url = os.getenv("ANTE_PREVIEW_DATABASE_URL", "").strip()
    try:
        target = urlsplit(url)
        valid = target.scheme in {"postgres", "postgresql"} and target.hostname and target.path.strip("/")
    except ValueError:
        valid = False
    if not valid:
        raise TrialConfigError("Set ANTE_PREVIEW_DATABASE_URL to the persistent Preview database.")

    ids = [value.strip() for value in os.getenv("ANTE_PREVIEW_SYNTHETIC_PACT_IDS", "").split(",")]
    if not all(re.fullmatch(r"[1-9][0-9]{0,9}", value) and int(value) <= 2_147_483_647 for value in ids):
        raise TrialConfigError("Set ANTE_PREVIEW_SYNTHETIC_PACT_IDS to positive, comma-separated IDs.")
    return url, [int(value) for value in ids]

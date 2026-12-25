"""Prepare only the rule and ordered images for a private shadow review."""

from collections.abc import Callable
from dataclasses import dataclass, field

from .frames import DecodeError, extract_frames
from .media import IneligibleMedia, MediaReadError, check_eligibility, load_media
from .worker import ReaderFailure, Result, Work


@dataclass(frozen=True)
class Evidence:
    rule: str = field(repr=False)
    images: tuple[bytes, ...] = field(repr=False)


def make_reader(connect, *, review: Callable[[Evidence], object], enabled=False,
                synthetic_pact_ids=(), s3=None, bucket=None):
    """Keep access checks and sample positions outside the injected reviewer."""
    trial = dict(enabled=enabled, synthetic_pact_ids=synthetic_pact_ids)

    def read(work: Work) -> Result | ReaderFailure | None:
        try:
            capture = load_media(connect, work, s3=s3, bucket=bucket, **trial)
            frames = extract_frames(capture, work.content_type)
            # A peer may have decided, or the lease expired, during decoding.
            check_eligibility(connect, work, **trial)
        except (MediaReadError, IneligibleMedia):
            # finish() rechecks ownership and decides whether to discard or retry.
            return ReaderFailure.MEDIA_READ
        except DecodeError:
            return ReaderFailure.DECODE

        answer = review(Evidence(work.rule, tuple(frame.jpeg for frame in frames)))
        if type(answer) is not dict or answer.keys() != {"finding", "reason", "evidence_indices"}:
            return None
        indices = answer["evidence_indices"]
        if (type(indices) is not list or len(indices) > len(frames)
                or type(answer["finding"]) is not str or type(answer["reason"]) is not str):
            return None
        # The worker validates the finding, reason and cited indices before commit.
        return Result(tuple(frame.sample_ms for frame in frames),
                      answer["finding"], answer["reason"], tuple(indices))

    return read

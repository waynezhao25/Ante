"""Read a worker's authorized, private proof capture."""

from contextlib import closing
from uuid import UUID

from botocore.exceptions import BotoCoreError, ClientError
from psycopg.rows import dict_row

from .database import trial_enabled
from .worker import Work, _enrolled, _lock


PHOTO_LIMIT = 5 * 1024 * 1024
VIDEO_LIMIT = 12 * 1024 * 1024
LIMITS = {
    "image/jpeg": PHOTO_LIMIT, "image/png": PHOTO_LIMIT, "image/webp": PHOTO_LIMIT,
    "video/mp4": VIDEO_LIMIT, "video/webm": VIDEO_LIMIT,
}


class MediaReadError(Exception):
    """The capture is malformed or storage was unavailable."""


class IneligibleMedia(Exception):
    """The worker no longer has permission to use this capture."""


def _ebml_number(data, offset, *, tag=False):
    if offset >= len(data) or not data[offset]:
        raise MediaReadError
    width = 9 - data[offset].bit_length()
    end = offset + width
    if (tag and width > 4) or end > len(data):
        raise MediaReadError
    value = int.from_bytes(data[offset:end], "big")
    # EBML sizes strip the width marker. Element IDs retain it.
    return (value if tag else value ^ (1 << (7 * width))), end


def _is_webm(data):
    if not data.startswith(b"\x1a\x45\xdf\xa3"):
        return False
    size, offset = _ebml_number(data, 4)
    end = offset + size
    if end > len(data):
        return False
    while offset < end:
        tag, offset = _ebml_number(data, offset, tag=True)
        size, offset = _ebml_number(data, offset)
        if offset + size > end:
            return False
        if tag == 0x4282:  # EBML DocType distinguishes WebM from Matroska.
            return size == 4 and data[offset:offset + size] == b"webm"
        offset += size
    return False


def validate_media(data: bytes, content_type: str) -> None:
    """Match the capture signatures in app/lib/proof-media.ts before decoding."""
    if not isinstance(data, bytes) or not 0 < len(data) <= LIMITS.get(content_type, 0):
        raise MediaReadError
    if content_type == "image/jpeg":
        valid = data.startswith(b"\xff\xd8\xff")
    elif content_type == "image/png":
        valid = data.startswith(b"\x89PNG\r\n\x1a\n")
    elif content_type == "image/webp":
        valid = data.startswith(b"RIFF") and data[8:16] in (b"WEBPVP8 ", b"WEBPVP8L", b"WEBPVP8X")
    elif content_type == "video/mp4":
        valid = (16 <= int.from_bytes(data[:4], "big") <= len(data) and data[4:8] == b"ftyp"
                 and (data[8:12] in (b"isom", b"mp41", b"mp42", b"avc1", b"M4V ", b"dash")
                      or b"iso2" <= data[8:12] <= b"iso9"))
    else:
        valid = _is_webm(data)
    if not valid:
        raise MediaReadError


def _authorized_source(connect, work, enabled, ids, *, read_inline=False):
    if not trial_enabled(enabled, ids):
        raise IneligibleMedia
    with connect() as conn, conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        row = _lock(cur, work.job_id)
        if (not row or not _enrolled(row, ids) or row["stop"] or row["state"] != "running"
                or not row["live"] or row["lease_token"] != work.token or row["attempt_count"] != work.attempt
                or row["media_id"] != work.media_id or row["object_key"] != work.object_key
                or row["media_content_type"] != work.content_type or row["activity"] != work.rule):
            raise IneligibleMedia
        if read_inline and work.object_key is None:
            cur.execute("""
                SELECT bytes FROM proof_media WHERE id=%s AND object_key IS NULL
                  AND octet_length(bytes) BETWEEN 1 AND %s
            """, (work.media_id, LIMITS[work.content_type]))
            source = cur.fetchone()
            if not source:
                raise MediaReadError
            return source["bytes"]


def check_eligibility(connect, work: Work, *, enabled=False, synthetic_pact_ids=()) -> None:
    """Recheck current access without downloading or decoding any media."""
    _authorized_source(connect, work, enabled, synthetic_pact_ids)


def _download(s3, bucket, key, content_type):
    if not s3 or not bucket:
        raise MediaReadError
    try:
        # reserveProofUpload stores one random UUID under proofs/, never a signed URL.
        if key != f"proofs/{UUID(key.removeprefix('proofs/'))}":
            raise MediaReadError
        response = s3.get_object(Bucket=bucket, Key=key)
        with closing(response["Body"]) as body:
            size = response.get("ContentLength")
            if (type(size) is not int or not 0 < size <= LIMITS[content_type]
                    or response.get("ContentType") != content_type):
                raise MediaReadError
            data = bytearray()
            while len(data) < size:
                chunk = body.read(min(65_536, size - len(data)))
                if not chunk or len(chunk) > size - len(data):
                    raise MediaReadError
                data.extend(chunk)
            if body.read(1):
                raise MediaReadError
            return bytes(data)
    except (BotoCoreError, ClientError, OSError, ValueError, KeyError, TypeError, AttributeError):
        # Client and stream errors may contain sensitive storage details.
        raise MediaReadError from None


def load_media(connect, work: Work, *, enabled=False, synthetic_pact_ids=(), s3=None, bucket=None) -> bytes:
    """Release PostgreSQL connections before any remote storage operation."""
    data = _authorized_source(connect, work, enabled, synthetic_pact_ids, read_inline=True)
    if work.object_key is not None:
        data = _download(s3, bucket, work.object_key, work.content_type)
        check_eligibility(connect, work, enabled=enabled, synthetic_pact_ids=synthetic_pact_ids)
    validate_media(data, work.content_type)
    return data

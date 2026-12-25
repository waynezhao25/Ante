"""Synthetic captures use local PostgreSQL and an injected S3 stand-in."""

import io
import unittest
from dataclasses import replace
from unittest.mock import Mock
from uuid import uuid4

from proof_reader.media import IneligibleMedia, MediaReadError, check_eligibility, load_media, validate_media
from proof_reader.tests.test_database import DatabaseTestCase, JOB_ID
from proof_reader.worker import claim


TRIAL = dict(enabled=True, synthetic_pact_ids=[1])
KEY = "proofs/4ee886bf-61c7-454b-ac5b-22b814606df0"
JPEG = bytes.fromhex("ffd8ff")
WEBM = bytes.fromhex("1a45dfa3874282847765626d")
MP4 = bytes.fromhex("000000146674797069736f6d000000006d703431")


class SignatureTests(unittest.TestCase):
    def test_stored_signatures_and_exact_size_boundaries(self):
        for content_type, header, size in [
            ("image/jpeg", JPEG, 5_242_880),
            ("image/png", bytes.fromhex("89504e470d0a1a0a"), 5_242_880),
            ("image/webp", b"RIFF1234WEBPVP8X", 5_242_880),
            ("video/mp4", MP4, 12_582_912),
            ("video/webm", WEBM, 12_582_912),
        ]:
            with self.subTest(content_type=content_type):
                data = header.ljust(size, b"\0")
                validate_media(data, content_type)
                with self.assertRaises(MediaReadError):
                    validate_media(data + b"X", content_type)

    def test_declared_type_and_signature_must_agree(self):
        for content_type, data in [
            ("image/jpeg", b""), ("image/jpeg", WEBM), ("image/png", JPEG),
            ("image/webp", b"RIFF0000WEBPfake"), ("image/gif", b"GIF89a"),
            ("video/mp4", MP4.replace(b"isom", b"avif")), ("video/mp4", MP4[:16]),
            ("video/webm", bytes.fromhex("1a45dfa38b4282886d6174726f736b61")),
            ("video/webm", WEBM[:-1]), ("video/webm", WEBM[:4] + b"\0webm"),
            ("video/webm", WEBM[:4] + b"\x80" + WEBM[5:]),
        ]:
            with self.subTest(content_type=content_type, data=data), self.assertRaises(MediaReadError):
                validate_media(data, content_type)


class ShortReads(io.BytesIO):
    def read(self, n):
        if not 0 < n <= 65536:
            raise AssertionError("Stream read must be bounded")
        return super().read(min(2, n))


class LoadMediaTests(DatabaseTestCase):
    def setUp(self):
        super().setUp()
        self.s3 = Mock(spec=["get_object"])

    def take(self, key=KEY, data=None):
        self.db.execute("UPDATE proof_media SET object_key=%s, bytes=%s", (key, data))
        return claim(self.connect, JOB_ID, provider="local", model="simulated", **TRIAL)

    def load(self, work, **options):
        return load_media(self.connect, work, s3=self.s3, bucket="synthetic", **{**TRIAL, **options})

    def test_reads_inline_capture_without_storage_client(self):
        work = self.take(None, JPEG)
        self.assertEqual(self.load(work), JPEG)
        self.db.execute("UPDATE proof_media SET bytes=%s", (WEBM,))
        with self.assertRaises(MediaReadError):
            self.load(work)
        self.s3.get_object.assert_not_called()

    def test_reads_only_the_claimed_private_key_after_releasing_database_locks(self):
        work = self.take()
        body = ShortReads(JPEG)
        def get_object(**kwargs):
            self.db.execute("SELECT id FROM proofs FOR UPDATE NOWAIT")
            self.db.execute("SELECT id FROM proof_review_jobs FOR UPDATE NOWAIT")
            self.db.execute("SELECT job_id FROM proof_analysis_runs FOR UPDATE NOWAIT")
            return {"Body": body, "ContentType": "image/jpeg", "ContentLength": len(JPEG)}
        self.s3.get_object.side_effect = get_object
        self.assertEqual(self.load(work), JPEG)
        self.assertTrue(body.closed)
        self.s3.get_object.assert_called_once_with(Bucket="synthetic", Key=KEY)

    def test_expired_or_wrong_owner_cannot_fetch(self):
        work = self.take()
        for change in [dict(token=uuid4()), dict(attempt=2), dict(media_id=uuid4()),
                       dict(rule="another activity"), dict(content_type="image/png"), dict(job_id=uuid4())]:
            with self.subTest(change=change), self.assertRaises(IneligibleMedia):
                self.load(replace(work, **change))
        self.db.execute("UPDATE proof_review_jobs SET lease_until=clock_timestamp()")
        with self.assertRaises(IneligibleMedia):
            self.load(work)
        self.s3.get_object.assert_not_called()

    def test_withdrawn_trial_and_peer_decision_stop_storage_access(self):
        work = self.take()
        check_eligibility(self.connect, work, **TRIAL)
        for settings in [dict(enabled=False), dict(synthetic_pact_ids=[2])]:
            with self.assertRaises(IneligibleMedia):
                self.load(work, **settings)
        self.db.execute("INSERT INTO reviews VALUES (101,20,'approved','',1)")
        with self.assertRaises(IneligibleMedia):
            self.load(work)
        with self.assertRaises(IneligibleMedia):
            check_eligibility(self.connect, work, **TRIAL)
        self.s3.get_object.assert_not_called()

    def test_elapsed_deadline_blocks_access(self):
        work = self.take()
        self.db.execute("UPDATE proofs SET review_deadline=0")
        with self.assertRaises(IneligibleMedia):
            self.load(work)
        self.s3.get_object.assert_not_called()

    def test_peer_decision_during_download_discards_the_bytes(self):
        work = self.take()
        body = ShortReads(JPEG)

        def get_object(**kwargs):
            self.db.execute("INSERT INTO reviews VALUES (101,20,'approved','',1)")
            return {"Body": body, "ContentType": "image/jpeg", "ContentLength": len(JPEG)}

        self.s3.get_object.side_effect = get_object
        with self.assertRaises(IneligibleMedia):
            self.load(work)
        self.assertTrue(body.closed)

    def test_hosted_reads_require_explicit_storage_configuration(self):
        work = self.take()
        for storage in [dict(s3=self.s3), dict(bucket="synthetic")]:
            with self.assertRaises(MediaReadError):
                load_media(self.connect, work, **TRIAL, **storage)
        self.s3.get_object.assert_not_called()

    def test_same_media_id_with_a_different_object_key_is_no_longer_authorized(self):
        work = self.take()
        self.db.execute("UPDATE proof_media SET object_key='proofs/' || gen_random_uuid()")
        with self.assertRaises(IneligibleMedia):
            self.load(work)
        self.s3.get_object.assert_not_called()

    def test_only_application_object_keys_are_allowed(self):
        work = self.take("proofs/../different")
        with self.assertRaises(MediaReadError):
            self.load(work)
        self.s3.get_object.assert_not_called()

    def test_rejects_invalid_metadata_or_stream_and_always_closes_body(self):
        work = self.take()
        for length, content_type, data in [
            (0, "image/jpeg", JPEG), (5_242_881, "image/jpeg", JPEG),
            (3, "video/webm", JPEG), (4, "image/jpeg", JPEG),
            (3, "image/jpeg", JPEG+b"x"), (3, "image/jpeg", b"bad"),
        ]:
            with self.subTest(length=length, content_type=content_type, data=data):
                body = ShortReads(data)
                self.s3.get_object.return_value = {"Body": body, "ContentLength": length, "ContentType": content_type}
                with self.assertRaises(MediaReadError):
                    self.load(work)
                self.assertTrue(body.closed)

    def test_storage_outage_hides_sensitive_details_and_closes_body(self):
        work = self.take()
        body = Mock(spec=io.BytesIO)
        body.read.side_effect = OSError("sensitive object name")
        self.s3.get_object.return_value = {"Body": body, "ContentLength": 3, "ContentType": "image/jpeg"}
        with self.assertRaises(MediaReadError) as error:
            self.load(work)
        body.close.assert_called_once()
        self.assertNotIn("sensitive", str(error.exception))
        self.s3.get_object.side_effect = TimeoutError("private bucket name")
        with self.assertRaises(MediaReadError) as error:
            self.load(work)
        self.assertNotIn("private bucket", str(error.exception))

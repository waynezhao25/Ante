"""End-to-end shadow reader checks with generated media and no external model."""

from dataclasses import fields
from unittest.mock import patch

from proof_reader.publisher import encode_job
from proof_reader.synthetic_media import make_media
from proof_reader.tests.test_database import DatabaseTestCase, JOB_ID
from proof_reader.worker import consume


TRIAL = dict(enabled=True, synthetic_pact_ids=[1])
SETTINGS = dict(**TRIAL, provider="local", model="simulated")
ANSWER = {"finding": "supported", "reason": "rule_visible", "evidence_indices": [0]}


class ReaderTests(DatabaseTestCase):
    def attach(self, mime="image/jpeg", data=None):
        self.db.execute("UPDATE proof_media SET bytes=%s, object_key=NULL",
                        (make_media(mime) if data is None else data,))
        if mime.startswith("video/"):
            self.db.execute("UPDATE proofs SET video_key=image_key, image_key=NULL, media_content_type=%s", (mime,))

    def process(self, review):
        from proof_reader.reader import make_reader
        reader = make_reader(self.connect, review=review, **TRIAL)
        return consume(self.connect, encode_job(JOB_ID), reader, **SETTINGS)

    def outcome(self):
        return self.db.execute("""
            SELECT j.state, r.outcome, r.error_code, r.finding, r.sample_ms, r.evidence_indices
            FROM proof_analysis_runs r JOIN proof_review_jobs j ON j.id=r.job_id
            ORDER BY r.attempt_no DESC LIMIT 1
        """).fetchone()

    def test_clip_supplies_only_the_rule_and_ordered_jpegs_and_keeps_worker_timestamps(self):
        self.attach("video/mp4")
        before = self.db.execute("SELECT * FROM proofs").fetchall()

        def review(evidence):
            self.assertEqual([f.name for f in fields(evidence)], ["rule", "images"])
            self.assertEqual(evidence.rule, "Solve one coding problem")
            self.assertNotIn(evidence.rule, repr(evidence))
            self.assertEqual(len(evidence.images), 6)
            self.assertTrue(all(image.startswith(b"\xff\xd8") for image in evidence.images))
            self.db.execute("SELECT 1 FROM proof_review_jobs FOR UPDATE NOWAIT")
            return {**ANSWER, "evidence_indices": [0, 5]}

        self.assertEqual(self.process(review), "ack")
        self.assertEqual(self.process(self.fail), "ack")
        self.assertEqual(self.outcome(), ("completed", "succeeded", None, "supported",
                                          [0, 400, 800, 1200, 1600, 2000], [0, 5]))
        self.assertEqual(self.db.execute("SELECT * FROM proofs").fetchall(), before)
        self.assertEqual(self.db.execute("SELECT count(*) FROM reviews").fetchone(), (0,))

    def test_reader_does_not_trust_timestamps_extra_fields_or_bad_citations(self):
        self.attach()
        for response in [{**ANSWER, "sample_ms": [123]}, {**ANSWER, "evidence_indices": [True]},
                         {**ANSWER, "evidence_indices": [1]}]:
            status = self.process(lambda _: response)
            self.assertEqual(self.outcome()[1:], ("error", "invalid_response", None, [], []))
            self.db.execute("UPDATE proof_review_jobs SET next_attempt_at=clock_timestamp()")
        self.assertEqual(status, "ack")
        self.assertEqual(self.outcome()[0], "failed")

    def test_private_read_and_decode_failures_retry_without_storing_payloads(self):
        self.assertEqual(self.process(self.fail), "defer")
        self.assertEqual(self.outcome(), ("ready", "error", "media_read", None, [], []))
        self.db.execute("UPDATE proof_review_jobs SET next_attempt_at=clock_timestamp()")
        self.attach(data=b"\xff\xd8\xffbroken")
        self.assertEqual(self.process(self.fail), "defer")
        self.assertEqual(self.outcome(), ("ready", "error", "decode", None, [], []))
        self.db.execute("UPDATE proof_review_jobs SET next_attempt_at=clock_timestamp()")
        self.attach()
        self.assertEqual(self.process(lambda _: ANSWER), "ack")
        self.assertEqual(self.outcome(), ("completed", "succeeded", None, "supported", [0], [0]))

    def test_peer_during_extraction_stops_review_before_sharing_evidence(self):
        from proof_reader.frames import extract_frames
        self.attach()

        def finish_extraction(data, mime):
            frames = extract_frames(data, mime)
            self.db.execute("INSERT INTO reviews VALUES (101,20,'approved','',1)")
            return frames

        with patch("proof_reader.reader.extract_frames", finish_extraction):
            self.assertEqual(self.process(self.fail), "ack")
        self.assertEqual(self.outcome(), ("skipped", "discarded", None, None, [], []))

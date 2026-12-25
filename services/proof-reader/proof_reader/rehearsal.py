"""Offline rehearsal with real database transactions and generated captures."""

from io import BytesIO
from uuid import uuid4

from .local_trial import FakeSender, synthetic_database
from .publisher import publish_due
from .reader import make_reader
from .receiver import receive_once
from .synthetic_media import make_media


class _Objects:
    def __init__(self):
        self.captures = {}

    def get_object(self, *, Bucket, Key):
        mime, data = self.captures[Bucket, Key]
        return {"ContentType": mime, "ContentLength": len(data), "Body": BytesIO(data)}


class _ReplayQueue(FakeSender):
    """Replay the same body with a fresh receipt after the first commit."""

    def __init__(self):
        super().__init__()
        self.deleted = 0

    def receive_message(self, **_):
        return {"Messages": [{"Body": self.messages[0], "ReceiptHandle": str(self.deleted)}]}

    def change_message_visibility(self, **_):
        # No clock or other consumers in this in-memory queue.
        pass

    def delete_message(self, *, QueueUrl, ReceiptHandle):
        if ReceiptHandle != str(self.deleted):
            raise RuntimeError("Unexpected receipt")
        self.deleted += 1


def simulate_media():
    trial = dict(enabled=True, synthetic_pact_ids=[1])
    bucket = "local-only"
    formats = ("image/jpeg", "video/mp4", "video/webm")
    reviews = samples = deliveries = 0

    def simulated_review(evidence):
        nonlocal reviews, samples
        reviews += 1
        samples += len(evidence.images)
        return {"finding": "unclear", "reason": "insufficient_detail", "evidence_indices": []}

    for mime in formats:
        data = make_media(mime)
        queue = _ReplayQueue()
        objects = _Objects()
        with synthetic_database() as connect:
            with connect() as db, db.transaction():
                if mime == "image/jpeg":
                    db.execute("UPDATE proof_media SET object_key=NULL, bytes=%s", (data,))
                else:
                    key = f"proofs/{uuid4()}"
                    objects.captures[bucket, key] = (mime, data)
                    db.execute("UPDATE proof_media SET object_key=%s", (key,))
                    db.execute("UPDATE proofs SET video_key=image_key, image_key=NULL, media_content_type=%s", (mime,))

            if publish_due(connect, queue.send, **trial) != 1:
                raise RuntimeError("Expected one published job")
            reader = make_reader(connect, review=simulated_review, bucket=bucket, s3=objects, **trial)
            for _ in range(2):
                status = receive_once(queue, "local", connect, reader, provider="local", model="simulated", **trial)
                if status != "ack":
                    raise RuntimeError("Unexpected rehearsal outcome")
            deliveries += queue.deleted

            with connect() as db:
                rows = db.execute("""
                    SELECT j.state, j.attempt_count, r.outcome, r.finding, p.assessment,
                           cardinality(r.sample_ms)
                    FROM proof_review_jobs j JOIN proofs p ON j.proof_id=p.id
                    JOIN proof_analysis_runs r ON r.job_id=j.id
                """).fetchall()
            expected = 1 if mime == "image/jpeg" else 6
            if rows != [("completed", 1, "succeeded", "unclear", "unavailable", expected)]:
                raise RuntimeError("Unexpected stored review")

    if deliveries != 2 * len(formats) or reviews != len(formats):
        raise RuntimeError("Unexpected duplicate handling")
    print(f"local-simulation captures={len(formats)} deliveries={deliveries} "
          f"simulated_reviews={reviews} samples={samples}")

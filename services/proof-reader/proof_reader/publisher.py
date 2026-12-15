import json
from uuid import UUID

def encode_job(job_id: UUID) -> str:
    return json.dumps({"job_id": str(job_id)})

def send_job(job_id: UUID, send) -> str:
    response = send(encode_job(job_id))

    message_id = response.get("MessageId")
    if not message_id:
        raise RuntimeError("Queue did not confirm delivery")

    return message_id

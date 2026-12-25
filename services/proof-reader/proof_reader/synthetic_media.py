"""Generate small, silent captures for local worker rehearsals and tests."""

import subprocess


def make_media(content_type: str) -> bytes:
    outputs = {
        "image/jpeg": ["-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe"],
        "image/png": ["-frames:v", "1", "-c:v", "png", "-f", "image2pipe"],
        "video/webm": ["-frames:v", "11", "-c:v", "libvpx", "-f", "webm"],
        "video/mp4": ["-frames:v", "11", "-c:v", "libx264", "-preset", "ultrafast",
                      "-movflags", "frag_keyframe+empty_moov", "-f", "mp4"],
    }
    if content_type not in outputs:
        raise ValueError("Unsupported rehearsal format")
    return subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi",
        "-i", "testsrc2=size=320x180:rate=5", "-an", "-threads", "1",
        *outputs[content_type], "pipe:1",
    ], timeout=10)

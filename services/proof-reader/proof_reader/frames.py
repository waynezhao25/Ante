"""Extract a bounded sequence of silent, metadata-free images from a verified capture."""

import json
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import TemporaryDirectory


# Force the demuxer and allowed video decoders. Never pass a caller URL to FFmpeg.
_FORMATS = {
    "image/jpeg": ("jpeg_pipe", "mjpeg"),
    "image/png": ("png_pipe", "png"),
    "image/webp": ("webp_pipe", "webp"),
    "video/mp4": ("mov", "h264,hevc"),
    "video/webm": ("matroska", "vp8,vp9"),
}
_MAX_VIDEO_MS = 30_000
_MAX_VIDEO_FRAMES = 1800  # 30 seconds at 60 fps, twice the recorder's target.
_MAX_SAMPLES = 6
_MAX_JPEG_BYTES = 2 * 1024**2


class DecodeError(Exception):
    """The capture could not be decoded safely in this attempt."""


@dataclass(frozen=True)
class Frame:
    sample_ms: int
    jpeg: bytes = field(repr=False)


def _run(directory: Path, *command: str) -> bytes:
    return subprocess.run(
        command, cwd=directory, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, timeout=12, check=True,
    ).stdout


def _video_samples(directory: Path, source: list[str]) -> list[tuple[int, int]]:
    # Read decoded presentation times. A browser recording may have neither a
    # duration header nor a constant frame rate. Read one extra frame to reject overflow.
    metadata = _run(
        directory, "ffprobe", "-select_streams", "V:0", "-read_intervals", f"%+#{_MAX_VIDEO_FRAMES + 1}",
        "-show_entries", "frame=best_effort_timestamp_time,duration_time:frame_side_data=",
        "-of", "json", *source,
    )
    frames = json.loads(metadata)["frames"]
    if not 0 < len(frames) <= _MAX_VIDEO_FRAMES:
        raise DecodeError("Invalid video frame count")

    start = float(frames[0]["best_effort_timestamp_time"])
    times = [round((float(f["best_effort_timestamp_time"]) - start) * 1000) for f in frames]
    duration = round(float(frames[-1].get("duration_time", 0)) * 1000)
    if times[-1] + duration > _MAX_VIDEO_MS or any(a >= b for a, b in zip(times, times[1:])):
        raise DecodeError("Invalid video timeline")

    if len(times) <= _MAX_SAMPLES:
        return list(enumerate(times))
    # Take the nearest actual frame to each evenly spaced target, including both ends.
    indices = set()
    for slot in range(_MAX_SAMPLES):
        target = slot * times[-1] / (_MAX_SAMPLES - 1)
        indices.add(min(range(len(times)), key=lambda i: abs(times[i] - target)))
    return [(i, times[i]) for i in sorted(indices)]


def extract_frames(data: bytes, content_type: str) -> tuple[Frame, ...]:
    """Return ordered JPEGs with timestamps relative to the first displayed frame."""
    if not isinstance(content_type, str) or content_type not in _FORMATS:
        raise DecodeError("Unsupported capture type")
    video = content_type.startswith("video/")
    if not isinstance(data, bytes) or not 0 < len(data) <= (12 if video else 5) * 1024**2:
        raise DecodeError("Invalid capture size")

    demuxer, codecs = _FORMATS[content_type]
    source = [
        "-v", "error", "-max_alloc", "67108864", "-threads", "1",
        "-max_pixels", "4000000", "-max_streams", "4", "-protocol_whitelist", "file",
        "-codec_whitelist", codecs, "-f", demuxer, "-i", "capture",
    ]
    try:
        with TemporaryDirectory(prefix="ante-frames-") as root:
            directory = Path(root)
            (directory / "capture").write_bytes(data)
            samples = _video_samples(directory, source) if video else [(0, 0)]
            select = "+".join(f"eq(n,{index})" for index, _ in samples)
            _run(
                directory, "ffmpeg", "-nostdin", "-xerror", "-filter_threads", "1", *source,
                "-map", "0:V:0", "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_metadata:s:v", "-1",
                "-vf", f"select='{select}',scale='min(1280,iw)':'min(1280,ih)':"
                       "force_original_aspect_ratio=decrease:flags=area,sidedata=mode=delete",
                "-threads", "1", "-frames:v", str(len(samples)), "-fps_mode", "passthrough",
                "-c:v", "mjpeg", "-q:v", "3", "-pix_fmt", "yuvj420p", "-flags:v", "+bitexact",
                "-f", "image2", "%d.jpg",
            )
            result = []
            for number, (_, timestamp) in enumerate(samples, start=1):
                path = directory / f"{number}.jpg"
                if not 0 < path.stat().st_size <= _MAX_JPEG_BYTES:
                    raise DecodeError("Invalid sample size")
                result.append(Frame(timestamp, path.read_bytes()))
            return tuple(result)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, OverflowError):
        # Keep command output, filesystem paths and private media out of logs.
        raise DecodeError("Capture decoding failed") from None

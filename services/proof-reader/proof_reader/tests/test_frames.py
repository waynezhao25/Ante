import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from proof_reader.frames import DecodeError, extract_frames
from proof_reader.synthetic_media import make_media


def streams(data):
    output = subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height",
        "-of", "json", "-i", "pipe:0",
    ], input=data, timeout=10)
    return json.loads(output)["streams"]


def clip(frames, rate=5, video_filter="null"):
    return subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", f"testsrc2=size=64x48:rate={rate}",
        "-an", "-vf", video_filter, "-frames:v", str(frames), "-fps_mode", "passthrough",
        "-c:v", "libvpx", "-threads", "1", "-f", "webm", "pipe:1",
    ], timeout=10)


class FrameTests(unittest.TestCase):
    def test_rehearsal_media_contains_only_one_video_stream(self):
        for mime, codec in [("image/jpeg", "mjpeg"), ("image/png", "png"),
                            ("video/mp4", "h264"), ("video/webm", "vp8")]:
            with self.subTest(mime=mime):
                track, = streams(make_media(mime))
                self.assertEqual((track["codec_type"], track["codec_name"]), ("video", codec))

    def test_photos_become_one_metadata_free_jpeg_at_zero(self):
        jpeg = make_media("image/jpeg")
        comment = b"private-capture-metadata"
        jpeg = jpeg[:2] + b"\xff\xfe" + (len(comment) + 2).to_bytes(2, "big") + comment + jpeg[2:]
        # A one-pixel lossless WebP. Some FFmpeg builds decode WebP but cannot encode it.
        webp = bytes.fromhex("524946461a000000574542505650384c0d0000002f00000010071011118888fe0700")
        for mime, data in [("image/jpeg", jpeg), ("image/png", make_media("image/png")), ("image/webp", webp)]:
            with self.subTest(mime=mime):
                frame, = extract_frames(data, mime)
                self.assertEqual(frame.sample_ms, 0)
                self.assertNotIn(comment, frame.jpeg)
                self.assertEqual(streams(frame.jpeg)[0]["codec_name"], "mjpeg")

    def test_mp4_and_webm_span_the_saved_video_without_repeating_frames(self):
        for mime in ("video/mp4", "video/webm"):
            with self.subTest(mime=mime):
                frames = extract_frames(make_media(mime), mime)
                self.assertEqual([f.sample_ms for f in frames], [0, 400, 800, 1200, 1600, 2000])
                self.assertEqual(len({f.jpeg for f in frames}), 6)
                for frame in frames:
                    self.assertTrue(frame.jpeg.startswith(b"\xff\xd8") and frame.jpeg.endswith(b"\xff\xd9"))

    def test_downsizes_portrait_images_and_refuses_large_decoded_dimensions(self):
        def photo(size):
            return subprocess.check_output([
                "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", f"color=size={size}",
                "-frames:v", "1", "-threads", "1", "-an", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1",
            ], timeout=10)

        frame, = extract_frames(photo("1200x1600"), "image/jpeg")
        track, = streams(frame.jpeg)
        self.assertEqual((track["width"], track["height"]), (960, 1280))
        with self.assertRaises(DecodeError):
            extract_frames(photo("2300x1800"), "image/jpeg")

    def test_one_frame_and_irregular_timestamps(self):
        self.assertEqual([f.sample_ms for f in extract_frames(clip(1), "video/webm")], [0])
        data = clip(4, video_filter="setpts=N*N")
        self.assertEqual([f.sample_ms for f in extract_frames(data, "video/webm")], [0, 200, 800, 1800])

    def test_rejects_bad_type_corruption_and_oversize(self):
        jpeg = make_media("image/jpeg")
        for data, mime in [
            (b"", "video/mp4"), (jpeg, "image/png"), (jpeg, "image/svg+xml"),
            (b"#EXTM3U\n", "video/webm"), (b"broken", "image/jpeg"),
            (jpeg.ljust(5 * 1024**2 + 1, b"x"), "image/jpeg"),
            (make_media("video/webm").ljust(12 * 1024**2 + 1, b"x"), "video/webm"),
            (clip(32, rate=1), "video/webm"),
        ]:
            with self.subTest(mime=mime, size=len(data)), self.assertRaises(DecodeError):
                extract_frames(data, mime)

    def test_timeout_removes_temporary_files_and_hides_input_details(self):
        jpeg = make_media("image/jpeg")
        with tempfile.TemporaryDirectory() as root, patch.object(tempfile, "tempdir", root):
            with patch("subprocess.run", side_effect=subprocess.TimeoutExpired("private-command", 10)):
                with self.assertRaises(DecodeError) as failure:
                    extract_frames(jpeg, "image/jpeg")
            self.assertNotIn("private", str(failure.exception))
            self.assertEqual(list(Path(root).iterdir()), [])

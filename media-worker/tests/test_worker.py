import importlib
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

WORKER_DIR = Path(__file__).resolve().parents[1]
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))


def _load_worker():
    if "requests" not in sys.modules:
        fake_requests = types.ModuleType("requests")

        class _Session:
            def __init__(self):
                self.headers = {}

            def request(self, *args, **kwargs):
                raise RuntimeError("mocked")

            def get(self, *args, **kwargs):
                raise RuntimeError("mocked")

        fake_requests.Session = _Session
        fake_requests.get = lambda *args, **kwargs: None
        sys.modules["requests"] = fake_requests

    if "worker" in sys.modules:
        return importlib.reload(sys.modules["worker"])
    return importlib.import_module("worker")


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.worker = _load_worker()

    def test_resolve_whisper_runtime_prefers_cuda_float16_when_available(self):
        fake_ct2 = types.SimpleNamespace(get_cuda_device_count=lambda: 1)
        with mock.patch.dict(sys.modules, {"ctranslate2": fake_ct2}):
            device, compute = self.worker.resolve_whisper_runtime("auto", "auto")
        self.assertEqual(("cuda", "float16"), (device, compute))

    def test_resolve_whisper_runtime_falls_back_to_cpu_int8(self):
        fake_ct2 = types.SimpleNamespace(get_cuda_device_count=lambda: 0)
        with mock.patch.dict(sys.modules, {"ctranslate2": fake_ct2}):
            device, compute = self.worker.resolve_whisper_runtime("auto", "auto")
        self.assertEqual(("cpu", "int8"), (device, compute))

    def test_ytdlp_platform_args_includes_bilibili_sessdata_when_configured(self):
        with mock.patch.object(
            self.worker,
            "CONFIG",
            self.worker.Config(bilibili_sessdata="abc123", bilibili_cookies_file="", bilibili_cookies_from_browser=""),
        ):
            args = self.worker.ytdlp_platform_args("BILIBILI")
        self.assertIn("Referer: https://www.bilibili.com/", args)
        self.assertIn("Cookie: SESSDATA=abc123", args)

    def test_bilibili_job_rescues_platform_subtitles_without_downloading_audio(self):
        job = {
            "id": 77,
            "aggregateId": 12,
            "jobType": "BILIBILI_MEDIA_PROCESS",
            "payload": json.dumps(
                {
                    "mediaId": 12,
                    "platform": "BILIBILI",
                    "bvid": "BV1xx411c7mD",
                    "page": 1,
                    "sourceUrl": "https://www.bilibili.com/video/BV1xx411c7mD",
                }
            ),
        }

        def fake_run(cmd):
            if "--skip-download" in cmd:
                out_idx = cmd.index("-o") + 1
                sub_path = Path(cmd[out_idx].replace("%(ext)s", "en.srt"))
                sub_path.write_text("1\n00:00:00,000 --> 00:00:01,000\nHello.\n", encoding="utf-8")
                return mock.Mock(returncode=0)
            raise AssertionError(f"unexpected audio download command: {cmd}")

        with (
            mock.patch.object(self.worker, "run", side_effect=fake_run),
            mock.patch.object(self.worker, "progress"),
            mock.patch.object(self.worker, "upload_subtitle") as upload_mock,
            mock.patch.object(self.worker, "api") as api_mock,
            mock.patch.object(self.worker, "ensure_whisper_model") as model_mock,
        ):
            self.worker.handle_external_video(job)

        upload_mock.assert_called_once()
        self.assertEqual("PLATFORM", upload_mock.call_args.args[3])
        model_mock.assert_not_called()
        api_mock.assert_called_with(
            "POST",
            "/internal/jobs/77/complete",
            json={"workerId": self.worker.CONFIG.worker_id, "resultRef": "media:12"},
        )

    def test_bilibili_job_falls_back_to_audio_only_asr_without_m4a_transcode(self):
        job = {
            "id": 88,
            "aggregateId": 15,
            "jobType": "BILIBILI_MEDIA_PROCESS",
            "payload": json.dumps(
                {
                    "mediaId": 15,
                    "platform": "BILIBILI",
                    "bvid": "BV1xx411c7mD",
                    "page": 1,
                    "sourceUrl": "https://www.bilibili.com/video/BV1xx411c7mD",
                }
            ),
        }
        seen_cmds = []

        def fake_run(cmd):
            seen_cmds.append(cmd)
            if "--skip-download" in cmd:
                return mock.Mock(returncode=0)
            out_idx = cmd.index("-o") + 1
            audio_path = Path(cmd[out_idx].replace("%(ext)s", "webm"))
            audio_path.write_bytes(b"fake-audio")
            return mock.Mock(returncode=0)

        with (
            mock.patch.object(self.worker, "download_bilibili_audio", return_value=None),
            mock.patch.object(self.worker, "bilibili_cookie_header", return_value="buvid3=b3"),
            mock.patch.object(self.worker, "run", side_effect=fake_run),
            mock.patch.object(self.worker, "progress"),
            mock.patch.object(self.worker, "ensure_whisper_model") as model_mock,
            mock.patch.object(self.worker, "transcribe", return_value="en") as transcribe_mock,
            mock.patch.object(self.worker, "upload_subtitle") as upload_mock,
            mock.patch.object(self.worker, "api"),
        ):
            self.worker.handle_external_video(job)

        self.assertEqual(2, len(seen_cmds))
        audio_cmd = seen_cmds[1]
        self.assertNotIn("--audio-format", audio_cmd)
        self.assertIn("ba[ext=m4a]/ba/bestaudio/b", audio_cmd)
        model_mock.assert_called_once_with(self.worker.CONFIG.whisper_en_model)
        transcribe_mock.assert_called_once()
        self.assertEqual("ASR", upload_mock.call_args.args[3])

    def test_bilibili_job_uses_direct_audio_download_before_ytdlp(self):
        job = {
            "id": 89,
            "aggregateId": 16,
            "jobType": "BILIBILI_MEDIA_PROCESS",
            "payload": json.dumps(
                {
                    "mediaId": 16,
                    "platform": "BILIBILI",
                    "bvid": "BV1a6aJ6bEer",
                    "page": 1,
                    "sourceUrl": "https://www.bilibili.com/video/BV1a6aJ6bEer",
                }
            ),
        }
        seen_cmds = []

        def fake_run(cmd):
            seen_cmds.append(cmd)
            if "--skip-download" in cmd:
                return mock.Mock(returncode=0)
            raise AssertionError(f"yt-dlp audio download should be skipped when direct audio succeeds: {cmd}")

        def fake_direct_download(ext_id, source_url, task_dir, sessdata=None):
            out = Path(task_dir) / "audio.m4a"
            out.write_bytes(b"direct-bilibili-m4a")
            return out

        with (
            mock.patch.object(self.worker, "bilibili_cookie_header", return_value="buvid3=b3"),
            mock.patch.object(self.worker, "download_bilibili_audio", side_effect=fake_direct_download) as dl_mock,
            mock.patch.object(self.worker, "run", side_effect=fake_run),
            mock.patch.object(self.worker, "progress"),
            mock.patch.object(self.worker, "ensure_whisper_model") as model_mock,
            mock.patch.object(self.worker, "transcribe", return_value="en") as transcribe_mock,
            mock.patch.object(self.worker, "upload_subtitle") as upload_mock,
            mock.patch.object(self.worker, "api"),
        ):
            self.worker.handle_external_video(job)

        self.assertEqual(1, len(seen_cmds))
        dl_mock.assert_called_once()
        model_mock.assert_called_once_with(self.worker.CONFIG.whisper_en_model)
        transcribe_mock.assert_called_once()
        self.assertEqual("ASR", upload_mock.call_args.args[3])

    def test_youtube_job_tries_ytdlp_caption_rescue_before_audio_download(self):
        job = {
            "id": 99,
            "aggregateId": 21,
            "jobType": "YOUTUBE_MEDIA_PROCESS",
            "payload": json.dumps(
                {
                    "mediaId": 21,
                    "platform": "YOUTUBE",
                    "videoId": "dQw4w9WgXcQ",
                    "sourceUrl": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                }
            ),
        }

        def fake_run(cmd):
            self.assertIn("--skip-download", cmd)
            out_idx = cmd.index("-o") + 1
            sub_path = Path(cmd[out_idx].replace("%(ext)s", "en.srt"))
            sub_path.write_text("1\n00:00:00,000 --> 00:00:01,500\nRescued.\n", encoding="utf-8")
            return mock.Mock(returncode=0)

        with (
            mock.patch.object(self.worker, "fetch_platform_transcript", return_value=("", False)),
            mock.patch.object(self.worker, "run", side_effect=fake_run),
            mock.patch.object(self.worker, "progress"),
            mock.patch.object(self.worker, "upload_subtitle") as upload_mock,
            mock.patch.object(self.worker, "api"),
        ):
            self.worker.handle_external_video(job)

        self.assertEqual("PLATFORM", upload_mock.call_args.args[3])


if __name__ == "__main__":
    unittest.main()

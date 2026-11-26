import http.client
import json
import struct
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

WORKER_DIR = Path(__file__).resolve().parents[1]
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

if "requests" not in sys.modules:
    try:
        import requests  # noqa: F401
    except ImportError:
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
        fake_requests.request = lambda *args, **kwargs: None
        sys.modules["requests"] = fake_requests

import local_stream_proxy as proxy  # noqa: E402


class LocalStreamProxyTests(unittest.TestCase):
    def test_bilibili_subtitle_post_validates_origin_and_passes_the_requested_part(self):
        origin = "https://example.lexiflow.test"
        config = proxy.StreamProxyConfig(port=0, subtitle_origins=(origin,))
        generate = mock.Mock(side_effect=[None, b"test subtitles"])
        server = proxy.start_local_stream_proxy_in_background(
            platform_args_fn=lambda _: [],
            config=config,
            bilibili_subtitles=generate,
        )
        self.assertIsNotNone(server)
        assert server is not None
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=3)
        self.addCleanup(connection.close)
        path = "/subtitle/bilibili"

        def post(origin_header, external_id, caption_only):
            connection.request(
                "POST", path,
                body=json.dumps({"externalId": external_id, "captionOnly": caption_only}),
                headers={"Origin": origin_header, "Content-Type": "application/json"},
            )
            response = connection.getresponse()
            return response.status, response.getheader("Access-Control-Allow-Origin"), response.read()

        self.assertEqual((403, None), post("https://other.test", "BV1xx411c7mD:2", False)[:2])
        self.assertEqual(400, post(origin, "https://other.test/", False)[0])
        self.assertEqual((404, origin), post(origin, "BV1xx411c7mD:2", True)[:2])
        self.assertEqual((200, origin, b"test subtitles"), post(origin, "BV1xx411c7mD:2", False))
        self.assertEqual([
            mock.call("https://www.bilibili.com/video/BV1xx411c7mD?p=2", True),
            mock.call("https://www.bilibili.com/video/BV1xx411c7mD?p=2", False),
        ], generate.call_args_list)

    def test_parse_bilibili_target_handles_bvid_and_page(self):
        self.assertEqual(("BV1xx411c7mD", 3), proxy.parse_bilibili_target("BV1xx411c7mD:3", ""))
        self.assertEqual(
            ("BV1AB411c7mD", 2),
            proxy.parse_bilibili_target("", "https://www.bilibili.com/video/BV1AB411c7mD?p=2"),
        )

    def test_resolver_uses_cache_until_force_refresh(self):
        resolver = proxy.StreamResolver(platform_args_fn=lambda _: [])
        first = proxy.ResolvedStream(
            url="https://cdn.example.com/v1.mp4",
            headers={"User-Agent": "ua"},
            mime_type="video/mp4",
            expires_at=9999999999.0,
        )
        refreshed = proxy.ResolvedStream(
            url="https://cdn.example.com/v2.mp4",
            headers={"User-Agent": "ua"},
            mime_type="video/mp4",
            expires_at=9999999999.0,
        )
        with mock.patch.object(proxy, "resolve_via_ytdlp", side_effect=[first, refreshed]) as m:
            got1 = resolver.resolve("YOUTUBE", "dQw4w9WgXcQ", "", force_refresh=False)
            got2 = resolver.resolve("YOUTUBE", "dQw4w9WgXcQ", "", force_refresh=False)
            got3 = resolver.resolve("YOUTUBE", "dQw4w9WgXcQ", "", force_refresh=True)

        self.assertEqual("https://cdn.example.com/v1.mp4", got1.url)
        self.assertEqual("https://cdn.example.com/v1.mp4", got2.url)
        self.assertEqual("https://cdn.example.com/v2.mp4", got3.url)
        self.assertEqual(2, m.call_count)

    def test_http_server_health_pna_and_range_retry_on_403(self):
        cfg = proxy.StreamProxyConfig(enabled=True, host="127.0.0.1", port=0, cache_ttl_seconds=600)
        stream1 = proxy.ResolvedStream(
            url="https://cdn.example.com/expired.mp4",
            headers={"Referer": "https://www.bilibili.com/"},
            mime_type="video/mp4",
            expires_at=9999999999.0,
        )
        stream2 = proxy.ResolvedStream(
            url="https://cdn.example.com/fresh.mp4",
            headers={"Referer": "https://www.bilibili.com/"},
            mime_type="video/mp4",
            expires_at=9999999999.0,
        )

        class FakeUpstream:
            def __init__(self, status_code, headers, chunks):
                self.status_code = status_code
                self.headers = headers
                self._chunks = chunks
                self.closed = False

            def iter_content(self, chunk_size=65536):
                return iter(self._chunks)

            def close(self):
                self.closed = True

        seen_requests = []

        def fake_request(method, url, headers=None, **kwargs):
            seen_requests.append((method, url, headers))
            if "expired.mp4" in url:
                return FakeUpstream(403, {}, [])
            return FakeUpstream(
                206,
                {
                    "Content-Type": "video/mp4",
                    "Content-Range": "bytes 0-4/10",
                    "Content-Length": "5",
                    "Accept-Ranges": "bytes",
                },
                [b"hello"],
            )

        with (
            mock.patch.object(proxy, "resolve_bilibili_durl_mp4", side_effect=[stream1, stream2]),
            mock.patch.object(proxy.requests, "request", side_effect=fake_request),
        ):
            server = proxy.start_local_stream_proxy_in_background(
                platform_args_fn=lambda _: [],
                config=cfg,
            )
            self.assertIsNotNone(server)
            port = server.server_address[1]
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request("OPTIONS", "/stream/play", headers={"Access-Control-Request-Private-Network": "true"})
                opt_resp = conn.getresponse()
                opt_resp.read()
                self.assertEqual(204, opt_resp.status)
                self.assertEqual("true", opt_resp.getheader("Access-Control-Allow-Private-Network"))
                conn.close()

                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request("GET", "/health")
                health_resp = conn.getresponse()
                health_data = json.loads(health_resp.read().decode("utf-8"))
                self.assertEqual(200, health_resp.status)
                self.assertTrue(health_data["ok"])
                conn.close()

                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request(
                    "GET",
                    "/stream/play?platform=BILIBILI&externalId=BV1xx411c7mD:1",
                    headers={"Range": "bytes=0-4"},
                )
                stream_resp = conn.getresponse()
                body = stream_resp.read()
                self.assertEqual(206, stream_resp.status)
                self.assertEqual("bytes 0-4/10", stream_resp.getheader("Content-Range"))
                self.assertEqual(b"hello", body)
                conn.close()
            finally:
                server.shutdown()
                server.server_close()

        self.assertEqual(2, len(seen_requests))
        self.assertEqual("bytes=0-4", seen_requests[1][2].get("Range"))
        self.assertEqual("https://www.bilibili.com/", seen_requests[1][2].get("Referer"))

    def test_open_ended_range_is_bounded_and_transient_error_retries(self) -> None:
        self.assertEqual("bytes=0-2097151", proxy._bound_range_header("bytes=0-"))
        self.assertEqual("bytes=1024-2098175", proxy._bound_range_header("bytes=1024-"))
        self.assertEqual("bytes=0-4", proxy._bound_range_header("bytes=0-4"))
        self.assertIsNone(proxy._bound_range_header(None))

        cfg = proxy.StreamProxyConfig(enabled=True, host="127.0.0.1", port=0)
        stream = proxy.ResolvedStream(
            url="https://cdn.example.com/video.mp4",
            headers={"Referer": "https://www.bilibili.com/"},
            mime_type="video/mp4",
            expires_at=9999999999.0,
        )
        seen_headers: list[dict[str, str]] = []
        calls = 0

        class FakeUpstream:
            def __init__(self) -> None:
                self.status_code = 206
                self.headers = {
                    "Content-Type": "video/mp4",
                    "Content-Range": "bytes 0-2097151/10000000",
                    "Content-Length": "4",
                    "Accept-Ranges": "bytes",
                }

            def iter_content(self, chunk_size: int = 65536):
                yield b"abcd"

            def close(self) -> None:
                return None

        def fake_request(method, url, headers=None, stream=True, timeout=None, allow_redirects=True):
            nonlocal calls
            calls += 1
            seen_headers.append(dict(headers or {}))
            if calls == 1:
                raise proxy.requests.exceptions.SSLError("EOF occurred in violation of protocol")
            return FakeUpstream()

        with (
            mock.patch.object(proxy, "resolve_bilibili_durl_mp4", return_value=stream),
            mock.patch.object(proxy.requests, "request", side_effect=fake_request),
        ):
            server = proxy.start_local_stream_proxy_in_background(
                platform_args_fn=lambda _: [],
                config=cfg,
            )
            self.assertIsNotNone(server)
            port = server.server_address[1]
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request(
                    "GET",
                    "/stream/play?platform=BILIBILI&externalId=BV1xx411c7mD:1",
                    headers={"Range": "bytes=0-"},
                )
                resp = conn.getresponse()
                body = resp.read()
                self.assertEqual(206, resp.status)
                self.assertEqual(b"abcd", body)
                conn.close()
            finally:
                server.shutdown()
                server.server_close()

        self.assertEqual(2, calls)
        self.assertEqual("bytes=0-2097151", seen_headers[0].get("Range"))
        self.assertEqual("bytes=0-2097151", seen_headers[1].get("Range"))

    @staticmethod
    def _build_fake_fmp4_with_sidx(seg_sizes: list[int], timescale: int = 1000) -> tuple[bytes, int]:
        ftyp = struct.pack(">I4s", 16, b"ftyp") + b"iso6\x00\x00\x00\x00"
        moov = struct.pack(">I4s", 24, b"moov") + (b"\x00" * 16)
        refs = b"".join(
            struct.pack(">III", sz & 0x7FFFFFFF, 3000, 0x80000000)
            for sz in seg_sizes
        )
        sidx_sz = 32 + len(refs)
        sidx_hdr = (
            struct.pack(">I4s", sidx_sz, b"sidx")
            + struct.pack(">IIIIII", 0, 1, timescale, 0, 0, len(seg_sizes))
        )
        header = ftyp + moov + sidx_hdr + refs
        init_len = len(ftyp) + len(moov)
        return header, init_len

    def test_parse_bmff_sidx_and_serve_hls_endpoints_with_prefetch(self) -> None:
        header, init_len = self._build_fake_fmp4_with_sidx([10, 12])
        self.assertRaises(proxy.IncompleteSidxError, proxy.parse_bmff_sidx, header[:-4])
        init_range, sidx_range, segs = proxy.parse_bmff_sidx(header)
        self.assertEqual((0, init_len - 1), init_range)
        self.assertEqual(len(header) - 1, sidx_range[1])
        self.assertEqual(2, len(segs))
        self.assertEqual(len(header), segs[0].start)
        self.assertEqual(len(header) + 9, segs[0].end)
        self.assertEqual(len(header) + 10, segs[1].start)
        self.assertEqual(len(header) + 21, segs[1].end)

        seg0_bytes = b"SEG0_12345"
        seg1_bytes = b"SEG1_1234567"
        full_blob = header + seg0_bytes + seg1_bytes

        sid = proxy._make_session_id("YOUTUBE", "abc123", "https://www.youtube.com/watch?v=abc123")
        session = proxy.HlsSession(
            session_id=sid,
            platform="YOUTUBE",
            external_id="abc123",
            source_url="https://www.youtube.com/watch?v=abc123",
            audio=proxy.DashMediaTrack(
                track_id="audio",
                kind="audio",
                urls=["https://cdn.example.com/audio.m4a"],
                headers={},
                mime_type="audio/mp4",
                codecs="mp4a.40.2",
                bandwidth=128000,
            ),
            videos=[
                proxy.DashMediaTrack(
                    track_id="v_720",
                    kind="video",
                    urls=["https://cdn.example.com/video720.mp4"],
                    headers={},
                    mime_type="video/mp4",
                    codecs="avc1.4D401F",
                    bandwidth=1500000,
                    width=1280,
                    height=720,
                )
            ],
            expires_at=9999999999.0,
        )

        class FakeBytesResp:
            def __init__(self, content: bytes) -> None:
                self.status_code = 206
                self.content = content

            def close(self) -> None:
                return None

        requested_ranges: list[str] = []

        def fake_request(method, url, headers=None, stream=False, timeout=None, allow_redirects=True):
            rng = (headers or {}).get("Range", "")
            requested_ranges.append(rng)
            _, _, spec = rng.partition("bytes=")
            start_s, _, end_s = spec.partition("-")
            start = int(start_s)
            end = min(len(full_blob) - 1, int(end_s))
            return FakeBytesResp(full_blob[start : end + 1])

        cfg = proxy.StreamProxyConfig(enabled=True, host="127.0.0.1", port=0)
        with (
            mock.patch.object(proxy, "resolve_youtube_dash_session", return_value=session),
            mock.patch.object(proxy.requests, "request", side_effect=fake_request),
        ):
            server = proxy.start_local_stream_proxy_in_background(
                platform_args_fn=lambda _: [],
                config=cfg,
            )
            self.assertIsNotNone(server)
            port = server.server_address[1]
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request("GET", "/stream/hls/master.m3u8?platform=YOUTUBE&externalId=abc123")
                m_resp = conn.getresponse()
                master_body = m_resp.read().decode("utf-8")
                self.assertEqual(200, m_resp.status)
                self.assertIn("#EXT-X-MEDIA:TYPE=AUDIO", master_body)
                self.assertIn(f"/stream/hls/track.m3u8?sid={sid}&track=v_720", master_body)

                # Reuse the same Keep-Alive connection
                conn.request("GET", f"/stream/hls/track.m3u8?sid={sid}&track=v_720")
                t_resp = conn.getresponse()
                track_body = t_resp.read().decode("utf-8")
                self.assertEqual(200, t_resp.status)
                self.assertIn(f'#EXT-X-MAP:URI="/stream/hls/seg?sid={sid}&track=v_720&idx=-1"', track_body)
                self.assertIn(f"/stream/hls/seg?sid={sid}&track=v_720&idx=0", track_body)

                conn.request("GET", f"/stream/hls/seg?sid={sid}&track=v_720&idx=-1")
                i_resp = conn.getresponse()
                init_body = i_resp.read()
                self.assertEqual(200, i_resp.status)
                self.assertEqual(header[:init_len], init_body)

                conn.request("GET", f"/stream/hls/seg?sid={sid}&track=v_720&idx=0")
                s_resp = conn.getresponse()
                seg_body = s_resp.read()
                self.assertEqual(200, s_resp.status)
                self.assertEqual(seg0_bytes, seg_body)
                conn.close()

                # Stress-test concurrent requests + prefetching without executor deadlock
                from concurrent.futures import ThreadPoolExecutor

                def fetch_one(path: str) -> tuple[int, bytes]:
                    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                    try:
                        c.request("GET", path)
                        r = c.getresponse()
                        return r.status, r.read()
                    finally:
                        c.close()

                with ThreadPoolExecutor(max_workers=10) as pool:
                    results = list(
                        pool.map(
                            fetch_one,
                            [
                                "/stream/warmup?platform=YOUTUBE&externalId=abc123",
                                "/stream/hls/master.m3u8?platform=YOUTUBE&externalId=abc123",
                                f"/stream/hls/seg?sid={sid}&track=v_720&idx=0",
                                f"/stream/hls/seg?sid={sid}&track=v_720&idx=1",
                                f"/stream/hls/seg?sid={sid}&track=v_720&idx=1",
                                f"/stream/hls/seg?sid={sid}&track=v_720&idx=0",
                            ],
                        )
                    )
                self.assertTrue(all(st == 200 for st, _ in results))
            finally:
                server.shutdown()
                server.server_close()

    def test_bilibili_cookie_header_includes_fingerprint(self) -> None:
        with mock.patch.object(proxy, "_get_bilibili_fingerprint", return_value=("b3_tok", "b4_tok")):
            self.assertEqual(
                "SESSDATA=s_val; buvid3=b3_tok; buvid4=b4_tok",
                proxy.bilibili_cookie_header("s_val"),
            )
            self.assertEqual("buvid3=b3_tok; buvid4=b4_tok", proxy.bilibili_cookie_header(None))

    def test_download_bilibili_audio_prefers_direct_dash_audio(self) -> None:
        import tempfile
        from pathlib import Path

        dash_session = proxy.HlsSession(
            session_id="dl",
            platform="BILIBILI",
            external_id="BV1a6aJ6bEer:1",
            source_url="https://www.bilibili.com/video/BV1a6aJ6bEer",
            audio=proxy.DashMediaTrack(
                track_id="audio",
                kind="audio",
                urls=["https://cdn.bilivideo.com/audio.m4s"],
                headers={"Referer": "https://www.bilibili.com/"},
                mime_type="audio/mp4",
                codecs="mp4a.40.2",
                bandwidth=128000,
            ),
            videos=[],
            expires_at=9999999999.0,
        )

        class FakeAudioResp:
            status_code = 200

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def iter_content(self, chunk_size=0):
                yield b"fake-m4a-audio-bytes"

        fake_session = mock.MagicMock()
        fake_session.get.return_value = FakeAudioResp()

        with (
            mock.patch.object(proxy, "resolve_bilibili_dash_session", return_value=dash_session),
            mock.patch.object(proxy, "_get_bilibili_session", return_value=fake_session),
            tempfile.TemporaryDirectory() as tmpdir,
        ):
            out = proxy.download_bilibili_audio(
                "BV1a6aJ6bEer",
                "https://www.bilibili.com/video/BV1a6aJ6bEer",
                Path(tmpdir),
            )
            self.assertIsNotNone(out)
            self.assertEqual("audio.m4a", out.name)
            self.assertEqual(b"fake-m4a-audio-bytes", out.read_bytes())



if __name__ == "__main__":
    unittest.main()

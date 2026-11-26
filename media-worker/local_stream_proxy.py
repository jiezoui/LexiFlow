from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, quote, urlparse

import requests
from requests.adapters import HTTPAdapter


LOG = logging.getLogger("lexiflow-media-worker.stream-proxy")

_DEFAULT_REQUESTS_REQUEST = getattr(requests, "request", None)
_DEFAULT_REQUESTS_GET = getattr(requests, "get", None)
_SESSION_LOCK = threading.Lock()
_UPSTREAM_SESSION: requests.Session | None = None
_BILIBILI_SESSION: requests.Session | None = None
_BILIBILI_FP_LOCK = threading.Lock()
_BILIBILI_FP_CACHE: tuple[str, str, float] | None = None  # (buvid3, buvid4, expires_at)
_OPEN_RANGE_RE = re.compile(r"^bytes=(\d+)-$", re.IGNORECASE)
_DEFAULT_OPEN_RANGE_BYTES = max(
    512 * 1024,
    int(os.environ.get("LEXIFLOW_STREAM_PROXY_CHUNK_BYTES", str(2 * 1024 * 1024))),
)
_YTDLP_FORMAT_SELECTOR = (
    "b[ext=mp4][vcodec!=none][acodec!=none]/"
    "b[vcodec!=none][acodec!=none]/"
    "b[ext=mp4]/b"
)


def _get_upstream_session() -> requests.Session:
    global _UPSTREAM_SESSION
    if _UPSTREAM_SESSION is not None:
        return _UPSTREAM_SESSION
    with _SESSION_LOCK:
        if _UPSTREAM_SESSION is None:
            session = requests.Session()
            adapter = HTTPAdapter(pool_connections=32, pool_maxsize=32)
            session.mount("https://", adapter)
            session.mount("http://", adapter)
            _UPSTREAM_SESSION = session
        return _UPSTREAM_SESSION


def _get_bilibili_session() -> requests.Session:
    """Direct session for Bilibili APIs and CDN so overseas proxy env vars are bypassed."""
    global _BILIBILI_SESSION
    if _BILIBILI_SESSION is not None:
        return _BILIBILI_SESSION
    with _SESSION_LOCK:
        if _BILIBILI_SESSION is None:
            session = requests.Session()
            session.trust_env = False
            adapter = HTTPAdapter(pool_connections=32, pool_maxsize=32)
            session.mount("https://", adapter)
            session.mount("http://", adapter)
            _BILIBILI_SESSION = session
        return _BILIBILI_SESSION


def _get_bilibili_fingerprint(force_refresh: bool = False) -> tuple[str, str]:
    global _BILIBILI_FP_CACHE
    now = time.monotonic()
    cached = _BILIBILI_FP_CACHE
    if not force_refresh and cached is not None and now < cached[2]:
        return cached[0], cached[1]
    with _BILIBILI_FP_LOCK:
        cached = _BILIBILI_FP_CACHE
        now = time.monotonic()
        if not force_refresh and cached is not None and now < cached[2]:
            return cached[0], cached[1]
        try:
            resp = _get_bilibili_session().get(
                "https://api.bilibili.com/x/frontend/finger/spi",
                headers={
                    "User-Agent": DESKTOP_UA,
                    "Referer": "https://www.bilibili.com/",
                    "Accept-Language": "zh-CN,zh;q=0.9",
                },
                timeout=(5, 8),
            )
            if resp.status_code == 200:
                data = (resp.json() or {}).get("data") or {}
                b3 = str(data.get("b_3") or "").strip()
                b4 = str(data.get("b_4") or "").strip()
                if b3:
                    _BILIBILI_FP_CACHE = (b3, b4, time.monotonic() + 6 * 3600)
                    return b3, b4
        except Exception as exc:
            LOG.debug("Bilibili finger/spi fetch failed: %s", exc)
        return (cached[0], cached[1]) if cached is not None else ("", "")


def _merge_bilibili_cookie(existing_cookie: str, buvid3: str, buvid4: str) -> str:
    parts: list[str] = []
    if existing_cookie:
        parts.append(existing_cookie)
    if buvid3 and "buvid3=" not in existing_cookie:
        parts.append(f"buvid3={buvid3}")
    if buvid4 and "buvid4=" not in existing_cookie:
        parts.append(f"buvid4={buvid4}")
    return "; ".join(parts)


def _bilibili_api_get(
    url: str,
    params: dict[str, Any],
    headers: dict[str, str],
    timeout: tuple[int, int] = (5, 12),
) -> requests.Response:
    current_get = getattr(requests, "get", None)
    if _DEFAULT_REQUESTS_GET is not None and current_get is not _DEFAULT_REQUESTS_GET:
        return current_get(url, params=params, headers=headers, timeout=timeout)
    b3, b4 = _get_bilibili_fingerprint(force_refresh=False)
    req_headers = dict(headers)
    req_headers.setdefault("Accept-Language", "zh-CN,zh;q=0.9")
    merged = _merge_bilibili_cookie(req_headers.get("Cookie", ""), b3, b4)
    if merged:
        req_headers["Cookie"] = merged
    resp = _get_bilibili_session().get(url, params=params, headers=req_headers, timeout=timeout)
    if resp.status_code == 412:
        resp.close()
        b3, b4 = _get_bilibili_fingerprint(force_refresh=True)
        retry_headers = dict(headers)
        retry_headers.setdefault("Accept-Language", "zh-CN,zh;q=0.9")
        merged = _merge_bilibili_cookie(retry_headers.get("Cookie", ""), b3, b4)
        if merged:
            retry_headers["Cookie"] = merged
        resp = _get_bilibili_session().get(url, params=params, headers=retry_headers, timeout=timeout)
    return resp


def _bound_range_header(
    range_header: str | None,
    max_chunk_bytes: int = _DEFAULT_OPEN_RANGE_BYTES,
) -> str | None:
    if not range_header:
        return None
    normalized = range_header.strip()
    match = _OPEN_RANGE_RE.match(normalized)
    if not match:
        return normalized
    start = int(match.group(1))
    end = start + max(1, max_chunk_bytes) - 1
    return f"bytes={start}-{end}"

DESKTOP_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
BVID_PATTERN = re.compile(r"(BV[0-9A-Za-z]+)")
PAGE_PATTERN = re.compile(r"[?&]p=(\d+)")


@dataclass(frozen=True)
class StreamProxyConfig:
    enabled: bool = os.getenv("LEXIFLOW_STREAM_PROXY_ENABLED", "true").strip().lower() not in {
        "0",
        "false",
        "no",
    }
    host: str = os.getenv("LEXIFLOW_STREAM_PROXY_HOST", "127.0.0.1").strip() or "127.0.0.1"
    port: int = int(os.getenv("LEXIFLOW_STREAM_PROXY_PORT", "18765"))
    cache_ttl_seconds: int = int(os.getenv("LEXIFLOW_STREAM_CACHE_TTL_SECONDS", "1500"))
    subtitle_origins: tuple[str, ...] = tuple(
        origin.strip()
        for origin in os.getenv("LEXIFLOW_COMPANION_SUBTITLE_ORIGINS", "https://175.24.164.47").split(",")
        if origin.strip()
    )


@dataclass(frozen=True)
class ResolvedStream:
    url: str
    headers: dict[str, str]
    mime_type: str
    expires_at: float


@dataclass(frozen=True)
class SegmentRange:
    start: int
    end: int
    duration: float


@dataclass
class DashMediaTrack:
    track_id: str
    kind: str  # "audio" | "video"
    urls: list[str]
    headers: dict[str, str]
    mime_type: str
    codecs: str
    bandwidth: int
    width: int | None = None
    height: int | None = None
    init_range: tuple[int, int] | None = None
    sidx_range: tuple[int, int] | None = None
    segments: list[SegmentRange] | None = None
    lock: threading.Lock = field(default_factory=threading.Lock)


@dataclass
class HlsSession:
    session_id: str
    platform: str
    external_id: str
    source_url: str
    audio: DashMediaTrack
    videos: list[DashMediaTrack]
    expires_at: float

    def get_track(self, track_id: str) -> DashMediaTrack | None:
        if track_id == self.audio.track_id:
            return self.audio
        for video in self.videos:
            if video.track_id == track_id:
                return video
        return None


class IncompleteSidxError(RuntimeError):
    def __init__(self, needed_end: int) -> None:
        super().__init__(f"Need bytes up to {needed_end} to finish parsing sidx")
        self.needed_end = needed_end


def parse_bmff_sidx(buf: bytes) -> tuple[tuple[int, int], tuple[int, int], list[SegmentRange]]:
    """Parse init (ftyp+moov) and sidx segment table from the leading bytes of an fMP4 DASH track."""
    pos = 0
    buf_len = len(buf)
    sidx_pos: int | None = None
    sidx_sz = 0
    while pos + 8 <= buf_len:
        sz, typ = struct.unpack(">I4s", buf[pos : pos + 8])
        header_len = 8
        if sz == 1:
            if pos + 16 > buf_len:
                raise IncompleteSidxError(pos + 4095)
            sz = struct.unpack(">Q", buf[pos + 8 : pos + 16])[0]
            header_len = 16
        elif sz == 0:
            raise ValueError("Unbounded top-level BMFF box before sidx")
        if sz < header_len:
            raise ValueError(f"Invalid BMFF box size {sz} for {typ!r}")
        if typ == b"sidx":
            sidx_pos = pos
            sidx_sz = sz
            break
        pos += sz

    if sidx_pos is None:
        raise ValueError("Missing sidx box in fMP4 header")
    if sidx_pos == 0:
        raise ValueError("Missing initialization boxes before sidx")
    if sidx_pos + sidx_sz > buf_len:
        raise IncompleteSidxError(sidx_pos + sidx_sz - 1)

    init_range = (0, sidx_pos - 1)
    sidx_range = (sidx_pos, sidx_pos + sidx_sz - 1)

    ver = buf[sidx_pos + 8]
    if sidx_pos + 20 > buf_len:
        raise ValueError("Truncated sidx header")
    timescale = struct.unpack(">I", buf[sidx_pos + 16 : sidx_pos + 20])[0]
    p = sidx_pos + 20
    if ver == 0:
        earliest, first_off = struct.unpack(">II", buf[p : p + 8])
        p += 8
    else:
        earliest, first_off = struct.unpack(">QQ", buf[p : p + 16])
        p += 16
    _earliest = earliest
    _reserved, ref_count = struct.unpack(">HH", buf[p : p + 4])
    p += 4
    if p + ref_count * 12 > sidx_pos + sidx_sz:
        raise ValueError("Truncated sidx reference entries")

    cur = sidx_pos + sidx_sz + first_off
    segments: list[SegmentRange] = []
    safe_timescale = max(1, timescale)
    for _ in range(ref_count):
        w0, sub_dur, _sap = struct.unpack(">III", buf[p : p + 12])
        p += 12
        ref_type = (w0 >> 31) & 1
        if ref_type != 0:
            raise ValueError("Hierarchical sidx references are not supported")
        ref_sz = w0 & 0x7FFFFFFF
        if ref_sz <= 0:
            continue
        segments.append(
            SegmentRange(
                start=cur,
                end=cur + ref_sz - 1,
                duration=max(0.05, sub_dur / safe_timescale),
            )
        )
        cur += ref_sz

    if not segments:
        raise ValueError("No playable segments in sidx box")
    return init_range, sidx_range, segments


class SegmentCache:
    """Thread-safe bounded LRU byte cache + deduplicated background prefetcher."""

    def __init__(self, max_bytes: int = 128 * 1024 * 1024, max_workers: int = 8) -> None:
        self.max_bytes = max(8 * 1024 * 1024, max_bytes)
        self._total_bytes = 0
        self._data: OrderedDict[tuple[str, str, int], bytes] = OrderedDict()
        self._inflight: dict[tuple[str, str, int], Future[bytes]] = {}
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(
            max_workers=max_workers,
            thread_name_prefix="lexiflow-hls-prefetch",
        )

    def get_cached(self, key: tuple[str, str, int]) -> bytes | None:
        with self._lock:
            val = self._data.get(key)
            if val is not None:
                self._data.move_to_end(key)
            return val

    def put(self, key: tuple[str, str, int], payload: bytes) -> None:
        size = len(payload)
        if size == 0 or size > self.max_bytes // 2:
            return
        with self._lock:
            existing = self._data.pop(key, None)
            if existing is not None:
                self._total_bytes -= len(existing)
            self._data[key] = payload
            self._total_bytes += size
            while self._total_bytes > self.max_bytes and self._data:
                _, evicted = self._data.popitem(last=False)
                self._total_bytes -= len(evicted)

    def get_or_fetch(self, key: tuple[str, str, int], fetch_fn: Callable[[], bytes]) -> bytes:
        """Return cached bytes or execute fetch_fn inline on the caller thread (never blocks on pool slots)."""
        fut: Future[bytes] | None = None
        owner = False
        with self._lock:
            cached = self._data.get(key)
            if cached is not None:
                self._data.move_to_end(key)
                return cached
            existing_fut = self._inflight.get(key)
            if existing_fut is not None:
                fut = existing_fut
            else:
                fut = Future()
                self._inflight[key] = fut
                owner = True

        if not owner:
            return fut.result()

        try:
            payload = fetch_fn()
            self.put(key, payload)
            fut.set_result(payload)
            return payload
        except BaseException as exc:
            fut.set_exception(exc)
            raise
        finally:
            with self._lock:
                self._inflight.pop(key, None)

    def prefetch(self, key: tuple[str, str, int], fetch_fn: Callable[[], bytes]) -> None:
        with self._lock:
            if key in self._data or key in self._inflight:
                return
            fut: Future[bytes] = Future()
            self._inflight[key] = fut

        def _bg() -> None:
            try:
                payload = fetch_fn()
                self.put(key, payload)
                fut.set_result(payload)
            except BaseException as exc:
                fut.set_exception(exc)
            finally:
                with self._lock:
                    self._inflight.pop(key, None)

        self._executor.submit(_bg)

    def invalidate_session(self, session_id: str) -> None:
        with self._lock:
            for k in [k for k in self._data if k[0] == session_id]:
                evicted = self._data.pop(k)
                self._total_bytes -= len(evicted)


def _fetch_upstream_bytes(
    urls: list[str],
    headers: dict[str, str],
    start: int,
    end: int,
) -> tuple[int, bytes]:
    """Fetch an exact [start, end] byte range across candidate CDN URLs with transient retry."""
    req_headers = dict(headers)
    req_headers["Range"] = f"bytes={start}-{end}"
    current_request = getattr(requests, "request", None)
    use_patched = (
        _DEFAULT_REQUESTS_REQUEST is not None
        and current_request is not _DEFAULT_REQUESTS_REQUEST
    )
    last_status = 502
    last_exc: Exception | None = None
    for url in urls:
        for attempt in range(2):
            resp: requests.Response | None = None
            try:
                if use_patched:
                    resp = current_request(
                        "GET",
                        url,
                        headers=req_headers,
                        stream=False,
                        timeout=(10, 25),
                        allow_redirects=True,
                    )
                else:
                    is_bilibili = req_headers.get("Referer", "").startswith("https://www.bilibili.com")
                    session = _get_bilibili_session() if is_bilibili else _get_upstream_session()
                    resp = session.request(
                        "GET",
                        url,
                        headers=req_headers,
                        stream=False,
                        timeout=(10, 25),
                        allow_redirects=True,
                    )
                last_status = resp.status_code
                if resp.status_code in {200, 206}:
                    return resp.status_code, resp.content
                if resp.status_code in {403, 410}:
                    break
            except (requests.RequestException, OSError) as exc:
                last_exc = exc
                if attempt == 0:
                    LOG.warning("segment range fetch transient error (%s), retrying: %s", url[:60], exc)
                    continue
            finally:
                if resp is not None:
                    resp.close()
    if last_exc is not None and last_status >= 400:
        raise RuntimeError(f"Upstream segment fetch failed ({last_status}): {last_exc}")
    return last_status, b""


def parse_bilibili_target(external_id: str, source_url: str) -> tuple[str, int]:
    bvid = ""
    page = 1
    raw_ext = (external_id or "").strip()
    if raw_ext:
        bvid_part, _, page_part = raw_ext.partition(":")
        if bvid_part:
            bvid = bvid_part.strip()
        if page_part.isdigit():
            page = max(1, int(page_part))
    if not bvid and source_url:
        match = BVID_PATTERN.search(source_url)
        if match:
            bvid = match.group(1)
    if page == 1 and source_url:
        p_match = PAGE_PATTERN.search(source_url)
        if p_match and p_match.group(1).isdigit():
            page = max(1, int(p_match.group(1)))
    return bvid, page


def build_target_url(platform: str, external_id: str, source_url: str) -> str:
    normalized = (platform or "").strip().upper()
    if normalized == "BILIBILI":
        bvid, page = parse_bilibili_target(external_id, source_url)
        if bvid:
            suffix = f"?p={page}" if page > 1 else ""
            return f"https://www.bilibili.com/video/{bvid}{suffix}"
    elif normalized == "YOUTUBE":
        ext = (external_id or "").strip()
        if ext and re.fullmatch(r"[A-Za-z0-9_-]{6,32}", ext):
            return f"https://www.youtube.com/watch?v={ext}"

    parsed = urlparse((source_url or "").strip())
    if parsed.scheme in {"http", "https"} and parsed.hostname:
        return parsed.geturl()
    raise ValueError("Missing or invalid external video target")


def resolve_bilibili_durl_mp4(
    bvid: str,
    page: int,
    sessdata: str | None = None,
    ttl_seconds: int = 1500,
) -> ResolvedStream | None:
    if not bvid:
        return None
    headers: dict[str, str] = {
        "Referer": f"https://www.bilibili.com/video/{bvid}",
        "User-Agent": DESKTOP_UA,
    }
    clean_sess = (sessdata or "").strip()
    if clean_sess:
        headers["Cookie"] = clean_sess if "SESSDATA=" in clean_sess else f"SESSDATA={clean_sess}"

    view_resp = _bilibili_api_get(
        "https://api.bilibili.com/x/web-interface/view",
        params={"bvid": bvid},
        headers=headers,
        timeout=(5, 12),
    )
    view_resp.raise_for_status()
    view_payload = view_resp.json()
    if view_payload.get("code") != 0:
        return None
    pages = view_payload.get("data", {}).get("pages") or []
    cid = None
    for item in pages:
        if int(item.get("page") or 0) == page:
            cid = item.get("cid")
            break
    if cid is None and pages:
        cid = pages[0].get("cid")
    if cid is None:
        return None

    play_resp = _bilibili_api_get(
        "https://api.bilibili.com/x/player/playurl",
        params={
            "bvid": bvid,
            "cid": cid,
            "qn": 80,
            "fnval": 1,
            "fourk": 0,
            "platform": "html5",
            "high_quality": 1,
        },
        headers=headers,
        timeout=(5, 12),
    )
    play_resp.raise_for_status()
    play_payload = play_resp.json()
    if play_payload.get("code") != 0:
        return None
    durl_list = play_payload.get("data", {}).get("durl") or []
    if not durl_list:
        return None
    stream_url = str(durl_list[0].get("url") or "").strip()
    if not stream_url:
        return None
    return ResolvedStream(
        url=stream_url,
        headers={
            "Referer": "https://www.bilibili.com/",
            "User-Agent": DESKTOP_UA,
        },
        mime_type="video/mp4",
        expires_at=time.monotonic() + ttl_seconds,
    )


def bilibili_cookie_header(sessdata: str | None = None) -> str:
    clean_sess = (sessdata or "").strip()
    existing = ""
    if clean_sess:
        existing = clean_sess if "SESSDATA=" in clean_sess else f"SESSDATA={clean_sess}"
    b3, b4 = _get_bilibili_fingerprint(force_refresh=False)
    return _merge_bilibili_cookie(existing, b3, b4)


def download_bilibili_audio(
    external_id: str,
    source_url: str,
    target_dir: Path,
    sessdata: str | None = None,
    max_bytes: int = 150 * 1024 * 1024,
) -> Path | None:
    bvid, page = parse_bilibili_target(external_id, source_url)
    if not bvid:
        return None

    candidates: list[tuple[list[str], dict[str, str], str]] = []
    try:
        dash = resolve_bilibili_dash_session(
            "audio-dl",
            bvid,
            page,
            source_url,
            sessdata=sessdata,
        )
        if dash is not None and dash.audio.urls:
            candidates.append((dash.audio.urls, dash.audio.headers, "audio.m4a"))
    except Exception as exc:
        LOG.warning("Bilibili DASH audio resolve failed (%s p=%s): %s", bvid, page, exc)

    if not candidates:
        try:
            durl = resolve_bilibili_durl_mp4(bvid, page, sessdata=sessdata)
            if durl is not None and durl.url:
                candidates.append(([durl.url], durl.headers, "audio.mp4"))
        except Exception as exc:
            LOG.warning("Bilibili durl audio fallback failed (%s p=%s): %s", bvid, page, exc)

    for urls, headers, filename in candidates:
        out_path = target_dir / filename
        for url in urls:
            out_path.unlink(missing_ok=True)
            try:
                with _get_bilibili_session().get(
                    url,
                    headers=headers,
                    stream=True,
                    timeout=(10, 60),
                ) as resp:
                    if resp.status_code >= 400:
                        continue
                    written = 0
                    with out_path.open("wb") as fh:
                        for chunk in resp.iter_content(chunk_size=256 * 1024):
                            if not chunk:
                                continue
                            written += len(chunk)
                            if written > max_bytes:
                                raise RuntimeError("Bilibili audio exceeds 150 MB limit")
                            fh.write(chunk)
                    if written > 0:
                        return out_path
            except Exception as exc:
                LOG.warning("Direct Bilibili audio stream download failed (%s): %s", bvid, exc)
                out_path.unlink(missing_ok=True)
    return None


def pick_combined_ytdlp_stream(info: dict[str, Any], platform: str) -> tuple[str, dict[str, str], str]:
    headers: dict[str, str] = {}
    raw_headers = info.get("http_headers")
    if isinstance(raw_headers, dict):
        for k, v in raw_headers.items():
            if k and v:
                headers[str(k)] = str(v)
    if platform == "BILIBILI":
        headers.setdefault("Referer", "https://www.bilibili.com/")
    headers.setdefault("User-Agent", DESKTOP_UA)

    direct_url = str(info.get("url") or "").strip()
    if direct_url and not info.get("requested_formats"):
        ext = str(info.get("ext") or "mp4").lower()
        mime = "video/webm" if ext == "webm" else "video/mp4"
        return direct_url, headers, mime

    formats = info.get("formats") or []
    progressive_candidates: list[dict[str, Any]] = []
    for fmt in formats:
        if not isinstance(fmt, dict):
            continue
        f_url = str(fmt.get("url") or "").strip()
        vcodec = str(fmt.get("vcodec") or "none")
        acodec = str(fmt.get("acodec") or "none")
        if f_url and vcodec != "none" and acodec != "none":
            progressive_candidates.append(fmt)

    if progressive_candidates:
        progressive_candidates.sort(
            key=lambda f: (
                1 if str(f.get("ext") or "").lower() == "mp4" else 0,
                int(f.get("height") or 0),
                int(f.get("tbr") or 0),
            ),
            reverse=True,
        )
        chosen = progressive_candidates[0]
        fmt_headers = dict(headers)
        if isinstance(chosen.get("http_headers"), dict):
            for k, v in chosen["http_headers"].items():
                if k and v:
                    fmt_headers[str(k)] = str(v)
        ext = str(chosen.get("ext") or "mp4").lower()
        mime = "video/webm" if ext == "webm" else "video/mp4"
        return str(chosen["url"]).strip(), fmt_headers, mime

    raise RuntimeError("No combined muxed progressive stream available from extractor")


def _build_ytdlp_runtime_args(platform: str) -> list[str]:
    if (platform or "").upper() != "YOUTUBE":
        return []
    args: list[str] = []
    if shutil.which("deno"):
        args.extend(["--js-runtimes", "deno", "--remote-components", "ejs:github"])
    elif shutil.which("node"):
        args.extend(["--js-runtimes", "node", "--remote-components", "ejs:github"])
    return args


def _extract_ytdlp_info_inprocess(
    target_url: str,
    platform_args: list[str],
    format_selector: str | None = _YTDLP_FORMAT_SELECTOR,
) -> dict[str, Any]:
    import yt_dlp

    cli_args = ["--no-playlist", "--no-warnings", "-q"]
    if format_selector:
        cli_args.extend(["-f", format_selector])
    cli_args.extend([*platform_args, target_url])
    parsed = yt_dlp.parse_options(cli_args)
    ydl_opts = dict(parsed.ydl_opts)
    ydl_opts["quiet"] = True
    ydl_opts["no_warnings"] = True
    ydl_opts["noplaylist"] = True
    ydl_opts.setdefault("socket_timeout", 15)
    ydl_opts.setdefault("retries", 2)
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(target_url, download=False)
        if not isinstance(info, dict):
            raise RuntimeError("Extractor returned empty stream metadata")
        return ydl.sanitize_info(info)


def resolve_via_ytdlp(
    platform: str,
    target_url: str,
    platform_args: list[str],
    ttl_seconds: int = 1500,
) -> ResolvedStream:
    effective_args = [*platform_args, *_build_ytdlp_runtime_args(platform)]
    last_exc: Exception | None = None
    info: dict[str, Any] | None = None
    for attempt in range(2):
        try:
            try:
                info = _extract_ytdlp_info_inprocess(target_url, effective_args)
            except ImportError:
                cmd = [
                    sys.executable,
                    "-m",
                    "yt_dlp",
                    "--dump-single-json",
                    "--no-playlist",
                    "--no-warnings",
                    "-f",
                    _YTDLP_FORMAT_SELECTOR,
                    *effective_args,
                    target_url,
                ]
                completed = subprocess.run(
                    cmd,
                    check=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    capture_output=True,
                    timeout=35,
                )
                info = json.loads(completed.stdout)
            break
        except Exception as exc:
            last_exc = exc
            if attempt == 0:
                LOG.warning(
                    "yt-dlp resolve attempt 1 failed (%s %s), retrying: %s",
                    platform,
                    target_url,
                    exc,
                )
                continue
            raise
    if info is None:
        raise RuntimeError(f"Failed to resolve stream via yt-dlp: {last_exc}")
    url, headers, mime = pick_combined_ytdlp_stream(info, platform)
    return ResolvedStream(
        url=url,
        headers=headers,
        mime_type=mime,
        expires_at=time.monotonic() + ttl_seconds,
    )


def _make_session_id(platform: str, external_id: str, target_url: str) -> str:
    raw = f"{platform.upper()}|{(external_id or target_url).strip()}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def _parse_dash_range_str(raw: Any) -> tuple[int, int] | None:
    if not isinstance(raw, str) or "-" not in raw:
        return None
    left, _, right = raw.strip().partition("-")
    if left.isdigit() and right.isdigit():
        return int(left), int(right)
    return None


def resolve_bilibili_dash_session(
    session_id: str,
    bvid: str,
    page: int,
    source_url: str,
    sessdata: str | None = None,
    ttl_seconds: int = 1500,
) -> HlsSession | None:
    if not bvid:
        return None
    headers: dict[str, str] = {
        "Referer": f"https://www.bilibili.com/video/{bvid}",
        "User-Agent": DESKTOP_UA,
    }
    clean_sess = (sessdata or "").strip()
    if clean_sess:
        headers["Cookie"] = clean_sess if "SESSDATA=" in clean_sess else f"SESSDATA={clean_sess}"

    view_resp = _bilibili_api_get(
        "https://api.bilibili.com/x/web-interface/view",
        params={"bvid": bvid},
        headers=headers,
        timeout=(5, 12),
    )
    view_resp.raise_for_status()
    view_payload = view_resp.json()
    if view_payload.get("code") != 0:
        return None
    pages = view_payload.get("data", {}).get("pages") or []
    cid = None
    for item in pages:
        if int(item.get("page") or 0) == page:
            cid = item.get("cid")
            break
    if cid is None and pages:
        cid = pages[0].get("cid")
    if cid is None:
        return None

    play_resp = _bilibili_api_get(
        "https://api.bilibili.com/x/player/playurl",
        params={
            "bvid": bvid,
            "cid": cid,
            "qn": 80,
            "fnval": 16,
            "fourk": 0,
        },
        headers=headers,
        timeout=(5, 12),
    )
    play_resp.raise_for_status()
    play_payload = play_resp.json()
    if play_payload.get("code") != 0:
        return None
    dash = play_payload.get("data", {}).get("dash") or {}
    raw_videos = dash.get("video") or []
    raw_audios = dash.get("audio") or []
    if not raw_videos or not raw_audios:
        return None

    stream_headers = {"Referer": "https://www.bilibili.com/", "User-Agent": DESKTOP_UA}

    best_audio_item = None
    for item in raw_audios:
        if not isinstance(item, dict):
            continue
        codecs = str(item.get("codecs") or "")
        if codecs and not codecs.startswith("mp4a"):
            continue
        if best_audio_item is None or int(item.get("bandwidth") or 0) > int(best_audio_item.get("bandwidth") or 0):
            best_audio_item = item
    if best_audio_item is None:
        return None

    def _extract_urls(item: dict[str, Any]) -> list[str]:
        urls: list[str] = []
        primary = str(item.get("baseUrl") or item.get("base_url") or "").strip()
        if primary:
            urls.append(primary)
        for backup in item.get("backupUrl") or item.get("backup_url") or []:
            b_url = str(backup or "").strip()
            if b_url and b_url not in urls:
                urls.append(b_url)
        return urls

    audio_urls = _extract_urls(best_audio_item)
    if not audio_urls:
        return None
    audio_seg_base = best_audio_item.get("SegmentBase") or best_audio_item.get("segment_base") or {}
    audio_track = DashMediaTrack(
        track_id="audio",
        kind="audio",
        urls=audio_urls,
        headers=dict(stream_headers),
        mime_type="audio/mp4",
        codecs=str(best_audio_item.get("codecs") or "mp4a.40.2"),
        bandwidth=max(64000, int(best_audio_item.get("bandwidth") or 128000)),
        init_range=_parse_dash_range_str(audio_seg_base.get("Initialization") or audio_seg_base.get("initialization")),
        sidx_range=_parse_dash_range_str(audio_seg_base.get("indexRange") or audio_seg_base.get("index_range")),
    )

    by_height: dict[int, DashMediaTrack] = {}
    for item in raw_videos:
        if not isinstance(item, dict):
            continue
        codecs = str(item.get("codecs") or "")
        if not codecs.startswith("avc1"):
            continue
        height = int(item.get("height") or 0)
        width = int(item.get("width") or 0)
        if height <= 0 or height > 1080:
            continue
        urls = _extract_urls(item)
        if not urls:
            continue
        bw = max(100000, int(item.get("bandwidth") or 800000))
        existing = by_height.get(height)
        if existing is not None and existing.bandwidth >= bw:
            continue
        seg_base = item.get("SegmentBase") or item.get("segment_base") or {}
        by_height[height] = DashMediaTrack(
            track_id=f"v_{height}",
            kind="video",
            urls=urls,
            headers=dict(stream_headers),
            mime_type="video/mp4",
            codecs=codecs,
            bandwidth=bw,
            width=width or None,
            height=height,
            init_range=_parse_dash_range_str(seg_base.get("Initialization") or seg_base.get("initialization")),
            sidx_range=_parse_dash_range_str(seg_base.get("indexRange") or seg_base.get("index_range")),
        )

    videos = sorted(by_height.values(), key=lambda t: (t.height or 0, t.bandwidth))
    if not videos:
        return None

    return HlsSession(
        session_id=session_id,
        platform="BILIBILI",
        external_id=f"{bvid}:{page}",
        source_url=source_url,
        audio=audio_track,
        videos=videos,
        expires_at=time.monotonic() + ttl_seconds,
    )


def resolve_youtube_dash_session(
    session_id: str,
    external_id: str,
    target_url: str,
    platform_args: list[str],
    ttl_seconds: int = 1500,
) -> HlsSession | None:
    runtime_args = _build_ytdlp_runtime_args("YOUTUBE")
    info: dict[str, Any] | None = None
    # Prefer web+EJS directly (~2.6s) before falling back to caller's full platform_args
    for candidate_args in (runtime_args, [*platform_args, *runtime_args]):
        try:
            info = _extract_ytdlp_info_inprocess(
                target_url,
                candidate_args,
                format_selector=None,
            )
            formats = info.get("formats") or []
            has_avc = any(
                isinstance(f, dict)
                and f.get("url")
                and str(f.get("ext") or "").lower() == "mp4"
                and str(f.get("acodec") or "none") == "none"
                and str(f.get("vcodec") or "").startswith("avc1")
                for f in formats
            )
            has_aac = any(
                isinstance(f, dict)
                and f.get("url")
                and str(f.get("vcodec") or "none") == "none"
                and str(f.get("acodec") or "").startswith("mp4a")
                for f in formats
            )
            if has_avc and has_aac:
                break
            info = None
        except Exception as exc:
            LOG.warning("YouTube DASH metadata extract failed (%s): %s", target_url, exc)
            info = None
    if info is None:
        return None

    base_headers: dict[str, str] = {}
    if isinstance(info.get("http_headers"), dict):
        for k, v in info["http_headers"].items():
            if k and v:
                base_headers[str(k)] = str(v)
    base_headers.setdefault("User-Agent", DESKTOP_UA)

    formats = info.get("formats") or []
    audio_candidates: list[dict[str, Any]] = []
    for fmt in formats:
        if not isinstance(fmt, dict):
            continue
        url = str(fmt.get("url") or "").strip()
        if not url or str(fmt.get("protocol") or "").startswith("m3u8"):
            continue
        if str(fmt.get("vcodec") or "none") == "none" and str(fmt.get("acodec") or "").startswith("mp4a"):
            audio_candidates.append(fmt)
    if not audio_candidates:
        return None
    audio_candidates.sort(
        key=lambda f: (
            1 if str(f.get("format_id") or "") == "140" else 0,
            float(f.get("abr") or f.get("tbr") or 0),
        ),
        reverse=True,
    )
    a_fmt = audio_candidates[0]
    a_headers = dict(base_headers)
    if isinstance(a_fmt.get("http_headers"), dict):
        for k, v in a_fmt["http_headers"].items():
            if k and v:
                a_headers[str(k)] = str(v)
    audio_track = DashMediaTrack(
        track_id="audio",
        kind="audio",
        urls=[str(a_fmt["url"]).strip()],
        headers=a_headers,
        mime_type="audio/mp4",
        codecs=str(a_fmt.get("acodec") or "mp4a.40.2"),
        bandwidth=max(64000, int((a_fmt.get("abr") or a_fmt.get("tbr") or 128) * 1000)),
    )

    by_height: dict[int, DashMediaTrack] = {}
    for fmt in formats:
        if not isinstance(fmt, dict):
            continue
        url = str(fmt.get("url") or "").strip()
        if not url or str(fmt.get("protocol") or "").startswith("m3u8"):
            continue
        if str(fmt.get("ext") or "").lower() != "mp4":
            continue
        if str(fmt.get("acodec") or "none") != "none":
            continue
        vcodec = str(fmt.get("vcodec") or "")
        if not vcodec.startswith("avc1"):
            continue
        height = int(fmt.get("height") or 0)
        width = int(fmt.get("width") or 0)
        if height < 240 or height > 1080:
            continue
        bw = max(150000, int((fmt.get("tbr") or 500) * 1000))
        existing = by_height.get(height)
        if existing is not None and existing.bandwidth >= bw:
            continue
        v_headers = dict(base_headers)
        if isinstance(fmt.get("http_headers"), dict):
            for k, v in fmt["http_headers"].items():
                if k and v:
                    v_headers[str(k)] = str(v)
        by_height[height] = DashMediaTrack(
            track_id=f"v_{height}",
            kind="video",
            urls=[url],
            headers=v_headers,
            mime_type="video/mp4",
            codecs=vcodec,
            bandwidth=bw,
            width=width or None,
            height=height,
        )

    videos = sorted(by_height.values(), key=lambda t: (t.height or 0, t.bandwidth))
    if not videos:
        return None

    return HlsSession(
        session_id=session_id,
        platform="YOUTUBE",
        external_id=external_id,
        source_url=target_url,
        audio=audio_track,
        videos=videos,
        expires_at=time.monotonic() + ttl_seconds,
    )


@dataclass
class StreamResolver:
    platform_args_fn: Callable[[str], list[str]]
    bilibili_sessdata_fn: Callable[[], str | None] = lambda: None
    ttl_seconds: int = 1500
    _cache: dict[tuple[str, str], ResolvedStream] = field(default_factory=dict)
    _hls_cache: dict[tuple[str, str], HlsSession] = field(default_factory=dict)
    _hls_by_sid: dict[str, HlsSession] = field(default_factory=dict)
    _segment_cache: SegmentCache = field(default_factory=SegmentCache)
    _warmup_executor: ThreadPoolExecutor = field(
        default_factory=lambda: ThreadPoolExecutor(
            max_workers=4,
            thread_name_prefix="lexiflow-hls-warmup",
        )
    )
    _warmup_inflight: set[tuple[str, str]] = field(default_factory=set)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def invalidate(self, platform: str, key_target: str) -> None:
        with self._lock:
            key = (platform.upper(), key_target)
            self._cache.pop(key, None)
            old_hls = self._hls_cache.pop(key, None)
            if old_hls is not None:
                self._hls_by_sid.pop(old_hls.session_id, None)
                self._segment_cache.invalidate_session(old_hls.session_id)

    def resolve(
        self,
        platform: str,
        external_id: str,
        source_url: str,
        force_refresh: bool = False,
    ) -> ResolvedStream:
        normalized = (platform or "").strip().upper()
        if normalized not in {"YOUTUBE", "BILIBILI"}:
            raise ValueError(f"Unsupported stream platform: {platform}")
        target_url = build_target_url(normalized, external_id, source_url)
        cache_key = (normalized, (external_id or target_url).strip())

        now = time.monotonic()
        if not force_refresh:
            with self._lock:
                cached = self._cache.get(cache_key)
                if cached and cached.expires_at > now:
                    return cached

        resolved: ResolvedStream | None = None
        if normalized == "BILIBILI":
            bvid, page = parse_bilibili_target(external_id, source_url)
            try:
                resolved = resolve_bilibili_durl_mp4(
                    bvid=bvid,
                    page=page,
                    sessdata=self.bilibili_sessdata_fn(),
                    ttl_seconds=self.ttl_seconds,
                )
            except Exception as exc:
                LOG.debug("Bilibili direct playurl probe fallback for %s: %s", bvid, exc)

        if resolved is None:
            resolved = resolve_via_ytdlp(
                normalized,
                target_url,
                self.platform_args_fn(normalized),
                ttl_seconds=self.ttl_seconds,
            )

        with self._lock:
            self._cache[cache_key] = resolved
        return resolved

    def resolve_hls(
        self,
        platform: str,
        external_id: str,
        source_url: str,
        force_refresh: bool = False,
    ) -> HlsSession | None:
        normalized = (platform or "").strip().upper()
        if normalized not in {"YOUTUBE", "BILIBILI"}:
            raise ValueError(f"Unsupported stream platform: {platform}")
        target_url = build_target_url(normalized, external_id, source_url)
        cache_key = (normalized, (external_id or target_url).strip())
        sid = _make_session_id(normalized, external_id, target_url)

        now = time.monotonic()
        if not force_refresh:
            with self._lock:
                cached = self._hls_cache.get(cache_key)
                if cached and cached.expires_at > now:
                    return cached

        session: HlsSession | None = None
        if normalized == "BILIBILI":
            bvid, page = parse_bilibili_target(external_id, source_url)
            try:
                session = resolve_bilibili_dash_session(
                    session_id=sid,
                    bvid=bvid,
                    page=page,
                    source_url=target_url,
                    sessdata=self.bilibili_sessdata_fn(),
                    ttl_seconds=self.ttl_seconds,
                )
            except Exception as exc:
                LOG.warning("Bilibili DASH resolve failed (%s): %s", bvid, exc)
        else:
            session = resolve_youtube_dash_session(
                session_id=sid,
                external_id=external_id,
                target_url=target_url,
                platform_args=self.platform_args_fn(normalized),
                ttl_seconds=self.ttl_seconds,
            )

        if session is None:
            return None

        with self._lock:
            prev = self._hls_cache.get(cache_key)
            if prev is not None:
                # Preserve already-parsed track segment offsets if URLs refreshed
                for new_t in [session.audio, *session.videos]:
                    old_t = prev.get_track(new_t.track_id)
                    if old_t is not None and old_t.segments is not None:
                        new_t.init_range = old_t.init_range
                        new_t.sidx_range = old_t.sidx_range
                        new_t.segments = old_t.segments
            self._hls_cache[cache_key] = session
            self._hls_by_sid[session.session_id] = session
        return session

    def get_hls_session(self, sid: str) -> HlsSession | None:
        with self._lock:
            return self._hls_by_sid.get(sid)

    def ensure_track_parsed(self, session: HlsSession, track: DashMediaTrack) -> list[SegmentRange]:
        if track.segments is not None:
            return track.segments
        with track.lock:
            if track.segments is not None:
                return track.segments
            probe_end = track.sidx_range[1] if track.sidx_range else 16383
            probe_end = max(probe_end, 4095)
            status, buf = _fetch_upstream_bytes(track.urls, track.headers, 0, probe_end)
            if status >= 400 or not buf:
                raise RuntimeError(f"Failed to probe sidx header ({status})")
            try:
                init_range, sidx_range, segments = parse_bmff_sidx(buf)
            except IncompleteSidxError as inc:
                next_start = len(buf)
                if inc.needed_end >= next_start:
                    st2, tail = _fetch_upstream_bytes(
                        track.urls,
                        track.headers,
                        next_start,
                        inc.needed_end,
                    )
                    if st2 >= 400 or not tail:
                        raise RuntimeError(f"Failed to complete sidx box ({st2})")
                    buf = buf + tail
                init_range, sidx_range, segments = parse_bmff_sidx(buf)
            track.init_range = init_range
            track.sidx_range = sidx_range
            track.segments = segments
            self._segment_cache.put(
                (session.session_id, track.track_id, -1),
                buf[: init_range[1] + 1],
            )
            return segments

    def fetch_hls_segment(self, session: HlsSession, track: DashMediaTrack, idx: int) -> bytes:
        segments = self.ensure_track_parsed(session, track)
        if idx == -1:
            assert track.init_range is not None
            byte_start, byte_end = track.init_range
        elif 0 <= idx < len(segments):
            seg = segments[idx]
            byte_start, byte_end = seg.start, seg.end
        else:
            raise IndexError(f"Segment index out of range: {idx}")

        cache_key = (session.session_id, track.track_id, idx)

        def _do_fetch() -> bytes:
            status, payload = _fetch_upstream_bytes(track.urls, track.headers, byte_start, byte_end)
            if status in {403, 410}:
                refreshed = self.resolve_hls(
                    session.platform,
                    session.external_id,
                    session.source_url,
                    force_refresh=True,
                )
                if refreshed is not None:
                    ref_track = refreshed.get_track(track.track_id)
                    if ref_track is not None:
                        status, payload = _fetch_upstream_bytes(
                            ref_track.urls,
                            ref_track.headers,
                            byte_start,
                            byte_end,
                        )
            if status >= 400 or not payload:
                raise RuntimeError(f"Upstream rejected segment {idx} ({status})")
            return payload

        data = self._segment_cache.get_or_fetch(cache_key, _do_fetch)

        # Prefetch upcoming segments asynchronously
        next_start = 0 if idx == -1 else idx + 1
        for ahead in range(next_start, min(len(segments), next_start + 2)):
            ahead_seg = segments[ahead]
            ahead_key = (session.session_id, track.track_id, ahead)
            self._segment_cache.prefetch(
                ahead_key,
                lambda s=ahead_seg, t=track, sess=session, i=ahead: self._prefetch_one(sess, t, i, s.start, s.end),
            )
        return data

    def _prefetch_one(
        self,
        session: HlsSession,
        track: DashMediaTrack,
        idx: int,
        start: int,
        end: int,
    ) -> bytes:
        status, payload = _fetch_upstream_bytes(track.urls, track.headers, start, end)
        if status >= 400 or not payload:
            raise RuntimeError(f"Prefetch segment {idx} failed ({status})")
        return payload

    def warmup_async(self, platform: str, external_id: str, source_url: str) -> None:
        normalized = (platform or "").strip().upper()
        if normalized not in {"YOUTUBE", "BILIBILI"}:
            return
        target_url = build_target_url(normalized, external_id, source_url)
        key = (normalized, (external_id or target_url).strip())
        with self._lock:
            if key in self._warmup_inflight:
                return
            self._warmup_inflight.add(key)

        def _worker() -> None:
            try:
                session = self.resolve_hls(normalized, external_id, source_url, force_refresh=False)
                if session is None:
                    self.resolve(normalized, external_id, source_url, force_refresh=False)
                    return
                starter_video = session.videos[0]
                self._warmup_executor.submit(self._warm_track_head, session, session.audio)
                self._warmup_executor.submit(self._warm_track_head, session, starter_video)
                if len(session.videos) > 1:
                    hd_track = next(
                        (v for v in session.videos if (v.height or 0) >= 720),
                        session.videos[-1],
                    )
                    if hd_track is not starter_video:
                        self._warmup_executor.submit(self.ensure_track_parsed, session, hd_track)
            except Exception as exc:
                LOG.debug("warmup failed (%s %s): %s", normalized, external_id, exc)
            finally:
                with self._lock:
                    self._warmup_inflight.discard(key)

        self._warmup_executor.submit(_worker)

    def _warm_track_head(self, session: HlsSession, track: DashMediaTrack) -> None:
        try:
            segs = self.ensure_track_parsed(session, track)
            if segs:
                self.fetch_hls_segment(session, track, 0)
        except Exception as exc:
            LOG.debug("track head warmup failed (%s %s): %s", session.session_id, track.track_id, exc)


def make_handler_class(
    resolver: StreamResolver,
    config: StreamProxyConfig,
    bilibili_subtitles: Callable[[str, bool], bytes | None] | None = None,
) -> type[BaseHTTPRequestHandler]:
    subtitle_path = "/subtitle/bilibili"
    loopback_hosts = ("localhost", "127.0.0.1", "::1")
    subtitle_enabled = bilibili_subtitles is not None and config.host in loopback_hosts
    subtitle_lock = threading.Lock()

    class LocalStreamProxyHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def handle(self) -> None:
            try:
                super().handle()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                self.close_connection = True

        def log_message(self, format: str, *args: Any) -> None:
            LOG.debug("proxy %s - %s", self.address_string(), format % args)

        def _subtitle_origin(self) -> str | None:
            origin = self.headers.get("Origin", "")
            try:
                source = urlparse(origin)
                host = urlparse("//" + self.headers.get("Host", "")).hostname
            except ValueError:
                return None
            if host not in loopback_hosts or self.client_address[0] not in loopback_hosts:
                return None
            if origin in config.subtitle_origins or (
                source.scheme in {"http", "https"} and source.hostname in loopback_hosts
            ):
                return origin
            return None

        def _send_cors_headers(self) -> None:
            if urlparse(self.path).path == subtitle_path:
                self.send_header("Vary", "Origin")
                origin = self._subtitle_origin()
                if origin:
                    self.send_header("Access-Control-Allow-Origin", origin)
                    self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
                    self.send_header("Access-Control-Allow-Headers", "Content-Type")
                    self.send_header("Access-Control-Allow-Private-Network", "true")
                return
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Range, Content-Type, Accept")
            self.send_header(
                "Access-Control-Expose-Headers",
                "Content-Length, Content-Range, Accept-Ranges, Content-Type",
            )
            self.send_header("Access-Control-Allow-Private-Network", "true")

        def _write_bytes(
            self,
            status: int,
            body: bytes,
            content_type: str,
            cache_control: str = "no-store",
            keep_alive: bool = True,
        ) -> None:
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", cache_control)
            self.send_header("Connection", "keep-alive" if keep_alive else "close")
            self.end_headers()
            self.close_connection = not keep_alive
            if self.command != "HEAD" and body:
                try:
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    self.close_connection = True

        def _write_json(self, status: int, payload: dict[str, Any], keep_alive: bool = True) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self._write_bytes(
                status,
                body,
                "application/json; charset=utf-8",
                cache_control="no-store",
                keep_alive=keep_alive,
            )

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            self.close_connection = False

        def do_HEAD(self) -> None:
            self._handle_request(send_body=False)

        def do_GET(self) -> None:
            self._handle_request(send_body=True)

        def do_POST(self) -> None:
            if self.path != subtitle_path or not subtitle_enabled or bilibili_subtitles is None:
                self._write_json(404, {"error": "本机伴侣未启用 B 站字幕功能"}, keep_alive=False)
                return
            if self._subtitle_origin() is None:
                self._write_json(403, {"error": "当前网页未获本机字幕权限"}, keep_alive=False)
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 1024 or self.headers.get_content_type() != "application/json":
                    raise ValueError()
                params = json.loads(self.rfile.read(size))
                if not isinstance(params, dict):
                    raise ValueError()
                target = params.get("externalId")
                caption_only = params.get("captionOnly")
                if not isinstance(target, str) or not re.fullmatch(r"BV[0-9A-Za-z]{10}(?::[1-9][0-9]{0,2})?", target):
                    raise ValueError()
                if not isinstance(caption_only, bool):
                    raise ValueError()
            except (ValueError, UnicodeError):
                self._write_json(400, {"error": "B 站视频或分 P 信息无效"}, keep_alive=False)
                return
            if not subtitle_lock.acquire(blocking=False):
                self._write_json(409, {"error": "本机正在处理另一条视频的字幕，请稍后重试"}, keep_alive=False)
                return
            try:
                subtitle = bilibili_subtitles(build_target_url("BILIBILI", target, ""), caption_only)
            except Exception:
                LOG.warning("Bilibili companion subtitle processing failed for %s", target)
                self._write_json(502, {"error": "本机字幕处理失败，请检查 B 站访问或本机语音识别模型"}, keep_alive=False)
            else:
                if subtitle is None:
                    self._write_json(404, {"error": "本机未找到可用的英文字幕，请使用顶部的音轨识别"}, keep_alive=False)
                else:
                    self._write_bytes(200, subtitle, "application/x-subrip; charset=utf-8", keep_alive=False)
            finally:
                subtitle_lock.release()

        def _handle_request(self, send_body: bool) -> None:
            parsed = urlparse(self.path)
            if parsed.path == "/health":
                self._write_json(
                    200,
                    {
                        "ok": True,
                        "version": "1.2.0",
                        "port": config.port,
                        "platforms": ["YOUTUBE", "BILIBILI"],
                        "ytDlp": True,
                        "hls": True,
                        "bilibiliSubtitles": subtitle_enabled and (
                            not self.headers.get("Origin") or self._subtitle_origin() is not None
                        ),
                    },
                )
                return

            qs = parse_qs(parsed.query)

            if parsed.path == "/stream/warmup":
                platform = (qs.get("platform", [""])[0] or "").strip().upper()
                external_id = (qs.get("externalId", [""])[0] or "").strip()
                source_url = (qs.get("sourceUrl", [""])[0] or "").strip()
                try:
                    resolver.warmup_async(platform, external_id, source_url)
                    self._write_json(200, {"ok": True, "warming": True})
                except Exception as exc:
                    self._write_json(400, {"ok": False, "error": str(exc)})
                return

            if parsed.path == "/stream/hls/master.m3u8":
                self._handle_hls_master(qs)
                return

            if parsed.path == "/stream/hls/track.m3u8":
                self._handle_hls_track(qs)
                return

            if parsed.path == "/stream/hls/seg":
                self._handle_hls_segment(qs, send_body)
                return

            if parsed.path != "/stream/play":
                self._write_json(404, {"ok": False, "error": "Not found"})
                return

            platform = (qs.get("platform", [""])[0] or "").strip().upper()
            external_id = (qs.get("externalId", [""])[0] or "").strip()
            source_url = (qs.get("sourceUrl", [""])[0] or "").strip()

            try:
                stream = resolver.resolve(platform, external_id, source_url, force_refresh=False)
            except Exception as exc:
                LOG.warning("stream resolve failed (%s %s): %s", platform, external_id, exc)
                self._write_json(502, {"ok": False, "error": str(exc)})
                return

            upstream_headers = dict(stream.headers)
            raw_range_header = self.headers.get("Range")
            effective_range = _bound_range_header(raw_range_header) if send_body else raw_range_header
            if effective_range:
                upstream_headers["Range"] = effective_range

            try:
                upstream = self._open_upstream(stream, upstream_headers, send_body)
                if upstream.status_code in {403, 410}:
                    upstream.close()
                    stream = resolver.resolve(platform, external_id, source_url, force_refresh=True)
                    retry_headers = dict(stream.headers)
                    if effective_range:
                        retry_headers["Range"] = effective_range
                    upstream = self._open_upstream(stream, retry_headers, send_body)
            except Exception as exc:
                LOG.warning("upstream connect failed (%s %s): %s", platform, external_id, exc)
                self._write_json(502, {"ok": False, "error": "Failed to fetch upstream stream"})
                return

            try:
                if upstream.status_code >= 400:
                    self._write_json(
                        502,
                        {"ok": False, "error": f"Upstream rejected stream ({upstream.status_code})"},
                    )
                    return

                self.send_response(upstream.status_code)
                self._send_cors_headers()
                content_type = upstream.headers.get("Content-Type") or stream.mime_type or "video/mp4"
                self.send_header("Content-Type", content_type)
                self.send_header("Accept-Ranges", upstream.headers.get("Accept-Ranges") or "bytes")
                if upstream.headers.get("Content-Range"):
                    self.send_header("Content-Range", upstream.headers["Content-Range"])
                has_len = bool(upstream.headers.get("Content-Length"))
                if has_len:
                    self.send_header("Content-Length", upstream.headers["Content-Length"])
                self.send_header(
                    "Cache-Control",
                    "private, max-age=300" if upstream.status_code == 206 else "no-store",
                )
                self.send_header("Connection", "keep-alive" if has_len else "close")
                self.end_headers()
                self.close_connection = not has_len

                if send_body:
                    for chunk in upstream.iter_content(chunk_size=65536):
                        if not chunk:
                            continue
                        self.wfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
            except Exception as exc:
                LOG.warning("stream write interrupted (%s %s): %s", platform, external_id, exc)
            finally:
                upstream.close()

        def _handle_hls_master(self, qs: dict[str, list[str]]) -> None:
            platform = (qs.get("platform", [""])[0] or "").strip().upper()
            external_id = (qs.get("externalId", [""])[0] or "").strip()
            source_url = (qs.get("sourceUrl", [""])[0] or "").strip()
            try:
                session = resolver.resolve_hls(platform, external_id, source_url, force_refresh=False)
            except Exception as exc:
                LOG.warning("HLS master resolve failed (%s %s): %s", platform, external_id, exc)
                self._write_json(502, {"ok": False, "error": str(exc)})
                return
            if session is None:
                self._write_json(404, {"ok": False, "error": "DASH fMP4 stream unavailable"})
                return

            # Kick off immediate background prefetch of audio + starter video head
            resolver._warmup_executor.submit(resolver._warm_track_head, session, session.audio)
            resolver._warmup_executor.submit(resolver._warm_track_head, session, session.videos[0])

            sid_q = quote(session.session_id, safe="")
            audio_q = quote(session.audio.track_id, safe="")
            lines = [
                "#EXTM3U",
                "#EXT-X-VERSION:7",
                "#EXT-X-INDEPENDENT-SEGMENTS",
                (
                    f'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Default",'
                    f'DEFAULT=YES,AUTOSELECT=YES,URI="/stream/hls/track.m3u8?sid={sid_q}&track={audio_q}"'
                ),
            ]
            for video in session.videos:
                v_q = quote(video.track_id, safe="")
                res_attr = f",RESOLUTION={video.width}x{video.height}" if video.width and video.height else ""
                total_bw = video.bandwidth + session.audio.bandwidth
                lines.append(
                    f'#EXT-X-STREAM-INF:BANDWIDTH={total_bw}{res_attr},'
                    f'CODECS="{video.codecs},{session.audio.codecs}",AUDIO="aac"'
                )
                lines.append(f"/stream/hls/track.m3u8?sid={sid_q}&track={v_q}")

            body = ("\n".join(lines) + "\n").encode("utf-8")
            self._write_bytes(
                200,
                body,
                "application/vnd.apple.mpegurl; charset=utf-8",
                cache_control="private, max-age=60",
            )

        def _handle_hls_track(self, qs: dict[str, list[str]]) -> None:
            sid = (qs.get("sid", [""])[0] or "").strip()
            track_id = (qs.get("track", [""])[0] or "").strip()
            session = resolver.get_hls_session(sid)
            if session is None:
                self._write_json(404, {"ok": False, "error": "Unknown HLS session"})
                return
            track = session.get_track(track_id)
            if track is None:
                self._write_json(404, {"ok": False, "error": "Unknown HLS track"})
                return

            try:
                segments = resolver.ensure_track_parsed(session, track)
            except Exception as exc:
                LOG.warning("HLS track sidx parse failed (%s %s): %s", sid, track_id, exc)
                self._write_json(502, {"ok": False, "error": str(exc)})
                return

            max_dur = max(1, math.ceil(max(seg.duration for seg in segments)))
            sid_q = quote(sid, safe="")
            t_q = quote(track_id, safe="")
            lines = [
                "#EXTM3U",
                "#EXT-X-VERSION:7",
                f"#EXT-X-TARGETDURATION:{max_dur}",
                "#EXT-X-MEDIA-SEQUENCE:0",
                "#EXT-X-PLAYLIST-TYPE:VOD",
                "#EXT-X-INDEPENDENT-SEGMENTS",
                f'#EXT-X-MAP:URI="/stream/hls/seg?sid={sid_q}&track={t_q}&idx=-1"',
            ]
            for idx, seg in enumerate(segments):
                lines.append(f"#EXTINF:{seg.duration:.6f},")
                lines.append(f"/stream/hls/seg?sid={sid_q}&track={t_q}&idx={idx}")
            lines.append("#EXT-X-ENDLIST")

            body = ("\n".join(lines) + "\n").encode("utf-8")
            self._write_bytes(
                200,
                body,
                "application/vnd.apple.mpegurl; charset=utf-8",
                cache_control="private, max-age=300",
            )

        def _handle_hls_segment(self, qs: dict[str, list[str]], send_body: bool) -> None:
            sid = (qs.get("sid", [""])[0] or "").strip()
            track_id = (qs.get("track", [""])[0] or "").strip()
            raw_idx = (qs.get("idx", [""])[0] or "").strip()
            try:
                idx = int(raw_idx)
            except ValueError:
                self._write_json(400, {"ok": False, "error": "Invalid segment index"})
                return

            session = resolver.get_hls_session(sid)
            if session is None:
                self._write_json(404, {"ok": False, "error": "Unknown HLS session"})
                return
            track = session.get_track(track_id)
            if track is None:
                self._write_json(404, {"ok": False, "error": "Unknown HLS track"})
                return

            try:
                if not send_body:
                    segments = resolver.ensure_track_parsed(session, track)
                    if idx == -1 and track.init_range:
                        length = track.init_range[1] - track.init_range[0] + 1
                    elif 0 <= idx < len(segments):
                        length = segments[idx].end - segments[idx].start + 1
                    else:
                        self._write_json(404, {"ok": False, "error": "Segment index out of range"})
                        return
                    self.send_response(200)
                    self._send_cors_headers()
                    self.send_header("Content-Type", track.mime_type)
                    self.send_header("Content-Length", str(length))
                    self.send_header("Cache-Control", "private, max-age=600")
                    self.send_header("Connection", "keep-alive")
                    self.end_headers()
                    self.close_connection = False
                    return

                payload = resolver.fetch_hls_segment(session, track, idx)
            except IndexError:
                self._write_json(404, {"ok": False, "error": "Segment index out of range"})
                return
            except Exception as exc:
                LOG.warning("HLS segment fetch failed (%s %s idx=%s): %s", sid, track_id, idx, exc)
                self._write_json(502, {"ok": False, "error": str(exc)})
                return

            try:
                self._write_bytes(
                    200,
                    payload,
                    track.mime_type,
                    cache_control="private, max-age=600",
                    keep_alive=True,
                )
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

        @staticmethod
        def _open_upstream(
            stream: ResolvedStream,
            headers: dict[str, str],
            send_body: bool,
        ) -> requests.Response:
            method = "GET" if send_body else "HEAD"
            current_request = getattr(requests, "request", None)
            use_patched = (
                _DEFAULT_REQUESTS_REQUEST is not None
                and current_request is not _DEFAULT_REQUESTS_REQUEST
            )
            last_exc: Exception | None = None
            for attempt in range(2):
                try:
                    if use_patched:
                        return current_request(
                            method,
                            stream.url,
                            headers=headers,
                            stream=True,
                            timeout=(8, 30),
                            allow_redirects=True,
                        )
                    is_bilibili = headers.get("Referer", "").startswith("https://www.bilibili.com")
                    session = _get_bilibili_session() if is_bilibili else _get_upstream_session()
                    return session.request(
                        method,
                        stream.url,
                        headers=headers,
                        stream=True,
                        timeout=(8, 30),
                        allow_redirects=True,
                    )
                except (requests.RequestException, OSError) as exc:
                    last_exc = exc
                    if attempt == 0:
                        LOG.warning("upstream request transient error, retrying: %s", exc)
                        continue
                    raise
            raise RuntimeError(f"Upstream request failed: {last_exc}")

    return LocalStreamProxyHandler


def start_local_stream_proxy_in_background(
    platform_args_fn: Callable[[str], list[str]],
    bilibili_sessdata_fn: Callable[[], str | None] = lambda: None,
    config: StreamProxyConfig | None = None,
    bilibili_subtitles: Callable[[str, bool], bytes | None] | None = None,
) -> ThreadingHTTPServer | None:
    cfg = config or StreamProxyConfig()
    if not cfg.enabled:
        LOG.info("local stream proxy disabled via LEXIFLOW_STREAM_PROXY_ENABLED")
        return None
    resolver = StreamResolver(
        platform_args_fn=platform_args_fn,
        bilibili_sessdata_fn=bilibili_sessdata_fn,
        ttl_seconds=cfg.cache_ttl_seconds,
    )
    handler_cls = make_handler_class(resolver, cfg, bilibili_subtitles)
    try:
        server = ThreadingHTTPServer((cfg.host, cfg.port), handler_cls)
        server.daemon_threads = True
    except OSError as exc:
        LOG.warning("could not start local stream proxy on %s:%s (%s)", cfg.host, cfg.port, exc)
        return None

    thread = threading.Thread(
        target=server.serve_forever,
        name="lexiflow-local-stream-proxy",
        daemon=True,
    )
    thread.start()
    LOG.info("local stream proxy listening on http://%s:%s", cfg.host, cfg.port)
    return server


if __name__ == "__main__":
    from worker import generate_bilibili_companion_subtitles

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    srv = start_local_stream_proxy_in_background(
        platform_args_fn=lambda platform: (
            ["--extractor-args", "youtube:player_client=android,web"]
            if platform == "YOUTUBE"
            else ["--add-header", "Referer: https://www.bilibili.com/"]
        ),
        bilibili_sessdata_fn=lambda: os.getenv("LEXIFLOW_BILIBILI_SESSDATA", "").strip() or None,
        bilibili_subtitles=generate_bilibili_companion_subtitles,
    )
    if srv is not None:
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            srv.shutdown()
            srv.server_close()

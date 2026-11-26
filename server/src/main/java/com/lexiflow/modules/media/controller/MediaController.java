package com.lexiflow.modules.media.controller;

import com.lexiflow.common.exception.BusinessException;
import com.lexiflow.common.result.Result;
import com.lexiflow.common.result.ResultCode;
import com.lexiflow.infra.asyncjob.vo.AsyncJobVo;
import com.lexiflow.infra.security.UserContext;
import com.lexiflow.infra.security.JwtUtils;
import com.lexiflow.infra.storage.StorageProvider;
import com.lexiflow.modules.media.MediaProperties;
import com.lexiflow.modules.media.entity.MediaItemEntity;
import com.lexiflow.modules.media.dto.ImportExternalMediaRequest;
import com.lexiflow.modules.media.dto.UpdateBilibiliCredentialRequest;
import com.lexiflow.modules.media.dto.UpdateCueTranslationRequest;
import com.lexiflow.modules.media.model.SubtitleSource;
import com.lexiflow.modules.media.service.MediaService;
import com.lexiflow.modules.media.service.UserMediaCredentialService;
import com.lexiflow.modules.media.util.ByteRange;
import com.lexiflow.modules.media.vo.BilibiliCredentialStatusVo;
import com.lexiflow.modules.media.vo.DownloadRouteDescriptorVo;
import com.lexiflow.modules.media.vo.MediaCueVo;
import com.lexiflow.modules.media.vo.MediaCueTranslationVo;
import com.lexiflow.modules.media.vo.MediaDetailVo;
import com.lexiflow.modules.media.vo.MediaPlaybackVo;
import com.lexiflow.modules.media.vo.SubtitleUploadVo;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.util.StreamUtils;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.net.ProxySelector;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;

@Tag(name = "10. 视频精听素材", description = "本地视频、字幕与播放接口")
@RestController
@RequestMapping("/api/media")
@RequiredArgsConstructor
public class MediaController {

    private final MediaService mediaService;
    private final UserMediaCredentialService userMediaCredentialService;
    private final MediaProperties mediaProperties;
    private final JwtUtils jwtUtils;
    private final StorageProvider storageProvider;
    private final HttpClient streamProxyClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .proxy(ProxySelector.of(null))
            .build();

    @Operation(summary = "查询当前用户的视频列表")
    @GetMapping
    public Result<List<MediaDetailVo>> list() {
        return Result.success(mediaService.list(UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "导入外部视频链接")
    @PostMapping("/external")
    public Result<MediaDetailVo> importExternal(@Valid @RequestBody ImportExternalMediaRequest request) {
        return Result.success(mediaService.importExternal(request, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "查询视频组合信息")
    @GetMapping("/{mediaId}")
    public Result<MediaDetailVo> detail(@PathVariable String mediaId) {
        return Result.success(mediaService.detail(mediaId, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "加载 B站视频公开的英文字幕")
    @PostMapping("/{mediaId}/platform-subtitles")
    public Result<MediaDetailVo> loadPlatformSubtitle(@PathVariable String mediaId) {
        return Result.success(mediaService.loadPlatformSubtitle(mediaId, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "获取 B站视频非侵入外部下载路由信息")
    @GetMapping("/{mediaId}/download-route")
    public Result<DownloadRouteDescriptorVo> downloadRoute(
            @PathVariable String mediaId,
            @RequestParam(value = "page", required = false) Integer page) {
        return Result.success(mediaService.downloadRoute(mediaId, page, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "查询播放器配置")
    @GetMapping("/{mediaId}/playback")
    public Result<MediaPlaybackVo> playback(@PathVariable String mediaId) {
        return Result.success(mediaService.playback(mediaId, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "按时间顺序查询字幕")
    @GetMapping("/{mediaId}/cues")
    public Result<List<MediaCueVo>> cues(@PathVariable String mediaId) {
        return Result.success(mediaService.cues(mediaId, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "查询已经生成的字幕译文")
    @GetMapping("/{mediaId}/cue-translations")
    public Result<List<MediaCueTranslationVo>> cueTranslations(@PathVariable String mediaId) {
        return Result.success(mediaService.cueTranslations(mediaId, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "查询视频处理任务")
    @GetMapping("/{mediaId}/jobs")
    public Result<List<AsyncJobVo>> jobs(@PathVariable String mediaId) {
        return Result.success(mediaService.jobs(mediaId, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "上传 SRT 或 WebVTT 字幕")
    @PostMapping(value = "/{mediaId}/subtitles", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<SubtitleUploadVo> uploadSubtitle(
            @PathVariable String mediaId,
            @RequestParam("file") MultipartFile file,
            @RequestParam(defaultValue = "en") String language
    ) {
        return Result.success(mediaService.uploadSubtitle(
                mediaId, file, language, SubtitleSource.UPLOAD, UserContext.requireCurrentUserId()
        ));
    }

    @Operation(summary = "重新执行本地视频处理流水线")
    @PostMapping("/{mediaId}/reprocess")
    public Result<AsyncJobVo> reprocess(@PathVariable String mediaId) {
        return Result.success(mediaService.reprocess(mediaId, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "修复平台字幕的断句，不重新下载媒体")
    @PostMapping("/{mediaId}/repair-platform-sentences")
    public Result<SubtitleUploadVo> repairPlatformSentences(@PathVariable String mediaId) {
        return Result.success(mediaService.repairPlatformSentences(
                mediaId, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "开始或重试当前字幕轨道的中文翻译")
    @PostMapping("/{mediaId}/translation")
    public Result<AsyncJobVo> translate(@PathVariable String mediaId) {
        return Result.success(mediaService.translate(mediaId, UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "人工修订单句字幕中文译文并记录反馈")
    @PutMapping("/{mediaId}/cues/{cueId}/translation")
    public Result<MediaCueTranslationVo> updateCueTranslation(
            @PathVariable String mediaId,
            @PathVariable Long cueId,
            @Valid @RequestBody UpdateCueTranslationRequest request
    ) {
        return Result.success(mediaService.updateCueTranslation(
                mediaId, cueId, request, UserContext.requireCurrentUserId()
        ));
    }

    @Operation(summary = "查询当前账号 B 站可选 SESSDATA 配置状态")
    @GetMapping("/credentials/bilibili")
    public Result<BilibiliCredentialStatusVo> getBilibiliCredentialStatus() {
        return Result.success(userMediaCredentialService.getBilibiliStatus(UserContext.requireCurrentUserId()));
    }

    @Operation(summary = "保存当前账号 B 站可选 SESSDATA（AES-GCM 加密）")
    @PutMapping("/credentials/bilibili")
    public Result<BilibiliCredentialStatusVo> saveBilibiliCredential(
            @Valid @RequestBody UpdateBilibiliCredentialRequest request
    ) {
        return Result.success(userMediaCredentialService.saveBilibiliSessdata(
                UserContext.requireCurrentUserId(), request.sessdata()
        ));
    }

    @Operation(summary = "清除当前账号 B 站可选 SESSDATA")
    @DeleteMapping("/credentials/bilibili")
    public Result<BilibiliCredentialStatusVo> deleteBilibiliCredential() {
        return Result.success(userMediaCredentialService.deleteBilibiliSessdata(
                UserContext.requireCurrentUserId()
        ));
    }

    @Operation(summary = "同源缓存代理读取防盗链视频封面")
    @GetMapping("/{mediaId}/cover")
    public void cover(@PathVariable String mediaId,
                      @RequestParam(value = "access", required = false) String access,
                      HttpServletResponse response) throws IOException {
        Long userId = access == null ? UserContext.requireCurrentUserId()
                : jwtUtils.mediaStreamUserId(access, mediaId);
        if (userId == null) {
            response.setStatus(HttpStatus.NOT_FOUND.value());
            return;
        }
        MediaItemEntity media = mediaService.requireOwned(mediaId, userId);
        String cacheKey = "media/covers/" + media.getPublicId() + ".jpg";
        if (storageProvider.exists(cacheKey)) {
            response.setHeader(HttpHeaders.CACHE_CONTROL, "public, max-age=86400");
            response.setContentType(MediaType.IMAGE_JPEG_VALUE);
            try (InputStream input = storageProvider.open(cacheKey)) {
                StreamUtils.copy(input, response.getOutputStream());
            }
            return;
        }
        var cover = mediaService.fetchCoverImage(media.getCoverUrl());
        if (cover == null) {
            response.setStatus(HttpStatus.NOT_FOUND.value());
            return;
        }
        try (var bytesIn = new java.io.ByteArrayInputStream(cover.bytes())) {
            storageProvider.store(cacheKey, bytesIn, cover.bytes().length, cover.contentType());
        } catch (Exception ignored) {
            // Serving the fetched cover directly even if local cache write fails.
        }
        response.setHeader(HttpHeaders.CACHE_CONTROL, "public, max-age=86400");
        response.setContentType(cover.contentType());
        response.setContentLength(cover.bytes().length);
        response.getOutputStream().write(cover.bytes());
    }

    @Operation(summary = "获取同源外部流播放地址")
    @GetMapping("/{mediaId}/stream-urls")
    public Result<Map<String, String>> streamUrls(@PathVariable String mediaId) {
        Long userId = UserContext.requireCurrentUserId();
        mediaService.requireOwned(mediaId, userId);
        String access = jwtUtils.generateMediaStreamToken(userId, mediaId);
        String suffix = access == null ? "" : "?access=" + urlEncode(access);
        return Result.success(Map.of(
                "hlsUrl", "/api/media/" + mediaId + "/stream/hls/master.m3u8" + suffix,
                "playUrl", "/api/media/" + mediaId + "/stream/play" + suffix
        ));
    }

    @Operation(summary = "同源代理外部视频 HLS 主清单")
    @GetMapping("/{mediaId}/stream/hls/master.m3u8")
    public void streamHlsMaster(@PathVariable String mediaId,
                                @RequestParam(value = "access", required = false) String access,
                                HttpServletResponse response) throws IOException {
        MediaItemEntity media = resolveOwnedForStream(mediaId, access);
        String target = streamProxyBase() + "/stream/hls/master.m3u8?" + buildExternalQuery(media);
        proxyM3u8(target, "/stream/hls/track.m3u8?", "track.m3u8?", access, response);
    }

    @Operation(summary = "同源代理外部视频 HLS 分轨清单")
    @GetMapping("/{mediaId}/stream/hls/track.m3u8")
    public void streamHlsTrack(@PathVariable String mediaId,
                               @RequestParam("sid") String sid,
                               @RequestParam("track") String track,
                               @RequestParam(value = "access", required = false) String access,
                               HttpServletResponse response) throws IOException {
        resolveOwnedForStream(mediaId, access);
        String target = streamProxyBase() + "/stream/hls/track.m3u8?sid=" + urlEncode(sid)
                + "&track=" + urlEncode(track);
        proxyM3u8(target, "/stream/hls/seg?", "seg?", access, response);
    }

    @Operation(summary = "同源代理外部视频 HLS 分片")
    @GetMapping("/{mediaId}/stream/hls/seg")
    public void streamHlsSeg(@PathVariable String mediaId,
                             @RequestParam("sid") String sid,
                             @RequestParam("track") String track,
                             @RequestParam("idx") String idx,
                             @RequestParam(value = "access", required = false) String access,
                             HttpServletResponse response) throws IOException {
        resolveOwnedForStream(mediaId, access);
        String target = streamProxyBase() + "/stream/hls/seg?sid=" + urlEncode(sid)
                + "&track=" + urlEncode(track) + "&idx=" + urlEncode(idx);
        proxyUpstreamStream(target, null, response);
    }

    @Operation(summary = "同源代理外部视频直通流播放")
    @GetMapping("/{mediaId}/stream/play")
    public void streamExternalPlay(@PathVariable String mediaId,
                                   @RequestParam(value = "access", required = false) String access,
                                   HttpServletRequest request,
                                   HttpServletResponse response) throws IOException {
        MediaItemEntity media = resolveOwnedForStream(mediaId, access);
        String target = streamProxyBase() + "/stream/play?" + buildExternalQuery(media);
        proxyUpstreamStream(target, request.getHeader(HttpHeaders.RANGE), response);
    }

    private MediaItemEntity resolveOwnedForStream(String mediaId, String access) {
        Long userId = (access == null || access.isBlank()) ? UserContext.requireCurrentUserId()
                : jwtUtils.mediaStreamUserId(access, mediaId);
        if (userId == null) throw new BusinessException(ResultCode.MEDIA_NOT_FOUND);
        return mediaService.requireOwned(mediaId, userId);
    }

    private String streamProxyBase() {
        String base = mediaProperties.getStreamProxyBaseUrl();
        return (base == null || base.isBlank() ? "http://127.0.0.1:18765" : base).replaceAll("/+$", "");
    }

    private static String buildExternalQuery(MediaItemEntity media) {
        return "platform=" + urlEncode(media.getPlatform())
                + "&externalId=" + urlEncode(media.getExternalId())
                + "&sourceUrl=" + urlEncode(media.getSourceUrl());
    }

    private static String urlEncode(String value) {
        return URLEncoder.encode(value == null ? "" : value, StandardCharsets.UTF_8);
    }

    private void proxyM3u8(String targetUrl, String fromPrefix, String toPrefix,
                           String access, HttpServletResponse response) throws IOException {
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(targetUrl))
                    .timeout(Duration.ofSeconds(30))
                    .GET()
                    .build();
            HttpResponse<byte[]> upstream = streamProxyClient.send(req, HttpResponse.BodyHandlers.ofByteArray());
            response.setStatus(upstream.statusCode());
            if (upstream.statusCode() >= 400) {
                response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                response.getOutputStream().write(upstream.body());
                return;
            }
            String text = new String(upstream.body(), StandardCharsets.UTF_8).replace(fromPrefix, toPrefix);
            if (access != null && !access.isBlank()) {
                String tokenParam = "&access=" + urlEncode(access);
                String targetName = java.util.regex.Pattern.quote(toPrefix.substring(0, toPrefix.length() - 1));
                text = text.replaceAll("(" + targetName + "\\?[^\"\\r\\n]+)", "$1" + tokenParam);
            }
            byte[] out = text.getBytes(StandardCharsets.UTF_8);
            response.setContentType("application/vnd.apple.mpegurl; charset=utf-8");
            response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
            response.setContentLength(out.length);
            response.getOutputStream().write(out);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            response.setStatus(HttpStatus.BAD_GATEWAY.value());
        } catch (IOException exception) {
            response.setStatus(HttpStatus.BAD_GATEWAY.value());
        }
    }

    private void proxyUpstreamStream(String targetUrl, String rangeHeader,
                                     HttpServletResponse response) throws IOException {
        try {
            HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(targetUrl))
                    .timeout(Duration.ofSeconds(45))
                    .GET();
            if (rangeHeader != null && !rangeHeader.isBlank()) {
                builder.header(HttpHeaders.RANGE, rangeHeader);
            }
            HttpResponse<InputStream> upstream = streamProxyClient.send(builder.build(),
                    HttpResponse.BodyHandlers.ofInputStream());
            try (InputStream body = upstream.body()) {
                response.setStatus(upstream.statusCode());
                upstream.headers().firstValue(HttpHeaders.CONTENT_TYPE)
                        .ifPresent(response::setContentType);
                upstream.headers().firstValue(HttpHeaders.ACCEPT_RANGES)
                        .ifPresent(v -> response.setHeader(HttpHeaders.ACCEPT_RANGES, v));
                upstream.headers().firstValue(HttpHeaders.CONTENT_RANGE)
                        .ifPresent(v -> response.setHeader(HttpHeaders.CONTENT_RANGE, v));
                upstream.headers().firstValue(HttpHeaders.CONTENT_LENGTH)
                        .ifPresent(v -> {
                            try {
                                response.setContentLengthLong(Long.parseLong(v));
                            } catch (NumberFormatException ignored) {}
                        });
                upstream.headers().firstValue(HttpHeaders.CACHE_CONTROL)
                        .ifPresent(v -> response.setHeader(HttpHeaders.CACHE_CONTROL, v));
                StreamUtils.copy(body, response.getOutputStream());
            }
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            response.setStatus(HttpStatus.BAD_GATEWAY.value());
        } catch (IOException exception) {
            response.setStatus(HttpStatus.BAD_GATEWAY.value());
        }
    }

    @Operation(summary = "支持 HTTP 单区间 Range 的音视频流")
    @GetMapping("/{mediaId}/stream")
    public void stream(@PathVariable String mediaId,
                       @RequestParam(value = "access", required = false) String access,
                       HttpServletRequest request,
                       HttpServletResponse response) throws IOException {
        Long userId = access == null ? UserContext.requireCurrentUserId()
                : jwtUtils.mediaStreamUserId(access, mediaId);
        if (userId == null) throw new BusinessException(ResultCode.MEDIA_NOT_FOUND);
        MediaItemEntity media = mediaService.requireOwned(mediaId, userId);
        if (media.getStorageKey() == null || media.getFileSize() == null) {
            throw new BusinessException(ResultCode.MEDIA_UPLOAD_CONFLICT);
        }

        ByteRange range;
        try {
            range = ByteRange.parse(request.getHeader(HttpHeaders.RANGE), media.getFileSize());
        } catch (BusinessException e) {
            response.setStatus(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE.value());
            response.setHeader(HttpHeaders.CONTENT_RANGE, "bytes */" + media.getFileSize());
            return;
        }

        response.setHeader(HttpHeaders.ACCEPT_RANGES, "bytes");
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        response.setContentType(media.getMimeType() == null
                ? MediaType.APPLICATION_OCTET_STREAM_VALUE : media.getMimeType());
        response.setContentLengthLong(range.length());
        if (range.partial()) {
            response.setStatus(HttpStatus.PARTIAL_CONTENT.value());
            response.setHeader(HttpHeaders.CONTENT_RANGE,
                    "bytes " + range.start() + "-" + range.end() + "/" + range.total());
        }
        try (InputStream input = storageProvider.openRange(
                media.getStorageKey(), range.start(), range.length())) {
            StreamUtils.copy(input, response.getOutputStream());
        }
    }

    @Operation(summary = "软删除视频")
    @DeleteMapping("/{mediaId}")
    public Result<Void> delete(@PathVariable String mediaId) {
        mediaService.softDelete(mediaId, UserContext.requireCurrentUserId());
        return Result.success();
    }
}

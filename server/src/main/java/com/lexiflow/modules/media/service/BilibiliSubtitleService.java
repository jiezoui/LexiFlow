package com.lexiflow.modules.media.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.lexiflow.common.exception.BusinessException;
import com.lexiflow.modules.media.MediaProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Locale;

@Service
public class BilibiliSubtitleService {
    private static final int MAX_RESPONSE_BYTES = 2_000_000;

    public enum PlatformSubtitleStatus {
        FOUND,
        LOGIN_REQUIRED,
        ONLY_NON_ENGLISH,
        NO_SUBTITLE
    }

    public record PlatformSubtitleResult(
            PlatformSubtitleStatus status,
            String language,
            byte[] srtContent,
            String message
    ) {
        public static PlatformSubtitleResult found(String language, byte[] srtContent) {
            return new PlatformSubtitleResult(PlatformSubtitleStatus.FOUND, language, srtContent, null);
        }

        public static PlatformSubtitleResult missed(PlatformSubtitleStatus status, String message) {
            return new PlatformSubtitleResult(status, null, null, message);
        }
    }

    private final ObjectMapper mapper;
    private final MediaProperties properties;
    private final HttpClient client = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();
    private final BilibiliHttpHelper httpHelper;

    @Autowired
    public BilibiliSubtitleService(ObjectMapper mapper, MediaProperties properties) {
        this.mapper = mapper;
        this.properties = properties == null ? new MediaProperties() : properties;
        this.httpHelper = new BilibiliHttpHelper(mapper, client);
    }

    public BilibiliSubtitleService(ObjectMapper mapper) {
        this(mapper, new MediaProperties());
    }

    public byte[] fetchEnglishSrt(String bvid, int page) {
        PlatformSubtitleResult result = fetchPlatformSubtitle(bvid, page);
        if (result.status() == PlatformSubtitleStatus.FOUND && result.srtContent() != null) {
            return result.srtContent();
        }
        throw new BusinessException(result.message() != null
                ? result.message()
                : "未找到可公开获取的英文字幕，请上传该视频的 SRT 或 VTT 字幕");
    }

    public PlatformSubtitleResult fetchPlatformSubtitle(String bvid, int page) {
        return fetchPlatformSubtitle(bvid, page, null);
    }

    public PlatformSubtitleResult fetchPlatformSubtitle(String bvid, int page, String userSessdataOverride) {
        if (bvid == null || !bvid.matches("BV[0-9A-Za-z]{10}") || page < 1 || page > 100) {
            throw new BusinessException("视频地址无效");
        }
        JsonNode view = getData(URI.create("https://api.bilibili.com/x/web-interface/view?bvid=" + bvid), null);
        JsonNode pages = view.path("pages");
        if (!pages.isArray() || pages.size() < page) {
            throw new BusinessException("该视频分P不存在");
        }
        long cid = pages.get(page - 1).path("cid").asLong(0);
        if (cid <= 0) {
            throw new BusinessException("无法读取该视频的字幕信息");
        }

        String effectiveSessdata = StringUtils.hasText(userSessdataOverride)
                ? userSessdataOverride.trim()
                : (StringUtils.hasText(properties.getBilibiliSessdata()) ? properties.getBilibiliSessdata().trim() : null);
        boolean hasSessdata = StringUtils.hasText(effectiveSessdata);
        JsonNode player = getData(
                URI.create("https://api.bilibili.com/x/player/wbi/v2?bvid=" + bvid + "&cid=" + cid),
                effectiveSessdata
        );
        JsonNode tracks = player.path("subtitle").path("subtitles");
        boolean hasOtherTracks = false;
        if (tracks.isArray()) {
            for (JsonNode track : tracks) {
                String language = track.path("lan").asText("").toLowerCase(Locale.ROOT);
                URI uri = subtitleUri(track.path("subtitle_url").asText(""));
                if (uri == null) {
                    continue;
                }
                if (language.startsWith("en") || language.equals("ai-en")) {
                    return PlatformSubtitleResult.found("en", toSrt(getJson(uri, null)));
                }
                hasOtherTracks = true;
            }
        }
        if (player.path("need_login_subtitle").asBoolean(false) && !hasSessdata) {
            return PlatformSubtitleResult.missed(
                    PlatformSubtitleStatus.LOGIN_REQUIRED,
                    "该视频平台字幕需要登录态，正在尝试音轨识别生成英文字幕"
            );
        }
        if (hasOtherTracks) {
            return PlatformSubtitleResult.missed(
                    PlatformSubtitleStatus.ONLY_NON_ENGLISH,
                    "平台仅提供非英文字幕轨道，可点击「音轨识别生成英文字幕」或上传本地英文字幕"
            );
        }
        return PlatformSubtitleResult.missed(
                PlatformSubtitleStatus.NO_SUBTITLE,
                "未找到可公开获取的英文字幕，正在尝试音轨识别生成英文字幕"
        );
    }

    private JsonNode getData(URI uri, String sessdata) {
        JsonNode response = getJson(uri, sessdata);
        if (response.path("code").asInt(-1) != 0 || !response.path("data").isObject()) {
            throw new BusinessException("暂时无法读取平台字幕，请稍后重试或上传本地字幕");
        }
        return response.path("data");
    }

    private JsonNode getJson(URI uri, String sessdata) {
        try {
            HttpResponse<byte[]> response = httpHelper.sendBilibiliGet(uri, sessdata, Duration.ofSeconds(8));
            if (response.statusCode() != 200) {
                throw new BusinessException("暂时无法读取平台字幕，请稍后重试或上传本地字幕");
            }
            byte[] body = response.body();
            if (body.length > MAX_RESPONSE_BYTES) {
                throw new BusinessException("平台字幕文件过大，请上传本地字幕");
            }
            return mapper.readTree(body);
        } catch (BusinessException exception) {
            throw exception;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException("读取平台字幕中断，请重试");
        } catch (IOException exception) {
            throw new BusinessException("无法连接字幕服务，请稍后重试或上传本地字幕");
        }
    }

    private static URI subtitleUri(String url) {
        if (url.isBlank()) return null;
        try {
            URI uri = URI.create(url.startsWith("//") ? "https:" + url : url);
            String host = uri.getHost();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null) return null;
            String normalized = host.toLowerCase(Locale.ROOT);
            if (!normalized.equals("hdslb.com") && !normalized.endsWith(".hdslb.com")) return null;
            return uri;
        } catch (IllegalArgumentException exception) {
            return null;
        }
    }

    static byte[] toSrt(JsonNode subtitle) {
        JsonNode body = subtitle.path("body");
        if (!body.isArray() || body.isEmpty()) {
            throw new BusinessException("平台字幕为空，请上传本地字幕");
        }
        StringBuilder srt = new StringBuilder();
        int sequence = 0;
        for (JsonNode cue : body) {
            double from = cue.path("from").asDouble(-1);
            double to = cue.path("to").asDouble(-1);
            String content = cue.path("content").asText("").strip();
            if (!Double.isFinite(from) || !Double.isFinite(to) || from < 0 || to <= from || content.isBlank()) continue;
            if (++sequence > 5000) throw new BusinessException("平台字幕条目过多，请上传本地字幕");
            srt.append(sequence).append('\n')
                    .append(timestamp(Math.round(from * 1000))).append(" --> ")
                    .append(timestamp(Math.round(to * 1000))).append('\n')
                    .append(content.replace("\r", "").replace("\n\n", "\n"))
                    .append("\n\n");
        }
        if (sequence == 0) throw new BusinessException("平台字幕为空，请上传本地字幕");
        return srt.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static String timestamp(long millis) {
        long hours = millis / 3_600_000;
        long minutes = millis / 60_000 % 60;
        long seconds = millis / 1000 % 60;
        return "%02d:%02d:%02d,%03d".formatted(hours, minutes, seconds, millis % 1000);
    }
}

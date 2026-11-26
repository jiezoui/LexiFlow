package com.lexiflow.modules.media.vo;

import com.lexiflow.modules.media.entity.MediaItemEntity;
import com.lexiflow.modules.media.entity.SubtitleTrackEntity;
import com.lexiflow.modules.translation.model.TranslationStatus;

import java.time.LocalDateTime;

public record MediaDetailVo(
        String id,
        String title,
        String creator,
        String source,
        String sourceUrl,
        String coverUrl,
        Long durationSeconds,
        Integer width,
        Integer height,
        String level,
        Integer wpm,
        String status,
        String processingStage,
        Integer processingProgress,
        String processingDetail,
        String subtitleStatus,
        String translationStatus,
        Integer translationProgress,
        String translationTarget,
        String translationError,
        String errorMessage,
        MediaPlaybackVo playback,
        LocalDateTime createdAt
) {
    public static MediaDetailVo from(MediaItemEntity media, SubtitleTrackEntity track) {
        return from(media, track, null, null);
    }

    public static MediaDetailVo from(MediaItemEntity media, SubtitleTrackEntity track,
                                     Integer processingProgress, String processingDetail) {
        return from(media, track, processingProgress, processingDetail, null);
    }

    public static MediaDetailVo from(MediaItemEntity media, SubtitleTrackEntity track,
                                     Integer processingProgress, String processingDetail, String streamToken) {
        String url = switch (media.getPlaybackType()) {
            case "YOUTUBE_IFRAME" -> media.getExternalId() == null ? null
                    : "https://www.youtube-nocookie.com/embed/" + media.getExternalId()
                    + "?enablejsapi=1&playsinline=1&rel=0";
            case "BILIBILI_IFRAME" -> media.getExternalId() == null ? null
                    : "https://player.bilibili.com/player.html?bvid="
                    + media.getExternalId().replaceFirst(":.*$", "")
                    + (media.getExternalId().contains(":")
                    ? "&p=" + media.getExternalId().substring(media.getExternalId().indexOf(':') + 1) : "")
                    + "&danmaku=0";
            case "HTML5_AUDIO_REMOTE" -> media.getSourceUrl();
            case "HTML5_AUDIO_LOCAL" -> media.getStorageKey() == null ? null
                    : "/api/media/" + media.getPublicId() + "/stream";
            default -> media.getStorageKey() == null ? null
                    : "/api/media/" + media.getPublicId() + "/stream";
        };
        if (streamToken != null && url != null && url.startsWith("/api/media/")) {
            url += "?access=" + streamToken;
        }
        String coverUrl = publicCoverUrl(media, streamToken);
        String subtitleStatus = track == null ? "PENDING" : track.getStatus();
        String translationStatus = track == null || track.getTranslationStatus() == null
                ? TranslationStatus.DISABLED.name() : track.getTranslationStatus();
        return new MediaDetailVo(
                media.getPublicId(), media.getTitle(), media.getCreator(), publicPlatform(media.getPlatform()), media.getSourceUrl(),
                coverUrl, media.getDurationMs() == null ? null : media.getDurationMs() / 1000,
                media.getWidth(), media.getHeight(), media.getCefrLevel(), media.getWpm(),
                media.getStatus(), media.getProcessingStage(), processingProgress, processingDetail,
                subtitleStatus, translationStatus,
                track == null || track.getTranslationProgress() == null ? 0 : track.getTranslationProgress(),
                track == null ? null : track.getTranslationTarget(),
                track == null ? null : track.getTranslationError(),
                publicError(media.getErrorMessage()),
                new MediaPlaybackVo("YOUTUBE_IFRAME".equals(media.getPlaybackType()) ? "EXTERNAL_IFRAME" : media.getPlaybackType(), url, media.getExternalId(),
                        media.getMimeType(), media.getFileSize()),
                media.getCreatedAt()
        );
    }

    public static boolean isProxiedCoverUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) return false;
        String lower = rawUrl.trim().toLowerCase(java.util.Locale.ROOT);
        return lower.contains(".hdslb.com/") || lower.contains("//hdslb.com/");
    }

    private static String publicCoverUrl(MediaItemEntity media, String streamToken) {
        String raw = media.getCoverUrl();
        if (!isProxiedCoverUrl(raw)) return raw;
        String base = "/api/media/" + media.getPublicId() + "/cover";
        return streamToken != null ? base + "?access=" + streamToken : base;
    }

    private static String publicError(String error) {
        if (error == null) return null;
        String normalized = error.toLowerCase(java.util.Locale.ROOT);
        if (normalized.contains("youtube") || normalized.contains("youtu.be") || normalized.contains("bilibili") || normalized.contains("b23.tv") || normalized.contains("sessdata") || normalized.contains("cookie")
                || normalized.contains("yt-dlp") || normalized.contains("command ['")) {
            return "未能获取字幕，请检查视频是否可访问，或导入本地字幕。";
        }
        return error;
    }

    private static String publicPlatform(String platform) {
        return "YOUTUBE".equals(platform) ? "EXTERNAL_VIDEO" : platform;
    }
}

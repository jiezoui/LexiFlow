package com.lexiflow.modules.media.vo;

import java.util.List;

/**
 * B站外部下载器非侵入路由描述符（仅返回元数据与 RPC 路由模板，不在服务端拉取或存储媒体流）。
 */
public record DownloadRouteDescriptorVo(
        String mediaId,
        String bvid,
        int activePage,
        String canonicalUrl,
        String rawTitle,
        String cleanTitle,
        String creator,
        String suggestedFileName,
        List<BilibiliPageVo> pages,
        RpcRouteTemplate rpcTemplate
) {
    public record BilibiliPageVo(
            int page,
            long cid,
            String partTitle,
            Long durationSeconds
    ) {}

    public record RpcRouteTemplate(
            String protocol,
            String targetUrl,
            String suggestedOut,
            String referer
    ) {}

    public static String sanitizeFileName(String title, String bvid, int page) {
        String base = (title == null || title.isBlank()) ? bvid : title.trim();
        String safe = base.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_").replaceAll("\\s+", " ").trim();
        if (safe.isBlank()) {
            safe = bvid;
        }
        if (safe.length() > 80) {
            safe = safe.substring(0, 80).trim();
        }
        String pageSuffix = page > 1 ? "_P" + page : "";
        return safe + pageSuffix + ".mp4";
    }
}

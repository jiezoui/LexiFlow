package com.lexiflow.modules.media.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

@Service
public class BilibiliMetadataService {
    private final ObjectMapper mapper;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final BilibiliHttpHelper httpHelper;

    public BilibiliMetadataService(ObjectMapper mapper) {
        this.mapper = mapper;
        this.httpHelper = new BilibiliHttpHelper(mapper, client);
    }

    public Metadata fetch(String bvid, int page) {
        DetailedMetadata detailed = fetchDetailed(bvid, page);
        return new Metadata(detailed.rawTitle(), detailed.creator(), detailed.coverUrl());
    }

    public BilibiliHttpHelper.CoverImage fetchCoverImage(String coverUrl) {
        return httpHelper.fetchCoverImage(coverUrl);
    }

    public DetailedMetadata fetchDetailed(String bvid, int page) {
        int safePage = Math.max(1, page);
        String fallbackTitle = "B站视频 " + bvid + (safePage > 1 ? " · P" + safePage : "");
        DetailedMetadata fallback = new DetailedMetadata(
                fallbackTitle, fallbackTitle, null, null, null, List.of());
        try {
            HttpResponse<byte[]> response = httpHelper.sendBilibiliGet(
                    URI.create("https://api.bilibili.com/x/web-interface/view?bvid=" + bvid),
                    null,
                    Duration.ofSeconds(6)
            );
            if (response.statusCode() != 200) return fallback;
            JsonNode root = mapper.readTree(response.body());
            if (root.path("code").asInt(-1) != 0) return fallback;
            JsonNode data = root.path("data");
            if (!data.isObject()) return fallback;
            return parseDetailed(data, bvid, safePage);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return fallback;
        } catch (Exception exception) {
            return fallback;
        }
    }

    static DetailedMetadata parseDetailed(JsonNode data, String bvid, int requestedPage) {
        int safePage = Math.max(1, requestedPage);
        String fallbackTitle = "B站视频 " + bvid + (safePage > 1 ? " · P" + safePage : "");
        String baseTitle = data.path("title").asText(fallbackTitle);
        String rawTitle = baseTitle;
        JsonNode pagesNode = data.path("pages");
        List<PageInfo> pages = new ArrayList<>();
        if (pagesNode.isArray()) {
            for (int index = 0; index < pagesNode.size(); index++) {
                JsonNode p = pagesNode.get(index);
                int pageNo = p.path("page").asInt(index + 1);
                long cid = p.path("cid").asLong(0);
                String part = p.path("part").asText("").trim();
                long dur = p.path("duration").asLong(-1);
                Long durationSeconds = dur >= 0 ? dur : null;
                pages.add(new PageInfo(pageNo, cid, part.isBlank() ? "P" + pageNo : part, durationSeconds));
            }
            if (safePage > 1 && pagesNode.size() >= safePage) {
                String part = pagesNode.get(safePage - 1).path("part").asText("");
                if (!part.isBlank()) rawTitle += " · " + part;
            }
        }
        String cover = data.path("pic").asText(null);
        if (cover != null && cover.startsWith("//")) cover = "https:" + cover;
        if (cover != null && cover.startsWith("http://")) cover = "https://" + cover.substring(7);
        long totalDur = data.path("duration").asLong(-1);
        Long durationSeconds = totalDur >= 0 ? totalDur : null;
        if (safePage >= 1 && safePage <= pages.size() && pages.get(safePage - 1).durationSeconds() != null) {
            durationSeconds = pages.get(safePage - 1).durationSeconds();
        }
        String creator = data.path("owner").path("name").asText(null);
        return new DetailedMetadata(
                rawTitle,
                cleanTitle(rawTitle),
                creator,
                cover,
                durationSeconds,
                List.copyOf(pages)
        );
    }

    /**
     * 借鉴拟声（Musicxx）对 B站视频标题的轻量清洗：剥离首尾装饰性方括号标签，保留核心学习标题。
     */
    static String cleanTitle(String rawTitle) {
        if (rawTitle == null || rawTitle.isBlank()) return "";
        String cleaned = rawTitle
                .replaceAll("^\\s*(?:【[^】]{1,24}】|\\[[^\\]]{1,24}\\])\\s*", "")
                .replaceAll("\\s*(?:【[^】]{1,24}】|\\[[^\\]]{1,24}\\])\\s*$", "")
                .replaceAll("\\s+", " ")
                .trim();
        return cleaned.isBlank() ? rawTitle.trim() : cleaned;
    }

    public record Metadata(String title, String creator, String coverUrl) {}

    public record PageInfo(int page, long cid, String partTitle, Long durationSeconds) {}

    public record DetailedMetadata(
            String rawTitle,
            String cleanTitle,
            String creator,
            String coverUrl,
            Long durationSeconds,
            List<PageInfo> pages
    ) {}
}

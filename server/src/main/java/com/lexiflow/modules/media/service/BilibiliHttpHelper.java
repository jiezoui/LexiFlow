package com.lexiflow.modules.media.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.util.StringUtils;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

/**
 * Shared HTTP & anonymous browser-fingerprint helper for Bilibili APIs.
 * Datacenter IPs routinely receive HTTP 412 when requests omit buvid3/buvid4 or use a minimal UA.
 */
public final class BilibiliHttpHelper {

    static final String CHROME_USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static final URI SPI_URI = URI.create("https://api.bilibili.com/x/frontend/finger/spi");
    private static final long FINGERPRINT_TTL_MS = 6 * 60 * 60 * 1000L;

    private final ObjectMapper mapper;
    private final HttpClient client;
    private final Object fingerprintLock = new Object();
    private volatile Fingerprint cachedFingerprint;

    BilibiliHttpHelper(ObjectMapper mapper, HttpClient client) {
        this.mapper = mapper;
        this.client = client;
    }

    HttpResponse<byte[]> sendBilibiliGet(URI uri, String sessdataOverride, Duration timeout)
            throws IOException, InterruptedException {
        boolean isApiHost = isBilibiliApiHost(uri);
        Fingerprint fingerprint = isApiHost ? ensureFingerprint(false) : null;
        HttpResponse<byte[]> response = executeGet(uri, isApiHost ? buildCookieHeader(fingerprint, sessdataOverride) : null, timeout);
        if (isApiHost && response.statusCode() == 412) {
            Fingerprint refreshed = ensureFingerprint(true);
            if (refreshed != null) {
                response = executeGet(uri, buildCookieHeader(refreshed, sessdataOverride), timeout);
            }
        }
        return response;
    }

    private HttpResponse<byte[]> executeGet(URI uri, String cookieHeader, Duration timeout)
            throws IOException, InterruptedException {
        HttpRequest.Builder builder = HttpRequest.newBuilder(uri)
                .timeout(timeout)
                .header("User-Agent", CHROME_USER_AGENT)
                .header("Referer", "https://www.bilibili.com/")
                .header("Accept-Language", "zh-CN,zh;q=0.9");
        if (StringUtils.hasText(cookieHeader)) {
            builder.header("Cookie", cookieHeader);
        }
        return client.send(builder.GET().build(), HttpResponse.BodyHandlers.ofByteArray());
    }

    private Fingerprint ensureFingerprint(boolean forceRefresh) throws InterruptedException {
        long now = System.currentTimeMillis();
        Fingerprint current = cachedFingerprint;
        if (!forceRefresh && current != null && now < current.expiresAtMs()) {
            return current;
        }
        synchronized (fingerprintLock) {
            current = cachedFingerprint;
            now = System.currentTimeMillis();
            if (!forceRefresh && current != null && now < current.expiresAtMs()) {
                return current;
            }
            Fingerprint fetched = fetchFingerprint();
            if (fetched != null) {
                cachedFingerprint = fetched;
                return fetched;
            }
            return current;
        }
    }

    private Fingerprint fetchFingerprint() throws InterruptedException {
        try {
            HttpRequest request = HttpRequest.newBuilder(SPI_URI)
                    .timeout(Duration.ofSeconds(5))
                    .header("User-Agent", CHROME_USER_AGENT)
                    .header("Referer", "https://www.bilibili.com/")
                    .header("Accept-Language", "zh-CN,zh;q=0.9")
                    .GET()
                    .build();
            HttpResponse<byte[]> response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() != 200) {
                return null;
            }
            JsonNode data = mapper.readTree(response.body()).path("data");
            String b3 = data.path("b_3").asText("").trim();
            String b4 = data.path("b_4").asText("").trim();
            if (!StringUtils.hasText(b3)) {
                return null;
            }
            return new Fingerprint(b3, b4, System.currentTimeMillis() + FINGERPRINT_TTL_MS);
        } catch (IOException ignored) {
            return null;
        }
    }

    static String buildCookieHeader(Fingerprint fingerprint, String sessdataOverride) {
        List<String> parts = new ArrayList<>(3);
        String trimmed = StringUtils.hasText(sessdataOverride) ? sessdataOverride.trim() : "";
        if (StringUtils.hasText(trimmed)) {
            parts.add(trimmed.contains("SESSDATA=") ? trimmed : "SESSDATA=" + trimmed);
        }
        if (fingerprint != null) {
            if (StringUtils.hasText(fingerprint.buvid3()) && !trimmed.contains("buvid3=")) {
                parts.add("buvid3=" + fingerprint.buvid3());
            }
            if (StringUtils.hasText(fingerprint.buvid4()) && !trimmed.contains("buvid4=")) {
                parts.add("buvid4=" + fingerprint.buvid4());
            }
        }
        return parts.isEmpty() ? null : String.join("; ", parts);
    }

    CoverImage fetchCoverImage(String rawUrl) {
        if (!StringUtils.hasText(rawUrl)) {
            return null;
        }
        URI uri;
        try {
            String normalized = rawUrl.trim();
            if (normalized.startsWith("//")) normalized = "https:" + normalized;
            else if (normalized.startsWith("http://")) normalized = "https://" + normalized.substring(7);
            uri = URI.create(normalized);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
        String host = uri.getHost();
        if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null) {
            return null;
        }
        String lowerHost = host.toLowerCase(java.util.Locale.ROOT);
        if (!lowerHost.equals("hdslb.com") && !lowerHost.endsWith(".hdslb.com")) {
            return null;
        }
        try {
            HttpResponse<byte[]> response = executeGet(uri, null, Duration.ofSeconds(8));
            if (response.statusCode() != 200) {
                return null;
            }
            byte[] body = response.body();
            if (body == null || body.length == 0 || body.length > 5 * 1024 * 1024) {
                return null;
            }
            String contentType = response.headers().firstValue("Content-Type")
                    .map(v -> v.split(";")[0].trim())
                    .filter(v -> v.startsWith("image/"))
                    .orElse("image/jpeg");
            return new CoverImage(body, contentType);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return null;
        } catch (IOException ignored) {
            return null;
        }
    }

    private static boolean isBilibiliApiHost(URI uri) {
        String host = uri.getHost();
        return host != null && host.equalsIgnoreCase("api.bilibili.com");
    }

    record Fingerprint(String buvid3, String buvid4, long expiresAtMs) {}

    public record CoverImage(byte[] bytes, String contentType) {}
}

package com.lexiflow.modules.media.service;

import com.lexiflow.infra.security.JwtUtils;
import com.lexiflow.modules.media.entity.MediaItemEntity;
import com.lexiflow.modules.media.mapper.MediaItemMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class MediaContextStreamResolverTest {

    @Mock
    private MediaItemMapper mediaItemMapper;

    private MediaContextStreamResolver resolver;

    @BeforeEach
    void setUp() {
        JwtUtils jwtUtils = new JwtUtils(
                "TGV4aUZsb3dNdWx0aU1vZGFsQ29nbml0aXZlU3BhY2VkUmVwZXRpdGlvbkp3dFNlY3JldEtleTIwMjY=",
                604800000L
        );
        resolver = new MediaContextStreamResolver(mediaItemMapper, jwtUtils);
    }

    @Test
    void resolvesLocalStreamAndRemotePodcastWithoutExposingIframeLinks() {
        MediaItemEntity localVideo = MediaItemEntity.builder()
                .publicId("med_local")
                .playbackType("HTML5")
                .storageKey("media/1/video.mp4")
                .build();
        MediaItemEntity remotePodcast = MediaItemEntity.builder()
                .publicId("med_pod")
                .playbackType("HTML5_AUDIO_REMOTE")
                .sourceUrl("https://cdn.example.com/ep1.mp3")
                .build();
        MediaItemEntity bilibiliVideo = MediaItemEntity.builder()
                .publicId("med_bili")
                .playbackType("BILIBILI_IFRAME")
                .sourceUrl("https://www.bilibili.com/video/BV1xx411c7mD")
                .build();

        when(mediaItemMapper.selectList(any())).thenReturn(List.of(localVideo, remotePodcast, bilibiliVideo));

        Map<String, String> urls = resolver.resolveStreamUrls(7L, List.of("med_local", "med_pod", "med_bili"));
        assertEquals(2, urls.size());
        assertEquals("https://cdn.example.com/ep1.mp3", urls.get("med_pod"));
        assertFalse(urls.containsKey("med_bili"));
        String localUrl = urls.get("med_local");
        assertEquals(true, localUrl != null && localUrl.startsWith("/api/media/med_local/stream?access="));
    }
}

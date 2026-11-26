package com.lexiflow.modules.media.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.lexiflow.common.exception.BusinessException;
import com.lexiflow.infra.asyncjob.mapper.AsyncJobMapper;
import com.lexiflow.infra.asyncjob.service.AsyncJobService;
import com.lexiflow.infra.security.JwtUtils;
import com.lexiflow.modules.media.MediaProperties;
import com.lexiflow.modules.media.entity.MediaItemEntity;
import com.lexiflow.modules.media.mapper.MediaItemMapper;
import com.lexiflow.modules.media.mapper.SubtitleCueMapper;
import com.lexiflow.modules.media.mapper.SubtitleTrackMapper;
import com.lexiflow.modules.media.model.MediaPlatform;
import com.lexiflow.modules.media.service.impl.MediaServiceImpl;
import com.lexiflow.modules.media.vo.DownloadRouteDescriptorVo;
import com.lexiflow.modules.translation.service.TranslationTaskService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class MediaDownloadRouteTest {

    @Mock private JwtUtils jwtUtils;
    @Mock private MediaItemMapper mediaMapper;
    @Mock private SubtitleTrackMapper trackMapper;
    @Mock private SubtitleCueMapper cueMapper;
    @Mock private AsyncJobMapper jobMapper;
    @Mock private AsyncJobService asyncJobService;
    @Mock private SubtitleIngestionService subtitleIngestionService;
    @Mock private TranslationTaskService translationTaskService;
    @Mock private YouTubeMetadataService youTubeMetadataService;
    @Mock private BilibiliMetadataService bilibiliMetadataService;
    @Mock private BilibiliSubtitleService bilibiliSubtitleService;

    private MediaServiceImpl mediaService;

    @BeforeEach
    void setUp() {
        mediaService = new MediaServiceImpl(
                new MediaProperties(),
                jwtUtils,
                mediaMapper,
                trackMapper,
                cueMapper,
                jobMapper,
                asyncJobService,
                new ObjectMapper(),
                subtitleIngestionService,
                translationTaskService,
                youTubeMetadataService,
                bilibiliMetadataService,
                bilibiliSubtitleService
        );
    }

    @Test
    void buildsNonIntrusiveDownloadRouteForBilibiliMedia() {
        MediaItemEntity entity = MediaItemEntity.builder()
                .id(1L)
                .publicId("med_bili_1")
                .userId(9L)
                .platform(MediaPlatform.BILIBILI.name())
                .sourceUrl("https://www.bilibili.com/video/BV1xx411c7mD")
                .title("Original")
                .build();
        when(mediaMapper.selectOne(any())).thenReturn(entity);
        when(bilibiliMetadataService.fetchDetailed("BV1xx411c7mD", 2))
                .thenReturn(new BilibiliMetadataService.DetailedMetadata(
                        "【精听】Learn English",
                        "Learn English",
                        "UPHost",
                        "https://i0.hdslb.com/cover.jpg",
                        300L,
                        List.of(
                                new BilibiliMetadataService.PageInfo(1, 101L, "Intro", 120L),
                                new BilibiliMetadataService.PageInfo(2, 102L, "Main", 300L)
                        )
                ));

        DownloadRouteDescriptorVo route = mediaService.downloadRoute("med_bili_1", 2, 9L);
        assertEquals("BV1xx411c7mD", route.bvid());
        assertEquals(2, route.activePage());
        assertEquals("https://www.bilibili.com/video/BV1xx411c7mD?p=2", route.canonicalUrl());
        assertEquals("Learn English", route.cleanTitle());
        assertEquals("ARIA2_JSON_RPC", route.rpcTemplate().protocol());
        assertEquals("Learn English_P2.mp4", route.suggestedFileName());
        assertEquals(2, route.pages().size());
    }

    @Test
    void rejectsDownloadRouteForNonBilibiliMedia() {
        MediaItemEntity entity = MediaItemEntity.builder()
                .id(2L)
                .publicId("med_local_1")
                .userId(9L)
                .platform(MediaPlatform.LOCAL.name())
                .build();
        when(mediaMapper.selectOne(any())).thenReturn(entity);

        assertThrows(BusinessException.class, () -> mediaService.downloadRoute("med_local_1", null, 9L));
    }
}

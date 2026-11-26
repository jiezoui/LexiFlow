package com.lexiflow.modules.media.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.lexiflow.modules.media.MediaProperties;
import com.lexiflow.modules.media.entity.MediaItemEntity;
import com.lexiflow.modules.media.entity.SubtitleCueEntity;
import com.lexiflow.modules.media.entity.SubtitleTrackEntity;
import com.lexiflow.modules.media.mapper.MediaItemMapper;
import com.lexiflow.modules.media.mapper.SubtitleCueMapper;
import com.lexiflow.modules.media.mapper.SubtitleTrackMapper;
import com.lexiflow.modules.media.model.SubtitleSource;
import com.lexiflow.modules.media.service.impl.SubtitleIngestionServiceImpl;
import com.lexiflow.modules.translation.model.TranslationResult;
import com.lexiflow.modules.translation.service.TranslationPersistenceService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SubtitleIngestionBatchTest {

    @Mock SubtitleTrackMapper trackMapper;
    @Mock SubtitleCueMapper cueMapper;
    @Mock MediaItemMapper mediaMapper;
    @Mock ApplicationEventPublisher eventPublisher;
    @Spy MediaProperties properties = new MediaProperties();
    @Spy ObjectMapper objectMapper = new ObjectMapper();

    @InjectMocks SubtitleIngestionServiceImpl ingestionService;
    @InjectMocks TranslationPersistenceService translationPersistenceService;

    @Test
    void ingestsOver500CuesInChunksInsteadOfSingleRowInserts() {
        StringBuilder srt = new StringBuilder();
        for (int i = 1; i <= 520; i++) {
            int startSec = (i - 1) * 2;
            int endSec = startSec + 1;
            srt.append(i).append("\n")
                    .append(formatSrtTime(startSec)).append(" --> ").append(formatSrtTime(endSec)).append("\n")
                    .append("Line ").append(i).append(".\n\n");
        }
        when(trackMapper.selectList(any())).thenReturn(List.of());
        doAnswer(inv -> {
            SubtitleTrackEntity track = inv.getArgument(0);
            track.setId(42L);
            return 1;
        }).when(trackMapper).insert(any(SubtitleTrackEntity.class));
        when(mediaMapper.selectById(99L)).thenReturn(MediaItemEntity.builder().id(99L).userId(7L).build());

        var vo = ingestionService.ingest(
                99L,
                srt.toString().getBytes(StandardCharsets.UTF_8),
                "en",
                SubtitleSource.ASR
        );

        assertEquals(520, vo.cueCount());
        verify(cueMapper, never()).insert(any(SubtitleCueEntity.class));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<SubtitleCueEntity>> captor = ArgumentCaptor.forClass(List.class);
        verify(cueMapper, times(2)).insertBatch(captor.capture());
        assertEquals(500, captor.getAllValues().get(0).size());
        assertEquals(20, captor.getAllValues().get(1).size());
    }

    @Test
    void savesTranslationBatchWithSingleBatchMapperCall() {
        SubtitleTrackEntity track = SubtitleTrackEntity.builder().id(11L).build();
        List<SubtitleCueEntity> cues = new ArrayList<>();
        List<TranslationResult> results = new ArrayList<>();
        for (long id = 1; id <= 30; id++) {
            cues.add(SubtitleCueEntity.builder().id(id).sourceText("Sentence " + id).build());
            results.add(new TranslationResult(id, "句子 " + id));
        }

        translationPersistenceService.saveBatch(track, cues, results, "zh-CN", "deepseek", 50);

        verify(cueMapper, never()).updateById(any(SubtitleCueEntity.class));
        verify(cueMapper, times(1)).batchUpdateTranslations(eq(cues), eq("zh-CN"), eq("deepseek"), any());
        verify(trackMapper).updateById(track);
    }

    private static String formatSrtTime(int totalSeconds) {
        int h = totalSeconds / 3600;
        int m = (totalSeconds % 3600) / 60;
        int s = totalSeconds % 60;
        return String.format("%02d:%02d:%02d,000", h, m, s);
    }
}

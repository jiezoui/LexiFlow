package com.lexiflow.modules.review.service.impl;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.lexiflow.modules.dictionary.mapper.DictEntryMapper;
import com.lexiflow.modules.media.service.MediaContextStreamResolver;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import com.lexiflow.modules.plan.mapper.StudyPlanMapper;
import com.lexiflow.modules.review.fsrs.CardState;
import com.lexiflow.modules.review.fsrs.FsrsEngine;
import com.lexiflow.modules.stats.mapper.DailyStatMapper;
import com.lexiflow.modules.vocabulary.entity.UserWordEntity;
import com.lexiflow.modules.vocabulary.mapper.UserWordMapper;
import com.lexiflow.modules.wordbook.service.WordbookService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;
import java.util.Collections;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ReviewSourceFilterTest {

    @Mock private UserWordMapper userWordMapper;
    @Mock private DictEntryMapper dictEntryMapper;
    @Mock private DailyStatMapper dailyStatMapper;
    @Mock private StudyPlanMapper studyPlanMapper;
    @Mock private WordbookService wordbookService;
    @Mock private MediaContextStreamResolver mediaContextStreamResolver;
    @Mock private FsrsEngine fsrsEngine;

    private ReviewServiceImpl reviewService;

    @BeforeEach
    void setUp() {
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""),
                UserWordEntity.class
        );
        reviewService = new ReviewServiceImpl(
                userWordMapper,
                dictEntryMapper,
                dailyStatMapper,
                fsrsEngine,
                studyPlanMapper,
                wordbookService,
                mediaContextStreamResolver
        );
    }

    @Test
    void doesNotFallbackToWordbookWhenFilteringPersonalVocabOrMediaNewQueue() {
        when(userWordMapper.selectList(any())).thenReturn(Collections.emptyList());

        assertTrue(reviewService.getNewWordsQueue(7L, 15, "VOCAB").isEmpty());
        assertTrue(reviewService.getNewWordsQueue(7L, 15, null, List.of(11L, 12L), null).isEmpty());
        assertTrue(reviewService.getNewWordsQueue(7L, 15, null, null, "med_1").isEmpty());
        verify(studyPlanMapper, never()).selectOne(any());
        verify(wordbookService, never()).importWordbookToVocab(any(), any(), any(), any());
    }

    @Test
    void aggregatesScopeCountsAcrossSourcesAndMediaId() {
        LocalDateTime past = LocalDateTime.now().minusHours(2);
        LocalDateTime future = LocalDateTime.now().plusDays(3);
        when(userWordMapper.selectList(any())).thenReturn(List.of(
                UserWordEntity.builder().source("VIDEO").state(CardState.NEW.getCode()).contextMediaId("med_1").build(),
                UserWordEntity.builder().source("VIDEO").state(CardState.REVIEW.getCode()).dueAt(past).contextMediaId("med_1").build(),
                UserWordEntity.builder().source("VIDEO").state(CardState.REVIEW.getCode()).dueAt(future).contextMediaId("med_1").build(),
                UserWordEntity.builder().source("READING").state(CardState.NEW.getCode()).build(),
                UserWordEntity.builder().source("WORDBOOK").state(CardState.NEW.getCode()).build()
        ));

        var counts = reviewService.getScopeCounts(7L, "med_1");
        assertEquals(4, counts.getAll().getTotalCount());
        assertEquals(3, counts.getVocab().getTotalCount());
        assertEquals(2, counts.getVideo().getTotalCount());
        assertEquals(1, counts.getReading().getTotalCount());
        assertEquals(1, counts.getWordbook().getTotalCount());
        assertEquals(3, counts.getMediaCount());
    }
}

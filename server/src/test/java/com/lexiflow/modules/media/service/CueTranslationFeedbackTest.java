package com.lexiflow.modules.media.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.lexiflow.infra.asyncjob.entity.AsyncJobEntity;
import com.lexiflow.infra.asyncjob.service.AsyncJobService;
import com.lexiflow.modules.media.MediaProperties;
import com.lexiflow.modules.media.dto.UpdateCueTranslationRequest;
import com.lexiflow.modules.media.entity.MediaItemEntity;
import com.lexiflow.modules.media.entity.SubtitleCueEntity;
import com.lexiflow.modules.media.entity.SubtitleTrackEntity;
import com.lexiflow.modules.media.entity.UserMediaCredentialEntity;
import com.lexiflow.modules.media.mapper.MediaItemMapper;
import com.lexiflow.modules.media.mapper.SubtitleCueMapper;
import com.lexiflow.modules.media.mapper.SubtitleTrackMapper;
import com.lexiflow.modules.media.mapper.UserMediaCredentialMapper;
import com.lexiflow.modules.media.service.impl.MediaServiceImpl;
import com.lexiflow.modules.translation.TranslationProperties;
import com.lexiflow.modules.translation.entity.TranslationFeedbackEntity;
import com.lexiflow.modules.translation.job.SubtitleTranslationJobHandler;
import com.lexiflow.modules.translation.mapper.TranslationFeedbackMapper;
import com.lexiflow.modules.translation.model.RoutedTranslation;
import com.lexiflow.modules.translation.model.TranslationItem;
import com.lexiflow.modules.translation.model.TranslationResult;
import com.lexiflow.modules.translation.router.TranslationRouter;
import com.lexiflow.modules.translation.service.TranslationPersistenceService;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.lexiflow.modules.vocabulary.entity.UserWordEntity;
import com.lexiflow.modules.vocabulary.mapper.UserWordMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class CueTranslationFeedbackTest {

    @Mock MediaItemMapper mediaMapper;
    @Mock SubtitleTrackMapper trackMapper;
    @Mock SubtitleCueMapper cueMapper;
    @Mock TranslationFeedbackMapper feedbackMapper;
    @Mock UserWordMapper userWordMapper;
    @Mock UserMediaCredentialMapper credentialMapper;
    @Mock TranslationRouter translationRouter;
    @Mock TranslationPersistenceService persistenceService;
    @Mock AsyncJobService asyncJobService;
    @Spy MediaProperties mediaProperties = new MediaProperties();
    @Spy TranslationProperties translationProperties = new TranslationProperties();
    @Spy ObjectMapper objectMapper = new ObjectMapper();

    @InjectMocks MediaServiceImpl mediaService;
    @InjectMocks SubtitleTranslationJobHandler translationJobHandler;

    @BeforeAll
    static void initMybatisLambdaCache() {
        var assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, MediaItemEntity.class);
        TableInfoHelper.initTableInfo(assistant, SubtitleCueEntity.class);
        TableInfoHelper.initTableInfo(assistant, UserWordEntity.class);
    }

    @Test
    void recordsFeedbackUpdatesCueAndSyncsVocabTranslation() {
        var media = MediaItemEntity.builder().id(9L).publicId("m1").userId(7L).build();
        var track = SubtitleTrackEntity.builder().id(11L).mediaItemId(9L).build();
        var cue = SubtitleCueEntity.builder()
                .id(105L)
                .trackId(11L)
                .sourceText("Let us break this down.")
                .translation("让我们把它拆开。")
                .translationProvider("deepseek")
                .build();

        when(mediaMapper.selectOne(any())).thenReturn(media);
        when(cueMapper.selectById(105L)).thenReturn(cue);
        when(trackMapper.selectById(11L)).thenReturn(track);

        var vo = mediaService.updateCueTranslation(
                "m1", 105L, new UpdateCueTranslationRequest("  我们来拆解一下这个问题。 ", true), 7L
        );

        assertEquals("我们来拆解一下这个问题。", vo.translation());
        assertEquals("USER_EDITED", vo.translationProvider());

        ArgumentCaptor<TranslationFeedbackEntity> fbCaptor = ArgumentCaptor.forClass(TranslationFeedbackEntity.class);
        verify(feedbackMapper).insert(fbCaptor.capture());
        assertEquals("让我们把它拆开。", fbCaptor.getValue().getOriginalTranslation());
        assertEquals("我们来拆解一下这个问题。", fbCaptor.getValue().getRevisedTranslation());
        assertEquals("deepseek", fbCaptor.getValue().getOriginalProvider());

        verify(cueMapper).updateById(cue);
        verify(userWordMapper).update(isNull(), any());
    }

    @Test
    void retranslationProtectsUserEditedCues() throws Exception {
        var track = SubtitleTrackEntity.builder().id(11L).mediaItemId(9L).language("en").build();
        var editedCue = SubtitleCueEntity.builder()
                .id(1L).sequenceNo(1).sourceText("Edited").translation("人工译文").translationProvider("USER_EDITED").build();
        var aiCue = SubtitleCueEntity.builder()
                .id(2L).sequenceNo(2).sourceText("AI line").translation("旧译文").translationProvider("deepseek").build();

        when(trackMapper.selectById(11L)).thenReturn(track);
        when(mediaMapper.selectById(9L)).thenReturn(MediaItemEntity.builder().id(9L).userId(7L).build());
        when(cueMapper.selectList(any())).thenReturn(List.of(editedCue, aiCue));
        when(translationRouter.translate(any(), eq("en"), eq("zh-CN"), eq(7L)))
                .thenReturn(new RoutedTranslation("deepseek", List.of(new TranslationResult(2L, "新译文"))));

        AsyncJobEntity job = AsyncJobEntity.builder()
                .id(30L)
                .lockedBy("worker-1")
                .aggregateId(11L)
                .payload("{\"trackId\":11,\"sourceLanguage\":\"en\",\"targetLanguage\":\"zh-CN\",\"retranslate\":true}")
                .build();

        translationJobHandler.handle(job);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<TranslationItem>> itemsCaptor = ArgumentCaptor.forClass(List.class);
        verify(translationRouter).translate(itemsCaptor.capture(), eq("en"), eq("zh-CN"), eq(7L));
        assertEquals(1, itemsCaptor.getValue().size());
        assertEquals(2L, itemsCaptor.getValue().get(0).cueId());
    }

    @Test
    void encryptsAndResolvesBilibiliSessdataSafely() {
        AtomicReference<UserMediaCredentialEntity> stored = new AtomicReference<>();
        when(credentialMapper.selectOne(any())).thenAnswer(inv -> stored.get());
        when(credentialMapper.insert(any(UserMediaCredentialEntity.class))).thenAnswer(inv -> {
            stored.set(inv.getArgument(0));
            return 1;
        });

        UserMediaCredentialService service = new UserMediaCredentialService(
                credentialMapper, mediaProperties, "unit-test-master-secret-key-2026"
        );
        var status = service.saveBilibiliSessdata(7L, "SESSDATA=abcd1234xyz9876; Path=/");

        assertTrue(status.configured());
        assertEquals("****9876", status.maskedTail());
        assertNotEquals("abcd1234xyz9876", stored.get().getEncryptedValue());
        assertFalse(stored.get().getEncryptedValue().contains("abcd1234xyz9876"));
        assertEquals("abcd1234xyz9876", service.resolveBilibiliSessdata(7L));
    }
}

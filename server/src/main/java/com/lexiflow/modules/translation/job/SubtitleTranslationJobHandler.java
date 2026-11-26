package com.lexiflow.modules.translation.job;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.lexiflow.infra.asyncjob.entity.AsyncJobEntity;
import com.lexiflow.infra.asyncjob.execution.AsyncJobHandler;
import com.lexiflow.infra.asyncjob.model.AsyncJobStage;
import com.lexiflow.infra.asyncjob.service.AsyncJobService;
import com.lexiflow.modules.media.entity.MediaItemEntity;
import com.lexiflow.modules.media.entity.SubtitleCueEntity;
import com.lexiflow.modules.media.entity.SubtitleTrackEntity;
import com.lexiflow.modules.media.mapper.MediaItemMapper;
import com.lexiflow.modules.media.mapper.SubtitleCueMapper;
import com.lexiflow.modules.media.mapper.SubtitleTrackMapper;
import com.lexiflow.modules.translation.TranslationProperties;
import com.lexiflow.modules.translation.model.RoutedTranslation;
import com.lexiflow.modules.translation.model.TranslationItem;
import com.lexiflow.modules.translation.router.TranslationRouter;
import com.lexiflow.modules.translation.service.TranslationPersistenceService;
import com.lexiflow.modules.translation.service.TranslationTaskService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@Component
@RequiredArgsConstructor
public class SubtitleTranslationJobHandler implements AsyncJobHandler {

    private static final int FIRST_SCREEN_BATCH_COUNT = 2;
    private static final int PARALLEL_BATCH_WINDOW = 2;

    private final TranslationProperties properties;
    private final SubtitleTrackMapper trackMapper;
    private final SubtitleCueMapper cueMapper;
    private final MediaItemMapper mediaItemMapper;
    private final TranslationRouter router;
    private final TranslationPersistenceService persistenceService;
    private final AsyncJobService jobService;
    private final ObjectMapper objectMapper;

    @Override
    public String jobType() {
        return TranslationTaskService.JOB_TYPE;
    }

    @Override
    public String handle(AsyncJobEntity job) throws Exception {
        JsonNode payload = objectMapper.readTree(job.getPayload());
        long trackId = payload.path("trackId").asLong(job.getAggregateId() == null ? -1 : job.getAggregateId());
        String sourceLanguage = payload.path("sourceLanguage").asText("en");
        String targetLanguage = payload.path("targetLanguage").asText(properties.getTargetLanguage());
        SubtitleTrackEntity track = trackMapper.selectById(trackId);
        if (track == null) {
            throw new IllegalStateException("字幕轨道不存在: " + trackId);
        }

        // 后台任务线程没有安全上下文，这里按字幕所属媒体文件回查归属账号，
        // 供基于大模型的翻译 Provider 解析该账号已保存的 AI 凭据
        Long ownerUserId = resolveOwnerUserId(track);

        List<SubtitleCueEntity> allCues = cueMapper.selectList(
                new LambdaQueryWrapper<SubtitleCueEntity>()
                        .eq(SubtitleCueEntity::getTrackId, trackId)
                        .orderByAsc(SubtitleCueEntity::getSequenceNo)
        );
        if (allCues.isEmpty()) {
            throw new IllegalStateException("字幕轨道没有可翻译的内容");
        }

        boolean retranslate = payload.path("retranslate").asBoolean(false);
        List<SubtitleCueEntity> missing = allCues.stream()
                .filter(cue -> retranslate
                        ? !"USER_EDITED".equals(cue.getTranslationProvider())
                        : !StringUtils.hasText(cue.getTranslation()))
                .toList();
        int translatedCount = allCues.size() - missing.size();
        persistenceService.markTranslating(track, targetLanguage, percentage(translatedCount, allCues.size()));
        List<List<SubtitleCueEntity>> allBatches = batches(missing);

        // 首屏优先：前 2 批（约 60 句）立即顺序翻译并落库，尽快呈现开头双语字幕
        int sequentialLead = Math.min(FIRST_SCREEN_BATCH_COUNT, allBatches.size());
        for (int i = 0; i < sequentialLead; i++) {
            List<SubtitleCueEntity> batch = allBatches.get(i);
            RoutedTranslation translated = translateOneBatch(batch, sourceLanguage, targetLanguage, ownerUserId);
            translatedCount += batch.size();
            persistBatchProgress(job, track, batch, translated, targetLanguage,
                    percentage(translatedCount, allCues.size()));
        }

        // 剩余批次采用受控 2 路并发请求翻译接口，落库保持顺序，缩短整体等待时间
        if (sequentialLead < allBatches.size()) {
            List<List<SubtitleCueEntity>> tailBatches = allBatches.subList(sequentialLead, allBatches.size());
            if (tailBatches.size() == 1) {
                List<SubtitleCueEntity> batch = tailBatches.get(0);
                RoutedTranslation translated = translateOneBatch(batch, sourceLanguage, targetLanguage, ownerUserId);
                translatedCount += batch.size();
                persistBatchProgress(job, track, batch, translated, targetLanguage,
                        percentage(translatedCount, allCues.size()));
            } else {
                ExecutorService pool = Executors.newFixedThreadPool(PARALLEL_BATCH_WINDOW);
                try {
                    for (int offset = 0; offset < tailBatches.size(); offset += PARALLEL_BATCH_WINDOW) {
                        int end = Math.min(offset + PARALLEL_BATCH_WINDOW, tailBatches.size());
                        List<List<SubtitleCueEntity>> window = tailBatches.subList(offset, end);
                        List<CompletableFuture<RoutedTranslation>> futures = window.stream()
                                .map(batch -> CompletableFuture.supplyAsync(
                                        () -> translateOneBatch(batch, sourceLanguage, targetLanguage, ownerUserId),
                                        pool
                                ))
                                .toList();
                        for (int idx = 0; idx < window.size(); idx++) {
                            List<SubtitleCueEntity> batch = window.get(idx);
                            RoutedTranslation translated = unwrapFuture(futures.get(idx));
                            translatedCount += batch.size();
                            persistBatchProgress(job, track, batch, translated, targetLanguage,
                                    percentage(translatedCount, allCues.size()));
                        }
                    }
                } finally {
                    pool.shutdownNow();
                }
            }
        }

        persistenceService.markReady(track, targetLanguage);
        return "subtitle-track:" + trackId + ":translation:" + targetLanguage;
    }

    private RoutedTranslation translateOneBatch(
            List<SubtitleCueEntity> batch,
            String sourceLanguage,
            String targetLanguage,
            Long ownerUserId
    ) {
        List<TranslationItem> items = batch.stream()
                .map(cue -> new TranslationItem(cue.getId(), cue.getSourceText()))
                .toList();
        return router.translate(items, sourceLanguage, targetLanguage, ownerUserId);
    }

    private void persistBatchProgress(
            AsyncJobEntity job,
            SubtitleTrackEntity track,
            List<SubtitleCueEntity> batch,
            RoutedTranslation translated,
            String targetLanguage,
            int progress
    ) {
        persistenceService.saveBatch(
                track, batch, translated.results(), targetLanguage, translated.provider(), progress
        );
        jobService.updateProgress(
                job.getId(), job.getLockedBy(), AsyncJobStage.TRANSLATING.name(), progress
        );
    }

    private RoutedTranslation unwrapFuture(CompletableFuture<RoutedTranslation> future) throws Exception {
        try {
            return future.join();
        } catch (CompletionException exception) {
            if (exception.getCause() instanceof Exception cause) {
                throw cause;
            }
            throw exception;
        }
    }

    private List<List<SubtitleCueEntity>> batches(List<SubtitleCueEntity> cues) {
        List<List<SubtitleCueEntity>> result = new ArrayList<>();
        List<SubtitleCueEntity> current = new ArrayList<>();
        int currentCharacters = 0;
        int maxItems = Math.max(1, properties.getBatchSize());
        int maxCharacters = Math.max(100, properties.getMaxBatchChars());

        for (SubtitleCueEntity cue : cues) {
            int characters = cue.getSourceText() == null ? 0 : cue.getSourceText().length();
            if (!current.isEmpty()
                    && (current.size() >= maxItems || currentCharacters + characters > maxCharacters)) {
                result.add(List.copyOf(current));
                current.clear();
                currentCharacters = 0;
            }
            current.add(cue);
            currentCharacters += characters;
        }
        if (!current.isEmpty()) {
            result.add(List.copyOf(current));
        }
        return result;
    }

    private int percentage(int translated, int total) {
        return total <= 0 ? 0 : Math.min(100, Math.max(0, (int) Math.floor(translated * 100.0 / total)));
    }

    /**
     * 字幕轨道 -> 媒体文件 -> 归属账号。任一层缺失时返回 null，
     * 此时基于大模型的 Provider 会因取不到凭据而自动降级到下一个 Provider。
     */
    private Long resolveOwnerUserId(SubtitleTrackEntity track) {
        if (track.getMediaItemId() == null) {
            return null;
        }
        MediaItemEntity media = mediaItemMapper.selectById(track.getMediaItemId());
        return media != null ? media.getUserId() : null;
    }
}

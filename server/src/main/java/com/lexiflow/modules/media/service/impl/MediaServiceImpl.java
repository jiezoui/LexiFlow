package com.lexiflow.modules.media.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.lexiflow.common.exception.BusinessException;
import com.lexiflow.common.result.ResultCode;
import com.lexiflow.infra.asyncjob.entity.AsyncJobEntity;
import com.lexiflow.infra.asyncjob.mapper.AsyncJobMapper;
import com.lexiflow.infra.asyncjob.dto.AsyncJobCommand;
import com.lexiflow.infra.asyncjob.model.AsyncJobStage;
import com.lexiflow.infra.asyncjob.model.AsyncJobStatus;
import com.lexiflow.infra.asyncjob.model.JobExecutorType;
import com.lexiflow.infra.asyncjob.service.AsyncJobService;
import com.lexiflow.infra.asyncjob.vo.AsyncJobVo;
import com.lexiflow.infra.security.JwtUtils;
import com.lexiflow.modules.media.MediaProperties;
import com.lexiflow.modules.media.entity.MediaItemEntity;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.lexiflow.modules.media.dto.ImportExternalMediaRequest;
import com.lexiflow.modules.media.dto.UpdateCueTranslationRequest;
import com.lexiflow.modules.media.entity.SubtitleCueEntity;
import com.lexiflow.modules.media.entity.SubtitleTrackEntity;
import com.lexiflow.modules.media.mapper.MediaItemMapper;
import com.lexiflow.modules.media.mapper.SubtitleCueMapper;
import com.lexiflow.modules.media.mapper.SubtitleTrackMapper;
import com.lexiflow.modules.media.model.SubtitleSource;
import com.lexiflow.modules.media.model.SubtitleStatus;
import com.lexiflow.modules.media.model.MediaPlatform;
import com.lexiflow.modules.media.model.MediaPlaybackType;
import com.lexiflow.modules.media.model.MediaProcessingStage;
import com.lexiflow.modules.media.model.MediaStatus;
import com.lexiflow.modules.media.service.MediaService;
import com.lexiflow.modules.media.service.SubtitleIngestionService;
import com.lexiflow.modules.media.service.YouTubeMetadataService;
import com.lexiflow.modules.media.service.BilibiliMetadataService;
import com.lexiflow.modules.media.service.BilibiliSubtitleService;
import com.lexiflow.modules.media.service.UserMediaCredentialService;
import com.lexiflow.modules.translation.entity.TranslationFeedbackEntity;
import com.lexiflow.modules.translation.mapper.TranslationFeedbackMapper;
import com.lexiflow.modules.vocabulary.entity.UserWordEntity;
import com.lexiflow.modules.vocabulary.mapper.UserWordMapper;
import org.springframework.util.StringUtils;
import com.lexiflow.modules.media.vo.DownloadRouteDescriptorVo;
import com.lexiflow.modules.media.vo.MediaCueVo;
import com.lexiflow.modules.media.vo.MediaCueTranslationVo;
import com.lexiflow.modules.media.vo.MediaDetailVo;
import com.lexiflow.modules.media.vo.MediaPlaybackVo;
import com.lexiflow.modules.media.vo.SubtitleUploadVo;
import com.lexiflow.modules.media.util.PublicIdGenerator;
import com.lexiflow.modules.media.util.ParsedSubtitleCue;
import com.lexiflow.modules.media.util.SubtitleSentenceSegmenter;
import com.lexiflow.modules.media.util.YouTubeUrlParser;
import com.lexiflow.modules.media.util.BilibiliUrlParser;
import com.lexiflow.modules.translation.service.TranslationTaskService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Slf4j
@Service
public class MediaServiceImpl implements MediaService {

    private final MediaProperties properties;
    private final JwtUtils jwtUtils;
    private final MediaItemMapper mediaMapper;
    private final SubtitleTrackMapper trackMapper;
    private final SubtitleCueMapper cueMapper;
    private final AsyncJobMapper jobMapper;
    private final AsyncJobService asyncJobService;
    private final ObjectMapper objectMapper;
    private final SubtitleIngestionService subtitleIngestionService;
    private final TranslationTaskService translationTaskService;
    private final YouTubeMetadataService youTubeMetadataService;
    private final BilibiliMetadataService bilibiliMetadataService;
    private final BilibiliSubtitleService bilibiliSubtitleService;
    private final UserMediaCredentialService userMediaCredentialService;
    private final TranslationFeedbackMapper translationFeedbackMapper;
    private final UserWordMapper userWordMapper;

    public MediaServiceImpl(
            MediaProperties properties,
            JwtUtils jwtUtils,
            MediaItemMapper mediaMapper,
            SubtitleTrackMapper trackMapper,
            SubtitleCueMapper cueMapper,
            AsyncJobMapper jobMapper,
            AsyncJobService asyncJobService,
            ObjectMapper objectMapper,
            SubtitleIngestionService subtitleIngestionService,
            TranslationTaskService translationTaskService,
            YouTubeMetadataService youTubeMetadataService,
            BilibiliMetadataService bilibiliMetadataService,
            BilibiliSubtitleService bilibiliSubtitleService
    ) {
        this(
                properties, jwtUtils, mediaMapper, trackMapper, cueMapper,
                jobMapper, asyncJobService, objectMapper, subtitleIngestionService,
                translationTaskService, youTubeMetadataService, bilibiliMetadataService,
                bilibiliSubtitleService, null, null, null
        );
    }

    @Autowired
    public MediaServiceImpl(
            MediaProperties properties,
            JwtUtils jwtUtils,
            MediaItemMapper mediaMapper,
            SubtitleTrackMapper trackMapper,
            SubtitleCueMapper cueMapper,
            AsyncJobMapper jobMapper,
            AsyncJobService asyncJobService,
            ObjectMapper objectMapper,
            SubtitleIngestionService subtitleIngestionService,
            TranslationTaskService translationTaskService,
            YouTubeMetadataService youTubeMetadataService,
            BilibiliMetadataService bilibiliMetadataService,
            BilibiliSubtitleService bilibiliSubtitleService,
            UserMediaCredentialService userMediaCredentialService,
            TranslationFeedbackMapper translationFeedbackMapper,
            UserWordMapper userWordMapper
    ) {
        this.properties = properties;
        this.jwtUtils = jwtUtils;
        this.mediaMapper = mediaMapper;
        this.trackMapper = trackMapper;
        this.cueMapper = cueMapper;
        this.jobMapper = jobMapper;
        this.asyncJobService = asyncJobService;
        this.objectMapper = objectMapper;
        this.subtitleIngestionService = subtitleIngestionService;
        this.translationTaskService = translationTaskService;
        this.youTubeMetadataService = youTubeMetadataService;
        this.bilibiliMetadataService = bilibiliMetadataService;
        this.bilibiliSubtitleService = bilibiliSubtitleService;
        this.userMediaCredentialService = userMediaCredentialService;
        this.translationFeedbackMapper = translationFeedbackMapper;
        this.userWordMapper = userWordMapper;
    }

    @Override
    public List<MediaDetailVo> list(Long userId) {
        return mediaMapper.selectList(new LambdaQueryWrapper<MediaItemEntity>()
                        .eq(MediaItemEntity::getUserId, userId)
                        .ne(MediaItemEntity::getPlatform, MediaPlatform.PODCAST.name())
                        .orderByDesc(MediaItemEntity::getUpdatedAt))
                .stream().map(media -> MediaDetailVo.from(
                        media,
                        latestReadyTrack(media.getId()),
                        null,
                        null,
                        tokenForMedia(userId, media)
                ))
                .toList();
    }

    @Override
    public MediaDetailVo detail(String publicId, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        Integer processingProgress = null;
        String processingDetail = null;
        if (MediaStatus.PROCESSING.name().equals(media.getStatus())
                || MediaStatus.WAITING_SUBTITLE.name().equals(media.getStatus())) {
            AsyncJobEntity active = jobMapper.selectByAggregateForUser("MEDIA", media.getId(), userId)
                    .stream()
                    .filter(job -> {
                        AsyncJobStatus status = AsyncJobStatus.valueOf(job.getStatus());
                        return status == AsyncJobStatus.PENDING || status == AsyncJobStatus.RUNNING
                                || status == AsyncJobStatus.RETRY_WAIT;
                    })
                    .findFirst().orElse(null);
            if (active != null) {
                processingProgress = active.getProgress();
                processingDetail = active.getResultRef();
            }
        }
        String streamToken = tokenForMedia(userId, media);
        return MediaDetailVo.from(media, latestReadyTrack(media.getId()),
                processingProgress, processingDetail, streamToken);
    }

    private String tokenForMedia(Long userId, MediaItemEntity media) {
        if (jwtUtils == null || userId == null || media == null) return null;
        if (media.getStorageKey() == null && !MediaDetailVo.isProxiedCoverUrl(media.getCoverUrl())) {
            return null;
        }
        return jwtUtils.generateMediaStreamToken(userId, media.getPublicId());
    }

    @Override
    public com.lexiflow.modules.media.service.BilibiliHttpHelper.CoverImage fetchCoverImage(String rawUrl) {
        return bilibiliMetadataService == null ? null : bilibiliMetadataService.fetchCoverImage(rawUrl);
    }

    @Override
    @Transactional
    public MediaDetailVo importExternal(ImportExternalMediaRequest request, Long userId) {
        if (BilibiliUrlParser.accepts(request.url())) {
            return importBilibili(BilibiliUrlParser.parse(request.url()), userId);
        }
        YouTubeUrlParser.ParsedYouTubeUrl parsed = YouTubeUrlParser.parse(request.url());
        MediaItemEntity existing = mediaMapper.selectAnyExternal(
                userId, MediaPlatform.YOUTUBE.name(), parsed.videoId()
        );
        if (existing != null) {
            if (existing.getDeletedAt() != null) {
                mediaMapper.restore(existing.getId());
                existing.setDeletedAt(null);
            }
            SubtitleTrackEntity track = latestReadyTrack(existing.getId());
            if (track == null && !MediaStatus.PROCESSING.name().equals(existing.getStatus())) {
                enqueueYouTubeProcess(existing, parsed);
            }
            return MediaDetailVo.from(existing, track);
        }

        YouTubeMetadataService.YouTubeMetadata metadata = youTubeMetadataService.fetch(
                parsed.videoId(), parsed.canonicalUrl()
        );
        LocalDateTime now = LocalDateTime.now();
        MediaItemEntity media = MediaItemEntity.builder()
                .publicId(PublicIdGenerator.next())
                .userId(userId)
                .platform(MediaPlatform.YOUTUBE.name())
                .externalId(parsed.videoId())
                .sourceUrl(parsed.canonicalUrl())
                .title(metadata.title())
                .creator(metadata.creator())
                .coverUrl(metadata.coverUrl())
                .playbackType(MediaPlaybackType.YOUTUBE_IFRAME.name())
                .language("en")
                .status(MediaStatus.WAITING_SUBTITLE.name())
                .processingStage(MediaProcessingStage.ACQUIRING_SUBTITLE.name())
                .createdAt(now)
                .updatedAt(now)
                .build();
        mediaMapper.insert(media);
        enqueueYouTubeProcess(media, parsed);
        return MediaDetailVo.from(media, null);
    }

    private MediaDetailVo importBilibili(BilibiliUrlParser.ParsedBilibiliUrl parsed, Long userId) {
        MediaItemEntity existing = mediaMapper.selectAnyExternal(
                userId, MediaPlatform.BILIBILI.name(), parsed.externalId());
        if (existing != null) {
            if (existing.getDeletedAt() != null) {
                mediaMapper.restore(existing.getId());
                existing.setDeletedAt(null);
            }
            if (bilibiliMetadataService != null && (!StringUtils.hasText(existing.getCoverUrl())
                    || (existing.getTitle() != null && existing.getTitle().startsWith("B站视频 ")))) {
                BilibiliMetadataService.Metadata metadata = bilibiliMetadataService.fetch(parsed.bvid(), parsed.page());
                if (metadata != null && (StringUtils.hasText(metadata.coverUrl())
                        || (StringUtils.hasText(metadata.title()) && !metadata.title().startsWith("B站视频 ")))) {
                    existing.setTitle(metadata.title());
                    if (StringUtils.hasText(metadata.creator())) existing.setCreator(metadata.creator());
                    if (StringUtils.hasText(metadata.coverUrl())) existing.setCoverUrl(metadata.coverUrl());
                    existing.setUpdatedAt(LocalDateTime.now());
                    mediaMapper.updateById(existing);
                }
            }
            return MediaDetailVo.from(existing, latestReadyTrack(existing.getId()));
        }
        BilibiliMetadataService.Metadata metadata = bilibiliMetadataService.fetch(parsed.bvid(), parsed.page());
        LocalDateTime now = LocalDateTime.now();
        MediaItemEntity media = MediaItemEntity.builder()
                .publicId(PublicIdGenerator.next())
                .userId(userId)
                .platform(MediaPlatform.BILIBILI.name())
                .externalId(parsed.externalId())
                .sourceUrl(parsed.canonicalUrl())
                .title(metadata.title())
                .creator(metadata.creator())
                .coverUrl(metadata.coverUrl())
                .playbackType(MediaPlaybackType.BILIBILI_IFRAME.name())
                .language("en")
                .status(MediaStatus.WAITING_SUBTITLE.name())
                .processingStage(MediaProcessingStage.ACQUIRING_SUBTITLE.name())
                .createdAt(now)
                .updatedAt(now)
                .build();
        mediaMapper.insert(media);
        return MediaDetailVo.from(media, null);
    }

    @Override
    public MediaPlaybackVo playback(String publicId, Long userId) {
        return detail(publicId, userId).playback();
    }

    @Override
    public DownloadRouteDescriptorVo downloadRoute(String publicId, Integer page, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        if (!MediaPlatform.BILIBILI.name().equals(media.getPlatform())) {
            throw new BusinessException("当前仅支持 B站视频的外部下载解析路由");
        }
        BilibiliUrlParser.ParsedBilibiliUrl parsed = BilibiliUrlParser.parse(media.getSourceUrl());
        int targetPage = (page != null && page >= 1 && page <= 100) ? page : parsed.page();
        BilibiliMetadataService.DetailedMetadata detailed = bilibiliMetadataService.fetchDetailed(parsed.bvid(), targetPage);
        String canonicalUrl = "https://www.bilibili.com/video/" + parsed.bvid() + (targetPage > 1 ? "?p=" + targetPage : "");
        String cleanTitle = detailed.cleanTitle() == null || detailed.cleanTitle().isBlank()
                ? media.getTitle() : detailed.cleanTitle();
        String suggestedFileName = DownloadRouteDescriptorVo.sanitizeFileName(cleanTitle, parsed.bvid(), targetPage);
        List<DownloadRouteDescriptorVo.BilibiliPageVo> pages = detailed.pages().stream()
                .map(p -> new DownloadRouteDescriptorVo.BilibiliPageVo(
                        p.page(), p.cid(), p.partTitle(), p.durationSeconds()))
                .toList();
        return new DownloadRouteDescriptorVo(
                media.getPublicId(),
                parsed.bvid(),
                targetPage,
                canonicalUrl,
                detailed.rawTitle(),
                cleanTitle,
                detailed.creator() != null ? detailed.creator() : media.getCreator(),
                suggestedFileName,
                pages,
                new DownloadRouteDescriptorVo.RpcRouteTemplate(
                        "ARIA2_JSON_RPC",
                        canonicalUrl,
                        suggestedFileName,
                        "https://www.bilibili.com/"
                )
        );
    }

    @Override
    public List<MediaCueVo> cues(String publicId, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        SubtitleTrackEntity track = latestReadyTrack(media.getId());
        if (track == null) {
            return List.of();
        }
        return cueMapper.selectList(new LambdaQueryWrapper<SubtitleCueEntity>()
                        .eq(SubtitleCueEntity::getTrackId, track.getId())
                        .orderByAsc(SubtitleCueEntity::getSequenceNo))
                .stream().map(MediaCueVo::from).toList();
    }

    @Override
    public List<MediaCueTranslationVo> cueTranslations(String publicId, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        SubtitleTrackEntity track = latestReadyTrack(media.getId());
        if (track == null) {
            return List.of();
        }
        return cueMapper.selectList(new LambdaQueryWrapper<SubtitleCueEntity>()
                        .eq(SubtitleCueEntity::getTrackId, track.getId())
                        .isNotNull(SubtitleCueEntity::getTranslation)
                        .orderByAsc(SubtitleCueEntity::getSequenceNo))
                .stream()
                .filter(cue -> cue.getTranslation() != null && !cue.getTranslation().isBlank())
                .map(MediaCueTranslationVo::from)
                .toList();
    }

    @Override
    public List<AsyncJobVo> jobs(String publicId, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        return jobMapper.selectByAggregateForUser("MEDIA", media.getId(), userId)
                .stream().map(AsyncJobVo::from).toList();
    }

    @Override
    public SubtitleUploadVo uploadSubtitle(String publicId, MultipartFile file, String language,
                                           SubtitleSource source, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        if (file == null || file.isEmpty() || file.getSize() > properties.getMaxSubtitleSize()) {
            throw new BusinessException(ResultCode.SUBTITLE_INVALID);
        }
        try {
            SubtitleUploadVo result = subtitleIngestionService.ingest(
                    media.getId(), file.getBytes(), language, source
            );
            if (MediaStatus.WAITING_SUBTITLE.name().equals(media.getStatus())
                    || MediaStatus.FAILED.name().equals(media.getStatus())) {
                media.setStatus(MediaStatus.READY.name());
                media.setProcessingStage(MediaProcessingStage.READY.name());
                media.setErrorMessage(null);
                mediaMapper.updateById(media);
            }
            return result;
        } catch (IOException e) {
            throw new BusinessException(ResultCode.SUBTITLE_INVALID);
        }
    }

    @Override
    @Transactional
    public MediaDetailVo loadPlatformSubtitle(String publicId, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        if (!MediaPlatform.BILIBILI.name().equals(media.getPlatform())) {
            throw new BusinessException("当前视频不支持加载平台字幕");
        }
        SubtitleTrackEntity existing = latestReadyTrack(media.getId());
        if (existing != null) return MediaDetailVo.from(media, existing);

        AsyncJobEntity active = findActiveMediaJob(media.getId(), userId);
        if (active != null) {
            return MediaDetailVo.from(media, null, active.getProgress(), active.getResultRef());
        }

        BilibiliUrlParser.ParsedBilibiliUrl parsed = BilibiliUrlParser.parse(media.getSourceUrl());
        String userSessdata = userMediaCredentialService != null
                ? userMediaCredentialService.resolveBilibiliSessdata(userId)
                : null;
        BilibiliSubtitleService.PlatformSubtitleResult result = StringUtils.hasText(userSessdata)
                ? bilibiliSubtitleService.fetchPlatformSubtitle(parsed.bvid(), parsed.page(), userSessdata)
                : bilibiliSubtitleService.fetchPlatformSubtitle(parsed.bvid(), parsed.page());
        // A local subtitle may have been uploaded while the remote request was in flight.
        existing = latestReadyTrack(media.getId());
        if (existing != null) return MediaDetailVo.from(media, existing);

        if (result.status() == BilibiliSubtitleService.PlatformSubtitleStatus.FOUND && result.srtContent() != null) {
            subtitleIngestionService.ingest(
                    media.getId(),
                    result.srtContent(),
                    result.language() == null ? "en" : result.language(),
                    SubtitleSource.PLATFORM
            );
            media.setStatus(MediaStatus.READY.name());
            media.setProcessingStage(MediaProcessingStage.READY.name());
            media.setErrorMessage(null);
            mediaMapper.updateById(media);
            return MediaDetailVo.from(media, latestReadyTrack(media.getId()));
        }

        boolean autoFallback = properties == null || properties.isBilibiliAutoFallbackAsr();
        if (autoFallback && (result.status() == BilibiliSubtitleService.PlatformSubtitleStatus.NO_SUBTITLE
                || result.status() == BilibiliSubtitleService.PlatformSubtitleStatus.LOGIN_REQUIRED)) {
            media.setStatus(MediaStatus.PROCESSING.name());
            media.setProcessingStage(MediaProcessingStage.ACQUIRING_SUBTITLE.name());
            media.setErrorMessage(null);
            mediaMapper.updateById(media);
            AsyncJobVo enqueued = enqueueBilibiliProcess(media, parsed);
            return MediaDetailVo.from(
                    media,
                    null,
                    enqueued == null ? 0 : enqueued.progress(),
                    result.message()
            );
        }

        throw new BusinessException(result.message() != null
                ? result.message()
                : "未找到可公开获取的英文字幕，请上传该视频的 SRT 或 VTT 字幕");
    }

    @Override
    @Transactional
    public AsyncJobVo reprocess(String publicId, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        boolean remoteSource = MediaPlatform.YOUTUBE.name().equals(media.getPlatform())
                || MediaPlatform.BILIBILI.name().equals(media.getPlatform())
                || MediaPlatform.PODCAST.name().equals(media.getPlatform());
        if (!remoteSource && media.getSourceStorageKey() == null) {
            throw new BusinessException(ResultCode.MEDIA_UPLOAD_CONFLICT);
        }
        AsyncJobEntity active = findActiveMediaJob(media.getId(), userId);
        if (active != null) {
            return AsyncJobVo.from(active);
        }
        if (MediaPlatform.YOUTUBE.name().equals(media.getPlatform())) {
            media.setStatus(MediaStatus.PROCESSING.name());
            media.setProcessingStage(MediaProcessingStage.ACQUIRING_SUBTITLE.name());
            media.setErrorMessage(null);
            mediaMapper.updateById(media);
            YouTubeUrlParser.ParsedYouTubeUrl parsed = YouTubeUrlParser.parse(media.getSourceUrl());
            return enqueueYouTubeProcess(media, parsed);
        }
        if (MediaPlatform.BILIBILI.name().equals(media.getPlatform())) {
            media.setStatus(MediaStatus.PROCESSING.name());
            media.setProcessingStage(MediaProcessingStage.ACQUIRING_SUBTITLE.name());
            media.setErrorMessage(null);
            mediaMapper.updateById(media);
            BilibiliUrlParser.ParsedBilibiliUrl parsed = BilibiliUrlParser.parse(media.getSourceUrl());
            return enqueueBilibiliProcess(media, parsed);
        }
        if (MediaPlatform.PODCAST.name().equals(media.getPlatform())) {
            media.setStatus(MediaStatus.PROCESSING.name());
            media.setProcessingStage(MediaProcessingStage.DOWNLOADING_AUDIO.name());
            media.setErrorMessage(null);
            mediaMapper.updateById(media);
            return enqueuePodcastProcess(media);
        }

        media.setStatus(MediaStatus.PROCESSING.name());
        media.setProcessingStage(MediaProcessingStage.PROBING.name());
        media.setErrorMessage(null);
        mediaMapper.updateById(media);
        try {
            String payload = objectMapper.writeValueAsString(Map.of(
                    "mediaId", media.getId(),
                    "mediaPublicId", media.getPublicId(),
                    "sourcePath", "/internal/media/" + media.getId() + "/source",
                    "maxDurationSeconds", properties.getMaxDurationSeconds()
            ));
            return asyncJobService.enqueue(new AsyncJobCommand(
                    userId, "LOCAL_MEDIA_PROCESS", JobExecutorType.MEDIA, "MEDIA", media.getId(),
                    AsyncJobStage.PROBING, 0, payload, 3,
                    "media:" + media.getId() + ":reprocess:" + PublicIdGenerator.next()
            ));
        } catch (Exception e) {
            if (e instanceof BusinessException businessException) {
                throw businessException;
            }
            throw new IllegalStateException("无法创建媒体重处理任务", e);
        }
    }

    private AsyncJobVo enqueueYouTubeProcess(MediaItemEntity media, YouTubeUrlParser.ParsedYouTubeUrl parsed) {
        try {
            long maxDur = properties == null ? 14_400L : properties.getMaxDurationSeconds();
            String payload = objectMapper.writeValueAsString(Map.of(
                    "mediaId", media.getId(),
                    "mediaPublicId", media.getPublicId(),
                    "platform", "YOUTUBE",
                    "videoId", parsed.videoId(),
                    "sourceUrl", parsed.canonicalUrl(),
                    "maxDurationSeconds", maxDur
            ));
            return asyncJobService.enqueue(new AsyncJobCommand(
                    media.getUserId(),
                    "YOUTUBE_MEDIA_PROCESS",
                    JobExecutorType.MEDIA,
                    "MEDIA",
                    media.getId(),
                    AsyncJobStage.ACQUIRING_SUBTITLE,
                    0,
                    payload,
                    3,
                    "media:" + media.getId() + ":youtube-process:" + PublicIdGenerator.next()
            ));
        } catch (Exception e) {
            log.warn("无法派发 YouTube 媒体处理任务: {}", media.getId(), e);
            return null;
        }
    }

    private AsyncJobVo enqueueBilibiliProcess(MediaItemEntity media, BilibiliUrlParser.ParsedBilibiliUrl parsed) {
        try {
            long maxDur = properties == null ? 14_400L : properties.getMaxDurationSeconds();
            String payload = objectMapper.writeValueAsString(Map.of(
                    "mediaId", media.getId(),
                    "mediaPublicId", media.getPublicId(),
                    "platform", "BILIBILI",
                    "videoId", parsed.externalId(),
                    "bvid", parsed.bvid(),
                    "page", parsed.page(),
                    "sourceUrl", parsed.canonicalUrl(),
                    "maxDurationSeconds", maxDur
            ));
            return asyncJobService.enqueue(new AsyncJobCommand(
                    media.getUserId(),
                    "BILIBILI_MEDIA_PROCESS",
                    JobExecutorType.MEDIA,
                    "MEDIA",
                    media.getId(),
                    AsyncJobStage.ACQUIRING_SUBTITLE,
                    0,
                    payload,
                    3,
                    "media:" + media.getId() + ":bilibili-process:" + PublicIdGenerator.next()
            ));
        } catch (Exception e) {
            log.warn("无法派发 B站媒体处理任务: {}", media.getId(), e);
            return null;
        }
    }

    private AsyncJobEntity findActiveMediaJob(Long mediaId, Long userId) {
        if (jobMapper == null) {
            return null;
        }
        return jobMapper.selectByAggregateForUser("MEDIA", mediaId, userId)
                .stream()
                .filter(job -> {
                    AsyncJobStatus status = AsyncJobStatus.valueOf(job.getStatus());
                    return status == AsyncJobStatus.PENDING || status == AsyncJobStatus.RUNNING
                            || status == AsyncJobStatus.RETRY_WAIT;
                })
                .findFirst().orElse(null);
    }

    @Override
    public SubtitleUploadVo repairPlatformSentences(String publicId, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        SubtitleTrackEntity track = latestReadyTrack(media.getId());
        if (track == null || !SubtitleSource.PLATFORM.name().equals(track.getSource())) {
            throw new BusinessException("当前媒体没有可修复的平台字幕");
        }
        List<SubtitleCueEntity> oldCues = cueMapper.selectList(new LambdaQueryWrapper<SubtitleCueEntity>()
                .eq(SubtitleCueEntity::getTrackId, track.getId())
                .orderByAsc(SubtitleCueEntity::getSequenceNo));
        if (oldCues.isEmpty()) throw new BusinessException("当前字幕为空");

        List<ParsedSubtitleCue> captions = oldCues.stream()
                .map(cue -> new ParsedSubtitleCue(cue.getStartMs(), cue.getEndMs(), cue.getSourceText()))
                .toList();
        List<SubtitleSentenceSegmenter.SentenceCue> sentences = SubtitleSentenceSegmenter.segment(captions);
        boolean alreadySegmented = sentences.size() == oldCues.size();
        if (alreadySegmented) {
            for (int index = 0; index < oldCues.size(); index++) {
                if (!oldCues.get(index).getSourceText().equals(sentences.get(index).text())) {
                    alreadySegmented = false;
                    break;
                }
            }
        }
        if (alreadySegmented) {
            return new SubtitleUploadVo(track.getId(), track.getLanguage(), track.getSource(),
                    track.getFormat(), oldCues.size());
        }

        StringBuilder srt = new StringBuilder();
        for (int index = 0; index < oldCues.size(); index++) {
            SubtitleCueEntity cue = oldCues.get(index);
            srt.append(index + 1).append('\n')
                    .append(srtTime(cue.getStartMs())).append(" --> ")
                    .append(srtTime(cue.getEndMs())).append('\n')
                    .append(cue.getSourceText().replaceAll("\\s+", " ")).append("\n\n");
        }
        return subtitleIngestionService.ingest(media.getId(), srt.toString().getBytes(StandardCharsets.UTF_8),
                track.getLanguage(), SubtitleSource.PLATFORM, null);
    }

    private static String srtTime(long millis) {
        long hours = millis / 3_600_000;
        long minutes = (millis / 60_000) % 60;
        long seconds = (millis / 1_000) % 60;
        return String.format(java.util.Locale.ROOT, "%02d:%02d:%02d,%03d",
                hours, minutes, seconds, millis % 1_000);
    }

    private AsyncJobVo enqueuePodcastProcess(MediaItemEntity media) {
        try {
            String payload = objectMapper.writeValueAsString(Map.of(
                    "mediaId", media.getId(),
                    "mediaPublicId", media.getPublicId(),
                    "sourceUrl", media.getSourceUrl(),
                    "maxDurationSeconds", properties.getMaxDurationSeconds()
            ));
            return asyncJobService.enqueue(new AsyncJobCommand(
                    media.getUserId(),
                    "PODCAST_MEDIA_PROCESS",
                    JobExecutorType.MEDIA,
                    "MEDIA",
                    media.getId(),
                    AsyncJobStage.DOWNLOADING_AUDIO,
                    0,
                    payload,
                    3,
                    "media:" + media.getId() + ":podcast-reprocess:" + PublicIdGenerator.next()
            ));
        } catch (Exception e) {
            log.warn("无法派发播客媒体处理任务: {}", media.getId(), e);
            throw new IllegalStateException("无法创建播客重处理任务", e);
        }
    }

    @Override
    public AsyncJobVo translate(String publicId, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        SubtitleTrackEntity track = latestReadyTrack(media.getId());
        if (track == null) {
            throw new BusinessException(ResultCode.SUBTITLE_INVALID.getCode(), "当前视频没有可翻译的英文字幕");
        }
        return translationTaskService.request(track, userId);
    }

    @Override
    @Transactional
    public MediaCueTranslationVo updateCueTranslation(
            String publicId,
            Long cueId,
            UpdateCueTranslationRequest request,
            Long userId
    ) {
        MediaItemEntity media = requireOwned(publicId, userId);
        SubtitleCueEntity cue = cueMapper.selectById(cueId);
        if (cue == null || cue.getTrackId() == null) {
            throw new BusinessException(ResultCode.SUBTITLE_INVALID.getCode(), "字幕句不存在");
        }
        SubtitleTrackEntity track = trackMapper.selectById(cue.getTrackId());
        if (track == null || !media.getId().equals(track.getMediaItemId())) {
            throw new BusinessException(ResultCode.MEDIA_NOT_FOUND);
        }

        String revised = request.translation().trim();
        LocalDateTime now = LocalDateTime.now();
        if (translationFeedbackMapper != null) {
            translationFeedbackMapper.insert(TranslationFeedbackEntity.builder()
                    .userId(userId)
                    .mediaItemId(media.getId())
                    .trackId(track.getId())
                    .cueId(cue.getId())
                    .sourceText(cue.getSourceText())
                    .originalTranslation(cue.getTranslation())
                    .revisedTranslation(revised)
                    .originalProvider(cue.getTranslationProvider())
                    .createdAt(now)
                    .build());
        }

        cue.setTranslation(revised);
        cue.setTranslationLang("zh-CN");
        cue.setTranslationProvider("USER_EDITED");
        cue.setUpdatedAt(now);
        cueMapper.updateById(cue);

        if (!Boolean.FALSE.equals(request.syncToVocab()) && userWordMapper != null) {
            userWordMapper.update(null, new LambdaUpdateWrapper<UserWordEntity>()
                    .eq(UserWordEntity::getUserId, userId)
                    .eq(UserWordEntity::getContextCueId, cue.getId())
                    .set(UserWordEntity::getContextTranslation, revised)
                    .set(UserWordEntity::getUpdatedAt, now));
        }

        return MediaCueTranslationVo.from(cue);
    }

    @Override
    public MediaItemEntity requireOwned(String publicId, Long userId) {
        MediaItemEntity media = mediaMapper.selectOne(new LambdaQueryWrapper<MediaItemEntity>()
                .eq(MediaItemEntity::getPublicId, publicId)
                .eq(MediaItemEntity::getUserId, userId));
        if (media == null) {
            throw new BusinessException(ResultCode.MEDIA_NOT_FOUND);
        }
        return media;
    }

    @Override
    @Transactional
    public void softDelete(String publicId, Long userId) {
        MediaItemEntity media = requireOwned(publicId, userId);
        mediaMapper.deleteById(media);
    }

    private SubtitleTrackEntity latestReadyTrack(Long mediaId) {
        return trackMapper.selectList(new LambdaQueryWrapper<SubtitleTrackEntity>()
                        .eq(SubtitleTrackEntity::getMediaItemId, mediaId)
                        .eq(SubtitleTrackEntity::getIsOriginal, true)
                        .eq(SubtitleTrackEntity::getStatus, SubtitleStatus.READY.name())
                        .orderByDesc(SubtitleTrackEntity::getVersion)
                        .last("LIMIT 1"))
                .stream().findFirst().orElse(null);
    }
}

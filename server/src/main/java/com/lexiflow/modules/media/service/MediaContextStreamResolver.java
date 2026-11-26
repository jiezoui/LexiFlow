package com.lexiflow.modules.media.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.lexiflow.infra.security.JwtUtils;
import com.lexiflow.modules.media.entity.MediaItemEntity;
import com.lexiflow.modules.media.mapper.MediaItemMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 批量解析生词关联媒体（本地视频 / 播客）的可回放流地址，避免调用方重复查询与拼接 Token。
 */
@Service
@RequiredArgsConstructor
public class MediaContextStreamResolver {

    private final MediaItemMapper mediaItemMapper;
    private final JwtUtils jwtUtils;

    public String resolveStreamUrl(Long userId, String mediaPublicId) {
        if (userId == null || !StringUtils.hasText(mediaPublicId)) {
            return null;
        }
        return resolveStreamUrls(userId, List.of(mediaPublicId)).get(mediaPublicId);
    }

    public Map<String, String> resolveStreamUrls(Long userId, Collection<String> mediaPublicIds) {
        if (userId == null || mediaPublicIds == null || mediaPublicIds.isEmpty()) {
            return Collections.emptyMap();
        }
        List<String> cleanIds = mediaPublicIds.stream()
                .filter(StringUtils::hasText)
                .map(String::trim)
                .distinct()
                .toList();
        if (cleanIds.isEmpty()) {
            return Collections.emptyMap();
        }

        List<MediaItemEntity> items = mediaItemMapper.selectList(
                new LambdaQueryWrapper<MediaItemEntity>()
                        .eq(MediaItemEntity::getUserId, userId)
                        .in(MediaItemEntity::getPublicId, cleanIds)
        );
        if (items.isEmpty()) {
            return Collections.emptyMap();
        }

        Map<String, String> result = new HashMap<>(items.size());
        for (MediaItemEntity item : items) {
            String streamUrl = toPlayableStreamUrl(userId, item);
            if (streamUrl != null) {
                result.put(item.getPublicId(), streamUrl);
            }
        }
        return result;
    }

    private String toPlayableStreamUrl(Long userId, MediaItemEntity media) {
        if (media == null || !StringUtils.hasText(media.getPublicId())) {
            return null;
        }
        if (StringUtils.hasText(media.getStorageKey())) {
            String token = jwtUtils.generateMediaStreamToken(userId, media.getPublicId());
            return "/api/media/" + media.getPublicId() + "/stream?access=" + token;
        }
        if ("HTML5_AUDIO_REMOTE".equals(media.getPlaybackType()) && StringUtils.hasText(media.getSourceUrl())) {
            return media.getSourceUrl();
        }
        return null;
    }
}

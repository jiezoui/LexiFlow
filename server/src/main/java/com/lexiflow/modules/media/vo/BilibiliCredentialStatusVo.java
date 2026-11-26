package com.lexiflow.modules.media.vo;

import java.time.LocalDateTime;

public record BilibiliCredentialStatusVo(
        boolean configured,
        boolean hasServerDefault,
        String maskedTail,
        LocalDateTime updatedAt
) {
}

package com.lexiflow.modules.media.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record UpdateCueTranslationRequest(
        @NotBlank(message = "译文内容不能为空")
        @Size(max = 2000, message = "单句译文长度不能超过 2000 字符")
        String translation,
        Boolean syncToVocab
) {
}

package com.lexiflow.modules.media.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record UpdateBilibiliCredentialRequest(
        @NotBlank(message = "SESSDATA 不能为空")
        @Size(max = 1024, message = "Cookie 内容过长")
        String sessdata
) {
}

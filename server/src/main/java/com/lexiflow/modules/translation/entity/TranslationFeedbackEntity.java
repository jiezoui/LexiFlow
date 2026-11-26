package com.lexiflow.modules.translation.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("translation_feedback")
public class TranslationFeedbackEntity {

    @TableId(type = IdType.AUTO)
    private Long id;
    private Long userId;
    private Long mediaItemId;
    private Long trackId;
    private Long cueId;
    private String sourceText;
    private String originalTranslation;
    private String revisedTranslation;
    private String originalProvider;
    private LocalDateTime createdAt;
}

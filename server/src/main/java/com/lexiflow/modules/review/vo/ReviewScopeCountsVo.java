package com.lexiflow.modules.review.vo;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 闪卡中心各来源范围的实时待学/待复习计数
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Schema(name = "ReviewScopeCountsVo", description = "按来源划分的闪卡待复习与待学新词数量")
public class ReviewScopeCountsVo {

    private ScopeBucket all;
    private ScopeBucket vocab;
    private ScopeBucket video;
    private ScopeBucket reading;
    private ScopeBucket wordbook;

    @Schema(description = "当传入 mediaId 时，该媒体关联的待刷生词数")
    private Integer mediaCount;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ScopeBucket {
        private int reviewCount;
        private int newCount;
        private int totalCount;
    }
}

CREATE TABLE IF NOT EXISTS `translation_feedback` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `media_item_id` BIGINT UNSIGNED NOT NULL,
    `track_id` BIGINT UNSIGNED NOT NULL,
    `cue_id` BIGINT UNSIGNED NOT NULL,
    `source_text` TEXT NOT NULL,
    `original_translation` TEXT DEFAULT NULL,
    `revised_translation` TEXT NOT NULL,
    `original_provider` VARCHAR(64) DEFAULT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    KEY `idx_translation_feedback_cue` (`cue_id`, `created_at`),
    KEY `idx_translation_feedback_user` (`user_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户字幕译文人工修订反馈';

CREATE TABLE IF NOT EXISTS `user_media_credential` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `provider` VARCHAR(40) NOT NULL,
    `encrypted_value` TEXT NOT NULL,
    `masked_tail` VARCHAR(32) DEFAULT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_user_media_credential` (`user_id`, `provider`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户媒体平台可选加密凭据';

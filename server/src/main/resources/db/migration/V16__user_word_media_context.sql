ALTER TABLE `user_word`
    ADD COLUMN `context_media_id` VARCHAR(64) DEFAULT NULL AFTER `context_translation`,
    ADD COLUMN `context_media_title` VARCHAR(255) DEFAULT NULL AFTER `context_media_id`,
    ADD COLUMN `context_media_source` VARCHAR(32) DEFAULT NULL AFTER `context_media_title`,
    ADD COLUMN `context_cue_id` BIGINT UNSIGNED DEFAULT NULL AFTER `context_media_source`,
    ADD COLUMN `context_start_ms` BIGINT DEFAULT NULL AFTER `context_cue_id`,
    ADD COLUMN `context_end_ms` BIGINT DEFAULT NULL AFTER `context_start_ms`;

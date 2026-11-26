package com.lexiflow.modules.media.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.lexiflow.modules.media.entity.SubtitleCueEntity;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface SubtitleCueMapper extends BaseMapper<SubtitleCueEntity> {

    @Insert("""
            <script>
            INSERT INTO subtitle_cue (
                track_id, sequence_no, start_ms, end_ms, source_text,
                translation, translation_lang, translation_provider, tokens, token_version,
                created_at, updated_at
            ) VALUES
            <foreach collection="cues" item="cue" separator=",">
                (#{cue.trackId}, #{cue.sequenceNo}, #{cue.startMs}, #{cue.endMs}, #{cue.sourceText},
                 #{cue.translation}, #{cue.translationLang}, #{cue.translationProvider},
                 #{cue.tokens}, #{cue.tokenVersion}, #{cue.createdAt}, #{cue.updatedAt})
            </foreach>
            </script>
            """)
    int insertBatch(@Param("cues") List<SubtitleCueEntity> cues);

    @Update("""
            <script>
            UPDATE subtitle_cue
            SET
                translation = CASE id
                    <foreach collection="cues" item="cue">
                        WHEN #{cue.id} THEN #{cue.translation}
                    </foreach>
                END,
                translation_lang = #{translationLang},
                translation_provider = #{provider},
                updated_at = #{updatedAt}
            WHERE id IN
            <foreach collection="cues" item="cue" open="(" separator="," close=")">
                #{cue.id}
            </foreach>
            </script>
            """)
    int batchUpdateTranslations(
            @Param("cues") List<SubtitleCueEntity> cues,
            @Param("translationLang") String translationLang,
            @Param("provider") String provider,
            @Param("updatedAt") LocalDateTime updatedAt
    );
}

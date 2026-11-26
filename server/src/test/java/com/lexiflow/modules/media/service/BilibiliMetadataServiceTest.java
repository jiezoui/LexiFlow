package com.lexiflow.modules.media.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.lexiflow.modules.media.vo.DownloadRouteDescriptorVo;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class BilibiliMetadataServiceTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void parsesMultiPageMetadataAndCleansDecorativeTags() throws Exception {
        var data = mapper.readTree("""
                {
                  "title": "【精听素材】TED Talk: How AI Learns [中英双语]",
                  "duration": 900,
                  "pic": "//i0.hdslb.com/bfs/archive/test.jpg",
                  "owner": {"name": "EnglishPod"},
                  "pages": [
                    {"page": 1, "cid": 1001, "part": "Part 1 Intro", "duration": 420},
                    {"page": 2, "cid": 1002, "part": "Part 2 Deep Dive", "duration": 480}
                  ]
                }
                """);

        var detailed = BilibiliMetadataService.parseDetailed(data, "BV1xx411c7mD", 2);
        assertEquals("【精听素材】TED Talk: How AI Learns [中英双语] · Part 2 Deep Dive", detailed.rawTitle());
        assertEquals("TED Talk: How AI Learns [中英双语] · Part 2 Deep Dive", detailed.cleanTitle());
        assertEquals("EnglishPod", detailed.creator());
        assertEquals("https://i0.hdslb.com/bfs/archive/test.jpg", detailed.coverUrl());
        assertEquals(480L, detailed.durationSeconds());
        assertEquals(2, detailed.pages().size());
        assertEquals(1002L, detailed.pages().get(1).cid());
    }

    @Test
    void sanitizesSuggestedFileNameForLocalDownloader() {
        String fileName = DownloadRouteDescriptorVo.sanitizeFileName("A/B: Test? *Clip*", "BV1xx411c7mD", 3);
        assertEquals("A_B_ Test_ _Clip__P3.mp4", fileName);
    }

    @Test
    void keepsOriginalTitleIfStrippingTagsEmptiesIt() {
        assertEquals("【PureTag】", BilibiliMetadataService.cleanTitle("【PureTag】"));
    }
}

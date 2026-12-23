import unittest
from unittest.mock import AsyncMock

from engine.ghost_ai import provider
from engine.ghost_ai.demo import sample
from engine.ghost_ai.engine import _analyze


class HybridTests(unittest.IsolatedAsyncioTestCase):
    async def test_compound_generic_advice_can_be_improved_with_consent(self):
        text = "엑셀 지출표 만들어줘 그리고 동아리 행사별로 비교해줘"
        result = {"status":"suggest", "skill":"format", "tip":"행사별 차이가 보여.",
                  "addition":"각 행사를 나란히 놓고 지출 내역을 비교해줘."}
        remote = AsyncMock(return_value=(result,"small",(122,35)))
        local = await _analyze(sample(text), remote)
        remote.assert_not_called()
        self.assertEqual(local["usage"]["engine"],"local")
        req = dict(sample(text), remoteAllowed=True)
        out = await _analyze(req,remote)
        remote.assert_awaited_once_with(text,"review",1)
        self.assertEqual(out["usage"]["engine"],"remote")
        self.assertIn("나란히",out["rewrite"])
        remote.return_value = None
        fallback = await _analyze(req,remote)
        self.assertEqual(fallback["rewrite"],local["rewrite"])

    def test_guidance_is_curated_and_context_free(self):
        text="프로젝트 한별의 사전예약 랜딩페이지에 넣을 설명을 고민 중이야"
        system=provider.guidance({"text":text,"mode":"review"})
        self.assertIn("참고용",system)
        self.assertNotIn("한별",system)
        self.assertNotIn("https://",system)
        self.assertNotIn("참고용",provider.guidance({"text":text,"mode":"ask"}))

    async def test_protected_and_ocr_never_leave(self):
        transport=AsyncMock()
        for text,fields in (("동아리 예산서, 예산은 그대로",{}),("100자 이내로만 정리해줘",{"source":"ocr"}),
                            ("피그마 알려줘",{"context":"메모"}),("API_KEY=synthetic-value",{})):
            await _analyze(dict(sample(text), remoteAllowed=True,**fields),transport)
        transport.assert_not_awaited()

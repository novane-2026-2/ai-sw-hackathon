from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock

from engine.ghost_ai.engine import _analyze
from engine.ghost_ai.demo import sample
from engine.ghost_ai import validation
from engine.ghost_ai.protocol import Advice
from time import perf_counter


class ValidationTests(IsolatedAsyncioTestCase):
    def test_changed_anchors_and_conflicting_additions(self):
        text = "동아리 회비 3만원 장부를 만들어줘. 이름만 기록해."
        req = sample(text)
        for revised in (text.replace("3만원","5만원"),text+" 합계를 넣어줘.",text+" https://example.test"):
            result = Advice("suggest","format","이유",rewrite=revised).response(req,perf_counter())
            self.assertIsNotNone(validation.problem(req,result))

    async def test_conflict_has_no_apply_capability_keeps_paid_counts(self):
        item = {"status":"suggest","skill":"format","tip":"읽기 쉬워.","addition":"반말로 써줘."}
        remote = AsyncMock(return_value=(item,"small",(41,12)))
        req = dict(sample("교수님께 면담 일정 문의를 존댓말로 작성해줘."),remoteAllowed=True)
        result = await _analyze(req,remote)
        self.assertEqual(result["status"],"tip")
        self.assertIsNone(result["rewrite"])
        self.assertIsNone(result["suggestionId"])
        self.assertEqual(result["usage"]["inputTokens"],41)
        self.assertEqual(result["usage"]["outputTokens"],12)

    async def test_preserved_slide_count_prevents_bad_choice(self):
        req = dict(sample("장수는 그대로 두고 이 PPT 좀 줄여줘."),choiceId="slides")
        result=await _analyze(req,AsyncMock())
        self.assertNotEqual(result["status"],"suggest")

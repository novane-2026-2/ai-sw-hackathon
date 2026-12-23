"""Contrastive Korean drafts for the local pet. No live model or user data."""
import unittest
from unittest.mock import patch

from engine.ghost_ai.demo import sample
from engine.ghost_ai.engine import analyze


# Match the coach's contribution, not a keyword copied from the user's request.
# Each row is a distinct draft. Run both automatic and explicit review on it.
TARGETED = (
    ("동아리 회비 미납자를 찾는 엑셀 장부 만들어 줘.", r"미납|납부|완납|납입|필터|체크|구분"),
    ("카페의 항목별 매출을 정리할 엑셀 만들어 줘.", r"항목|상품|품목|메뉴|분류|구분|단가|수량|카테고리"),
    ("여행 경비를 정리할 엑셀 장부 만들어 줘.", r"여행|경비|비목|항목|분류|예산|통화|환율|지출|정산|결제|교통|숙박"),
    ("발표 시간이 초과돼서 이 PPT 좀 줄여줘.", r"시간|대본|발표량|분량|발표 길이|몇 분|발표 멘트"),
    ("이 PPT는 글씨가 너무 빽빽해. 좀 줄여줘.", r"본문|텍스트|글자|문장|글씨|여백|가독성|핵심어"),
    ("냉장고에 있는 재료로 저녁 메뉴 추천해줘.", r"재료|식재료|냉장고|뭐가 있"),
)

COMPLETE = (
    "동아리 회비 낸 사람 이름만 적는 엑셀 만들어 줘.",
    "동아리 회비 관리할 엑셀 장부 만들어 줘. 이름과 납부 여부 두 열만 필요해.",
    "여행 경비는 엑셀에 날짜와 금액만 적게 해줘. 합계나 수식은 넣지 마.",
    "교수님한테 실험실 방문 일정을 조율하는 이메일 써줘. 존댓말로 세 문장만 써줘.",
    "이 PPT는 장수는 그대로 두고 각 장의 글자 수만 절반으로 줄여줘.",
    "PPT 줄이지 말고 오탈자만 찾아줘.",
    "냉장고에 달걀과 두부만 있어. 10분 안에 만들 수 있는 저녁 메뉴 세 가지 추천해줘.",
    "냉장고에 있는 감자와 양파로 저녁 메뉴 추천해줘.",
    "이 코드의 반환값 오류만 고치고 다른 동작은 그대로 유지해줘.",
    "제주도 1박 2일 여행 일정을 시간대별 표로 짜줘.",
)


class AdviceQualityTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.remote = self.enterContext(patch("engine.ghost_ai.engine.provider.complete"))
        self.addCleanup(self.remote.assert_not_called)

    async def review(self, text, mode):
        req = dict(sample(text, mode), source="accessibility", platform="other", remoteAllowed=False)
        result = await analyze(req)
        self.assertEqual(result["usage"]["engine"], "local")
        return result

    async def test_advice_targets_the_missing_information(self):
        for text, target in TARGETED:
            for mode in ("auto", "review"):
                with self.subTest(text=text, mode=mode):
                    result = await self.review(text, mode)
                    extra = (result["rewrite"] or "").replace(text, "")
                    advice = " ".join((result["question"] or "", result["tip"], extra))
                    self.assertRegex(advice, target)
                    if "PPT" in text:
                        self.assertNotEqual(result["question"], "PPT에서 뭘 줄일까?")
                    if "냉장고" in text:
                        self.assertNotRegex(extra, r"달걀|계란|두부|감자|양파")

    async def test_sufficient_or_explicitly_limited_requests_are_left_alone(self):
        for text in COMPLETE:
            for mode in ("auto", "review"):
                with self.subTest(text=text, mode=mode):
                    result = await self.review(text, mode)
                    self.assertEqual(result["status"], "pass")
                    self.assertIsNone(result["rewrite"])

    async def test_recognize_the_email_purpose_without_asking_again(self):
        for text, purpose in (
            ("교수님한테 추천서 부탁하는 이메일 써줘.", "추천서"),
            ("교수님한테 인턴 지원 이메일 써줘.", "인턴"),
        ):
            for mode in ("auto", "review"):
                with self.subTest(text=text, mode=mode):
                    result = await self.review(text, mode)
                    self.assertNotRegex(result["question"] or "", r"목적|무슨 메일|어떤 메일|누구에게")
                    if result["rewrite"]:
                        self.assertIn(purpose, result["rewrite"])
                        self.assertIn("교수", result["rewrite"])

    async def test_ambiguous_requests_still_get_a_choice(self):
        for text in ("교수님한테 이메일 써줘.", "이 PPT 좀 줄여줘."):
            for mode in ("auto", "review"):
                with self.subTest(text=text, mode=mode):
                    result = await self.review(text, mode)
                    self.assertEqual(result["status"], "clarify")
                    self.assertGreaterEqual(len(result["choices"]), 2)
                    self.assertIsNone(result["rewrite"])

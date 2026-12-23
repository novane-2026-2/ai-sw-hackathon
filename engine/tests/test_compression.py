"""Public GHOST API checks for safe shortening of synthetic Korean drafts."""
import unittest
from unittest.mock import patch

from engine.ghost_ai.demo import sample
from engine.ghost_ai.engine import analyze


_FILLER = "어 음 일단 혹시 괜찮다면 "
_INTRO = _FILLER + "세종대 학생회 행사 소개를 존댓말로 두 문장 써줘. 잘 부탁해."
_REPEAT = "행사 입장료는 12,500원이고 시작은 18시야. 표로 정리해줘. 표로 정리해줘."


class CompressionTests(unittest.IsolatedAsyncioTestCase):
    async def compressed(self, text):
        req = sample(text)
        original = req.copy()
        result = await analyze(req)
        self.assertEqual(req, original)
        self.assertEqual((result["status"], result["skill"]), ("suggest", "concision"))
        self.assertEqual(result["usage"]["engine"], "local")
        self.assertTrue(result["suggestionId"])
        self.assertTrue(result["tip"].strip())
        rewrite = result["rewrite"]
        self.assertLess(len(rewrite), len(text))
        # Reanalyzing an accepted edit must not restart the compression loop.
        follow_up = dict(sample(rewrite, "auto"), draftId=req["draftId"], revision=2)
        second = await analyze(follow_up)
        self.assertEqual(second["status"], "pass")
        self.assertIsNone(second["rewrite"])
        return rewrite

    async def test_filler_preserves_named_topic_register_and_length(self):
        rewrite = await self.compressed(_INTRO)
        for term in ("세종대", "학생회", "행사", "소개", "존댓말", "두 문장"):
            self.assertIn(term, rewrite)
        self.assertNotIn(_FILLER.strip(), rewrite)

    async def test_adjacent_duplicate_with_amount_and_time(self):
        rewrite = await self.compressed(_REPEAT)
        for term in ("12,500원", "18시", "표로 정리"):
            self.assertEqual(rewrite.count(term), 1)

    async def test_filler_and_repetition_need_only_one_approval(self):
        rewrite = await self.compressed(_FILLER + _REPEAT + " 잘 부탁해.")
        self.assertNotIn(_FILLER.strip(), rewrite)
        for term in ("12,500원", "18시", "표로 정리"):
            self.assertEqual(rewrite.count(term), 1)

    async def test_restrictions_and_different_limits_are_not_duplicates(self):
        limits = ("제목은 15자 이하", "본문은 150자 이하", "이름은 넣지 마")
        text = _FILLER + "초대 문구 써줘. " + ". ".join(limits) + ". 잘 부탁해."
        response = await analyze(sample(text))
        # Declining the edit is also safe on a constrained prompt.
        if response["rewrite"] is not None:
            for restriction in limits:
                self.assertIn(restriction, response["rewrite"])

    async def test_literals_and_code_are_never_shortened_as_instructions(self):
        for fragment in (
            "“어 음 일단 혹시 괜찮다면 도와줘. 도와줘.”",
            '`잘 부탁해. 잘 부탁해.`',
            '```python\nprint("잘 부탁해. 잘 부탁해.")\n```',
        ):
            with self.subTest(fragment=fragment):
                text = _FILLER + "다음 예시의 뜻을 설명해줘. " + fragment
                result = await analyze(sample(text))
                if result["rewrite"] is not None:
                    self.assertIn(fragment, result["rewrite"])

    async def test_filler_and_skill_are_shown_together(self):
        text = "안녕하세요, 혹시 엑셀로 동아리 지출 장부를 만들어 줬으면 좋겠어."
        first = await analyze(sample(text))
        self.assertEqual((first["status"], first["skill"]), ("suggest", "skills"))
        self.assertIn("합계", first["rewrite"])
        self.assertNotIn("안녕하세요", first["rewrite"])
        self.assertIn("군더더기", first["tip"])
        self.assertNotIn("자로 줄였어", first["tip"])
        self.assertEqual((await analyze(sample(first["rewrite"], "auto")))["status"], "pass")

    async def test_ocr_text_is_not_compressed(self):
        for text in (_INTRO, _REPEAT):
            with self.subTest(text=text):
                result = await analyze(dict(sample(text), source="ocr"))
                self.assertIsNone(result["rewrite"])
                self.assertIsNone(result["suggestionId"])

    async def test_unquoted_source_material_keeps_greetings_and_fillers(self):
        for text in (
            "안녕하세요, 제 이름은 다희입니다. 이 문장을 스페인어로 번역해줘.",
            "안녕하세요 라는 표현을 일본어로 어떻게 번역하는지 보여줘. 감사합니다.",
            "어 음 혹시 안녕 이라는 단어를 포함해서 동화를 써 줬으면 좋겠어.",
            "안녕하세요, 처음 뵙겠습니다. 위 인사말을 영어로 바꿔줘.",
            "안녕하세요 라는 문구를 넣어서 작은 행사 포스터를 만들어줘.",
        ):
            with self.subTest(text=text):
                result = await analyze(sample(text))
                self.assertNotEqual(result["skill"], "concision")
                if result["rewrite"] is not None:
                    self.assertIn(text, result["rewrite"])

    async def test_sensitive_data_preempts_local_compression_and_network(self):
        marker = "synthetic@example.invalid"
        with patch("engine.ghost_ai.provider.complete") as remote:
            for field in ("text", "context"):
                with self.subTest(field=field):
                    req = dict(sample(_INTRO), remoteAllowed=True)
                    req[field] += " " + marker
                    result = await analyze(req)
                    self.assertEqual((result["status"], result["skill"]), ("tip", "context"))
                    self.assertIsNone(result["rewrite"])
                    self.assertNotIn(marker, str(result))
            remote.assert_not_called()

    async def test_clarification_and_choice_take_priority(self):
        text = _FILLER + "우리 팀 PPT 좀 줄여줘. 잘 부탁해."
        result = await analyze(sample(text))
        self.assertEqual(result["status"], "clarify")
        self.assertIn("body", {choice["id"] for choice in result["choices"]})
        self.assertIsNone(result["rewrite"])
        selected = await analyze(dict(sample(text), choiceId="body"))
        self.assertEqual((selected["status"], selected["skill"]), ("suggest", "preserve"))
        self.assertIn("본문", selected["rewrite"])
        self.assertIn("유지", selected["rewrite"])

"""End-to-end checks for combined requests through the public v1 interface."""
import unittest
from unittest.mock import patch

from engine.ghost_ai import composite
from engine.ghost_ai.demo import sample
from engine.ghost_ai.engine import analyze


RESEARCH = "해외 성공 사례를 조사해서 심사위원용 PPT 만들어줘"
BUDGET = "엑셀 지출표를 만들고 인스타 릴스 대본도 써줘"


class CompositeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.remote = self.enterContext(patch("engine.ghost_ai.provider.complete", return_value=None))

    def tearDown(self):
        self.remote.assert_not_called()

    async def check_edit(self, req, *targets):
        original = req.copy()
        result = await analyze(req)
        self.assertEqual(req, original)
        self.assertEqual((result["status"], result["skill"]), ("suggest", "skills"))
        self.assertEqual(result["usage"]["engine"], "local")
        self.assertTrue(result["suggestionId"])
        self.assertTrue(result["tip"].strip())
        self.assertTrue(result["rewrite"].startswith(req["text"]))
        added = result["rewrite"][len(req["text"]):]
        for pattern in targets:
            self.assertRegex(added, pattern)
        applied = sample(result["rewrite"], "auto")
        applied.update(draftId=req["draftId"], revision=req["revision"] + 1)
        second = await analyze(applied)
        self.assertEqual(second["status"], "pass")
        self.assertIsNone(second["rewrite"])

    async def test_both_intents_survive_in_one_local_suggestion(self):
        for draft, first, second in (
            (RESEARCH, "원자료|출처|성과", "제목|슬라이드|각 장|핵심 결론"),
            (BUDGET, "합계|수식", "장면|시청자|도입"),
            ("경쟁사를 비교 분석하고 팀원용 발표 자료 만들어줘",
             "같은 기준|추정|공개 자료", "제목|슬라이드|각 장|핵심 결론"),
        ):
            with self.subTest(draft=draft):
                await self.check_edit(dict(sample(draft), remoteAllowed=True), first, second)

    async def test_clarify_audience_before_combining(self):
        req = sample("해외 성공 사례를 조사해서 PPT 만들어줘")
        first = await analyze(req)
        self.assertEqual(first["status"], "clarify")
        self.assertIsNone(first["rewrite"])
        self.assertIn("ppt_jury", {choice["id"] for choice in first["choices"]})
        followup = dict(req, choiceId="ppt_jury", requestId="choose-jury")
        await self.check_edit(followup, "심사위원", "원자료|출처|성과")

    async def test_composite_respects_individual_edit_scope(self):
        for text in (
            "해외 성공 사례를 조사해서 심사위원용 PPT 표지를 만들어줘",
            "경쟁사를 비교 분석하고 팀원용 발표 자료 표지 만들어줘",
        ):
            with self.subTest(text=text):
                result = await analyze(sample(text))
                self.assertNotIn("각 장의 제목", result["rewrite"] or "")
                self.assertEqual(composite.parts(text), [])

    async def test_sequence_word_must_be_standalone(self):
        self.assertEqual(composite.parts("해외 성공 사례 조사 뒤풀이에 심사위원용 PPT 만들어줘"), [])
        for link in ("뒤", "뒤에"):
            with self.subTest(link=link):
                await self.check_edit(sample(f"해외 성공 사례를 조사한 {link} 심사위원용 PPT 만들어줘"),
                                      "원자료|출처|성과", "각 장|핵심 결론")

    async def test_mentions_and_exclusions_do_not_trigger_composition(self):
        for text in (
            "엑셀 지출표랑 인스타 릴스 대본의 차이가 뭐야?",
            "‘해외 성공 사례를 조사해서 PPT 만들어줘’라는 문장의 글자 수만 알려줘",
            "엑셀 지출표를 만들고 인스타 릴스 대본은 쓰지 마",
        ):
            with self.subTest(text=text):
                result = await analyze(sample(text, "auto"))
                self.assertNotEqual((result["status"], result["skill"]), ("suggest", "skills"))

    async def test_read_only_inputs_and_no_remote_fallback(self):
        for fields in ({"mode": "ask"}, {"source": "ocr", "remoteAllowed": True},
                       {"context": "참고 문맥", "remoteAllowed": True},
                       {"choiceId": "ppt_jury"}, {"text": BUDGET + " ghost@example.invalid"}):
            with self.subTest(fields=fields):
                result = await analyze({**sample(BUDGET), **fields})
                self.assertIsNone(result["rewrite"])
                self.assertIsNone(result["suggestionId"])

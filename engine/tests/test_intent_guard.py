"""Synthetic constraints and untrusted model deltas. No network or user history."""
from time import perf_counter
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock

from engine.ghost_ai import constraints, engine, validation
from engine.ghost_ai.demo import sample
from engine.ghost_ai.protocol import Advice


class IntentGuardTests(IsolatedAsyncioTestCase):
    async def test_proofreading_is_not_a_request_to_create_a_new_document(self):
        for text in ("기숙사 생활 안내문에서 오탈자만 고쳐줘. 다른 표현과 순서는 그대로 유지해줘.",
                     "공지를 읽고 맞춤법만 좀 수정해줘.", "교수님께 보낼 메일 오타만 고쳐줘.",
                     "동아리 모집글의 띄어쓰기만 확인해줘."):
            with self.subTest(text=text):
                for mode in ("review", "auto"):
                    result = await engine.analyze(sample(text, mode))
                    self.assertEqual(result["status"], "pass")
                stale = await engine.analyze(dict(sample(text), choiceId="notice_social"))
                self.assertIsNone(stale["suggestionId"])
        self.assertEqual((await engine.analyze(sample("동아리 모집 공지 작성해줘.")))["status"], "clarify")

    def test_polarity_and_scope(self):
        cases = (
            ("수치랑 출처는 전부 빼줘.", {"figures": "remove", "source": "remove"}),
            ("출처와 숫자를 절대 지우지 마.", {"source": "preserve", "figures": "preserve"}),
            ("출처는 유지하고 순서는 중요도 순으로 바꿔줘.", {"source": "preserve", "order": "change"}),
            ("수치만 지우고 출처는 명시해.", {"figures": "remove", "source": "include"}),
            ("사진과 표는 넣지 마.", {"image": "remove", "table": "remove"}),
            ("합계나 수식은 넣지 말아줘.", {"total": "remove", "formula": "remove"}),
            ("각 슬라이드의 본문에서 핵심 문구만 남겨 글자 수를 줄여줘.", {"body": "change"}),
            ("“출처 삭제”를 제목으로 써줘. \x60순서 변경\x60 \x60\x60\x60\n수치 생략\n\x60\x60\x60", {}),
        )
        for text, expected in cases:
            with self.subTest(text=text):
                self.assertEqual(constraints.extract(text), expected)

    async def test_body_choice_respects_explicit_changes(self):
        for directive, omit, keep in (
            ("출처는 지워줘.", "출처", "수치"),
            ("수치는 전부 삭제해줘.", "수치", "출처"),
            ("순서는 중요도 순으로 바꿔줘.", "순서", "슬라이드 수"),
            ("수치랑 출처는 다 빼줘.", "수치|출처", "순서"),
            ("출처는 제거하고 순서를 재정렬해.", "출처|순서", "수치"),
        ):
            with self.subTest(directive=directive):
                text = "이 PPT 좀 줄여줘. " + directive
                request = dict(sample(text), choiceId="body")
                result = await engine.analyze(request)
                self.assertEqual(result["status"], "suggest")
                self.assertTrue(result["rewrite"].startswith(text))
                delta = result["rewrite"][len(text):]
                self.assertIn("본문", delta)
                self.assertNotRegex(delta, omit)
                self.assertIn(keep, delta)
                self.assertEqual((await engine.analyze(sample(result["rewrite"], "auto")))["status"], "pass")

    async def test_locked_choices_removed_and_stale_selection_blocked(self):
        for directive, obsolete in (("장수는 그대로", "slides"), ("슬라이드 수는 건드리지 마", "slides"),
                                    ("발표 시간은 유지해줘", "time"), ("본문은 보존해줘", "body")):
            text = "이 PPT 좀 줄여줘. " + directive
            for choice in (None, obsolete):
                with self.subTest(text=text, choice=choice):
                    result = await engine.analyze(dict(sample(text), choiceId=choice))
                    self.assertEqual(result["status"], "clarify")
                    self.assertEqual({i["id"] for i in result["choices"]}, {"slides", "body", "time"} - {obsolete})
                    self.assertIsNone(result["suggestionId"])
                    self.assertIsNone(result["rewrite"])

    def test_conflicting_or_fabricated_deltas_rejected(self):
        cases = (
            ("수치는 지워줘.", "수치와 출처는 그대로 남겨줘."),
            ("순서는 바꿔줘.", "슬라이드 수와 순서는 유지해줘."),
            ("출처는 유지해.", "출처는 생략해줘."),
            ("출처는 지워줘.", "모든 출처를 기재해줘."),
            ("슬라이드 수는 유지해.", "페이지 수를 줄여줘."),
            ("본문은 그대로 두고 디자인만 수정해줘.", "본문을 짧게 압축해줘."),
            ("도표를 설명해줘.", "열 장으로 정리해줘."),
            ("도표를 설명해줘.", "２０쪽까지만 다뤄줘."),
            ("도표를 설명해줘.", "일곱 문장만 써줘."),
            ("출처는 지워줘.", "출\u200b처를 명시해줘."),
        )
        for original, delta in cases:
            with self.subTest(original=original, delta=delta):
                req = sample(original)
                advice = Advice("suggest", "format", "합성 후보", rewrite=original + " " + delta)
                self.assertIsNotNone(validation.problem(req, advice.response(req, perf_counter(), "test-model")))

    async def test_rejected_llm_delta_is_not_applicable_and_usage_survives(self):
        text = "위원회 발표용 예산안을 검토해줘. 출처는 지워줘."
        raw = dict(status="suggest", skill="context", tip="출처가 보이면 확인하기 쉬워.",
                   addition="각 수치 옆에 출처를 기재해줘.")
        transport = AsyncMock(return_value=(raw, "test-model", (23, 11)))
        req = dict(sample(text), remoteAllowed=True)
        answer = await engine._analyze(req, transport)
        transport.assert_awaited_once()
        self.assertEqual(answer["status"], "tip")
        self.assertIsNone(answer["suggestionId"])
        self.assertIsNone(answer["rewrite"])
        self.assertEqual(answer["usage"]["inputTokens"], 23)
        self.assertEqual(answer["usage"]["outputTokens"], 11)

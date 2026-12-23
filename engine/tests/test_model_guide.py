import json
import re
import unittest
from datetime import date, timedelta
from unittest.mock import patch

from engine.ghost_ai import model_guide as guide
from engine.ghost_ai.demo import sample
from engine.ghost_ai.engine import analyze


# Five independently worded questions per task, evaluated on both platforms.
QUESTIONS = [
    ("fast", "글자", [
        "맞춤법 검사엔 어떤 모델이 좋아?", "오탈자 잡는 모델 추천해 줘", "띄어쓰기 볼 때 뭐 써?",
        "문장 교정용 모델 골라 줘", "철자를 확인하려는데 무슨 모델 쓰지?",
    ]),
    ("fast", "골라", [
        "짧은 요약용 모델 추천", "짧은 글 핵심만 보려면 어떤 모델?", "세 줄 정리할 때 뭘 써?",
        "메모를 간추릴 건데 무슨 모델이 나아?", "요점을 뽑을 모델은 뭐가 좋을까?",
    ]),
    ("fast", "언어", [
        "번역은 어떤 모델로 해?", "일본어로 옮길 때 뭐가 좋아?", "영작용 모델 추천해 줘",
        "영문으로 바꾸는 모델 알려줘", "한영 번역할 땐 뭘 쓰면 돼?",
    ]),
    ("reasoning", "오류", [
        "코딩할 때 어떤 모델이 좋아?", "코드 수정할 건데 모델 좀 골라줘", "버그 잡으려면 뭐 써?",
        "디버깅에 맞는 모델은?", "파이썬 에러를 고치려는데 어떤 AI지?",
    ]),
    ("reasoning", "풀이", [
        "수학 문제에 좋은 모델 있어?", "방정식 풀 땐 뭘 써?", "미적분용 모델 추천",
        "증명 과정 확인할 때 무슨 모델?", "확률 계산은 어떤 걸 쓰지?",
    ]),
    ("reasoning", "대조", [
        "여러 조건 비교에는 어떤 모델?", "조건 세 개를 따져 보려면 뭐가 좋아?",
        "기준에 맞춰 대안을 고르는 모델을 찾아줘", "장단점 비교할 때 뭘 써?", "복잡한 조건에 맞는 모델 골라줘",
    ]),
    ("long", "결론", [
        "논문 요약에는 무슨 모델 써?", "긴 논문을 번역할 때 어떤 모델이 좋아?",
        "연구 자료를 읽을 모델 추천", "긴 PDF 요약엔 뭘 써?", "200페이지 보고서를 읽기에 좋은 모델은?",
    ]),
    ("long", "파일", [
        "여러 파일 비교에 어떤 모델을 써?", "파일 여러 개 요약할 때 뭐가 좋아?", "PDF 3개 볼 모델 추천",
        "문서 두 개를 같이 읽을 모델은?", "여러 개의 보고서를 분석할 땐 뭘 써?",
    ]),
    ("web", "추론", [
        "최신 소식은 무슨 모델?", "뉴스 요약할 때 뭐 써?", "실시간 소식에 알맞은 모델 추천해줘",
        "최신 논문을 찾을 때 어떤 AI?", "오늘 뉴스 보려면 뭘 골라?",
    ]),
    ("web", "가격", [
        "가격 비교할 모델 골라 줘", "노트북 최저가는 어떤 모델로 찾아?", "시세 볼 때 뭘 써?",
        "오늘 환율을 확인할 모델이 있어?", "항공권 가격 볼 때 뭐가 좋아?",
    ]),
    ("image", "그려", [
        "이미지 만들기용 모델 추천", "그림 그릴 때 무슨 모델 써?", "사진을 생성할 때 어떤 AI?",
        "로고 제작에는 어떤 모델이 좋아?", "일러스트를 그려 줄 모델 알려줘",
    ]),
]

PREFIX = {"fast": "빠른 모델", "reasoning": "추론에 강한 모델", "long": "긴 문서를 다루는 모델",
          "web": "웹 검색", "image": "이미지 생성 도구"}


class ModelGuideTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.rows = json.loads(guide._CATALOG.read_text(encoding="utf-8"))
        self.names = {(r["platform"], r["kind"]): r["displayName"] for r in self.rows}

    async def ask(self, text, platform, **changes):
        req = dict(sample(text, "ask"), platform=platform, **changes)
        result = await analyze(req)
        self.assertEqual((result["status"], result["skill"]), ("tip", "model"))
        self.assertIsNone(result["rewrite"])
        self.assertEqual(result["choices"], [])
        sentences = re.split(r"(?<=[.!?])\s+", result["tip"])
        self.assertEqual(len(sentences), 3)
        return sentences

    async def test_topics_and_platforms(self):
        self.assertEqual(len(self.names), 6)
        with patch.object(guide, "date", wraps=date) as clock, patch("engine.ghost_ai.provider.complete") as api:
            for platform in ("chatgpt", "claude"):
                for kind, clue, questions in QUESTIONS:
                    self.assertEqual(len(set(questions)), 5)
                    for text in questions:
                        with self.subTest(platform=platform, text=text):
                            row = next((r for r in self.rows if (r["platform"], r["kind"]) == (platform, kind)), None)
                            clock.today.return_value = date.fromisoformat(row["checkedOn"]) if row else date.today()
                            first, reason, switch = await self.ask(text, platform, remoteAllowed=True)
                            self.assertTrue(first.startswith(PREFIX[kind]))
                            self.assertIn(clue, reason)
                            self.assertIn("봐", switch)
                            expected = self.names.get((platform, kind))
                            for name in set(self.names.values()):
                                self.assertEqual(name in first, name == expected)
                            self.assertEqual("요금제" in first, bool(expected))
            api.assert_not_awaited()

    async def test_expiry_and_invalid_metadata(self):
        day = date(2026, 1, 15)
        for row in self.rows:
            platform, kind = row["platform"], row["kind"]
            for age in (-1, 0, 30, 31):
                copy = dict(row, checkedOn=(day - timedelta(days=age)).isoformat())
                with patch.object(guide, "_CATALOG") as file:
                    file.read_text.return_value = json.dumps([copy])
                    self.assertEqual(guide.display_name(platform, kind, day),
                                     row["displayName"] if 0 <= age <= 30 else None)
        row = dict(self.rows[0], checkedOn=date.today().isoformat())
        for data in ([], [row, row], [dict(row, verified=False)], [dict(row, sources=[])],
                     [dict(row, sources=["https://example.invalid/"])], [dict(row, checkedOn="")],
                     [dict(row, checkedOn=(date.today() - timedelta(days=31)).isoformat())]):
            with patch.object(guide, "_CATALOG") as file:
                file.read_text.return_value = json.dumps(data)
                first, _, _ = await self.ask("번역은 어떤 모델?", "chatgpt")
                self.assertEqual(first, "빠른 모델부터 써 봐.")
        with patch.object(guide, "_CATALOG") as file:
            file.read_text.side_effect = FileNotFoundError
            first, _, _ = await self.ask("코딩용 모델 추천", "claude")
            self.assertEqual(first, "추론에 강한 모델부터 써 봐.")

    async def test_unknown_and_other_platforms(self):
        for platform in ("chatgpt", "claude", "other"):
            for level in range(1, 6):
                first, _, _ = await self.ask("도자기 감상에 무슨 모델이 좋을까?", platform, level=level)
                self.assertTrue(first.startswith("기본 모델"))
                self.assertNotIn("예:", first)
        for platform in ("other", "gemini", "cursor"):
            first, _, _ = await self.ask("논문 요약 모델 추천", platform)
            self.assertEqual(first, "긴 문서를 다루는 모델부터 써 봐.")

    async def test_context_and_other_help(self):
        for text, kind in [
            ("논문 초록만 요약하려면 무슨 모델?", "fast"),
            ("장문 요약은 어떤 모델로 하지?", "long"),
            ("최신 가격을 요약할 모델은?", "web"),
            ("어떤 모델로 사과에 대해 이야기하면 좋을까?", "default"),
        ]:
            first, _, _ = await self.ask(text, "chatgpt")
            self.assertTrue(first.startswith(PREFIX.get(kind, "기본 모델")))
        for text in ("MCP와 스킬 중 뭐가 좋아?", "이 모델로 웹 검색하려면?"):
            self.assertNotEqual((await analyze(sample(text, "ask")))["skill"], "model")

    async def test_auto_never_recommends(self):
        with patch("engine.ghost_ai.provider.complete") as api:
            for _, _, questions in QUESTIONS:
                for text in questions:
                    result = await analyze(sample(text, "auto"))
                    self.assertNotEqual(result["skill"], "model")
                    self.assertFalse(any(n in result["tip"] for n in self.names.values()))
            api.assert_not_awaited()

    async def test_remote_cannot_replace_unverified_label(self):
        bad = dict(status="tip", skill="model", tip="UNVERIFIED_LABEL", addition=None)
        with patch("engine.ghost_ai.provider.complete", return_value=(bad, "fixture", (4, 5))):
            result = await analyze(dict(sample("어떤 모델을 골라?", "ask"), remoteAllowed=True))
        self.assertNotIn("UNVERIFIED_LABEL", result["tip"])
        self.assertEqual(result["skill"], "model")
        self.assertEqual(result["usage"]["inputTokens"], 4)

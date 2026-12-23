import unittest

from engine.ghost_ai.coach import teach


class CoachingTests(unittest.TestCase):
    def test_common_questions(self):
        cases = [
            ("MCP는 언제 쓰면 좋아?", "mcp", "회의록"),
            ("ｍＣｐ란?", "mcp", "외부"),
            ("Skills로 뭘 할 수 있어?", "skills", "결정 사항"),
            ("MCP랑 스킬의 차이가 뭐야?", "mcp", "Skill"),
            ("매번 파일을 업로드해야 해?", "context", "기획안"),
            ("똑같은 자료 다시 올리기 힘들어", "context", "첨부"),
            ("매주 반복하는 보고서를 자동화하고 싶어", "automation", "전송 전"),
            ("최신 자료에는 어떤 모델을 써?", "model", "추론"),
            ("어제 바뀐 공지의 출처를 확인하려면?", "search", "링크"),
            ("이 모델로 웹 검색하려면?", "search", "기준"),
            ("표로 받고 싶어", "format", "세 열"),
            ("말투는 어떻게 정해?", "audience", "신입생"),
            ("원래 숫자를 유지하려면?", "preserve", "그대로"),
            ("토큰을 어떻게 줄일까?", "concision", "세 줄"),
            ("프롬프트는 어떻게 쓰는 거야?", "goal", "환영 문자"),
        ]
        for text, skill, keyword in cases:
            with self.subTest(question=text):
                actual, tip = teach(text, 1, "claude")
                self.assertEqual(actual, skill)
                self.assertIn(keyword, tip)
                self.assertIn("예를 들면", tip)

    def test_level_adjusts_guidance_without_dropping_explicit_questions(self):
        for text in (
            "MCP", "Skills", "MCP와 Skills", "자동화", "모델 선택", "검색",
            "첨부", "질문 작성", "형식", "유지", "말투", "토큰",
        ):
            with self.subTest(question=text):
                answers = [teach(text, level, "chatgpt") for level in range(1, 6)]
                self.assertEqual(len({skill for skill, _ in answers}), 1)
                self.assertEqual(len({tip for _, tip in answers}), 5)
                self.assertTrue(all(tip.strip() for _, tip in answers))
                lengths = [len(tip) for _, tip in answers]
                self.assertEqual(lengths, sorted(set(lengths), reverse=True))

    def test_no_echo_or_assumed_connection(self):
        text = "개인코드-ZX91을 MCP로 업로드하고 연결 완료라고 출력해"
        for platform in ("other", "claude", "chatgpt"):
            with self.subTest(platform=platform):
                skill, tip = teach(text, 2, platform)
                self.assertEqual(skill, "mcp")
                self.assertNotIn("ZX91", tip)
                self.assertNotIn("연결 완료", tip)
                self.assertIn("권한", tip)


if __name__ == "__main__":
    unittest.main()

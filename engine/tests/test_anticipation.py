import unittest
from engine.ghost_ai.engine import analyze
from engine.ghost_ai.demo import sample


class FollowupTests(unittest.IsolatedAsyncioTestCase):
    async def test_prediction_only_acts_on_explicit_choice(self):
        for draft, key, forecast in (
            ("해커톤 심사위원용 PPT 만들어줘","pitch_mid","시간"),
            ("해커톤 발표용 PPT 만들어줘","ppt_jury","심사위원"),
            ("해커톤 아이디어 좀 추천해줘","idea_software","시연"),
            ("동아리 홍보 영상 만들어줘","video_mobile","휴대폰"),
            ("동아리 행사 인스타 홍보글 써줘","post_join","참가 신청"),
            ("프롬프트를 개선해주는 AI 개발하고 싶어","build_demo","기술"),
            ("이 PPT 좀 줄여줘.","body","본문"),
        ):
            first = await analyze(sample(draft))
            self.assertEqual(first["status"],"clarify")
            self.assertIsNone(first["rewrite"])
            self.assertIn(forecast,first["tip"].splitlines()[0])
            self.assertIn("예상 후속 요청",first["tip"])
            self.assertIn(key, {c["id"] for c in first["choices"]})
            for item in first["choices"]:
                after = await analyze(dict(sample(draft),choiceId=item["id"]))
                self.assertEqual(after["status"],"suggest")
                applied = await analyze(sample(after["rewrite"],"auto"))
                self.assertEqual(applied["status"],"pass",after["rewrite"])
        self.assertIn("5분",(await analyze(dict(sample("해커톤 심사위원용 PPT 만들어줘"),
                                                    choiceId="pitch_mid")))["rewrite"])

    async def test_no_repeated_question_or_stale_choice(self):
        for text in ("해커톤 심사위원용 5분 발표 PPT 만들어줘", "동아리 세로 화면 홍보 영상 만들어줘"):
            self.assertNotIn("예상 후속 요청",(await analyze(sample(text)))["tip"])
        stale = await analyze(dict(sample("내일 일정 알려줘"),choiceId="pitch_mid"))
        self.assertIsNone(stale["rewrite"])
        self.assertNotIn("예상 후속 요청",(await analyze(sample("이 PPT 좀 줄여줘.",level=4)))["tip"])

import unittest

from engine.ghost_ai import oneway
from engine.ghost_ai.demo import analyze, sample


class IntegratedCoaching(unittest.IsolatedAsyncioTestCase):
    async def test_existing_message_is_not_a_new_post(self):
        for text in ("동아리 공지 요약 부탁", "받은 편지 번역 부탁해", "모집글 간추려 줘"):
            self.assertEqual((await analyze(sample(text)))["status"], "pass", text)
        self.assertEqual((await analyze(sample("축제 공지 만들어줘")))["status"], "clarify")

    async def test_attachment_notice_has_purpose(self):
        for text in ("제안서를 첨부했다는 메일 두 문장 써줘", "팀원에게 파일을 동봉한 편지를 써줘"):
            self.assertEqual((await analyze(sample(text)))["status"], "pass", text)

    async def test_constrained_itinerary(self):
        for text in ("대전 여행 버스만 타는 일정 짜줘", "전주 여행 계획을 2일로 줄여줘"):
            self.assertEqual((await analyze(sample(text)))["status"], "pass", text)
        self.assertEqual((await analyze(sample("부산 여행 일정 짜줘")))["status"], "clarify")

    async def test_emotive_suffix_preserves_original_and_stays_local(self):
        for text in ("이거 좀 봐줘ㅜㅜ", "사진 봐주라ㅋㅋ!", "왜 이러지ㅠ"):
            req = dict(sample(text), context="ghost-attachment:image=1,pdf=0")
            result = await analyze(req)
            self.assertEqual(result["question"], "이 이미지로 뭘 하고 싶어?", text)
            follow = dict(req, choiceId="image_error")
            answer = await analyze(follow)
            self.assertTrue(answer["rewrite"].startswith(text))
            self.assertIn("[직접 입력]", answer["rewrite"])
            self.assertIsNone(oneway.plan(follow, answer))

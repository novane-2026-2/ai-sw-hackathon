import unittest
from unittest.mock import patch

from engine.ghost_ai import attachments, retrieval, skills
from engine.ghost_ai.demo import analyze, sample


IMAGE = "ghost-attachment:image=1,pdf=0"
PDF = "ghost-attachment:image=0,pdf=1"
BOTH = "ghost-attachment:image=3,pdf=2"


async def check(text, context=IMAGE, choice=None, mode="review", **kwargs):
    return await analyze(dict(sample(text, mode), context=context, choiceId=choice, **kwargs))


class AttachmentTests(unittest.IsolatedAsyncioTestCase):
    async def test_strict_context(self):
        self.assertEqual(attachments.parse(BOTH), (3, 2))
        self.assertEqual(attachments.parse("ghost-attachment:image=10,pdf=21"), (10, 21))
        for invalid in (" " + IMAGE, IMAGE + "\n", IMAGE + ",file=1", IMAGE.upper(),
                        "ghost-attachment:pdf=1,image=1", "ghost-attachment:image=-1,pdf=0",
                        "ghost-attachment:image=1, pdf=0", "ghost-attachment:image=１,pdf=0",
                        "ghost-attachment:image=3", "이미지 포함", "context"):
            self.assertIsNone(attachments.parse(invalid))
            self.assertNotEqual((await check("이거 봐줘", invalid))["question"], attachments.IMAGE.question)
            self.assertIsNone((await check("엑셀 지출표 만들어줘", invalid))["rewrite"])
        for context in ("", "ghost-attachment:image=0,pdf=0", IMAGE, PDF):
            self.assertEqual((await check("엑셀 지출표 만들어줘", context))["status"], "suggest")
        self.assertNotEqual((await check("이거 봐줘", "ghost-attachment:image=0,pdf=0"))["status"], "clarify")
        self.assertEqual((await check("이 PPT 좀 줄여줘.", IMAGE))["question"], "PPT에서 뭘 줄일까?")
        self.assertEqual((await check("이 PPT 좀 줄여줘.", IMAGE, "body"))["status"], "suggest")

    async def test_image(self):
        for text in ("이거 좀 봐줘", "이 사진 확인해 주세요", "이 이미지로 뭘 할 수 있어?", "캡처 분석해줘", "이 사진 봐주세요", "이거 도와줄 수 있어?"):
            result = await check(text, mode="auto")
            self.assertEqual(result["question"], "이 이미지로 뭘 하고 싶어?", text)
            self.assertEqual([c["label"] for c in result["choices"]],
                             ["오류 해결", "글자 옮겨 적기", "내용 설명", "디자인 의견"])
            for option, word in zip(result["choices"], ("하려던 일: [직접 입력]", "옮겨 적어", "설명", "가독성")):
                revised = await check(text, IMAGE, option["id"])
                self.assertEqual(revised["status"], "suggest")
                self.assertTrue(revised["rewrite"].startswith(text))
                self.assertIn(word, revised["rewrite"])
                self.assertEqual((await check(revised["rewrite"]))["status"], "pass")

    async def test_clear_requests(self):
        for text in ("이 사진 속 글자 번역해줘", "이미지 글자를 옮겨 적어줘", "이 화면의 오류 원인 알려줘",
                     "이 사진 속 수학 문제 풀어줘", "이 이미지 디자인 피드백 줘"):
            self.assertEqual((await check(text))["status"], "pass", text)
        for text in ("이 PDF 전체 요약해줘", "논문의 결론만 정리해 줘", "PDF 3~7쪽을 요약해줘", "PDF 3페이지부터 요약해줘",
                     "표와 숫자만 요약해줘", "PDF를 영어로 번역해 줘"):
            self.assertEqual((await check(text, PDF))["status"], "pass", text)

    async def test_pdf_and_mixed(self):
        for text, context in (("이 논문 요약해줘", PDF), ("이거 봐줘", PDF), ("PDF를 검토해줘", PDF), ("PDF 핵심 정리해줘", BOTH)):
            result = await check(text, context)
            self.assertEqual([c["label"] for c in result["choices"]], ["전체 요약", "특정 부분", "표와 숫자만"])
            for opt, word in zip(result["choices"], ("전체", "[직접 입력]", "표와 숫자만")):
                revised = await check(text, context, opt["id"])
                self.assertEqual(revised["status"], "suggest")
                self.assertIn(word, revised["rewrite"])
                self.assertEqual((await check(revised["rewrite"], context))["status"], "pass")
        self.assertEqual((await check("이 사진 봐줘", BOTH))["question"], attachments.IMAGE.question)
        self.assertEqual((await check("이거 봐줘", PDF, "image_text"))["question"], attachments.PDF.question)
        self.assertIsNone((await check("이거 봐줘", IMAGE, "pdf_all"))["rewrite"])

    async def test_safety(self):
        with patch("engine.ghost_ai.provider.complete") as provider:
            for text in ("이거 봐줘", "이 사진 속 글자 번역해줘", "안녕하세요"):
                await check(text, remoteAllowed=True)
            provider.assert_not_awaited()
        self.assertEqual((await check("이거 봐줘", mode="ask"))["status"], "tip")
        self.assertIsNone((await check("이거 봐줘", IMAGE, "image_error", source="ocr"))["rewrite"])
        self.assertEqual((await check("비밀번호: example-1234"))["skill"], "context")


class NotebookTests(unittest.IsolatedAsyncioTestCase):
    async def test_computers(self):
        for text in ("노트북 추천해줘", "노트북 구매하려고 해"):
            for mode in ("auto", "review"):
                result = await check(text, "", mode=mode)
                self.assertEqual(result["question"], "노트북을 주로 어디에 쓸 거야?")
                for option in result["choices"]:
                    follow = await check(text, "", option["id"])
                    self.assertEqual(follow["status"], "suggest")
                    self.assertIn("노트북", follow["rewrite"])
                    self.assertNotIn("첫 셀", follow["rewrite"])
        for text in ("노트북 좀 봐줘", "노트북 추천해줘", "게임용 노트북 추천해줘", "노트북 구매"):
            self.assertNotIn("jupyter-notebook", {hit.slug for hit in retrieval.hints(text)})
            self.assertNotIn("jupyter-notebook", {item["slug"] for item in skills.search_skills(text)})
        self.assertEqual((await check("노트북 좀 봐줘", ""))["status"], "pass")

    async def test_notebook_cells(self):
        for text in ("노트북 셀을 정리해줘", "노트북 실행 순서를 정리해줘", "주피터 노트북 만들어줘"):
            self.assertIn("jupyter-notebook", {hit.slug for hit in retrieval.hints(text)})
            self.assertEqual(skills.notebook_kind(text), "jupyter")
            self.assertEqual(skills.search_skills(text)[0]["slug"], "jupyter-notebook")
            self.assertIn("셀", (await check(text, ""))["rewrite"])

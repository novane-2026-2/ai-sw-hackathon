"""Exercise the exact two-paragraph prompt used by the desktop app."""
import re
import unittest
from unittest.mock import patch

from engine.ghost_ai.demo import sample
from engine.ghost_ai.engine import analyze

# (expected category, a topic cue in the explanation, five synthetic drafts)
CASES = [
    ("빠른 모델", "메일", [
        "교수님께 일정 변경 메일 써줘", "면접 감사 이메일 초안 부탁해요", "거래처에 답장하고 싶어",
        "회의 일정을 알리는 E-mail을 작성해 줘", "보고서 제출 메일을 정중하게 써줄래?",
    ]),
    ("빠른 모델", "안내", [
        "짧은 안내문 만들어 줘", "동아리 단톡방 공지 한 줄만", "행사 시간을 공지문으로 써 주세요",
        "학부모 안내 문자 부탁해", "스터디 공지글을 두 문장으로 적어줘",
    ]),
    ("추론에 강한 모델", "슬라이드", [
        "발표 PPT 만들어 줘", "친환경 도시를 주제로 피피티 구성 좀 잡아줄래?", "발표 자료가 필요해요",
        "신입생 대상 슬라이드 순서를 짜줘", "이 파워포인트의 발표 흐름을 바꿔 줘",
    ]),
    ("추론에 강한 모델", "보고서", [
        "실험 보고서 작성 부탁해", "분기 보고서를 쓰고 싶어", "독서 리포트를 구성해 줘",
        "시장 조사 보고서의 결론과 근거를 검토해줘", "경제학 레포트 목차 좀 짜줄래?",
    ]),
    ("추론에 강한 모델", "여행", [
        "부산 여행 계획 짜 줘", "숙소와 예산에 맞춰 여행 동선을 짜 주세요", "제주 2박 3일 일정, 차 없이 가고 싶어",
        "교통이랑 식비를 고려한 가족 여행 코스 부탁해", "여러 조건을 비교해서 관광 일정을 만들어 줘",
    ]),
    ("추론에 강한 모델", "엑셀", [
        "엑셀 수식 넣어줘", "Excel로 비용 합계랑 평균을 구하고 싶어", "엑셀에서 VLOOKUP이 안 돼요",
        "스프레드시트에 조건별로 집계하는 함수 좀 만들어줘", "구글 시트로 회비 자동 계산해 줄래?",
    ]),
    ("긴 문서를 다루는 모델", "슬라이드", [
        "긴 첨부 자료를 바탕으로 발표 PPT 만들어 줘", "첨부 파일이 길어. 피피티로 정리해 줘",
        "첨부한 80쪽 PDF로 발표 자료를 구성해 주세요", "방대한 참고 자료를 읽고 슬라이드로 요약해 줘",
        "파워포인트가 필요해. 여러 개의 파일을 첨부했어",
    ]),
    ("긴 문서를 다루는 모델", "보고서", [
        "긴 첨부 자료가 있어. 보고서 써 줘", "첨부한 자료가 긴데 레포트로 정리해줄래?",
        "보고서 작성을 위해 120페이지 문서를 첨부했어요", "첨부 자료 분량이 많아. 리포트로 만들어줘",
        "여러 파일을 종합해서 보고서 작성해",
    ]),
    ("빠른 모델", "슬라이드", [
        "PPT 글만 줄이기", "피피티 글자 수를 조금만 줄여 주세요", "슬라이드 본문만 간결하게 다듬어줘",
        "발표 자료에서 오탈자만 고칠래", "파워포인트의 문구를 짧게 해 줘",
    ]),
    ("빠른 모델", "엑셀", [
        "엑셀로 표 좀 정리해줘", "엑셀 열 이름만 다듬을래", "Excel에서 표 모양을 바꿔줘",
        "구글 시트에 목록을 적어 줘", "스프레드시트로 준비물 표를 부탁해요",
    ]),
    ("조건부", "계산", [
        "과제 좀 도와줘", "숙제 어떻게 하지?", "수행평가 준비 같이 해 줄래?", "대학 과제 도움 부탁드려요",
        "내일 과제 내야 해",
    ]),
    ("추론에 강한 모델", "풀이", [
        "수학 과제 도와줘", "숙제에서 평균 계산을 해야 해", "미적분 과제 풀이를 검토해 줘",
        "수행평가에 나온 방정식 좀 풀어줘", "확률 과제를 같이 풀자",
    ]),
    ("빠른 모델", "문장", [
        "과제 글 다듬기", "숙제 문장을 자연스럽게 고쳐줘", "과제 글의 표현만 정리해 주실래요?",
        "수행평가 글 맞춤법만 봐 줘", "과제 윤문 부탁해",
    ]),
]


class DesktopModelTests(unittest.IsolatedAsyncioTestCase):
    async def test_desktop_questions(self):
        with patch("engine.ghost_ai.provider.complete") as remote:
            for expected, clue, drafts in CASES:
                self.assertEqual(len(set(drafts)), 5)
                for platform in ("chatgpt", "claude"):
                    for draft in drafts:
                        with self.subTest(draft=draft, platform=platform):
                            question = draft + "\n\n이 작업엔 어떤 모델이 좋아?"
                            req = dict(sample(question, "ask"), platform=platform, remoteAllowed=True)
                            result = await analyze(req)
                            self.assertEqual((result["status"], result["skill"]), ("tip", "model"))
                            self.assertIsNone(result["rewrite"])
                            first, reason, switch = re.split(r"(?<=[.!?])\s+", result["tip"])
                            if expected == "조건부":
                                self.assertIn("계산", first)
                                self.assertIn("추론에 강한 모델", first)
                                self.assertIn("글 다듬기", first)
                                self.assertIn("빠른 모델", first)
                                self.assertNotIn("예:", first)
                            else:
                                self.assertTrue(first.startswith(expected), result["tip"])
                            self.assertIn(clue, reason)
                            self.assertIn("바꿔", switch)
            remote.assert_not_awaited()

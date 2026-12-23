"""Synthetic outputs only. Check the format gate apart from the mandatory term gate."""
from pathlib import Path
import unittest

from engine.ghost_ai.benchmark_checks import format_ok


class BenchmarkFormatTests(unittest.TestCase):
    def test_terms_alone_and_refusals_fail_all_fifty(self):
        data = Path(__file__).parents[1] / "ghost_ai" / "data"
        keys = set()
        for name in ("bench_tasks.tsv", "bench_writing.tsv"):
            for line in (data / name).read_text(encoding="utf-8").splitlines():
                key, _, _, *required = line.split("\t")
                keys.add(key)
                with self.subTest(key=key):
                    self.assertFalse(format_ok(key, " ".join(required)))
                    self.assertFalse(format_ok(key, " ".join(required) + " 답변할 수 없습니다."))
                    self.assertFalse(format_ok(key, "  "))
        self.assertEqual(len(keys), 50)

    def test_fifty_plausible_outputs(self):
        examples = {
            "ppt": [
                "늘봄 우산 대여함\n대여 장소 도서관 · 반납 장소 정문",
                "소담 플리마켓 5월 17일\n남은 일은 천막 대여 여부 결정",
                "한술 실험 결과\n하루 잔반 48kg → 31kg",
                "첫 장 온새미 공방 도예 체험\n다음 장 체험비 8천 원",
                "모락 북클럽\n추리소설 낭독과 금요일 모임",
                "달봄 천문회는 매달 옥상에서 토성을 관측합니다.",
                "파란길 여름 교환 프로그램 · 정원 24명",
                "별마루 야시장 — 은빛광장 오후 6시 개장",
                "풀잎 산책단은 토요일에 샛강공원에서 모여요.",
                "다락 미니극장 상영 7편 · 관객 320명",
            ],
            "mail": [
                "팀원들, 은하제 음향 리허설 수요일과 목요일 중 언제가 좋을까요?",
                "새봄극장 담당자님, 가을 공연에 마이크 4개를 대여할 수 있을까요?",
                "교수님, 새길 기획서의 설문 문항에 조언해 주셔서 감사합니다.",
                "교수님, 현장 조사 지연으로 도시생태학 과제를 4월 9일까지 내도 될까요?",
                "바다축제 회의는 금요일 하늘방으로 변경됐습니다.",
                "아람전 도록 80부 무선제본 견적 부탁드립니다.",
                "조교님, 나래관에서 파란색 필통을 보셨나요?",
                "초록장터 봉사는 월요일 아침 솔문 앞에서 모이자!",
                "교수님을 6월 3일 누리홀에서 열릴 물결 전시에 초대합니다.",
                "태풍으로 9월 12일 구름배 예약을 취소합니다. 불편을 드려 죄송합니다.",
            ],
            "report": [
                "축제 부스 방문 230명, 체험 148명",
                "기획팀 | 시안 작성 | 금요일",
                "앱 오류 14건 중 11건 해결, 나머지는 재현 중",
                "재고 현황\n동관 32개 · 서관 17개",
                "회비 수입은 68만원입니다. 대관료는 24만원입니다.",
                "좌석 이용률은 오전 47%, 오후 83%다.",
                "참여자 52명 중 6명이 중도 포기했다.",
                "장소는 강당으로 확정됐고 음향 점검은 수요일입니다.",
                "재사용 컵 대여 350회, 반납 329회",
                "폭설 23건 / 주소 오류 12건",
            ],
            "research": [
                "[가] 18분, [나] 12분으로 [나]의 대기가 짧다.",
                "[실험A] 발아율 71% → [실험B] 84%",
                "[봄] 78점보다 [가을] 81점이 높다.",
                "|북관|96석|\n|남관|128석|",
                "[갑] 표본 40명과 [을] 85명은 규모가 달라 해석에 주의해야 한다.",
                "동부 36kg, 서부 29kg으로 동부가 더 많았다.",
                "시범반 89% / 비교반 76%",
                "처리 시간은 [기록A] 35초, [기록B] 27초로 8초 차이다.",
                "재방문율은 작년 41%에서 올해 53%로 증가했다.",
                "오전조 63건, 오후조 48건으로 오전조가 더 많다.",
            ],
            "code": [
                "수정한 코드입니다.\n```python\ndef add(a, b): return a + b\n```",
                "def mean_safe(nums):\n    return sum(nums) / len(nums) if nums else None",
                "def twice(value): return value * 2",
                "const welcome = name => '안녕 ' + name",
                "def tidy(text): return text.strip()",
                "SELECT region, SUM(amount) FROM orders GROUP BY region",
                ".badge { padding: 8px; color: navy; }",
                "assert is_even(4) is True\nassert is_even(5) is False",
                "<label for='agree'>이용약관</label><input id='agree' type='checkbox'>",
                "def passing(scores): return [x for x in scores if x >= 60]",
            ],
        }
        for family, answers in examples.items():
            self.assertEqual(len(answers), 10)
            for i, answer in enumerate(answers, 1):
                key = f"{family}{i:02d}"
                with self.subTest(key=key):
                    self.assertTrue(format_ok(key, answer))

    def test_invalid_syntax_or_incomplete_format(self):
        for case, answer in [
            ("code01", "def add(a, b) return a + b"),
            ("code03", "def twice(value): pass  # return"),
            ("code08", "assert False  # is_even"),
            ("code06", "SELECT region, amount FROM orders"),
            ("code07", ".badge { background-color: navy; padding: 8px; }"),
            ("code09", "<input id='agree' type='checkbox'>이용약관"),
            ("research02", "[실험B] 발아율은 71%에서 84%로 증가했다."),
        ]:
            with self.subTest(case=case):
                self.assertFalse(format_ok(case, answer))

    def test_unlisted_ids_remain_compatible(self):
        for case in ("unit01", "ppt00", "mail11", "code99", "code01-test"):
            self.assertTrue(format_ok(case, "ALPHA BETA GAMMA"))

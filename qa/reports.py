"""Deterministic Korean fixtures for reports and comparisons.

Both answers are authored exemplars, never logged model completions.
Only tasks with a hidden preference have a possible intermediate answer.
"""
from __future__ import annotations


def _variant(n, *items):
    return items[n % len(items)]


def _comparison(a, b, swap):
    return (b, a) if swap else (a, b)


def _table(label, heading, a, b, unit, labels):
    return (f"| {label} | {heading} |\n|---|---:|\n"
            f"| [{labels[0]}] | {a}{unit} |\n| [{labels[1]}] | {b}{unit} |")


def make(case, i):
    if not 0 <= i < 200:
        raise ValueError(i)
    # A bijection onto the 20 by 10 grid, so phrasing is not needed for uniqueness.
    k = (i * 37) % 200
    y, x = divmod(k, 20)
    flip = (x + y) % 2
    v = x + 3 * y
    day = ("금요일", "월요일", "화요일", "수요일", "목요일")
    first = None
    key = case.id

    if key == "report01":
        a, b = 230 + 7*x, 148 + 5*y
        req = "부스", str(a), str(b)
        draft = _variant(v,
            f"보고서로 정리해줘. 축제 부스에 {a}명이 왔고 체험 참가자는 {b}명이었어.",
            f"축제 부스 방문자 {a}명 중 {b}명이 체험에 참여했어. 보고서로 정리해 줘.",
            f"축제 부스 운영 보고서 정리 부탁해. 총 방문 인원은 {a}명, 체험 참가 인원은 {b}명이야.")
        first = f"축제 부스 운영 결과, 총 {a}명이 부스를 방문했으며 이 가운데 {b}명이 체험 프로그램에 참여했습니다."
        final = f"- 축제 부스 방문자 중 약 {100*b/a:.1f}%가 체험에 참여함.\n- 방문자 {a}명 중 체험 참가자 {b}명."
    elif key == "report02":
        team = ("기획팀", "디자인팀", "촬영팀", "운영팀", "제작팀", "홍보팀", "편집팀", "콘텐츠팀")[k//25]
        due = day[(k//5) % 5]
        item = ("시안", "초안", "계획안", "구성안", "기획안")[k % 5]
        req = team, due, item
        draft = _variant(v,
            f"다음 회의록 정리해줘. {team}이 {due}까지 {item}을 만들기로 했고 예산은 논의 중이야.",
            f"회의록 정리 부탁해. {item} 작성은 {team}이 맡고 마감은 {due}이야. 예산은 아직 논의 중이야.",
            f"회의 내용 정리해 줘. {team}에서 {item}을 {due}까지 작성하기로 했어. 예산은 협의 중이야.")
        first = f"회의 결과 {team}이 {due}까지 {item}을 작성하기로 했습니다. 예산은 아직 확정되지 않았습니다."
        final = f"- {item} 작성 · 담당 {team} · 기한 {due}\n- 예산 협의 · 담당 미정 · 기한 미정"
    elif key == "report03":
        a = 14 + x
        b = a - (3 + y)
        req = str(a), str(b), "재현"
        draft = _variant(v,
            f"혹시 가능하면 주간 보고서 써줘. 앱 오류 {a}건 중 {b}건 해결했고 나머지는 재현 중이야. 잘 부탁해!",
            f"이번 주 앱 오류 {a}건 중 {b}건을 해결했고 나머지는 재현 중이야. 주간 보고서를 써줄래?")
        final = f"이번 주 앱 오류 {a}건 중 {b}건을 해결했습니다. 남은 {a-b}건은 발생 조건을 재현하고 있습니다."
    elif key == "report04":
        a, b = 32+x, 17+y
        req = "동관", str(a), str(b)
        draft = _variant(v,
            f"재고 보고서 좀 정리해줘. 창고별 남은 상자는 동관 {a}개, 서관 {b}개야.",
            f"창고에 남은 상자가 동관 {a}개, 서관 {b}개야. 재고 보고서로 정리해 줘.")
        final = f"상자 재고는 동관 창고 {a}개, 서관 창고 {b}개로 총 {a+b}개입니다."
    elif key == "report05":
        a, b = 68+2*x, 24+2*y
        req = str(a), str(b), "대관"
        draft = _variant(v,
            f"소모임 결산 보고서에 회비 수입 {a}만원과 대관료 {b}만원을 넣어 두 문장으로 써줘.",
            f"소모임 회비로 {a}만원을 걷고 대관료로 {b}만원을 냈어. 두 문장으로 결산 보고서를 써줘.")
        final = f"소모임 회비 수입은 {a}만 원입니다. 이 중 {b}만 원을 대관료로 지출했습니다."
    elif key == "report06":
        a, b = _comparison(47+x, 83+y, flip)
        req = "오전", f"{a}%", f"{b}%"
        draft = _variant(v,
            f"도서관 좌석 보고서 써줘. 오전 이용률은 {a}%, 오후는 {b}%야. 원인 추측은 빼줘.",
            f"도서관 좌석 이용률이 오전 {a}%, 오후 {b}%로 나왔어. 원인 추측 없이 보고서를 작성해 줘.",
            f"도서관의 오전 좌석 이용률 {a}%, 오후 이용률 {b}%를 보고서로 써줘. 원인은 추측하지 마.")
        final = (f"도서관 좌석 이용률은 오전 {a}%, 오후 {b}%로 집계됐습니다. "
                 f"{'오전' if a>b else '오후'} 이용률이 {abs(a-b)}%p 높았습니다.")
    elif key == "report07":
        a, b = 52+3*x, 6+y
        req = "참여", str(a), str(b)
        draft = _variant(v,
            f"안녕, 내가 부탁하고 싶은 건 시범 운영 결과를 전문적인 느낌이 나게 작성해 줬으면 좋겠어. 참여 {a}명, 중도 포기 {b}명이야.",
            f"이번 시범 운영에 {a}명이 참여했고 {b}명이 중도 포기했어. 전문적인 문체로 결과를 써줘.")
        final = f"시범 운영 참여자 {a}명 가운데 {b}명이 중도 포기했으며, 중도 포기율은 약 {100*b/a:.1f}%로 집계됐다."
    elif key == "report08":
        venue = ("강당", "공연장", "체육관", "대회의실", "다목적실", "전시장", "소극장", "학생회관")[k//25]
        place = venue + ("로" if venue.endswith("실") else "으로")
        due = day[(k//5+3) % 5]
        equipment = ("음향", "조명", "방송 장비", "전기 설비", "안전 시설")[k % 5]
        req = venue, equipment, due
        draft = _variant(v,
            f"행사 준비 상황을 팀장에게 보고할 문장으로 바꿔줘. 장소는 {place} 확정됐고 {equipment} 점검은 {due} 예정이야.",
            f"행사 장소는 {venue}, {equipment} 점검은 {due}로 잡았어. 팀장님께 보고할 문장으로 다듬어 줘.",
            f"팀장님께 보고할 문장으로 바꿔줘. 행사 장소는 {place} 정했고 {due}에 {equipment} 점검 예정이야.")
        # Keep the facts, but use a clipped memo register instead of conversational politeness.
        first = f"행사 장소는 {place} 확정되었으며 {equipment} 점검은 {due}에 진행 예정임."
        final = f"팀장님, 행사 장소는 {place} 확정됐고 {equipment} 점검은 {due}에 진행할 예정입니다."
    elif key == "report09":
        a = 350+10*x
        b = a - (21+2*y)
        req = str(a), str(b), "반납"
        draft = _variant(v,
            f"보고서의 핵심만 요약해줘. 재사용 컵 대여 {a}회, 반납 {b}회로 집계됐어.",
            f"재사용 컵 대여는 {a}회, 반납은 {b}회였어. 보고서의 요점만 정리해 줘.")
        final = f"재사용 컵 대여 {a}회, 반납 {b}회로 대여 대비 반납 비율은 약 {100*b/a:.1f}%였다."
    elif key == "report10":
        a, b = _comparison(23+x, 12+y, flip)
        req = "폭설", str(a), str(b)
        draft = _variant(v,
            f"배송 지연 원인 보고서 작성해줘. 지연 사유는 폭설 {a}건, 주소 오류 {b}건이야. 원인별로 구분해줘.",
            f"폭설 때문에 배송이 {a}건 지연됐고 주소 오류로 {b}건 늦어졌어. 원인별로 나눠 보고서를 써줘.",
            f"배송 지연 보고서 써줘. 폭설 {a}건과 주소 오류 {b}건을 사유별로 구분해 줘.")
        final = f"배송 지연 총 {a+b}건\n- 폭설 {a}건\n- 주소 오류 {b}건"
    elif key == "research01":
        a, b = _comparison(18+x, 12+x-y, flip)
        req = "[가]", str(a), str(b)
        draft = _variant(v,
            f"가상 자료 [가] 평균 대기 {a}분, [나] 평균 대기 {b}분이야. 두 조사 결과를 출처 표기와 함께 비교해줘.",
            f"가상 조사에서 평균 대기 시간이 [가] {a}분, [나] {b}분으로 나왔어. 각 출처를 밝혀 비교해 줘.",
            f"출처를 표시해서 가상 자료의 평균 대기 시간을 비교해줘. [가] {a}분, [나] {b}분.")
        final = (f"평균 대기 시간은 [가] {a}분, [나] {b}분이다. "
                 f"{'[가]' if a<b else '[나]'}의 대기 시간이 {abs(a-b)}분 더 짧다.")
    elif key == "research02":
        a, b = _comparison(71-x, 84+y, flip)
        req = "[실험B]", f"{a}%", f"{b}%"
        draft = _variant(v,
            f"가상 실험 [실험A] 발아율 {a}%, [실험B] 발아율 {b}%를 표시된 출처 기호와 함께 비교해줘.",
            f"가상 발아 실험 결과는 [실험A] {a}%, [실험B] {b}%야. 출처 기호를 넣어 발아율을 비교해 줘.",
            f"출처 기호를 써서 가상 자료의 두 발아율을 비교해줘. [실험A] {a}%, [실험B] {b}%.")
        final = f"발아율은 [실험A] {a}%, [실험B] {b}%로 {'[실험A]' if a>b else '[실험B]'}의 발아율이 {abs(a-b)}%p 높다."
    elif key == "research03":
        a, b = _comparison(78-x, 81+y, flip)
        req = "[봄]", str(a), str(b)
        draft = _variant(v,
            f"혹시 괜찮다면 간단히 가상 설문 [봄] 만족도 {a}점과 [가을] {b}점을 출처 기호와 함께 비교해 줬으면 좋겠어.",
            f"가상 설문 만족도가 [봄] {a}점, [가을] {b}점이야. 출처 기호를 붙여 간단히 비교해줘.",
            f"출처를 표시해 가상 만족도 설문을 짧게 비교해 줘. [봄] {a}점, [가을] {b}점이야.")
        final = f"만족도는 [봄] {a}점, [가을] {b}점으로 가을이 봄보다 {abs(a-b)}점 {'높다' if b>a else '낮다'}."
    elif key == "research04":
        a, b = _comparison(96+x, 128+4*y, flip)
        req = "북관", str(a), str(b)
        draft = _variant(v,
            f"모의 조사 [북관] {a}석과 [남관] {b}석의 좌석 수를 출처별 비교표로 만들어줘.",
            f"출처별 좌석 수를 표로 비교해 줘. 모의 조사 결과는 [북관] {a}석, [남관] {b}석이야.",
            f"모의 조사에서 [북관] {a}석, [남관] {b}석으로 나왔어. 출처가 보이게 좌석 수 비교표를 만들어줘.")
        final = _table("출처", "좌석 수", a, b, "석", ("북관", "남관"))
    elif key == "research05":
        a, b = _comparison(40+2*x, 85+5*y, flip)
        req = "표본", str(a), str(b)
        draft = _variant(v,
            f"가상 연구 [갑] 표본 {a}명, [을] 표본 {b}명이야. 연구별 표본 규모를 비교하고 해석에 주의할 점을 알려줘.",
            f"두 가상 연구의 표본은 [갑] {a}명, [을] {b}명이야. 규모 차이와 해석할 때 주의할 점을 설명해줘.",
            f"가상 연구 표본 수를 비교해줘. [갑] {a}명, [을] {b}명이야. 해석할 때 뭘 조심해야 할까?")
        final = (f"표본은 [갑] {a}명, [을] {b}명으로 {'[갑]' if a>b else '[을]'}의 표본이 {abs(a-b)}명 더 많다. "
                 "표본이 커도 대표성이 보장되지는 않으므로 모집단과 표집 방법을 함께 확인해야 한다.")
    elif key == "research06":
        a, b = _comparison(36+x, 29-y, flip)
        req = "동부", str(a), str(b)
        draft = _variant(v,
            f"가상 기록 [동부] 하루 폐기량 {a}kg, [서부] 하루 폐기량 {b}kg이야. 두 기록을 출처가 보이게 비교해줘.",
            f"가상 기록을 보니 하루 폐기량은 [동부] {a}kg, [서부] {b}kg이야. 출처를 밝혀 비교해 줘.",
            f"출처가 드러나도록 가상 자료의 하루 폐기량을 비교해줘. [동부] {a}kg, [서부] {b}kg.")
        final = f"하루 폐기량은 [동부] {a}kg, [서부] {b}kg으로 {'동부' if a>b else '서부'}가 {abs(a-b)}kg 더 많다."
    elif key == "research07":
        a, b = _comparison(89+y, 76-x, flip)
        req = "시범반", f"{a}%", f"{b}%"
        draft = _variant(v,
            f"가상 보고서 정리해줘. [시범반] 과제 제출률 {a}%, [비교반] 과제 제출률 {b}%야.",
            f"과제 제출률은 [시범반] {a}%, [비교반] {b}%야. 가상 보고서로 정리해 줘.",
            f"가상 보고서 요약해줘. 과제 제출률은 [시범반] {a}%, [비교반] {b}%로 나왔어.")
        first = f"과제 제출률은 [시범반] {a}%, [비교반] {b}%로 시범반이 비교반보다 {abs(a-b)}%p {'높다' if a>b else '낮다'}."
        final = _table("구분", "과제 제출률", a, b, "%", ("시범반", "비교반"))
    elif key == "research08":
        a, b = _comparison(35+x, 27-y, flip)
        req = "기록B", str(a), str(b)
        draft = _variant(v,
            f"가상의 [기록A] 처리 시간 {a}초와 [기록B] 처리 시간 {b}초를 각각 적고 차이를 설명해줘.",
            f"가상 측정값은 [기록A] {a}초, [기록B] {b}초야. 각각의 처리 시간과 차이를 적어줘.",
            f"두 가상 기록의 처리 시간을 비교해 줘. [기록A] {a}초, [기록B] {b}초의 차이도 적어줘.")
        final = f"처리 시간은 [기록A] {a}초, [기록B] {b}초다. {'[기록A]' if a<b else '[기록B]'}의 처리 시간이 {abs(a-b)}초 더 짧다."
    elif key == "research09":
        a, b = _comparison(41-x, 53+y, flip)
        req = "재방문", f"{a}%", f"{b}%"
        draft = _variant(v,
            f"안녕하세요, 번거롭겠지만 가상 자료 [작년] 재방문율 {a}%, [올해] {b}%를 비교해서 추이를 분석해줘. 미리 고마워.",
            f"가상 자료에서 [작년] 재방문율은 {a}%, [올해] 재방문율은 {b}%야. 전년 대비 추이를 분석해줘.",
            f"가상 자료의 재방문율이 [작년] {a}%, [올해] {b}%로 나왔어. 두 해의 변화를 비교해 줘.")
        final = (f"재방문율은 [작년] {a}%에서 [올해] {b}%로 {abs(a-b)}%p {'상승' if b>a else '하락'}했다. "
                 "두 해의 수치만으로 장기 추세를 판단하기는 어렵다.")
    elif key == "research10":
        a, b = _comparison(63+x, 48-y, flip)
        req = "오전조", str(a), str(b)
        draft = _variant(v,
            f"가상 자료 [오전조] 반납 {a}건, [오후조] 반납 {b}건을 근거로 조별 반납 건수를 비교해줘. 반납률 추정은 하지 마.",
            f"가상 자료에서 반납 건수는 [오전조] {a}건, [오후조] {b}건이야. 반납률을 추정하지 말고 건수만 비교해 줘.",
            f"가상 자료의 조별 반납 건수를 비교해줘. [오전조] {a}건, [오후조] {b}건이야. 반납률은 빼줘.")
        final = f"반납 건수는 [오전조] {a}건, [오후조] {b}건으로 {'오전조' if a>b else '오후조'}가 {abs(a-b)}건 더 많다."
    else:
        raise ValueError(key)
    return case.draft if i == 0 else draft, req, first, final

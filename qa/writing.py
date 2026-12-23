"""Synthetic Korean tasks with authored examples. These texts are not model responses.

Each task has 20 subjects crossed with ten distinct sets of circumstances.
For tasks with hidden preferences, 'first' is a plausible alternative interpretation
of the original request. Its presence does not imply that a retry is necessary.
"""

_NAMES = "새봄 늘봄 소담 별마루 모락 달봄 누리 다락 예담 나래 한울 아람 물결 다온 온새미 별빛 늘품 해오름 도담 은하".split()
_WEEK = "월 화 수 목 금 토 일".split()


def _j(word, pair):
    return word + pair[0 if (ord(word[-1]) - 44032) % 28 else 1]


def make(case, i):
    if not 0 <= i < 200:
        raise ValueError(i)
    t, k = divmod(i, 20)
    n = _NAMES[k]
    v = (t + 3 * k) % 10
    d = _WEEK[(v + k) % 7] + "요일"
    date = f"{(k + v) % 12 + 1}월 {(k * 7 + v * 3) % 28 + 1}일"
    verb = ["써줘", "작성해줘", "좀 써 줘", "작성해 줘"][(k + v) % 4]
    build = ["만들어줘", "짜줘", "작성해 줘", "만들어 줘"][(v + k) % 4]
    item = case.id
    if item == "ppt01":
        loc = "도서관 학생회관 체육관 박물관 기숙사 강당 미술관 보건실 식당 복지관".split()[v]
        end = "정문 후문 동문 서문 북문".split()[(v + k) % 5]
        draft = f"우산 대여함 {n} 소개 PPT {build}. {loc}에서 빌리고 반납은 {end}이야."
        first = f"{n} 우산 대여함 운영 동선\n• 대여 거점 — {loc}\n• 반납 거점 — {end}"
        final = f"1. {_j(n,'은는')} 무엇인가요?\n비가 올 때 우산을 빌려 쓰는 대여함이에요.\n2. 어떻게 쓰나요?\n{loc}에서 빌리고 다 쓴 우산은 {end}에 돌려주세요."
        return draft, (n, loc, end), first, final
    if item == "ppt02":
        gear = "천막 테이블 의자 조명 차양막 난방기 손수레 파라솔 진열대 스피커".split()[v]
        draft = f"발표 자료 {build}. {n} 플리마켓은 {date}에 열리고 아직 {gear} 대여를 결정해야 해."
        first = f"{n} 플리마켓 소개\n• 행사일 — {date}\n• 준비 현황 — {gear} 대여 여부 미정"
        final = f"1. {n} 플리마켓 확정 사항\n{date} 개최\n2. 팀에서 결정할 일\n{gear} 대여 여부 결정\n3. 다음 단계\n대여가 필요하다면 가능 날짜와 비용을 확인합니다."
        return draft, (n, date, gear), first, final
    if item == "ppt03":
        before = 35 + k + v * 2
        after = before - 5 - v
        method = ["소량 배식", "배식량 선택", "소형 식판 도입", "추가 배식대 운영", "잔반량 공개",
                  "시식 코너 운영", "선택 반찬제", "잔반 줄이기 캠페인", "메뉴 사전 투표", "자율 배식"][v]
        draft = f"잔반 감축 프로젝트 {n} 실험 결과로 피피티 {build}. {method} 이후 하루 잔반이 {before}kg에서 {after}kg으로 줄었어."
        first = f"{n} 실험 결과\n• {method} 전 하루 잔반 {before}kg\n• 시행 후 {after}kg"
        final = f"1. {n} 프로젝트의 과제\n하루 {before}kg에 달하는 잔반을 줄이기\n2. 시도한 방법\n{method}\n3. 측정 결과\n하루 {before}kg → {after}kg, 이전보다 {before-after}kg 감소"
        return draft, (n, f"{before}kg", f"{after}kg"), first, final
    if item == "ppt04":
        art = "도예 목공 자수 유리공예 금속공예 가죽공예 한지공예 비누공예 매듭공예 칠보공예".split()[v]
        fee = f"{(k + v) % 7 + 3}천 원"
        draft = f"이 PPT 좀 줄여줘. 첫 장은 {n} 공방의 {art} 체험 소개, 다음 장은 체험비 {fee} 안내야."
        first = f"한 장 요약\n{n} 공방에서 만나는 {art} 체험 · 참가비 {fee}"
        final = f"1장 · {n} 공방 {art} 체험\n2장 · 체험비 {fee}"
        return draft, (n, art, fee), first, final
    if item == "ppt05":
        genre = "추리소설 동화 단편소설 희곡 에세이 고전소설 창작시 수필 여행기 자서전".split()[v]
        draft = f"슬라이드 압축해줘. 첫 장은 {n} 북클럽 소개, 다음 장은 {n} 소개와 {genre} 낭독, 마지막 장은 {d} 모임 안내야."
        first = f"1장 · {n} 북클럽\n2장 · {n}의 {genre} 낭독\n3장 · {d} 모임"
        final = f"1장 · {n} 북클럽에서 함께 읽는 {genre}\n2장 · {d} 모임에서 만나요. 함께 소리 내어 낭독합니다."
        return draft, (n, genre, d), first, final
    if item == "ppt06":
        loc = "학교 옥상,한강공원,과학관 앞,운동장,야외 광장,전망대,강변 공터,호수공원,산책로 입구,학교 뒷산".split(",")[v]
        star = "토성 목성 금성 화성 달".split()[(k + v) % 5]
        draft = f"이 발표 자료를 짧게 해줘. {n} 천문회는 매달 {loc}에서 관측합니다. 관측 장소는 {loc}이고 {star}도 봅니다."
        first = f"{n} 천문회 관측 안내\n• 주기 — 매달\n• 장소 — {loc}\n• 관측 대상 — {star} 등"
        final = f"발표 대본\n“{n} 천문회는 매달 {loc}에서 {_j(star,'을를')} 비롯한 천체를 관측합니다.”"
        return draft, (n, loc, star), first, final
    if item == "ppt07":
        season = "봄 여름 가을 겨울".split()[(k + v) % 4]
        people = f"{12 + v * 2 + k % 3}명"
        draft = f"{n} 교환 프로그램 소개 슬라이드 {build}. {season}에 열리고 참가 인원은 {people}이야."
        first = f"{n} 교환 프로그램 운영 개요\n• 운영 시기 — {season}\n• 참가 규모 — {people}"
        final = f"1. {n} 교환 프로그램이란?\n서로 다른 곳의 참가자들이 교류하는 활동이에요.\n2. 언제, 몇 명이 함께하나요?\n{season}에 {people}이 함께해요."
        return draft, (n, season, people), first, final
    if item == "ppt08":
        loc = "은빛광장 솔밭공원 중앙광장 호수공원 기차역광장 강변공원 남문광장 시민회관 문화마당 산책공원".split()[v]
        at = f"오후 {(k + v) % 5 + 4}시"
        draft = f"팀원들에게 보여줄 야시장 준비 PPT {build}. 행사명은 {n}, 장소는 {loc}, 개장은 {at}야."
        final = f"1. {n} 야시장 개장 안내\n{loc} · {at} 개장\n2. 준비팀 점검 항목\n개장 전까지 판매대 배치와 방문객 동선을 함께 확인해요."
        return draft, (n, loc, at), None, final
    if item == "ppt09":
        park = "샛강 솔빛 단풍 바다 물빛 푸른 호수 한강 새싹 별솔".split()[v] + "공원"
        draft = f"신입생용 발표 자료 {build}. {n} 산책단이 {d}에 {park}에서 모여."
        final = f"1. {n} 산책단을 소개합니다\n신입생 여러분, 함께 공원을 걸어요.\n2. 언제 어디서 만날까요?\n{d}에 {park}에서 만나요."
        return draft, (n, d, park), None, final
    if item == "ppt10":
        films, audience = f"{v + 3}편", f"{100 + (v+1)*17 + 7*k}명"
        draft = f"심사위원용 PPT에 미니극장 사업 결과를 담아줘. 이름은 {n}, 상영작은 {films}, 관객은 {audience}이야."
        final = f"1. {n} 미니극장 운영 실적\n총 {films} 상영\n2. 관람 성과\n전체 관객 {audience}을 기록했습니다."
        return draft, (n, films, audience), None, final
    if item == "mail01":
        pairs = [(0,1),(0,2),(0,3),(0,4),(1,2),(1,3),(1,4),(2,3),(2,4),(3,4)]
        a,b = [_WEEK[x] + "요일" for x in pairs[v]]
        draft = f"{n}제 음향 리허설 메일 {verb}. 팀원들이랑 {a}이나 {b}에 모이려고 해."
        first = f"제목 · {n}제 음향 리허설 예고\n팀원 여러분, 안녕하세요. 이번 음향 리허설은 {a} 또는 {b}에 진행할 예정입니다. 날짜가 정해지면 다시 알려드리겠습니다."
        final = f"제목 · {n}제 음향 리허설 가능 요일 조사\n팀원 여러분, {a}과 {b} 중 언제 리허설에 오실 수 있나요? 가능한 요일을 모두 적어 답장해 주세요. 감사합니다."
        return draft, (n,a,b), first, final
    if item == "mail02":
        venue = n + "극장"
        season = "봄 여름 가을 겨울".split()[(v + k) % 4]
        gear = f"무선 마이크 {2 + v}개"
        draft = f"{venue} 담당자에게 메일 {verb}. {season} 공연에 {gear}가 필요해."
        first = f"제목 · {season} 공연 장비 안내\n{venue} 담당자님, 안녕하세요. 공연 준비를 위해 필요한 장비를 공유드립니다. 이번 무대에는 {gear}가 필요합니다. 감사합니다."
        final = f"제목 · {season} 공연용 마이크 대여 문의\n{venue} 담당자님, {season} 공연에 {gear}를 빌릴 수 있을까요? 해당 수량을 준비할 수 있는지 회신 부탁드립니다. 감사합니다."
        return draft, (venue,season,gear), first, final
    if item == "mail03":
        topic = "교통 환경 주거 급식 도서관 안전 관광 문화 체육 복지".split()[v]
        draft = f"교수님께 메일 {verb}. {n} 공모전 기획서에 들어갈 {topic} 설문 문항을 조언해 주셨어."
        first = f"제목 · {n} 공모전 기획서 관련 문의\n교수님, 안녕하세요. 조언해 주신 {topic} 설문 문항에 관해 추가로 여쭙고 싶습니다. 혹시 검토할 때 주의할 점이 더 있을까요?"
        final = f"제목 · {n} 공모전 기획서에 조언해 주셔서 감사합니다\n교수님, 안녕하세요. {topic} 설문 문항을 함께 살펴 주셔서 감사합니다. 말씀해 주신 내용을 반영해 문항을 다듬겠습니다."
        return draft, (n,"기획서", f"{topic} 설문"), first, final
    if item == "mail04":
        course = "도시생태학 식물학 건축사 지형학 도시계획학 인류학 동물학 지질학 민속학 고고학 생물학 환경공학 수문학 지리학 건축학 고생물학 수목학 토양학 대기과학 해양학".split()[k]
        draft = f"{course} 과제 제출 기한을 {date}까지 연장할 수 있는지 문의 메일 {verb}. 현장 조사가 미뤄졌어."
        first = f"제목 · {course} 과제 기한 문의\n안녕하세요. 현장 조사가 미뤄져서 과제 제출이 늦어질 것 같아요. {date}까지 제출해도 될까요?"
        final = f"제목 · {course} 과제 제출 기한 연장 문의\n교수님, 안녕하세요. 현장 조사가 미뤄져 과제 제출 기한을 {date}까지 연장해 주실 수 있을지 여쭙습니다. 검토해 주셔서 감사합니다."
        return draft, (course,date,"현장 조사"), first, final
    if item == "mail05":
        loc = "하늘 바다 구름 햇살 가람 솔잎 은빛 아침 꽃잎 이슬".split()[v] + "방"
        draft = f"회의 일정 변경 안내 메일 {verb}. {n}축제 회의가 {d}로 옮겨졌고 장소는 {loc}이야."
        first = f"제목 · {n}축제 회의 일정 변경 공지\n관계자 여러분께 안내드립니다. 회의 일자가 {d}로 변경되었습니다. 장소는 {loc}입니다. 착오 없으시기 바랍니다."
        final = f"제목 · {n}축제 회의가 {d}로 바뀌었어요\n팀원 여러분, 이번 회의는 {d}에 {loc}에서 열려요. 바뀐 일정 확인해 주시고 그날 만나요!"
        return draft, (n,d,loc), first, final
    if item == "mail06":
        copies = f"{40+10*v}부"
        binding = "무선제본 중철제본 양장제본".split()[(v+k)%3]
        draft = f"인쇄 견적 요청 메일 {verb}. {n}전 도록 {copies}를 {binding}으로 맡길 거야."
        first = f"제목 · {n}전 도록 인쇄비\n안녕하세요. 도록 {copies}를 {binding}으로 인쇄하려고 해요. 비용이 얼마나 나올까요?"
        final = f"제목 · {n}전 도록 인쇄 견적 요청\n인쇄 담당자님, 안녕하세요. {n}전 도록 {copies}를 {binding}으로 제작하고자 합니다. 해당 조건의 견적을 회신해 주시면 감사하겠습니다."
        return draft, (n,copies,binding), first, final
    if item == "mail07":
        shade = "파란 검은 빨간 노란 하얀 보라 분홍 주황 초록 남".split()[v] + "색"
        obj = "필통 우산 지갑 수첩 가방".split()[(v+k)%5]
        draft = f"조교님께 메일 {verb}. {n}관 실습실에서 분실한 {shade} {obj}을 찾고 있어."
        first = f"제목 · {n}관 실습실 분실물\n조교님, 안녕하세요. 실습실에서 {shade} {obj}을 잃어버려 연락드립니다. 현재 해당 물건을 찾고 있습니다."
        final = f"제목 · {n}관 실습실 분실물 문의\n조교님, 안녕하세요. {n}관 실습실에서 {shade} {obj}이 분실물로 접수됐는지 확인 부탁드립니다. 보관 중이라면 어디에서 찾을 수 있을까요? 감사합니다."
        return draft, (n,shade,obj), first, final
    if item == "mail08":
        gate = "솔문 정문 동문 후문 서문 북문 남문 쪽문 중문 돌문".split()[v]
        draft = f"동아리 팀원에게 {n}장터 봉사 일정 알려주는 메일 {verb}. {d} 아침에 {gate} 앞에서 모여."
        final = f"제목 · {n}장터 봉사 모임 안내\n팀원 여러분, {d} 아침에 {gate} 앞에서 모여요. 함께 봉사에 참여해 주셔서 감사합니다!"
        return draft, (n,d,gate), None, final
    if item == "mail09":
        hall = "누리 아트 새빛 은빛 예술 하늘 호수 가온 다솜 그린".split()[v] + "홀"
        draft = f"교수님께 졸업 전시 초대 메일을 정중하게 {verb}. 전시 제목은 《{n}》. {date} {hall}에서 열려."
        final = f"제목 · 졸업 전시 《{n}》에 초대합니다\n교수님, 안녕하세요. {date} {hall}에서 열리는 졸업 전시 《{n}》에 교수님을 모시고 싶습니다. 시간 내어 찾아 주시면 감사하겠습니다."
        return draft, (n,date,hall), None, final
    if item == "mail10":
        why = "태풍 폭우 폭설 강풍 정전 누수 침수 산불 한파 폭염".split()[v]
        draft = f"외부 담당자에게 {n} 행사 장소 예약 취소 메일 {verb}. {date} 예약을 {why} 때문에 취소해야 해."
        final = f"제목 · {n} 행사 장소 예약 취소 요청\n담당자님, 안녕하세요. {why} 때문에 {date}에 예약한 {n} 행사 장소 이용을 취소하고자 합니다. 취소 처리 후 회신 부탁드립니다. 감사합니다."
        return draft, (n,date,why), None, final
    raise ValueError(item)

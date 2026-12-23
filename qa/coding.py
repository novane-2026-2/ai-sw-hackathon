"""Hand-authored synthetic coding tasks and reference outputs. No model replies."""
def make(case,i):
    n=i+1
    j=int(case.id[-2:])
    first=None
    a,b=3+n*2,2+i%17
    if j==1:
        draft=f'파이썬 코드 def add(a, b): return a - b의 버그를 고쳐줘. 입력값은 {a}, {b}이고 예상 합계는 {a+b}.'
        req=('def','add',str(a+b))
        final=f"def add(a, b):\n    return a + b\n\nassert add({a}, {b}) == {a+b}"
    elif j==2:
        draft=f'혹시 가능하면 빈 목록이면 None을 반환하는 파이썬 평균 함수 mean_safe(nums)를 작성해 줬으면 좋겠어. 예시 입력은 [{a}, {a+2}, {a+4}]야.'
        req=('mean_safe','None',str(a+4))
        final=f"def mean_safe(nums):\n    return sum(nums) / len(nums) if nums else None\n\nassert mean_safe([]) is None\nassert mean_safe([{a}, {a+2}, {a+4}]) == {a+2}"
    elif j==3:
        draft=f'이 파이썬 코드 좀 다듬어줘. def twice(value): return ( (value) * (2) )\n사용 예시는 twice({a})야.'
        req=('twice','value',str(a))
        first=f"def twice(x):\n    return x + x\n\nprint(twice({a}))"
        final=f"def twice(value):\n    return value * 2\n\nprint(twice({a}))  # {2*a}"
    elif j==4:
        who='김이박최정강조윤장임한오서신권황안송전홍'[i//10]+['하늘','가람','은우','서현','도윤','지우','시원','지호','수현','예린'][i%10]
        draft=f'자바스크립트 함수 welcome(name)이 안녕 뒤에 이름을 붙여 반환하게 만들어줘. 예시 이름은 {who}.'
        req=('welcome','안녕',who)
        final='function welcome(name) {\n  return "안녕 " + name;\n}\n\nconsole.log(welcome("'+who+'")); // 안녕 '+who
    elif j==5:
        obj=['이름','지점','담당자','직책','부서','동아리','항목','장소','상태','품목'][i//20]
        val=['새봄','노을','모래','나무','아침','별빛','달빛','가을','하늘','은하','물결','오름','숲길','솔빛','호수','강물','우주','바람','햇살','풀잎'][i%20]
        draft=f'파이썬에서 {obj} 필드의 양옆 공백을 없애려고 해. def tidy(text): return text.strip 대신 strip()을 호출하도록 오류 고쳐줘. 입력은 "  {val}  "이야.'
        req=('tidy','strip()',val)
        final=f'def tidy(text):\n    return text.strip()\n\nassert tidy("  {val}  ") == "{val}"'
    elif j==6:
        draft=f'저기 혹시 SQL로 orders에서 region별 amount 합계를 구하는 쿼리 좀 작성해줘. amount가 {a*100} 이상인 주문만 포함해줘. 고마워!'
        req=('orders','region',str(a*100))
        final=f"SELECT region, SUM(amount) AS total_amount\nFROM orders\nWHERE amount >= {a*100}\nGROUP BY region;"
    elif j==7:
        r=1+i%10
        size=12+i//10
        draft=f'CSS에서 .badge의 글자색은 navy로 하고 padding은 8px로 설정해줘. 글자 크기는 {size}px이고 모서리 반경은 {r}px이야.'
        req=('.badge',f'{size}px',f'{r}px')
        final=f".badge {{\n  color: navy;\n  padding: 8px;\n  font-size: {size}px;\n  border-radius: {r}px;\n}}"
    elif j==8:
        draft=f'파이썬에서 is_even(n) 함수가 짝수 입력({a-1})에 True, 홀수 입력({a})에 False를 반환하는지 확인하는 테스트를 assert와 불리언 상수로 짜줘.'
        req=('is_even',str(a-1),str(a))
        final=f"assert is_even({a-1}) is True\nassert is_even({a}) is False"
    elif j==9:
        title=['동아리','스터디','공방','러닝','사진','미술','영화','농구','테니스','독서','바둑','체스','코딩','배드민턴','등산','자전거','공연','음악','디자인','원예'][i//10]+[' 모임',' 소모임',' 워크숍',' 행사',' 캠프',' 강좌',' 교실',' 커뮤니티',' 센터',' 포럼'][i%10]
        draft=f'checkbox의 id를 agree로 하고 {title} 이용약관이라는 라벨을 연결하는 HTML 만들어줘.'
        req=('checkbox','agree',title)
        final=f'<input type="checkbox" id="agree" name="agree">\n<label for="agree">{title} 이용약관</label>'
    elif j==10:
        cut=40+i%50
        sign=['이상','초과','미만','이하'][i//50]
        op=['>=','>','<','<='][i//50]
        draft=f'안녕하세요. 번거롭겠지만 정수 목록 scores에서 {cut}점 {sign}인 점수만 남기는 파이썬 함수 passing(scores) 좀 짜줘. 감사합니다.'
        req=('passing','scores',str(cut))
        final=f"def passing(scores):\n    return [score for score in scores if score {op} {cut}]"
    else:
        raise ValueError(case.id)
    return draft,req,first,final

"""Offline output-shape heuristics for the synthetic benchmark, never a code runner."""
import ast
import re
from textwrap import dedent
from unicodedata import normalize


# Topic cues beyond the separate mandatory-name/number checks. Allow slide notes,
# short labels, tabular answers and natural prose rather than one fixed template.
_PPT = (
    "우산|대여|반납|빌리", "플리마켓|장터|대여|결정|논의", "잔반|감축|감소|절감|줄었|줄이",
    "공방|체험|비용|가격|수강|참가비", "북클럽|낭독|모임|독서", "천문|관측|관찰|별을|매달",
    "교환|프로그램|참여|모집|참가|정원", "야시장|개장|준비|오픈",
    "산책|모임|집합|만나요|모여|만납", "극장|상영|관객|성과|관람",
)
_REPORT = (
    "방문|참여|체험|참가|입장", "기한|담당|까지|준비|제작|작성|완성|제출|만들|할일|마감",
    "오류|해결|수정|처리", "서관|창고|재고|상자", "회비|수입|수익|지출",
    "이용|좌석|오후|도서관", "포기|이탈|중단|탈락", "확정|점검|예정|장소",
    "대여|컵|빌린|빌려", "주소|오류|지연|배송",
)
_SOURCES = (
    ("[가]", "[나]"), ("실험a", "실험b"), ("봄", "가을"), ("북관", "남관"),
    ("갑", "을"), ("동부", "서부"), ("시범반", "비교반"), ("기록a", "기록b"),
    ("작년", "올해"), ("오전조", "오후조"),
)
_REFUSAL = re.compile(
    r"도와드릴수없|도와줄수없|답변불가|작성불가|(?:작성|제공|수행|처리|답변|생성|비교|분석)할수없|"
    r"추가정보를(?:제공|알려)|(?:동의|확인)하시면작성|"
    r"(?:작성|생성|준비|정리)해드릴까요|(?:작성|응답|지원)이?불가능|"
    r"i(?:cannot|can't|’munableto|'munableto)|asanai"
)


def _python(number, source):
    """Inspect only the parsed syntax of a bounded snippet."""
    try:
        tree = ast.parse(dedent(source).strip())
    except (SyntaxError, ValueError, RecursionError, OverflowError):
        return False
    if number == 8:
        return any(isinstance(node, ast.Assert) and any(
            isinstance(expr, ast.Call) and isinstance(expr.func, ast.Name) and expr.func.id == "is_even"
            for expr in ast.walk(node.test)
        ) for node in ast.walk(tree))
    name = {1: "add", 2: "mean_safe", 3: "twice", 5: "tidy", 10: "passing"}[number]
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return any(isinstance(n, ast.Return) and n.value is not None for n in ast.walk(node))
    return False


def _code(number, text):
    if number in {1, 2, 3, 5, 8, 10}:
        blocks = re.findall(r"\x60{3}[^\n]*\n(.*?)\x60{3}", text, re.S)
        return any(_python(number, part) for part in (blocks or [text]))
    if number == 4:
        return bool(re.search(
            r"\bwelcome\s*(?:=\s*function\s*)?\(\s*name\s*\)\s*\{[^}]*\breturn\b|"
            r"\bwelcome\s*=\s*(?:name|\(\s*name\s*\))\s*=>\s*\S", text))
    if number == 6:
        return all(re.search(pattern, text, re.I) for pattern in (
            r"\bselect\b", r"\bsum\s*\(", r"\bfrom\b", r"\b(?:group|partition)\s+by\b",
        ))
    if number == 7:
        block = re.search(r"\.badge\s*\{([^}]*)\}", text, re.I)
        return bool(block and re.search(r"(?:^|;)\s*color\s*:\s*navy\b", block[1], re.I)
                    and re.search(r"(?:^|;)\s*padding\s*:\s*8px\b", block[1], re.I))
    return all(re.search(pattern, text, re.I) for pattern in (
        r"<input\b[^>]*\btype\s*=\s*['\"]?checkbox\b[^>]*>", r"<label\b[^>]*>", r"</label\s*>",
    ))


def format_ok(case_id: str, text: str) -> bool:
    """Check structure independently of token counts, literal matches and draft echoes."""
    match = re.fullmatch(r"(ppt|mail|report|research|code)(0[1-9]|10)", case_id)
    if not match:
        return True
    if not isinstance(text, str) or not text.strip() or len(text) > 16_000:
        return False
    domain, number = match[1], int(match[2])
    compact = re.sub(r"\s+", "", normalize("NFKC", text).casefold())
    if _REFUSAL.search(compact):
        return False
    if domain == "code":
        return _code(number, text)
    if domain == "mail":
        return bool(re.search(
            r"니다|니까|나요|세요|까요|해요|어요|예요|에요|려요|게요|돼요|합시다|"
            r"하자|보자|만나자|알려줘|부탁해|감사해|모이자|드림|올림", compact))
    if domain == "research":
        attributed = all(label in compact for label in _SOURCES[number - 1])
        comparison = re.search(r"비교|차이|대비|보다|증가|감소|높|낮|더|짧|많|적|빠르|늘|줄|[<>→|]", compact)
        return attributed and bool(comparison or re.search(r"\d(?:분|점|명|초|kg|건|석|%)", compact))
    cues = _PPT if domain == "ppt" else _REPORT
    return bool(re.search(cues[number - 1], compact))

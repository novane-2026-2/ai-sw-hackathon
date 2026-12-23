"""Local, stateless handoff draft. No provider, persistence or chat replay."""
import re

from .engine import _UNTRUSTED, _sensitive
from .model_guide import _select

_LABELS = {"goal": "목표", "decisions": "정한 것", "constraints": "지킬 조건", "remaining": "남은 일"}
_FIELD = re.compile(
    r"^(목표|정한\s*것|결정\s*사항|지킬\s*조건|조건|제약\s*사항|남은\s*일|다음\s*할\s*일)"
    r"\s*(?:[:：]|은|는)\s*(.*)$"
)
_CHANGE = re.compile(
    r"^(?:이제\s*)?(?:(?:다른\s*(?:주제|얘기|이야기)|새(?:로운)?\s*(?:주제|작업))"
    r"(?:로\s*(?:넘어가자|바꾸자|시작하자|가자|바꿔줘))?|주제\s*(?:전환|변경)|(?:이전|앞)\s*(?:주제|작업)은?\s*그만)"
    r"(?:$|\s*[:：,.!]\s*|\s+(?!(?:추가|넣|포함|말고|금지)))"
)
_DOMAINS = ("ppt|슬라이드|발표 자료", "메일|이메일|편지", "여행|관광", "엑셀|스프레드시트",
            "보고서|리포트", "파이썬|코드|프로그램")
_TASK = re.compile(r"만들어|작성해|준비해|써\s*줘|짜\s*줘|계획해|세워\s*줘|추천해|고쳐\s*줘|정리해|요약해|계산해")
_LIMIT = re.compile(r"금지|제외|절대|하지\s*마|지\s*말|지\s*않|지\s*마[.!\s]*$|안\s*돼|유지|그대로|반드시|필수|"
                    r"(?:\d+|[한두세네]|첫째|둘째|셋째|넷째|다섯째)\s*(?:장|쪽|페이지|문장|줄|개|자리|분|초|원|명)까지|"
                    r"이내|이하|이상(?!해|한|하)|미만|최대|최소|넘지|빼\s*줘|보존")
_DECIDED = re.compile(r"(?:확정|결정했어|하기로\s*했어|(?:으)?로\s*(?:하자|할게|정했어))[.! ]*$")
_UNKNOWN = {"", "미정", "모름", "확인 필요", "아직 모름", "미확정"}
_PROMPT = ("지금까지의 대화를 새 대화에서 이어갈 수 있게 요약해 줘. 개인정보는 빼고 숫자와 출처는 유지해 줘.\n"
           "아래 네 줄만 출력해 줘. 각 항목은 콜론 뒤에 한 줄로 쓰고, 모르면 미정이라고 적어 줘.\n"
           "목표:\n정한 것:\n지킬 조건:\n남은 일:")


def _domains(line):
    return [i for i, pattern in enumerate(_DOMAINS) if re.search(pattern, line, re.I)]


_NEXT = re.compile(r"^(?:다음엔|다음에는|다음으로|이제|마지막으로|그다음엔?)\s+")
_REQUEST = re.compile(r"(?:줘|주세요|줄래|부탁해|해봐|하자|해)[.!~\s]*$")
_SIZE = re.compile(r"(?:\d+|[한두세네]|다섯|여섯|일곱|여덟|아홉|열)\s*(장|쪽|페이지)"
                   r"(?:으로|로|을|를|이야|만|[.!]|$)")
_SLOTS = (
    ("sentence_limit", r"(?:\d+|[한두세네]|다섯|여섯)\s*문장"),
    ("tone", r"존댓말|반말|높임말|문어체|구어체|격식체"),
    ("audience", r"(?:청중|대상|독자)(?:은|는|이|가)|(?:들이?|님이|님들이|이|가)\s*(?:듣|들으|읽|볼|보는)"),
    ("duration", r"발표\s*시간|(?:\d+|[한두세네])\s*(?:분|초)(?:이야|으로|만|까지|짜리|입니다|$)"),
    ("budget", r"예산(?:은|는|이|을|만|[:：])"),
    ("opening", r"(?:첫\s*(?:장|페이지|문단|슬라이드)|도입부|시작).{0,35}시작"),
    ("output", r"^(?:출력|결과)(?:은|는|을|를| 형식)"),
)


def _slot(value):
    """Replace only a single identifiable attribute, never an entire mixed constraint."""
    if re.search(r"[,;\n]|그리고|(?:하고|면서)\s", value):
        return None
    slots = [name for name, pattern in _SLOTS if re.search(pattern, value)]
    if _SIZE.search(value):
        slots.append("length")
    return slots[0] if len(slots) == 1 else None


def _classify(line, domains):
    if re.match(r"^(?:남은\s*건|다음\s*할\s*건)\s+", line) or re.search(r"남았(?:어|어요|다|네|습니다)[.! ]*$", line):
        return "remaining"
    slot = _slot(line)
    if _NEXT.match(line) and (_TASK.search(line) or _REQUEST.search(line)) and not (
            slot and re.search(r"줄여|늘려|바꿔|변경", line)):
        return "remaining"
    if domains and _TASK.search(line) and not re.search(r"줄여|늘려|바꿔|변경|추가|시작|넣어|하지\s*마|금지", line):
        return "goal"
    if _LIMIT.search(line) or re.search(r"까지만|까지로", line):
        return "constraints"
    if slot in {"tone", "duration", "budget", "audience", "sentence_limit"}:
        return "constraints"
    if _DECIDED.search(line) or _SIZE.fullmatch(line):
        return "decisions"
    if _REQUEST.search(line) and (slot in {"length", "opening", "output"} or
                                  re.search(r"넣어|추가해|포함해|시작해|시작하게|배치해", line)):
        return "decisions"
    return None


def _extract(lines):
    # Only the user's own statements are evidence. A suspected switch never clears facts.
    items = {key: {} for key in _LABELS}
    domain = None
    uncertain = False
    for index, line in enumerate(lines):
        if line.endswith(("?", "？")) or _sensitive(line) or _UNTRUSTED.search(line):
            continue
        change = _CHANGE.match(line)
        if change:
            items = {key: {} for key in _LABELS}
            domain, uncertain = None, False
            line = line[change.end():].strip()
        if not line:
            continue
        field = _FIELD.match(line)
        value = line
        if field:
            label, value = field.groups()
            label = "".join(label.split())
            key = ("goal" if label == "목표" else "decisions" if label in ("정한것", "결정사항")
                   else "remaining" if label in ("남은일", "다음할일") else "constraints")
        domains = _domains(value)
        if not field:
            key = _classify(line, domains)
        if ((domain is not None and any(d != domain for d in domains)
             and (key in ("goal", "remaining") or _REQUEST.search(line)))
                or (key == "goal" and field and items["goal"] and value not in items["goal"].values())):
            uncertain = True
            continue
        if key is None:
            continue
        if value.strip(" .") in _UNKNOWN:
            continue
        if key in ("goal", "remaining") and len(domains) == 1:
            domain = domains[0]
        if key == "goal" and items[key]:
            continue
        slot = _slot(value)
        if key == "remaining":
            items[key] = {"next": value}
        else:
            items[key][slot or index] = value
        if key != "constraints" and _LIMIT.search(value):
            items["constraints"][slot or index] = value
    return {k: "\n".join(dict.fromkeys(v.values())) for k, v in items.items()}, uncertain


def _model(task):
    q = "".join(task.casefold().split())
    result = _select(q)
    if result:
        return result[0] if result[0] in {"fast", "long", "reasoning"} else None
    if re.search("시간배분|일정조율|흐름검토|조건비교|순서검토", q):
        return "reasoning"
    if re.search("문구다듬|문장다듬|오탈자|윤문", q):
        return "fast"
    return None


def _tokens(characters):
    # Same demonstration estimate as the handoff UI, rounded up per component.
    return (4 * characters + 4) // 5


def build_handoff(messages: list[dict]) -> dict:
    """Return JSON-compatible estimates and a draft for manual review."""
    if not isinstance(messages, list):
        raise ValueError("Invalid messages")
    lines = []
    characters = max(0, len(messages) - 1)  # One separator between messages.
    turns = 0
    pending = False
    for message in messages:
        if (not isinstance(message, dict) or message.get("role") not in ("user", "assistant")
                or not isinstance(message.get("content"), str) or not message["content"].strip()):
            raise ValueError("Invalid message")
        text = message["content"]
        characters += len(text)
        if message["role"] == "user":
            pending = True
            lines.extend(line.strip() for line in text.splitlines())
        elif pending:
            turns += 1
            pending = False

    fields, uncertain = _extract(lines)
    model = _model(fields["remaining"]) if fields["remaining"] else None
    missing = [key for key, value in {**fields, "modelType": model}.items() if not value]
    confirmation = {key: "확인 필요" for key in missing}
    if uncertain:
        confirmation["topic"] = "주제가 바뀐 것 같아요. 확인해 주세요"
    summary = "\n".join(f"{label}: {fields[k] or '확인 필요'}" for k, label in _LABELS.items())
    previous = _tokens(characters)
    keep = previous * 3
    seed = "이전 대화에서 정한 내용을 바탕으로 남은 일을 이어서 도와줘.\n" + summary
    move = previous + _tokens(len(_PROMPT)) + _tokens(len(summary)) + 3 * _tokens(len(seed))
    suggest = turns >= 8 and keep > 0 and (keep - move) * 100 >= keep * 30
    if turns < 8:
        reason = "아직 질문과 답변이 8회 쌓이지 않았어요."
    elif not suggest:
        reason = "세 번 더 대화할 때 예상 토큰이 30% 이상 줄지 않아요."
    else:
        reason = "세 번 더 대화하면 정리 비용을 포함해도 예상 토큰이 30% 이상 줄어요."
    return {"turns": turns, "estimatedTokens": {"history": previous, "keep": keep, "move": move},
            "recommendMove": suggest, "reason": reason, **fields, "modelType": model,
            "needsConfirmation": confirmation}

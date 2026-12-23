# GHOST 프롬프트 코칭 엔진

1번 파트의 공개 함수는 `from engine.ghost_ai.engine import analyze`다. 호출마다 초안 하나를 받아 v1.0.0의 `Analysis` 사전을 반환한다. 별도 서버나 DB를 띄우지 않는다. Python 3.12 표준 라이브러리만 사용한다.

## 바로 실행하기

모든 명령은 저장소 루트에서 실행한다. Python 3.12 환경이 준비되어 있으면 추가 설치가 필요 없다.

```sh
python -m unittest discover -s engine/tests
python -m engine.ghost_ai.demo
python -m engine.ghost_ai.demo --interactive
```

Windows에서 이 파트만 별도 환경으로 실행하려면 아래 명령을 쓴다. 이미 `engine/.venv`가 있으면 첫 줄을 생략한다.

```powershell
py -3.12 -m venv --without-pip engine/.venv
.\engine\.venv\Scripts\python.exe -m unittest discover -s engine/tests
.\engine\.venv\Scripts\python.exe -m engine.ghost_ai.demo --interactive
```

기본 데모는 합성 사례 5건의 JSON을 출력한다. 대화형 모드는 결과를 화면에 표시하고, 파일 기록이나 외부 모델 호출을 하지 않는다. 개인 정보가 없는 테스트 문장을 사용한다.

- `이 PPT 좀 줄여줘.`를 입력한 뒤 2번을 고르면 장수와 출처를 유지하면서 본문만 줄이는 문장과 이유가 나온다.
- `대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.`는 그대로 통과한다.
- `/ask MCP와 Skills는 어떻게 달라?`로 사용법을 물을 수 있다.
- 빈 줄을 입력하면 종료한다.

## 오프라인 스킬 검색

[AgenticSkills](https://agenticskills.io/skills) v1.11.0의 209개 항목과 한국어 용도·키워드·예시를 함께 검색한다. 배포할 때는 `engine/ghost_ai/data/`의 `agenticskills.json`과 `topics.tsv`를 모두 포함한다. 검색과 테스트에는 인터넷이나 API 키가 필요 없다.

```sh
python -m engine.ghost_ai.skills --stats
python -m engine.ghost_ai.skills "여러 PDF를 하나로 합치고 싶어" --limit 1
python -m engine.ghost_ai.skills "PDF 레이아웃 확인" --platform codex
python -m unittest discover -s engine/tests -p test_catalog.py -v
```

`search_skills(query, limit=3, platform=None)`은 이름, ID, 한국어 표현과 태그로 관련 항목을 찾는다. `platform`은 디렉터리에 표시된 태그와 정확히 일치해야 한다. 검색 점수는 순위를 정하는 데만 사용한다.

엔진은 스킬 질문이나 반복 업무에 적합한 항목을 찾으면 로컬에서 `status="tip"`, `skill="skills"`로 답한다. 초보자에게는 예시와 출처 링크도 보여 준다. 추천으로 원문을 수정하거나 스킬을 설치·실행하지 않는다. 지원 환경과 라이선스는 사용 전에 원본 저장소에서 확인한다.

목록 갱신은 수집 허가가 있는 개발자만 `python -m engine.ghost_ai.catalog_sync --refresh`로 실행한다. 항목이 바뀌면 `topics.tsv`를 맞춘 뒤 캐시로 `python -m engine.ghost_ai.catalog_sync`를 다시 실행한다. `--check`는 로컬에 수집해 둔 자료와 저장소의 목록을 대조한다. 원문 캐시 `engine/.local/`은 Git과 배포 대상에서 제외한다.

## 3번 서버에서 호출하기

서버에서 저장소 루트를 Python 모듈 경로에 포함한다. 아래 예시는 이미 이벤트 루프가 있는 FastAPI 핸들러 안에서도 호출할 수 있다.

```python
from uuid import uuid4
from engine.ghost_ai.engine import analyze

async def example():
    req = {
        "requestId": uuid4().hex, "draftId": uuid4().hex, "revision": 1,
        "platform": "chatgpt", "source": "accessibility",
        "text": "이 PPT 좀 줄여줘.", "context": "",
        "mode": "review", "choiceId": None, "level": 1, "remoteAllowed": False,
    }
    question = await analyze(req)
    assert [c["id"] for c in question["choices"]] == ["slides", "body", "time"]
    selected = {**req, "choiceId": "body", "requestId": uuid4().hex}
    suggestion = await analyze(selected)
    assert suggestion["status"] == "suggest"
    return suggestion
```

- 입력은 모든 필드가 있는 JSON 호환 dict다. 빈 초안, 길이 초과, 잘못된 enum과 잘못된 모드 조합은 `ValueError`를 낸다. 서버에서 원문을 제외한 `BAD_REQUEST`로 변환한다. 길이는 유니코드 코드 포인트 기준으로 text 16,000자, context 2,000자까지다.
- `auto`는 반드시 `remoteAllowed=false`다. `review`는 수동 검토와 선택지 응답, `ask`는 활용법 질문이다. 최초 요청에는 `choiceId=null`을 보낸다. 선택 후에는 원래 초안과 같은 draftId, revision을 유지하고 매번 새 requestId를 발급한다. 엔진은 이전 대화를 저장하지 않는다.
- `clarify`는 한 가지 질문과 최대 네 가지 선택지를 돌려준다. 선택 ID가 맞지 않으면 다시 묻거나 재검토를 안내한다. `suggest`만 개선문과 새 suggestionId를 갖는다. `tip`은 조언만 표시하고 `pass`는 그대로 진행한다.
- `usage.engine`은 최종 답변의 출처다. 원격 모델이 사용량을 반환한 뒤 잘못된 답을 주면 결과는 local이고 사용량은 measured일 수 있다. 토큰 집계는 basis를 기준으로 한다. 확인할 수 없으면 none 및 null 두 개를 반환한다. 모델 자체의 사용량과 실제 과제 절감량은 구분한다.

## 로컬 판단과 선택적 모델 호출

한국어 요청을 규칙으로 분류해 PPT의 축소 대상과 발표 청중, 메일 목적과 수신자, 공지 채널, 여행 우선순위, 코드 수정 범위, 문서 요약 형식과 문장 편집 방향을 확인한다. 중복 명령, 충돌하는 길이 조건도 검사한다. 짧은 정형 문장 외에는 원문을 보존하면서 선택한 조건을 덧붙인다. 인용문과 코드가 포함되면 중복 제거를 생략한다.

코칭 질문은 모델 선택, 웹 검색, MCP, Skills, 자동화, 첨부 파일 재사용 등 주제에 따라 활용 예시를 제공한다. 숙련도가 높을수록 안내를 줄인다. 자동 말풍선을 숨기는 정책은 2·4번에서 처리한다. 표시를 생략하기 위해 분석 결과를 pass로 바꾸지 않는다.

원격 기능을 쓰려면 서버 프로세스 환경에 아래 세 변수를 모두 설정한다. 코드와 저장소에 키를 넣지 않는다.

| 환경변수 | 의미 |
| --- | --- |
| `GHOST_LLM_BASE_URL` | OpenAI 호환 API의 HTTPS 기본 경로(예시 `https://example.invalid/v1`) 또는 전체 chat/completions 주소. 평문 HTTP는 로컬 루프백만 허용 |
| `GHOST_LLM_MODEL` | JSON 객체 응답을 지원하는 모델 이름 |
| `GHOST_LLM_API_KEY` | 제공자의 인증 키 |

사용자가 매번 명시적으로 동의한 review 또는 ask만 원격 호출 대상이 된다. 선택지 응답, OCR 초안, 비어 있지 않은 보조 맥락, 연락처·비밀값으로 의심되는 입력, 로컬에서 해결한 검토는 전송하지 않는다. 외부 요청의 사용자 데이터는 text, mode, level뿐이다. 허용된 요청도 한 번만 시도한다. 호출 대기 상한은 5.8초다. 대기 취소가 이미 전송된 요청의 철회나 과금 취소를 보장하지 않는다.

모델은 초안 뒤에 덧붙일 문장이나 조언만 제시할 수 있다. 구조가 맞지 않거나 새로운 수치, 위험한 명령 등이 감지되면 로컬 결과로 복귀한다. 제공자 장애나 미설정도 로컬로 처리한다. 테스트에서는 가짜 전송기를 사용한다.

## 통합할 때 확인할 사항

- **2번 데스크톱**이 대상 창, 원문과 최신 요청의 ID를 재확인하고 승인한 제안만 한 번 적용한다. 화면 캡처 동의와 원격 전송 동의는 분리한다. OCR·수동 입력은 복사만 지원한다. 엔진은 키보드, 클립보드, 입력창, 전송에 접근하지 않는다.
- **3번 서버**가 인증, 중복 요청 처리, 통계와 숙련도 계산을 담당한다. 응답 내용과 초안을 로그로 남기지 않는다.
- **4번 화면**은 선택지의 id를 그대로 전달하고 원문·개선문·이유를 함께 표시한다. 분석이 늦게 도착하면 이미 바뀐 초안에 덮어쓰지 않는다.

로컬 규칙은 임의의 문장 의미나 민감정보를 완전히 판별할 수 없다. 실제 모델 응답 품질과 화면 연동은 별도 통합 검증 대상이다. 이 모듈만으로 총 토큰이나 전력 절감률을 실측할 수 없다.

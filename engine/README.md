# GHOST 프롬프트 코칭 엔진

1번 파트의 공개 함수는 `from engine.ghost_ai.engine import analyze`다. 호출마다 초안 하나를 받아 v1.0.0의 `Analysis` 사전을 반환한다. 별도 서버나 DB를 띄우지 않는다. Python 3.12 표준 라이브러리만 사용한다.

## 바로 실행하기

모든 명령은 저장소 루트에서 실행한다. Python 3.12 환경이 준비되어 있으면 추가 설치가 필요 없다.

```sh
python -m unittest discover -s engine/tests
python -m engine.ghost_ai.demo
python -m engine.ghost_ai.demo --interactive
python -m engine.ghost_ai.demo --growth
python -m engine.ghost_ai.benchmark
```

Windows에서 이 파트만 별도 환경으로 실행하려면 아래 명령을 쓴다. 이미 `engine/.venv`가 있으면 첫 줄을 생략한다.

```powershell
py -3.12 -m venv --without-pip engine/.venv
.\engine\.venv\Scripts\python.exe -m unittest discover -s engine/tests
.\engine\.venv\Scripts\python.exe -m engine.ghost_ai.demo --interactive
```

기본 데모는 합성 사례 8건의 JSON을 출력한다. `--growth`는 별도의 합성 프로필로 개입이 줄어드는 과정과 처음 보는 작업에서 도움을 다시 주는 과정을 보여 준다. 대화형 모드는 결과를 화면에 표시하고, 파일 기록이나 외부 모델 호출을 하지 않는다. 개인 정보가 없는 테스트 문장을 사용한다.

- `이 PPT 좀 줄여줘.`를 입력한 뒤 2번을 고르면 장수와 출처를 유지하면서 본문만 줄이는 문장과 이유가 나온다.
- `대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.`는 그대로 통과한다.
- `/ask MCP와 Skills는 어떻게 달라?`로 사용법을 물을 수 있다.
- 빈 줄을 입력하면 종료한다.

## 스킬로 프롬프트 개선하기

`엑셀 지출표 만들어줘`처럼 짧은 요청에 GHOST가 아래와 같이 제안한다.

```text
엑셀 지출표 만들어줘
새 행을 넣어도 합계에 자동으로 반영되도록 수식을 써줘.
```

엔진은 “XLSX · 내역을 추가할 때마다 합계 범위를 다시 고칠 필요가 없어.”를 말풍선용 설명으로 반환한다. 사용자가 승인하기 전까지 초안은 바뀌지 않는다. 엑셀 그래프를 요청하거나 합계를 빼 달라고 하면 이 문장을 붙이지 않는다.

- 학습은 로컬에서 한 번만 수행하고 저장한 가중치를 앱이 읽는다. 팀원은 재학습 없이 바로 실행할 수 있다. 배포 시 `engine/ghost_ai/data/`의 JSON과 TSV를 함께 복사한다. `bench_*.tsv` 두 개는 실험할 때만 필요하다.
- `lessons.tsv` 한 줄에는 스킬 ID, 서로 다르게 쓴 한국어 초안 두 개, 덧붙일 조건 하나, 이유 한 문장이 들어간다. `variants.tsv`에는 스킬별로 세부 작업 4개를 추가했다. 209개 스킬에 기본 418개와 세부 836개를 합쳐 원형 1,254개가 있다. 원형에서 띄어쓰기·존댓말·구어체·오타를 변형해 스킬당 50개씩 합성 초안 10,450개를 만든다. 각 스킬에 개선 방향 5종과 각각의 이유가 있다. 실제 사용자 10,450명의 데이터로 해석하면 안 된다. 사용자 초안과 화면, 외부의 실행 코드 및 원문 설명은 학습 입력에 포함하지 않는다.
- 첫 모델은 단어와 한글 두 글자 단위의 TF-IDF 특징으로 어느 개선문이 맞는지 학습한다. 다중 클래스 분류에 Passive-Aggressive 알고리즘을 사용한다. 학습 점수가 양수인 항목에만 기존 검색 점수를 제한적으로 더한다. 동일한 특징 집합은 중복 학습을 줄이고, 서로 다른 스킬에 겹치는 집합은 분류기에서 제외한다. 두 번째 모델은 미완성 초안, 개선 후 문장, 기존 완성 예시를 비교해 조건을 추가할지를 로지스틱 회귀로 학습한다.
- 기존 규칙의 명확화 질문과 선택지, 민감정보 처리를 우선한다. 짧은 한국어 요청에서 적합한 조건이 빠졌다고 판단하면 원문 뒤에 한 줄만 덧붙인다. 언어 모델의 파라미터를 조정하거나 스킬을 설치·실행하는 과정은 없다. 세부 작업은 예시와의 코사인 유사도, 다른 후보와의 차이, 공통 단어를 함께 확인한다. 유사 업무는 혼동할 수 있다.
- `auto`는 `review`보다 엄격하게 판단한다. 180자를 넘는 요청, OCR, 보조 맥락, 선택지 응답, 활용법 질문에는 이 모델로 개선문을 붙이지 않는다. 기존 안전 기준에 따라 보안 분류 14개는 학습에는 포함하되 개선문 후보에서 제외한다. 모델이 누락되거나 학습 자료와 맞지 않으면 기존 코칭으로 돌아간다.
- 기존 v1 응답의 `status="suggest"`, `skill="skills"`, `usage.engine="local"`, `usage.model="ghost-skill-edit-v2"`로 구별한다. `tip`은 이유, `rewrite`는 승인 전 미리보기다. 검색 안내인 `status="tip"`과 구분한다. 로컬 결정에는 원격 API를 호출하지 않고 토큰 사용량을 추측하지 않는다.

### 복합 요청과 압축

- “해외 성공 사례를 조사해서 PPT 만들어줘”라면 청중부터 묻는다. 심사위원을 고르면 성과와 원자료를 연결하고 각 장에 결론과 근거를 담도록 한 번에 제안한다. 조사, 경쟁사 분석, 엑셀, 발표 등 12개 유형 중 의도와 검색 근거가 충분한 2~3개를 조합한다. 전체 카탈로그의 모든 조합을 지원하지는 않는다.
- 요청 앞뒤의 군더더기, 인접한 중복 지시, 일부 장황한 표현을 줄인다. 숫자와 부정 조건을 비교하고 인용·번역·코드 등이 감지되면 압축을 보류한다. 줄인 후 알려진 작업이 드러나면 조건까지 한 번에 미리 보여 준다. 글자 수가 줄어도 토큰을 절약했다고 간주하지 않는다.

### 재학습과 검증

목록이나 예시가 바뀌면 `lessons.tsv`, `variants.tsv`, `topics.tsv`의 ID를 일치시키고 다음 명령을 저장소 루트에서 실행한다.

```sh
python -m engine.ghost_ai.train_skills
python -m engine.ghost_ai.train_skills --check --evaluate
python -m engine.ghost_ai.train_skills --check --export
python -m unittest discover -s engine/tests -p test_skill_edits.py -v
```

첫 명령은 `skill_policy.json`을 새로 만들고 두 번째는 디스크에 덮어쓰지 않고 재현성을 확인한다. 세 번째는 합성 훈련 자료를 Git에서 제외된 `engine/.local/training.tsv`에 출력한다. 서버를 실행 중이면 재시작해 모델을 다시 읽힌다. 테스트는 별도 파일 `engine/tests/skill_cases.tsv`의 일상 요청 40건으로 엔진의 승인 전 개선문과 개입 보류를 모두 검사한다.

교차검증에서는 스킬마다 기본 원형 하나와 그 변형을 모두 빼고 학습한 뒤 나머지 기본 원형과 역할을 바꾼다. 스킬 목록·별칭과 세부 작업 예시는 두 번 모두 알려져 있다.

| 평가 항목 | 결과 |
| --- | --- |
| 카탈로그 검색만 사용한 1순위 적중 | 362 / 418 |
| 학습 분류기만 사용한 1순위 적중 | 366 / 418 |
| 결합 방식의 1순위 적중 | 375 / 418 (89.7%) |
| 학습 특징과 완전히 일치하는 20건을 제외한 결합 방식 | 355 / 398 (89.2%) |
| 내부 선택기가 개입한 예시 중 맞는 스킬을 선택한 건수 | 313 / 321 |

이 실험은 알려진 스킬에 대한 합성 요청의 분류를 평가한다. 선택기는 97건을 보류했다. 사용자의 만족도, 실제 재질문 수와 토큰 변화는 따로 평가해야 한다.

## 오프라인 스킬 검색

[AgenticSkills](https://agenticskills.io/skills) v1.11.0의 209개 항목과 한국어 용도·키워드·예시를 함께 검색한다. 배포할 때는 `engine/ghost_ai/data/`의 `agenticskills.json`과 `topics.tsv`를 모두 포함한다. 검색과 테스트에는 인터넷이나 API 키가 필요 없다.

```sh
python -m engine.ghost_ai.skills --stats
python -m engine.ghost_ai.skills "여러 PDF를 하나로 합치고 싶어" --limit 1
python -m engine.ghost_ai.skills "PDF 레이아웃 확인" --platform codex
python -m unittest discover -s engine/tests -p test_catalog.py -v
```

`search_skills(query, limit=3, platform=None)`은 이름, ID, 한국어 표현과 태그로 관련 항목을 찾는다. `platform`은 디렉터리에 표시된 태그와 정확히 일치해야 한다. 검색 점수는 순위를 정하는 데만 사용한다.

스킬을 추천해 달라는 질문에는 로컬에서 `status="tip"`, `skill="skills"`로 답한다. 반복 업무에서는 개선문을 우선 검토하고 적절한 개선문이 없으면 스킬을 소개할 수 있다. 초보자에게는 예시와 출처 링크도 보여 준다. 지원 환경과 라이선스는 사용 전에 원본 저장소에서 확인한다.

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

OpenAI를 직접 쓰는 경우 서버 프로세스에 `OPENAI_API_KEY`를 설정한다. 기본 모델은 `gpt-5.4-mini`이고 `GHOST_LLM_MODEL`로 바꿀 수 있다. 기본 키는 고정된 OpenAI 주소에만 사용한다. 커스텀 기본 경로나 별도 키가 있으면 다음 세 변수가 모두 있어야 원격 기능을 사용한다. 코드와 저장소에 키를 넣지 않는다.

| 환경변수 | 의미 |
| --- | --- |
| `GHOST_LLM_BASE_URL` | OpenAI 호환 API의 HTTPS 기본 경로(예시 `https://example.invalid/v1`) 또는 전체 chat/completions 주소. 평문 HTTP는 로컬 루프백만 허용 |
| `GHOST_LLM_MODEL` | JSON 객체 응답을 지원하는 모델 이름 |
| `GHOST_LLM_API_KEY` | 제공자의 인증 키 |

사용자가 매번 명시적으로 동의한 review 또는 ask만 원격 호출 대상이 된다. 선택지 응답, OCR 초안, 비어 있지 않은 보조 맥락, 연락처·비밀값으로 의심되는 입력, 로컬에서 해결한 검토는 전송하지 않는다. 외부 요청의 사용자 데이터는 text, mode, level뿐이다. 허용된 요청도 한 번만 시도한다. 호출 대기 상한은 5.8초다. 대기 취소가 이미 전송된 요청의 철회나 과금 취소를 보장하지 않는다.

모델은 초안 뒤에 덧붙일 문장이나 조언만 제시할 수 있다. 구조가 맞지 않거나 새로운 수치, 위험한 명령 등이 감지되면 로컬 결과로 복귀한다. 제공자 장애나 미설정도 로컬로 처리한다. 테스트에서는 가짜 전송기를 사용한다.

## 실제 호출과 비교 실험

기본 `python -m engine.ghost_ai.benchmark`는 인터넷 없이 개선문만 확인한다. 합성 과제 50건은 PPT, 메일, 코드, 보고서, 자료 비교 각 10건이다. 오프라인 검증에서 개선문은 26건, 글자 수 감소는 5건이었다. 실측 전에는 절감률과 절감 토큰이 `null`이다.

아래 명령은 **외부 전송과 과금 가능성**이 있다. 아래 개발용 명령 및 [인수인계용 검증 명령](HANDOFF.md)은 `--live`를 명시한 경우에 한해 서버 환경변수 외에 Git에서 제외한 `engine/.env.local`의 `OPENAI_API_KEY` 항목도 읽는다. 키 값이나 실제 사용자 초안을 명령행에 넣지 않는다.

```sh
python -m engine.ghost_ai.check_model --live
python -m engine.ghost_ai.benchmark --live --limit 1 --details
python -m engine.ghost_ai.benchmark --live --limit 1 --remote-coach --details
```

- 첫 명령은 합성 질문 한 건으로 원격 조언이 실제 채택되는지 확인한다. 로컬 복귀 시 실패로 종료한다.
- 비교 실험은 원본과 제안 적용본을 같은 모델, 별도 대화로 실행한다. 순서를 번갈아 바꾼다. 질문이 있으면 고정된 합성 선택지를 고른다. 각 결과가 필수 항목 세 개와 형식 검사를 통과하지 못하면 대화 기록을 붙여 한 번만 재요청한다. 원문 복사 및 내용 없는 응답을 걸러낸다. 휴리스틱 검사로 사실성·코드 동작·만족도를 보장할 수 없다. 생성 코드는 실행하지 않는다.
- 과제당 생성 호출은 2~4회다. `--remote-coach`를 추가하면 로컬에서 해결되지 않은 요청에 원격 코칭이 최대 1회 더 발생한다. `--limit`을 생략하면 50건을 모두 실행해 최대 200회, 원격 코칭을 포함하면 최대 250회가 된다.
- `savedTokens`는 두 결과가 모두 통과하고 매 호출의 입력·출력 사용량이 확인된 쌍에서 원본 총량을 기준으로 GHOST 적용 총량을 뺀 값이다. 재질문과 채택되지 않은 원격 코칭 비용도 합산한다. 음수이면 오히려 더 사용한 것이다. 제안·원격 코칭이 모두 없는 동일 입력은 대조군으로 분리한다. `controlDeltaTokens`는 이때의 생성 편차다.
- `--details`는 과제별 시간, 토큰, 재시도와 통과 여부를 포함한다. 결과물과 API 키는 출력하지 않는다. 양쪽 전체 집계에는 대조군과 실패 건도 포함하므로 절감률은 반드시 `comparable`과 함께 보고한다. 시간은 코칭과 호출을 합한 처리 시간이며 사람이 선택하는 시간은 제외한다.

## 개인별 코칭

`python -m engine.ghost_ai.demo --growth`에서 직접 개선, 반복 누락, 새 작업 감지와 수동 요청을 확인한다. [HANDOFF.md](HANDOFF.md)에 서버에서 호출하는 예제와 표시 기준을 정리했다. 엔진은 사용자 프로필을 파일이나 DB에 저장하지 않는다.

## 통합할 때 확인할 사항

- **2번 데스크톱**이 대상 창, 원문과 최신 요청의 ID를 재확인하고 승인한 제안만 한 번 적용한다. 화면 캡처 동의와 원격 전송 동의는 분리한다. OCR·수동 입력은 복사만 지원한다. 엔진은 키보드, 클립보드, 입력창, 전송에 접근하지 않는다.
- **3번 서버**가 인증, 중복 요청 처리, 통계와 숙련도 계산을 담당한다. 응답 내용과 초안을 로그로 남기지 않는다.
- **4번 화면**은 선택지의 id를 그대로 전달하고 원문·개선문·이유를 함께 표시한다. 분석이 늦게 도착하면 이미 바뀐 초안에 덮어쓰지 않는다.

로컬 규칙은 임의의 문장 의미나 민감정보를 완전히 판별할 수 없다. 실제 모델 응답 품질과 화면 연동은 별도 통합 검증 대상이다. 이 모듈만으로 총 토큰이나 전력 절감률을 실측할 수 없다.

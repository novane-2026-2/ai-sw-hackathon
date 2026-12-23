# GHOST 엔진 인수인계

## 먼저 확인할 것

`feat/engine` 브랜치에서 저장소 루트를 열고 Python 3.12를 사용한다. 학습된 모델과 예시가 포함되어 있어 재학습 없이 실행할 수 있다. 가상환경과 비밀키는 공유하지 않는다. Windows PowerShell에서 다음 명령으로 설치 없이 로컬 검증을 진행한다.

```powershell
py -3.12 -m venv --without-pip engine/.venv
.\engine\.venv\Scripts\python.exe -m unittest discover -s engine/tests
.\engine\.venv\Scripts\python.exe -m engine.ghost_ai.demo --growth
.\engine\.venv\Scripts\python.exe -m engine.ghost_ai.benchmark
```

- 로컬 모델은 209개 스킬, 합성 초안 10,450개로 학습했다. 418개 합성 요청 중 375개에서 정답 스킬을 1순위로 골랐다. 오프라인 실험에서는 50건 중 26건을 고치고 5건의 글자 수를 줄였다.
- 실제 API 검증은 미완료다. 기존 개발 환경에서는 OpenAI 서버에 요청이 도달하기 전에 네트워크 권한 오류가 발생했다. 키 유효성, 과금 상태와 토큰 절감률은 확인되지 않았다.
- 개인화 수치의 영속 저장은 서버 파트, 승인한 문구 반영과 캐릭터 표시 정책 연결은 데스크톱 및 UI 파트와 협의한다.

## 다음 작업은 OpenAI 실측

OpenAI API 접속이 허용된 환경에서 본인 키를 프로세스 환경변수 `OPENAI_API_KEY` 또는 Git에서 제외된 `engine/.env.local`의 같은 이름 항목에 설정한다. 인증 정보와 원문은 공유하지 않는다. 아래 명령은 합성 데이터만 사용하며 **API 요금이 발생할 수 있다**.

```powershell
.\engine\.venv\Scripts\python.exe -m engine.ghost_ai.verify --live --limit 1
```

이 명령은 코칭 응답과 실측 사용량을 먼저 확인하고 원문·개선문 한 쌍을 비교한다. 최대 5회 호출된다. 성공하면 다음 명령으로 50건을 비교할 수 있다. 원격 코칭을 포함하면 검증 1회와 과제당 최대 5회로 총 251회까지 호출될 수 있다. 로컬 코칭만 비교할 때는 `--remote-coach`를 뺀다.

```powershell
.\engine\.venv\Scripts\python.exe -m engine.ghost_ai.verify --live --limit 50 --remote-coach
```

- `engine/.local/verification.json`에 완료한 쌍의 요약만 저장한다. 다시 시작하면 덮어쓴다. 중단된 경우 `completed`와 `error`를 확인한다. `connection_denied`는 연결 권한 문제다. `http_401`은 인증, `insufficient_quota`는 사용 가능 한도, `rate_limit_exceeded`는 호출 빈도를 먼저 확인한다.
- `state=complete`는 실행 종료를 의미한다. 평가 통과 여부와 절감 효과는 `summary`에서 양쪽의 `passed`, `followups`, 비교 가능한 쌍 수 `comparable`과 `savedPercent`를 함께 확인한다. 측정 불가 값은 `null`이다. 검증용 첫 호출과 중단된 쌍은 비교 합계에 들어가지 않는다.
- 팀에 전달할 때는 실행 환경과 실측 요약만 보낸다. 자세한 실험 조건과 제한은 [README.md](README.md)에 있다.

## 개인화 연동 안내

기존 `analyze(request)`와 v1.0.0의 입출력은 그대로다. 서버는 사용자별 피드백 집계를 쓸 수 있을 때만 아래 함수를 호출하면 된다. 이 모듈은 DB, IPC, 자동 적용 또는 외부 전송을 추가하지 않는다.

### 호출 예시

```python
from engine.ghost_ai.personalization import (
    analyze_personalized, display_policy, empty_profile, feedback_keys, record, summary,
)

async def review(request, profile):
    result = await analyze_personalized(request, profile)
    policy = display_policy(profile, result, request["mode"], request["level"])
    return result, policy  # 서버 내부 전용. v1 Analysis 응답에는 result만 사용한다.

profile = empty_profile()
# 중복을 제거한 서로 다른 과제에서 목적이 불분명했음을 확인한 경우
profile = record(profile, "goal", "missed")
profile = record(profile, "goal", "missed")
assert summary(profile)["weaknesses"] == ["goal"]
```

- 서버는 사용자별로 별도 프로필을 제공한다. 전역 변수에 사용자 상태를 보관하지 않는다. 프로필에는 허용된 스킬 키와 숫자만 들어간다. 초기화 시 해당 사용자의 집계를 지우고 `empty_profile()`로 다시 시작한다.
- `feedback_keys(result)`는 피드백 대상 키를 돌려준다. 예를 들어 로컬 엑셀 개선은 `skills/xlsx`다. 복합 제안은 여러 키가 나올 수 있다. 모호한 출처는 일반 분류로 처리한다. 원문·이메일·사용자 ID·제안 ID를 스킬 키에 넣지 않는다.
- `record(profile, key, event)`는 새 집계를 반환한다. 각 이벤트는 서버에서 과제와 스킬별로 중복을 제거한 뒤 전달한다. 승인·거절 중 한 번, 독립 개선·누락 중 한 번까지만 반영한다. 잘못된 키와 추가 필드는 거부한다. 여러 스킬을 함께 제안했더라도 실제 확인한 스킬에만 학습 기록을 남긴다.

| 이벤트 | 기록 시점 | 숙련도 영향 |
| --- | --- | --- |
| `accepted` | 사용자가 승인하고 실제로 반영한 경우 | 없음 |
| `dismissed` | 사용자가 원문 유지를 명시한 경우 | 없음 |
| `independent` | 제안 적용·복사 없이 직접 고친 초안이 통과하고 해당 항목을 스스로 해결한 경우 | 진척도 +1, 연속 누락 초기화 |
| `missed` | 해당 조건의 누락이 실제로 확인된 과제 | 진척도 −2, 연속 누락 +1 |

단순 말풍선 노출, 시간 초과, 자동 검사, 복사, 되돌리기, 재요청은 이 네 이벤트로 추정하지 않는다. v1의 집계만으로 누락을 확인할 근거가 없으면 `missed`는 비워 둔다. 이 프로필은 서버의 공통 Stats를 대체하지 않는다.

### 표시 기준

진척도는 항목별 0~8점으로 제한한다. 단계는 `1 + 진척도 // 2`다. 최소 서로 다른 과제 2건, 4건, 6건, 8건의 독립 성공으로 2~5단계에 도달한다. 연속 두 번 놓치면 약점 목록에 올리고 해당 주제의 연습 방법을 팁에 덧붙인다. 수락률은 승인 수를 승인과 거절의 합으로 나누며 표본이 없으면 `None`이다. 거절이 3회 이상이고 수락률이 25% 이하이면 일반 자동 제안만 줄인다.

복합 제안은 포함된 항목 중 가장 낮은 단계로 판단한다. 사용자가 설정한 전체 개입 수준인 `request.level`이 더 높으면 그 수준을 존중한다. 자동 상태의 캐릭터 불투명도 권장값은 1.0, 0.90, 0.75, 0.55, 0.35다. 4단계는 질문과 약점 위주로, 5단계는 요청 시에만 표시한다. 개인정보 등 주의 문구와 명시적 검토·도움 요청의 결과는 항상 선명하게 보여 준다.

표시를 줄여도 원래 `suggest`가 `pass`가 되지 않는다. `policy`는 로컬 표시 정책을 위한 참고값이다. 현재 v1.0.0은 개인화 정책용 전송 필드가 없으므로 별도 합의 전까지 데스크톱과 화면은 기존 `level`을 사용한다. 개별 스킬 단계 저장, 실제 투명도 조절, 화면 적용은 각 파트의 통합 과제다.

## 주제별 모델 선택 안내 · 2026-12-23

기준은 origin/feat/engine 0defc81, 작업 브랜치는 feat/model-recommend다. v1.0.0 공통 규격은 그대로다. ask에서 모델을 고르는 질문에 status=tip, skill=model로 답한다. 추천 유형, 이유, 바꿀 시점을 세 문장으로 안내한다. auto에는 이 추천 경로가 없다. 실제 계정의 요금제·선택 가능 여부를 조회하거나 앱의 설정을 바꾸지 않는다.

### 변경 파일

| 파일 | 내용 |
|---|---|
| engine/ghost_ai/model_guide.py | 질문 의도와 주제를 판별하고, 유효한 앱 이름이 있을 때만 예시를 덧붙인다. |
| engine/ghost_ai/data/model_labels.json | 플랫폼별 앱 표시 이름, 유형, 공식 출처, 검증 여부, 확인일을 관리하는 유일한 추천 데이터다. |
| engine/ghost_ai/coach.py | 직접 teach를 호출해도 같은 주제 안내를 사용한다. 주제가 불명확하면 숙련도에 맞게 기본 안내를 한다. |
| engine/ghost_ai/engine.py | 명시적 모델 질문을 스킬 검색보다 먼저 처리한다. 원격 응답이 검증된 표시 이름을 덮어쓰지 못하게 한다. |
| engine/tests/test_model_guide.py | 말투·플랫폼 교차 검사, 날짜 경계, 데이터 이상, 일반 도움말과 자동 모드 회귀 검사를 추가했다. |
| engine/HANDOFF.md | 이번 변경의 기준, 재검증 절차, 검토할 점을 기록했다. |

### 확인한 앱 이름과 출처

공식 앱 문서에서 확인한 표기를 사용했다. 유형별 배치는 GHOST의 안내 기준이다. 서비스 간 순위나 속도 수치를 뜻하지 않는다. 요금제, 조직 설정, 앱 화면 구성에 따라 목록에 없을 수 있다.

| 유형 | ChatGPT | Claude |
|---|---|---|
| 빠른 모델 · 맞춤법, 짧은 요약, 번역 | GPT-6.2 Sol | Haiku 5.5 |
| 추론에 강한 모델 · 코드 수정, 수학, 여러 조건 비교 | GPT-6.3 Astra | Opus 5.6 |
| 긴 문서를 다루는 모델 · 논문, 여러 파일 | GPT-6.3 Astra | Sonnet 5.6 |

- [OpenAI 모델 선택 안내](https://help.openai.com/en/articles/20001354-choosing-a-model-in-chatgpt)에서 통합 선택기의 이름과 용도를 확인했다. Sol의 Instant는 빠른 응답 설정이다. Astra는 코드 디버깅과 여러 보고서 분석에 모두 예시로 쓰이므로 두 유형에 공통으로 등록했다. 별도 Chat·Work 탭에서는 표시가 다를 수 있다.
- Claude의 [앱 모델·추론 설정](https://support.claude.com/en/articles/8664678-change-the-model-effort-and-thinking-settings), [모델 메뉴 변경 공지](https://claude.com/changelog/haiku-4-5-selector), [업무별 모델 선택 안내](https://academy.claude.com/tutorials/choosing-a-claude-model-for-work), [채팅의 문서 처리 범위](https://support.claude.com/en/articles/8606394-how-large-is-the-context-window-on-paid-claude-plans)를 확인했다. API 호출용 이름은 앱 추천에 사용하지 않는다.
- 최신 소식과 가격에는 웹 검색, 그림을 만들 때는 이미지 생성 도구를 안내한다. 도구를 실행하지 않는다.

### 재검증 결과

워크트리 루트에서 Python 3.12로 외부 통신을 차단하고 API 키를 비운 채 unittest 검색과 데모를 실행했다. 기존 95개 및 신규 6개, 총 **101개 통과**, 실패·건너뜀 0개. 기존 데모도 정상 종료했다. 실제 OpenAI API 및 Claude API 호출은 없었다. 같은 테스트를 다시 확인하는 명령은 다음과 같다.

```powershell
py -3.12 -B -m unittest discover -s engine/tests
py -3.12 -B -m engine.ghost_ai.demo
```

주제 11개 × 말투 5개 × 플랫폼 2개로 ask 110조합을 확인했다. 이름 유효성은 테스트 시계를 데이터 확인일에 고정하고, 별도로 확인 후 0·30·31일과 미래 날짜를 시험했다. auto 55개, 미확인·중복·누락 데이터, 다른 플랫폼, 알 수 없는 주제, 초록만 요약하는 경우와 기존 도움말도 검사했다. 실제 앱별 메뉴를 로그인해서 검증한 것은 아니다.

### 1번 담당자가 검토할 점

1. 2027-01-22까지 확인일 차이가 30일 이하다. 2027-01-23부터는 유형만 보인다. 갱신 시 실제 공식 앱 문서를 다시 읽고 해당 행의 displayName, sources, checkedOn, verified를 함께 관리한다. 미확인 시 verified=false로 두며 확인일만 자동 연장하지 않는다. 지원하지 않는 플랫폼에 다른 서비스 이름을 대신 표시하지 않는다.
2. 한국어 표현 규칙 기반이라 여러 목적이 섞이거나 부정 표현이 있는 경우 주제 우선순위를 검토한다. 예를 들어 논문 전체는 긴 문서, 초록만 요약하면 빠른 모델, 최신 논문을 찾으면 웹 검색을 먼저 안내한다. 웹 검색 사용법, MCP·스킬 문의는 별도 도움말을 유지한다.
3. 확인된 주제는 원격 동의가 있어도 로컬에서 끝난다. 주제 없는 일반 모델 질문은 기존 개인화 테스트와 호환되도록 remoteAllowed=true일 때 기존 원격 요청 경로가 남는다. 임의의 모델 이름은 표시하지 않고 사용량이 있으면 보존한다. 불필요한 호출까지 제거하려면 해당 테스트의 요청 조건을 함께 검토한다.
4. 추천용 데이터 파일이 배포에 포함되는지 확인한다. 누락·검증 실패 시 이름만 빠지고 유형 안내는 유지된다. 새 플랫폼을 추가할 때는 공식 출처 허용 범위와 교차 테스트도 함께 검토한다.

## 새 대화 이사 · 서버와 앱 연결 제안

`feat/handoff-engine`에서 로컬 함수만 구현했다. 서버 경로, IPC, 공통 v1.0.0 규격과 기존 `analyze`는 변경하지 않는다. 아래 형식은 연동 검토용이다.

서버는 사용자가 선택한 대화 목록을 시간순으로 받아 `from engine.ghost_ai.handoff import build_handoff` 후 동기 함수 `build_handoff(payload["messages"])`를 한 번 호출한다. 항목마다 `role`은 `user` 또는 `assistant`, `content`는 공백만으로 이루어지지 않은 문자열이다. 잘못된 형식은 `ValueError`로 거절한다. 빈 목록은 대화 0회로 처리한다.

### 요청 예시

```json
{
  "messages": [
    {"role": "user", "content": "목표: 발표 PPT 만들기\n정한 것: 6장\n지킬 조건: 5분 이내, 출처 삭제 금지\n남은 일: 시간 배분"},
    {"role": "assistant", "content": "확인했어요."}
  ]
}
```

### 응답 예시

```json
{
  "turns": 1,
  "estimatedTokens": {"history": 52, "keep": 156, "move": 429},
  "recommendMove": false,
  "reason": "아직 질문과 답변이 8회 쌓이지 않았어요.",
  "goal": "발표 PPT 만들기",
  "decisions": "6장",
  "constraints": "5분 이내, 출처 삭제 금지",
  "remaining": "시간 배분",
  "modelType": "reasoning",
  "needsConfirmation": {}
}
```

- 앱은 네 칸을 편집할 수 있게 보여 준다. 근거가 없으면 해당 값은 빈 문자열이며 `needsConfirmation`에 해당 키와 `"확인 필요"`가 들어온다. 모델 유형은 남은 일을 기준으로 `fast`(빠른 모델), `reasoning`(추론에 강한 모델), `long`(긴 문서용 모델)을 쓴다. 판단할 수 없으면 `null`과 `{"modelType":"확인 필요"}`를 사용한다.
- 사용자가 직접 적은 항목명과 확정 표현, 금지 조건 등을 인식한다. AI의 답변은 길이와 횟수에만 반영한다. ‘새 주제:’나 ‘주제 전환:’처럼 명시적으로 전환한 경우에만 앞 내용을 비운다. 다른 작업 분야로 보이면 기존 네 칸을 유지하고 `needsConfirmation.topic`에 ‘주제가 바뀐 것 같아요. 확인해 주세요’를 담는다. 앱에서는 이 문구를 별도로 표시한다. 새로 보이는 주제에 해당하는 요청은 자동 반영하지 않는다.
- 한 요청을 한 줄로 받아 같은 칸에 여러 항목이 있으면 줄바꿈으로 구분한다. 분량, 말투, 청중, 발표 시간처럼 한 가지 속성으로 구별할 수 있는 변경은 같은 칸에서 마지막 값을 사용한다. 복합 문장이나 암시적인 제약, 인용문은 사람이 확인해야 한다.
- `turns`는 사용자 입력 뒤 AI 답변까지 끝난 횟수다. 메시지 사이에 줄바꿈 하나를 두고 문자 수에 0.8을 곱해 항목별로 올림한다. `history`는 이전 주제를 포함한 전체 대화 길이의 추정치다. `keep`은 이를 세 번 읽는 양이다. `move`는 전체 대화와 정리 요청을 한 번 읽고 네 칸 요약을 출력한 뒤 이사 글을 세 번 읽는 양이다. 양쪽에 공통인 새 질문과 답변은 제외한다. 8회 이상이고 반올림 전 예상 감소율이 30% 이상일 때만 이사를 제안한다. 실제 사용량이나 요금이 아니다.
- 엔진은 대화를 저장하거나 외부 AI에 보내지 않는다. 결과에는 사용자 글 일부가 그대로 남을 수 있으므로 앱과 서버에서도 요청과 응답 본문을 기록하지 않는다. 사용자가 확인하기 전에는 붙여넣기나 전송을 하지 않는다.

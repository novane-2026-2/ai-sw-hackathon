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

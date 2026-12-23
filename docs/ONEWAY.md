# GHOST 로컬 통합 검토

Windows 1.1.0 설치형 펫은 [첫 실행 설정](LOCAL_SETUP.md)에서 Ollama와 `qwen3.5:9b`를 준비할 수 있다. 별도 명령이 필요한 경우 아래 개발용 실행법을 따른다.

[Windows 개발 환경 설치](INTEGRATION.md)를 마친 뒤 저장소 루트에서 실행한다. 기존 기본 검토는 그대로 사용할 수 있다. 로컬 모델 실험에만 아래 설정을 추가한다.

```powershell
ollama list
$env:GHOST_LLM_BASE_URL = 'http://127.0.0.1:11434/v1'
$env:GHOST_LLM_MODEL = Read-Host '이 PC에 설치된 로컬 모델의 NAME'
$env:GHOST_ONEWAY = '1'
.\.venv\Scripts\python.exe tools/dev.py
```

로컬 가중치로 동작하는 모델을 선택한다. 클라우드 연결 모델과 프록시는 사용하지 않는다. 서버는 루프백의 Ollama 주소만 허용하고 이름에 cloud가 들어가는 모델을 통합 검토에서 제외한다. 주소와 이름만으로 사용자가 설치한 서비스의 내부 동작까지 확인할 수는 없다. 이 옵션은 Electron 펫에 적용된다. 기본 모드로 돌아가려면 앱을 종료하고 `$env:GHOST_ONEWAY = '0'`으로 바꾼 후 다시 실행한다.

## 실제 동작

- 입력 중 0.7초 정지하면 기존 자동 검토만 실행한다. 모델을 호출하지 않는다.
- 사용자가 **질문 다듬기** 또는 명시된 선택지를 누르면 기존 `/v1/analyze`의 review 한 건으로 처리한다. 변경된 문구는 승인 전까지 초안에 들어가지 않는다. 전송은 사용자가 한다.
- 모호한 PPT 요청에는 줄일 대상을 먼저 묻는다. 선택하지 않은 조건을 모델이 정하지 않는다. 단순 압축, 오탈자 한정, 보호 대상, 명확한 질문, OCR과 추가 문맥은 모델 호출에서 제외한다.
- 스킬 제안에서는 기존 교정기가 고른 한국어 문장과 일치하는 스킬을 최대 세 개까지 묶는다. 이미 선택한 조건은 코드에서 복원한다. 별도 검색으로 다른 스킬을 섞지 않는다. 긴 문맥에서 어조를 조절하는 일부 작성 요청은 수동 검토 때만 보완 후보로 보낸다.
- 예시로 “해외 성공 사례를 조사해서 심사위원용 PPT 만들어줘”에는 자료 조사와 슬라이드 구성 두 가지를 전달한다. “회비 안 낸 사람만 걸러볼 엑셀 장부 만들어줘”에는 납부 여부와 미납자 필터를 제안한다.
- 모델은 원문을 다시 쓰는 대신 보완할 문장과 한 줄 팁을 JSON으로 반환한다. ID, 선택지, 사용자 기록, API 키는 모델에 주지 않는다. 로컬 코드가 원문과 변경분을 조합하고 기존 조건과 충돌하는지 검사한다. 어휘 일치와 한국어 규칙으로 모든 의미 오류를 판별할 수는 없다.
- 통합 경로는 요청당 모델을 최대 한 번 호출한다. 5.8초 예산 안에 응답을 받지 못하거나 검증에 실패하면 기본 결과를 유지한다. 클라우드로 자동 재시도하지 않는다. 수신한 모델 사용량은 제안이 기각되어도 집계한다. 동일 초안과 선택에 대한 최근 성공 결과 한 건만 30초 동안 재사용할 수 있다. 재사용 시 소비량을 중복 집계하지 않는다.
- 인증된 health의 `X-Ghost-Oneway: 1`은 설정이 인식되었다는 뜻이다. 실제 모델 결과를 채택한 경우에만 응답의 `usage.model`이 `ghost-oneway`가 된다. 외부 조언과 기존 `/v1/advise` 실험은 별도 승인 절차를 사용한다.

## 재현 및 검증

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -s engine/tests
.\.venv\Scripts\python.exe -B -m unittest discover -s server/tests
.\.venv\Scripts\python.exe -B -m unittest tools.test_dev tools.test_compare_oneway
.\.venv\Scripts\python.exe -B -m engine.ghost_ai.oneway_eval
.\.venv\Scripts\python.exe -B -m tools.compare_oneway
```

앞의 평가는 합성 과제 1,000개와 준비된 후속 선택을 실제 로컬 엔진에 넣는다. 호출 계획을 세우지만 추론은 하지 않는다. 후자는 첫 검토만 비교하는 도구이며 기본값은 별도 과제 10개의 호출 계획 확인이다. 각각 선택지 반영 여부가 달라 호출 대상 건수도 달라진다.

Ollama PC에서만 다음 명령을 사용한다. 로컬 연산이 발생한다.

```powershell
.\.venv\Scripts\python.exe -B -m tools.compare_oneway --live
# 10건을 먼저 확인한 뒤 전체 비교가 필요한 경우에만 실행
.\.venv\Scripts\python.exe -B -m tools.compare_oneway --live --limit 1000
```

기본 엔진, 별도 검색 없는 Ollama, 기존 조언, 통합 검토를 순환 순서로 실행한다. 최대 3,000회 추론이 가능하다. 결과는 방식별 시간, 채택, 대체, 코칭 토큰을 집계한다. 누락된 사용량은 null로 남긴다. 모델 채택률은 품질 점수가 아니며 이 실험만으로 최종 답변 품질, 재질문 감소, 전체 GPT 토큰 절감률을 알 수 없다.

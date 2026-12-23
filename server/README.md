# GHOST 로컬 서버

Electron main이 자식 프로세스로 띄우는 FastAPI 서비스다. 같은 프로세스에서 `engine.ghost_ai.engine.analyze`를 호출한다. HTTP 규칙은 [contracts/README.md](../contracts/README.md)에 있다.

## 설치와 실행

Python 3.12가 필요하다. 모든 명령은 저장소 루트에서 실행한다.

```powershell
py -3.12 -m venv server\.venv
server\.venv\Scripts\Activate.ps1
pip install -r server\requirements-dev.txt

$env:GHOST_API_TOKEN = python -c "import secrets; print(secrets.token_hex(32))"
$env:GHOST_ENGINE = "mock"   # 실제 엔진을 쓸 때는 설정하지 않는다
python -m server.ghost_api
```

macOS와 Linux에서는 `python3.12 -m venv server/.venv`, `source server/.venv/bin/activate`, `export 이름=값`을 쓴다. 실행만 할 때는 `requirements.txt`면 된다.

## 테스트

```sh
python -m unittest discover -s server/tests
python -m server.smoke          # mock 엔진
python -m server.smoke --real   # 실제 엔진, 1번 파트가 합쳐진 뒤
```

smoke는 임시 폴더, 임의 토큰, 빈 포트로 서버를 띄워 실제 HTTP로 확인한다. 사용자의 DB를 열지 않는다. 서버 프로세스의 외부 연결은 막고, 시도가 있으면 실패로 처리한다. 엔진이 별도 프로세스를 띄우는 경우는 감지하지 못한다.

## 환경변수

| 이름 | 용도 |
|---|---|
| `GHOST_API_TOKEN` | 필수. 32바이트 hex(64자). 없으면 종료 코드 2로 끝난다 |
| `GHOST_PORT` | 기본 47831 |
| `GHOST_ENGINE` | 비우면 실제 엔진, `mock`이면 테스트 대역 |
| `GHOST_DATA_DIR` | DB 폴더 변경. mock에서는 무시한다 |
| `GHOST_LLM_BASE_URL`, `GHOST_LLM_MODEL`, `GHOST_LLM_API_KEY` | 엔진이 읽는 원격 모델 설정. 서버는 값을 읽거나 기록하지 않는다 |
| `GHOST_EXPERIMENT_BASE_URL`, `GHOST_EXPERIMENT_MODEL`, `GHOST_EXPERIMENT_API_KEY` | 실험 도구의 본 모델 설정 |

## 데이터

DB는 `%LOCALAPPDATA%\GHOST\ghost.sqlite3`에 둔다. macOS는 `~/Library/Application Support/GHOST`, Linux는 `$XDG_DATA_HOME/ghost` 또는 `~/.local/share/ghost`다. ID, 버전, 분류, 토큰 수, 지연 시간(엔진 보고값과 서버 측정값), 시각만 저장한다. 원문, 개선문, 팁은 저장하지 않으며, 분석 결과는 재시도에 답하기 위해 메모리에 약 10분 둔다.

`DELETE /v1/history`는 모든 행을 지운다. 처리 중이던 분석은 사용자에게 돌려주되 기록하지 않는다. 지운 ID는 프로세스가 끝날 때까지 메모리에 남겨(요청과 이벤트 각각 최대 10,000개) 늦게 온 재전송이 다시 집계되지 않게 한다.

mock은 매번 임시 폴더에 별도 DB를 만들고 정상 종료할 때 지운다. Windows에서 프로세스를 강제 종료하면 임시 폴더의 `ghost-mock-*`이 남을 수 있다.

더 새로운 버전이 만든 DB는 열지 않고 시작을 중단한다. 스키마를 바꿀 때는 `store.py`의 `MIGRATIONS` 끝에 항목을 추가한다.

## 숙련도 산식

초안(`draftId`) 하나를 과제 하나로 본다. 결과가 나온 최근 20개 초안에서 독립 작성 수 I와 비율 R = I / (I + 제안을 적용하거나 복사한 초안 수)를 구한다.

| 레벨 | 조건 |
|---|---|
| 1 | 결과가 나온 초안이 5개 미만이거나 아래 조건에 못 미침 |
| 2 | I ≥ 3, R ≥ 30% |
| 3 | I ≥ 6, R ≥ 50% |
| 4 | I ≥ 10, R ≥ 65% |
| 5 | I ≥ 15, R ≥ 80% |

독립 작성은 [contracts/README.md](../contracts/README.md#통계)의 조건을 만족한 초안이다. Allow는 I를 늘리지 않으므로 Allow만으로는 레벨이 오르지 않는다. 다시 도움을 많이 받으면 레벨이 내려갈 수 있다. 기준 수치는 사용자 데이터로 검증한 값이 아니라 초기 설정값이며 `level.py`에서 바꾼다.

## 비교 실험

앱 통계와 분리된 도구다. 같은 과제, 회차, 본 모델에서 두 방식의 기록이 모두 있는 짝만 비교하고 실측·추정·합성 자료를 섞지 않는다.

```sh
python -m server.experiment sample --out server/experiment-output/runs.json
python -m server.experiment compare --runs server/experiment-output/runs.json --out-dir server/experiment-output
python -m server.experiment run --tasks tasks.json --trials 3 --out server/experiment-output/runs.json --allow-network
```

`sample`은 사용법을 보여 주는 가짜 수치이며 성과 근거가 아니다. `run`은 과제 문장을 OpenAI 호환 API로 실제로 보내며 비용이 들 수 있다. 과제 파일 형식:

```json
{"schemaVersion":1,"tasks":[{"id":"ppt","prompt":"이 PPT 좀 줄여줘. ...","ghostChoiceId":"body",
 "checks":[{"kind":"contains","value":"출처"},{"kind":"maxChars","value":600}],
 "followUps":["출처는 그대로 남겨줘.","600자 안으로 줄여줘."]}]}
```

기준은 `contains`, `notContains`, `maxChars`, `minChars`다. 기준을 모두 통과할 때까지 `followUps`를 차례로 보내고 그 횟수를 재요청 수로 센다.

결과는 `report.json`, `summary.csv`, `runs.csv`다. 프롬프트와 답변은 넣지 않고 과제 ID는 `task-1`처럼 바꾼다. 입력으로 쓰는 `runs.json`에는 원래 과제 ID가 남는다.

- 전체 토큰은 본 모델 입력+출력에 GHOST 분석 토큰을 더한 값이다. `run`은 로컬 분석만 쓰므로 분석 토큰이 0이다.
- 기준값이 0이면 `zero-baseline`, 빠진 값이 하나라도 있으면 `missing-values`로 표시하고 변화율을 계산하지 않는다.
- 완료 시간에는 사람이 읽고 고르는 시간이 들어가지 않는다.
- `successRateDropped`가 true면 토큰이 줄었더라도 품질이 떨어진 결과다.
- 전력과 비용 절감률은 측정하지 않는다.

## 패키징

진입점은 `server/ghost_api/__main__.py`의 `main()`이다. `server`와 `engine`이 함께 import되도록 저장소 루트를 경로에 포함한다. 실제 엔진은 함수 안의 일반 `import`로 불러온다. 패키지 빌드는 아직 확인하지 않았다.

## 구현 범위

- 실제 구현: API 전 경로, 인증과 차단, 중복 방지, 취소와 제한 시간, SQLite 저장, 통계와 숙련도, 비교 계산, 실측 실행기.
- 테스트 대역: `GHOST_ENGINE=mock`의 분석 결과. 공유 인수 테스트의 예시만 흉내 낸다.
- 통합 앱은 `tools/service.py`에서 같은 FastAPI 앱을 구동한다. [통합 검증](../docs/INTEGRATION.md)과 [HANDOFF.md](HANDOFF.md)를 참고한다.

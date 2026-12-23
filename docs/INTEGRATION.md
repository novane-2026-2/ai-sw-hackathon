# GHOST 1.1.0 통합 실행과 시연

공통 규격은 v1.0.0이다. [배포 안내](RELEASE_1.1.0.md)와 [발표용 동작 설명](HOW_IT_WORKS.md)을 함께 참고한다.

Windows 1.1.0 배포본의 설치와 첫 실행은 [로컬 AI 설정](LOCAL_SETUP.md)을 참고한다. 아래의 수동 환경변수는 개발 및 별도 모델 실험용이다.

## 다른 Windows PC에서 통합본 검증

Python 3.12, Node 22.14 이상 22.x, npm, .NET 10 SDK가 필요하다. 기존 작업 폴더와 겹치지 않는 곳에서 PowerShell을 연다. 아래 명령은 처음 설치할 때만 실행한다.

```powershell
git clone -b integration/ghost-unified https://github.com/novane-2026-2/ai-sw-hackathon.git ghost-unified
cd ghost-unified
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r engine/requirements.txt -r server/requirements-dev.txt
npm.cmd --prefix ui ci
npm.cmd --prefix desktop ci
```

### 1. 모델을 호출하지 않고 통합 검사

실행 중인 GHOST와 5173 포트를 쓰는 개발 서버를 먼저 닫는다. 저장소 루트에서 실행한다.

```powershell
.\.venv\Scripts\python.exe tools/check.py
```

엔진·서버 테스트, 계약 검사, HTTP 동작, UI와 데스크톱 빌드·테스트, 실제 규칙 엔진 연동, 시연 창과 펫의 Electron 검사를 순서대로 실행한다. 마지막 펫 검사는 합성 입력과 임시 DB를 쓴다. 정상일 때 마지막 검사는 `[ghost-smoke] OK`와 종료 코드 0을 출력한다. 펫만 다시 검사하려면 `.\.venv\Scripts\python.exe tools/dev.py --smoke-pet`을 실행한다.

### 2. Ollama가 설치된 PC에서만 실모델 한 번 확인

아래 명령은 별도 조언 경로를 검사한다. 질문 다듬기 버튼으로 통합 검토를 사용하려면 [통합 검토 설정 및 비교](ONEWAY.md)를 따른다.

Ollama를 실행하고 목록의 NAME 열에서 이미 설치된 로컬 텍스트 모델을 고른다. 같은 PowerShell 창에서 아래를 실행한다. 별도 API 키는 필요 없다.

```powershell
ollama list
$env:GHOST_LLM_MODEL = Read-Host 'Ollama NAME'
$env:GHOST_LLM_BASE_URL = 'http://127.0.0.1:11434/v1'
.\.venv\Scripts\python.exe -B -m tools.verify_ollama --live
```

검사기는 임시 인증 토큰과 DB로 서버를 시작하고 합성 초안 한 건을 `POST /v1/advise`로 검토한 다음 종료한다. `{"state": "ollama"}`와 종료 코드 0이 모두 있어야 모델 응답을 검증한 것이다. `fallback`은 규칙 엔진으로 처리된 경우다. 이때 서버 실행 여부, 설치된 모델명, 출력 형식과 43초 응답 제한을 확인한다. `startup_failed`면 Python 의존성과 가상 환경부터 확인한다.

### 3. 실제 오버레이 확인

같은 PowerShell 창에서 `.\.venv\Scripts\python.exe tools/dev.py`를 실행한다. 이 명령만 실행하면 Ollama 설정이 없는 PC에서도 로컬 규칙 엔진으로 작동한다. 이전 시연용 입력창은 `--workspace` 옵션으로만 연다.

1. Chrome에서 chatgpt.com과 claude.ai의 새 대화를 차례로 연다. Windows 데스크톱 앱도 설치돼 있으면 각각 확인한다. 전송하지 말고 입력창에 **이 PPT 좀 줄여줘.** 를 쓴다.
2. 유령을 끌어 옮기고 클릭한다. 위치 이름과 수정 전 원문이 일치하는지 본다. **검토하기** 또는 **질문 다듬기**에서 **장당 글자 수**를 선택한다. 모델 추천을 보고 돌아오면 같은 제안이 보여야 한다.
3. **Allow** 전에는 입력창이 그대로여야 한다. 직접 쓰기가 허용된 창에서는 적용 후 되돌리기를 눌러 원문 복원을 확인한다. 쓰기 권한이 없으면 복사만 제공한다. 어떤 경우에도 자동 전송하지 않는다.
4. 별도 조언을 설정하고 통합 검토를 끈 경우에만 **프롬프트 조언**을 열고 모델과 초안을 확인한다. 탭을 바꾸거나 텍스트를 수정하면 이전 확인이 취소돼야 한다. 실제 호출을 원할 때만 합성 초안으로 **이번 한 번만 허용**을 누른다. 성공하면 **Ollama 조언 결과**가 보인다. 이 버튼은 입력창 적용과 별개다.
5. **대화 이사**에서 별도 창이 열리는지 확인한다. 원래 입력창은 자동으로 전달하지 않는다. 간단히는 네 칸을 편집하고 자세히는 전체 답을 그대로 옮긴다. Claude 앱의 `/context` 결과는 직접 붙여 넣는다. ChatGPT 일반 대화는 횟수만 참고한다. 트레이 또는 Ctrl+Alt+G로 일시정지하면 읽기가 중단된다. 성장 기록에서 졸업식도 미리 볼 수 있다.

허용 대상과 복사 전용 조건은 [데스크톱 가이드](../desktop/README.md)에 있다. 실제 앱의 버전, 언어, 입력창 접근성 속성에 따라 인식이 달라질 수 있다.

### 선택 사항 · Google AI Studio

Ollama와 별도로 새 PowerShell에서 `GHOST_ENABLE_REMOTE=1`, `GHOST_LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai`, `GHOST_LLM_MODEL`에 사용 가능한 모델명, `GHOST_LLM_API_KEY`에 로컬 비밀 관리 도구로 주입한 키를 설정하고 앱을 다시 시작한다. 키는 저장소와 로그에 남기지 않는다. 외부 검토는 비용이 발생할 수 있다. 일반 검토와 모델 추천은 로컬에서 동작하며 외부 조언은 확인한 한 건만 요청한다. 실패하면 로컬 결과와 사유를 표시한다.

## GHOST 펫

| 실행 경로 | 사용법 | 데이터 |
| --- | --- | --- |
| Windows 휴대용 빌드 | ZIP 전체를 풀고 `GHOST/GHOST.cmd`를 실행한다. 소스 실행은 루트의 `GHOST.pyw`로 가능하다. | `%LOCALAPPDATA%\GHOST\native-pet.json`에 위치와 설정, 최근 과제의 직접 개선 여부, 역량별 통계, 졸업 축하 표시 여부를 보관한다. |
| Electron | `python tools/dev.py` 또는 새로 빌드한 앱을 실행한다. 이전 시연 창은 `--workspace`로 연다. | 기존 로컬 서비스가 통계를 관리한다. 셸의 사용자 데이터 폴더에 위치, 브라우저 로컬 저장소에 움직임 설정과 졸업 축하 표시 여부를 저장한다. |

두 실행 방식은 같은 로컬 분석 엔진과 숙련도 산식을 사용하며 프로필은 서로 독립적이다. 휴대용 펫은 말풍선 내부의 초안을 처리한다. 통합 Electron 펫은 Windows UI Automation으로 허용된 입력창의 글을 읽는다. 화면 녹화와 자동 전송은 하지 않는다. [선택적 외부 코칭과 검증](COACH_VALIDATION.md)은 건별 동의 방식으로 동작한다.

### 성장과 졸업

코칭을 받은 뒤 같은 과제에서 글을 바꾸고 통과해야 직접 개선으로 집계한다. Windows 휴대용 빌드에서는 직접 수정 후 **검토하기**를 누른다. 제안을 적용하거나 복사한 과제는 도움을 받은 것으로 센다. 한 과제에서 반복해서 검토해도 한 번만 반영한다. 다음 과제는 **새 초안**으로 시작한다.

서버의 `server/ghost_api/level.py`는 최근에 결과가 나온 서로 다른 과제 최대 20개를 본다. 결과가 5개 미만일 때는 1단계다. 두 조건을 동시에 만족하는 가장 높은 단계가 현재 레벨이다.

| 단계 | 직접 개선 수 | 직접 개선 비율 | 변화 |
| --- | ---: | ---: | --- |
| 1 | 기본 | 기본 | 질문과 제안을 자세히 보여 준다. |
| 2 | 3 | 30% | 설명을 줄인다. |
| 3 | 6 | 50% | 통과 알림을 줄인다. |
| 4 | 10 | 65% | 자동 안내는 중요한 확인 질문과 안전 안내 위주로 제한한다. |
| 5 | 15 | 80% | 학사모와 졸업장이 등장한다. 사용자가 요청할 때만 검토한다. |

예를 들어 15건 모두 직접 개선했다면 졸업한다. 결과가 20건이면 16건 이상이 필요하다. 레벨은 이후에도 최근 기록을 반영한다. 졸업 축하는 기록 초기화 전까지 한 번만 자동으로 보여 준다. 졸업 전에도 성장 기록에서 **졸업식 미리보기**로 애니메이션을 확인할 수 있다. 글자 수가 줄어든 제안을 적용하거나 복사하면 반짝인다. 토큰 절약량은 측정하지 않는다.

### 펫 검증 및 배포

```powershell
py -3.14 -m unittest -v tools.test_native_pet
py -3.14 tools/package_pet.py
node --test ui/tests/pet-check.mjs
npm --prefix desktop test
```

휴대용 빌드에는 python.org의 Windows x64 CPython 3.14와 Tk 8.6이 필요하다. 빌드 도구는 지정한 런타임 파일, 엔진, 합성 실험 도구, 카탈로그, GIF와 정적 이미지만 골라 임시 디렉터리에서 테스트한 후 `release/GHOST-Pet-Coach-v2.zip`을 만든다. 일반 사용자 PC에서는 빌드가 필요 없다.

이전 휴대용 빌드에서 Windows 펫 테스트 14개, 엔진 테스트 95개, 화면 배치와 개입 정책 테스트 5개, 데스크톱 세션 테스트 9개를 확인했다. 현재 통합본은 위의 절차로 별도 검증한다.

## 이전 통합본의 검증 기록

Windows 11 x64에서 `integration/ghost`의 네 역할 병합본 `1f127b2`를 기준으로 검증했다. 사용한 버전은 Python 3.12.16, Node 22.24.0, Electron 41.10.7, .NET SDK 10.0.401이다. 엔진은 이 브랜치에 병합된 `2c12994`다.

### 기존 시연 창 실행

[루트 설치 안내](../README.md)를 따라 가상환경과 npm 의존성을 준비한다. 아래 명령은 저장소 루트에서 가상환경을 활성화한 상태로 실행한다.

```powershell
.\.venv\Scripts\Activate.ps1
python tools/dev.py --workspace
```

Vite가 127.0.0.1:5173을 열고 준비 신호를 보내면 Electron이 실행된다. 포트가 사용 중이면 기존 프로세스를 유지하고 시작을 중단한다. Electron은 `tools/service.py`를 자식 프로세스로 시작한다. 서비스가 127.0.0.1:47831을 먼저 시도하고 점유 중이면 OS가 배정한 빈 포트를 사용한다. main이 인증된 health 응답과 버전 1.0.0을 확인한 뒤 ‘로컬 엔진 연결됨’이 표시된다. 창을 닫으면 표준 입력 종료로 서비스와 Vite가 종료된다. 서비스가 예기치 않게 끝나면 2초 후 새 토큰으로 다시 시작한다.

React는 preload의 `window.ghost`를 통해서만 상태와 명령을 주고받는다. Electron main이 API를 호출하고 FastAPI가 같은 Python 프로세스의 엔진을 사용한다. UI와 데스크톱은 모두 `contracts/ghost.ts`를 참조한다. 명령과 분석·통계 응답을 `contracts/schema.json`으로 검사한다. 통합 창에서는 브라우저 MockBridge와 원격 분석이 꺼져 있다.

실행 창의 전용 텍스트 영역이 시연 대상이다. 이 영역만 적용 가능한 합성 입력 대상으로 취급한다. 화면을 읽거나 메시지를 전송하는 기능은 없다. 직접 입력과 도움말은 별도 초안이며 개선문은 복사만 가능하다. 일반 실행 시 통계는 로컬 GHOST DB에 쌓인다. 자동 검사는 임시 DB를 쓴다.

### 기존 시연 창 90초 시연

| 시간 | 동작과 확인할 결과 |
| --- | --- |
| 0–15초 | ‘로컬 엔진 연결됨’을 확인하고 시연용 입력창에 “이 PPT 좀 줄여줘.”를 입력한다. 조합 종료 후 약 0.7초 기다린다. |
| 15–30초 | 슬라이드 수, 장당 글자 수, 발표 시간 중 **장당 글자 수**를 선택한다. |
| 30–45초 | 수정 전후와 팁을 펼친다. 본문을 줄이면서 장수·순서·수치·출처를 유지한다는 점과 입력창에 아직 원문이 남아 있음을 보여 준다. |
| 45–60초 | **Allow · 입력창에 적용**을 누른다. 같은 칸에서 바뀐 문장을 확인한 뒤 **되돌리기**로 복원한다. |
| 60–75초 | “대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.”로 바꿔 통과 상태를 확인한다. |
| 75–90초 | 유령을 누르고 도움말에서 MCP를 골라 질문한다. 대시보드에서 적용·복원 횟수와 ‘총절감량 · 측정 전’을 보여 준다. |

### 기존 통합 검증 재현

Windows 11에서 아래 검사 모두 통과했다. 단위·서비스 테스트는 엔진 25개, 서버 52개, UI 6개, 데스크톱 5개로 총 88개다. 별도로 5173번 포트에 테스트 소켓을 열었을 때 Vite가 시작을 중단하고 기존 소켓이 유지됨을 확인했다. 서버 본문 크기 테스트의 청크 인코딩을 수정해 실제 256 KiB 초과 본문의 거부를 검증했다.

시연 창을 닫고 `python tools/check.py`를 실행한다. 자동 검사 중에는 테스트 창에 포커스를 유지한다. 창 전환 시 승인과 복원 권한이 만료된다.

| 명령 | 확인 범위 |
| --- | --- |
| `python -m pip check` | 엔진과 서버의 의존성 일치 |
| `python -m unittest discover -s engine/tests` | 25개. 한국어 로컬 분석, 원문 보존, 원격 전송 대역과 실패 처리 |
| `python -m unittest discover -s server/tests` | 52개. TypeScript와 모델 비교, 정상·오류·지연 픽스처, 인증, 중복 집계, 통계 및 DB 분리 |
| `python -m server.ghost_api.export_contracts --check` | 생성 스키마와 저장소 파일 일치 |
| `python -m server.smoke` 및 `python -m server.smoke --real` | 테스트 대역 및 실제 엔진의 HTTP 응답, 외부 연결 시도 0건, 로그에 합성 원문과 토큰 미포함 |
| `npm --prefix ui run typecheck`, `npm --prefix ui test`, `npm --prefix ui run build` | 타입 검사, 브리지 테스트 6개, 프로덕션 빌드 |
| `npm --prefix desktop run typecheck`, `npm --prefix desktop test`, `npm --prefix desktop run build` | 타입 검사, 테스트 5개, Electron 빌드. 오래된 응답, 중복 승인, 창 비활성화 처리, 복사 전용, 캡처 거부, 레벨 상승 시 fade, 포트 충돌, 서비스 재시작 및 종료 |
| `dotnet build desktop/uia-helper -c Debug` | Windows UIA 시험 도우미 컴파일 |
| `python tools/dev.py --smoke` | 실제 Electron과 로컬 엔진. 합성 조합 이벤트, PPT 선택·미리보기, 이중 클릭 후 한 번 적용, 복원, Chromium 기본 실행 취소 뒤 추가 복원 거부, pass와 MCP tip |

### 이전 Windows 설치 파일

당시 1.0.0 시연 빌드의 통합 커밋은 `606fdd5`, 엔진 커밋은 `0defc81`이다. 패키징 스크립트는 209개 스킬 카탈로그와 로컬 편집 데이터를 서비스에 포함한다. 엑셀 코칭을 확인하려면 시연 입력창에 “동아리 회비 관리할 엑셀 장부 만들어 줘”를 입력한다.

당시 설치 파일에서 추출한 앱으로 로컬 서버 연결, PPT 개선문 적용·복원, MCP 팁, 오프라인 엑셀 코칭을 확인했다. 설치 파일의 스킬 데이터 7개는 엔진 소스와 일치했고, 엔진 테스트 95개가 통과했다.

```powershell
python -m pip install pyinstaller==6.22.3
python tools/package_windows.py
```

`release/installer/GHOST Setup 1.0.0.exe`는 서명되지 않은 x64 NSIS 설치 파일이다. `release/installer/win-unpacked/GHOST.exe`로 패키지를 직접 실행할 수 있다. UI, 스키마, Python 런타임을 포함한 서비스와 독립 UIA 도우미가 resources에 들어간다. Windows 11에서 이 실행 파일을 임시 프로필로 새로 열어 로컬 엔진 연결, PPT 선택과 적용, 두 가지 복원 경로, pass와 MCP tip까지 통과했다. 아래 명령으로 재현한다.

```powershell
python -c "import subprocess; raise SystemExit(subprocess.call(['release/installer/win-unpacked/GHOST.exe', '--ghost-test']))"
```

### 이전 통합본에서 남았던 범위

- 2번 병합본은 Windows UIA 시험 도우미까지 구현했다. 해당 시점에는 Electron main과 preload, 앱 안의 입력창을 추가했다. 실제 Chrome이나 타 앱의 포커스 추적·입력창 교체, 트레이와 투명 오버레이, 로그인 시 시작은 연결되지 않았다.
- OCR 입력은 복사 전용 정책과 캡처 거부·중지 상태를 테스트했다. 실제 화면 스트림과 OCR, OS 권한 창, 실제 비밀번호 입력란, 물리 키보드의 한글 IME와 다른 앱으로 전환하는 동작은 별도 검증 대상이다.
- 실제 클라우드 모델과 macOS, 새 PC의 설치·제거 마법사는 검증하지 않았다.

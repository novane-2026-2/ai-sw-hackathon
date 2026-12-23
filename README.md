# GHOST · 2026-2 AI SW 해커톤

[담당 경로와 검증 명령](AGENTS.md) · [통합 규격과 프롬프트](docs/GHOST%20_%204인%20개발용%20Codex%20프롬프트와%20통합%20규격%20v1.0.md)

## GHOST 1.1.0 · Windows x64

AI에게 질문하는 데 익숙하지 않은 사람을 위해 전송 전에 모호한 부분을 짚어 주는 유령이다. 예를 들어 “PPT 좀 줄여줘”라고 쓰면 장수, 장당 글자 수, 발표 시간 중 무엇을 줄일지 묻는다. 적용할 문구를 사용자가 확인하고 전송은 직접 한다.

[설치와 알려진 문제](docs/RELEASE_1.1.0.md) · [왜 필요한가](docs/WHY_GHOST.md) · [입력부터 Allow까지와 발표 문답](docs/HOW_IT_WORKS.md) · [개발용 점검 기록](engine/REVIEW_100.md)

### 팀 통합본 실행

기본 앱은 Windows의 ChatGPT·Claude 입력창을 읽는 Electron 펫이다. [설치와 실제 입력창 확인](docs/INTEGRATION.md) 후 [로컬 Ollama 통합 검토와 성능 비교](docs/ONEWAY.md)를 선택할 수 있다. 기본 규칙 검토와 모델 추천에는 키가 필요 없다. 로컬 통합 검토는 명시적으로 켰을 때만 실행하며 외부 조언은 매번 별도 확인이 필요하다.

### Windows x64 설치

설치 파일은 **서명되지 않았다**. 팀 배포처를 확인한 뒤 `GHOST Setup 1.1.0.exe`를 설치하고 **GHOST 실행 및 로컬 AI 설정**을 선택한다. 첫 실행 시 Ollama와 `qwen3.5:9b` 설치 상태를 확인한다. 이미 있는 모델은 다시 받지 않는다. 처음이라면 **Ollama 설치하기 → 모델 다운로드 → 로컬 AI 사용하기** 순서로 진행한다. 모델은 약 6.6 GB이며 설치 파일과 별도로 받는다.

**기본 코칭으로 시작**을 선택하면 모델 없이도 쓸 수 있다. 작업 표시줄 알림 영역의 GHOST 아이콘을 우클릭해 **로컬 AI 설정**을 다시 열 수 있다. **종료**하면 GHOST 분석 서버도 함께 종료된다. [첫 실행과 문제 해결](docs/LOCAL_SETUP.md)

개발 PC에서 설치 파일을 다시 만들려면 아래 Electron 개발 의존성을 준비한 뒤 루트 가상환경에 `PyInstaller==6.22.3`을 설치하고 `.\.venv\Scripts\python.exe tools/package_windows.py`를 실행한다.

### 개발 PC에서 바로가기로 실행

`release/GHOST.lnk`를 더블클릭하면 GHOST가 열린다. 종료하려면 작업 표시줄 알림 영역의 GHOST 아이콘을 우클릭하고 **종료**를 선택한다. 아이콘이 숨겨져 있으면 알림 영역의 **^** 버튼을 누른다.

처음 체크아웃했거나 소스를 변경했다면 아래 Electron 개발 의존성을 준비한 뒤 저장소 루트에서 `powershell -NoProfile -ExecutionPolicy Bypass -File desktop/scripts/create-shortcut.ps1`을 실행한다. 이 스크립트는 UI와 데스크톱 코드를 빌드하고 바로가기를 만든다. 바로가기를 바탕 화면으로 복사해도 같은 체크아웃의 앱이 열리며, 체크아웃을 옮기면 바로가기를 다시 만든다.

## 이전 Tk 휴대용 펫 별도 실행

이전 Tk 배포본 `GHOST-Pet-Coach-v2.zip`을 **모두 압축 풀기**한 뒤 `GHOST/GHOST.cmd`를 더블클릭한다. Windows x64용 Python과 Tk가 포함돼 있다. 저장소에서 직접 실행할 때는 Tk가 포함된 Python 3.12 이상으로 `GHOST.pyw`를 연다. 기본 로컬 코칭은 별도 서버나 API 키 없이 동작한다.

![펫의 인사, 드래그, 코칭과 졸업식 연출을 보여 주는 예시](docs/ghost-pet.gif)

- 펫을 드래그하면 위치가 저장된다. 클릭하면 머리 위에서 초안을 편집할 수 있고 Esc로 접는다.
- “이 PPT 좀 줄여줘.”를 적고 **장당 글자 수**를 선택한다. 제안문을 복사하거나 **초안에 적용**한 뒤 되돌릴 수 있다.
- 직접 고쳤다면 **검토하기**를 누른다. 다음 과제는 **새 초안**에서 시작한다.
- 우클릭 → **나의 성장** → **졸업식 미리보기**로 기록을 바꾸지 않고 졸업 장면을 볼 수 있다. 우클릭 메뉴에 일시 정지, 움직임 줄이기, 종료도 있다.

- “해커톤 심사위원용 PPT 만들어줘”라고 쓰면 예상 후속 요청과 발표 시간 선택지가 나온다. **5분**을 고른 다음 실제로 어떤 조건이 추가되는지 미리 볼 수 있다.
- `GHOST-test.cmd`는 합성 초안 50개를 인터넷 없이 검사한다. 실제 토큰을 측정하지 않은 항목은 `null`로 표시한다.

펫은 말풍선 안의 초안만 읽는다. 외부 코칭을 별도로 설정한 경우에도 선택한 요청마다 확인을 받는다. 다른 앱의 입력창을 읽거나 자동 전송하지 않는다. GIF는 연출 예시이며 실제 UI는 실행 방식에 따라 조금 다르다. [코칭과 비교 실험](docs/COACH_VALIDATION.md) 및 [졸업 기준](docs/INTEGRATION.md)을 참고한다.

## Electron 통합 앱 실행

저장소 루트에서 Python 3.12, Node 22.14 이상 22.x, npm과 .NET 10 SDK를 사용한다. Windows PowerShell 기준으로 처음 한 번 아래 명령을 실행한다.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r engine/requirements.txt -r server/requirements-dev.txt
npm --prefix ui ci
npm --prefix desktop ci
```

```powershell
.\.venv\Scripts\python.exe tools/dev.py
.\.venv\Scripts\python.exe tools/check.py
```

첫 명령은 투명한 펫을 띄운다. 기존 시연 창은 `python tools/dev.py --workspace`로 열 수 있다. 앱을 종료한 뒤 두 번째 명령으로 전체 검사를 실행한다. [통합 검증과 90초 시연](docs/INTEGRATION.md)에서 지원 범위와 패키징 방법을 확인할 수 있다.

## 초기 역할 브랜치 구성 기록

1.1.0의 통합 기준은 `integration/ghost-unified`다. 아래 절차는 초기 네 역할 개발용이며 설치할 때는 필요 없다.

같은 PC에서는 준비된 .worktrees/engine, .worktrees/desktop, .worktrees/api, .worktrees/ui 중 자기 폴더 자체를 Codex 프로젝트로 연다. 이 폴더들은 로컬 전용이다.

다른 PC에서는 팀이 공통 기준 브랜치와 역할 브랜치를 원격에 공유한 뒤 각자 별도 clone에서 아래 명령을 실행한다. 1번 예시에서 engine을 desktop, api 또는 ui로 바꾼다.

```sh
git fetch origin
git switch --track origin/feat/engine
git config --get core.hooksPath
```

기존 훅 설정과 .git/hooks/pre-commit이 없는 새 복제본에서는 다음 명령으로 경로 검사를 활성화한다. 기존 훅이 있으면 덮어쓰지 말고 기존 pre-commit에서 .githooks/pre-commit을 호출한다.

```sh
git config --local core.hooksPath .githooks
git status -sb
```

Codex에 “AGENTS.md와 docs의 통합 규격에서 현재 브랜치에 해당하는 번호의 프롬프트 전체를 읽고 실행해 줘”라고 요청한다. 훅은 네 역할 브랜치의 일반 커밋에서 범위 밖 변경을 차단한다. 파일 편집과 원격 병합은 별도로 검토한다.

## 초기 통합 순서

1. 네 역할 PR의 대상을 같은 기준에서 출발한 integration/ghost로 맞춘다. 담당 경로와 테스트 결과를 확인한다.
2. 3번과 1번을 합쳐 실제 엔진 호출을 확인하고, 4번과 2번을 합쳐 브리지 연결을 확인한다.
3. 통합 담당 한 명이 5번을 실행한다. PPT 요청에서 장당 글자 수 선택, 미리보기, Allow, 되돌리기, 오래된 제안 차단과 자동 전송 0건을 확인한 뒤 main으로 PR을 연다.

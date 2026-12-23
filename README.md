# GHOST · 2026-2 AI SW 해커톤

[담당 경로와 검증 명령](AGENTS.md) · [통합 규격과 프롬프트](docs/GHOST%20_%204인%20개발용%20Codex%20프롬프트와%20통합%20규격%20v1.0.md)

## 통합 앱 실행

`integration/ghost` 루트에서 Python 3.12, Node 22.14 이상 22.x, npm과 .NET 10 SDK를 사용한다. Windows PowerShell 기준으로 처음 한 번 아래 명령을 실행한다.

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

첫 명령으로 시연 창을 연다. 앱을 종료한 뒤 두 번째 명령으로 전체 검사를 실행한다. 앱 안의 시연용 입력창에서 로컬 엔진으로 코칭을 받아 적용하고 되돌릴 수 있다. [통합 검증과 90초 시연](docs/INTEGRATION.md)에서 지원 범위와 패키징 방법을 확인할 수 있다.

## 각자 시작하기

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

## 통합 순서

1. 네 역할 PR의 대상을 같은 기준에서 출발한 integration/ghost로 맞춘다. 담당 경로와 테스트 결과를 확인한다.
2. 3번과 1번을 합쳐 실제 엔진 호출을 확인하고, 4번과 2번을 합쳐 브리지 연결을 확인한다.
3. 통합 담당 한 명이 5번을 실행한다. PPT 요청에서 장당 글자 수 선택, 미리보기, Allow, 되돌리기, 오래된 제안 차단과 자동 전송 0건을 확인한 뒤 main으로 PR을 연다.

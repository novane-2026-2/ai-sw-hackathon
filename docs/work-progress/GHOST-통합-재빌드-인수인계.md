# GHOST 1.1.0 통합 및 Windows 재빌드 인수인계

통합 커밋 `498c6c3`은 GitHub `main`에 포함됐다. 새 체크아웃에서는 [Windows 빌드 및 패키지 검증 절차](../BUILD_WINDOWS.md)를 따른다. 아래는 당시 로컬 빌드의 인수인계 기록이다.

## 중단 지점

Windows x64 설치 파일 생성이 종료 코드 0으로 완료됐다. 사용자의 중단 요청으로 이번에 생성한 패키지의 실행 검사와 실제 설치 검증은 진행하지 않았다. 다음 작업은 아래 패키지 실행 검사부터 시작한다.

- 작업 트리 `D:\GitHub\ai-sw-hackathon\.worktrees\desktop`
- 브랜치 `integration/ghost-unified`, 병합 커밋 `498c6c3`
- 설치 파일 `release/installer/GHOST Setup 1.1.0.exe`
- 빌드 설정상 코드 서명을 생략했고 기본 Electron 아이콘을 사용했다. 같은 폴더에 이전 1.0.0 설치 파일도 있다.
- 인수인계 당시 작업 트리는 깨끗했고 당시 원격 통합 브랜치보다 31커밋 앞서 있었다.

## 통합 내용과 검증 기록

`feat/ghost-oneway`의 `7f689f4`가 이미 포함된 통합 브랜치에 `feat/ghost-v2`의 `166ece4`를 병합했다. 두 커밋이 모두 병합 이력에 포함된 것을 확인했다.

- 엔진에서 교정 범위 제한, 첨부 인식, 노트북 관련 질문 처리를 통합했다. 문장 끝에 추가하는 마침표와 공백을 검증기가 허용하도록 수정하고, 선택 조건을 다시 붙일 때 마침표가 중복되는 문제를 고쳤다.
- 펫 UI에서 튜토리얼과 단일 검토 흐름, 복사 복구, 변경 부분 강조, 말풍선 크기 및 글씨 설정, 인수인계 안내를 통합했다.
- 재빌드 전 `tools/check.py` 전체 통과. 엔진 161건, 서버 91건, 데스크톱 197건, 실제 서버 연동 10건, UI 검사와 Electron 실행 검사 포함. Chrome 합성 입력 기반 펫 및 설정 화면 통합 검사도 통과했다.
- 이번 빌드는 `.\.venv\Scripts\python.exe tools/package_windows.py`로 실행했다. PyInstaller 6.22.3, Python 3.12.14, Electron 41.10.7을 사용했다.

## 재개 순서

PowerShell에서 작업 위치와 버전을 확인한 뒤 패키지에 포함된 앱을 합성 입력 및 실제 로컬 서버로 실행한다.

```powershell
Set-Location -LiteralPath 'D:\GitHub\ai-sw-hackathon\.worktrees\desktop'
git status -sb
git log -1 --oneline
Get-Item -LiteralPath '.\release\installer\GHOST Setup 1.1.0.exe' | Select-Object FullName, Length, LastWriteTime
& '.\release\installer\win-unpacked\GHOST.exe' --real --smoke | Out-Host
$LASTEXITCODE
```

성공 기준은 로그에 정확히 `[ghost-smoke] OK`가 나오고 종료 코드가 0인 것이다. 연결 실패 문구가 붙은 OK는 실제 서버 연동 성공으로 집계하지 않는다. 실패하면 패키지의 서버 시작 로그와 `win-unpacked\resources` 아래 서비스 및 UI 파일을 확인한다.

설치 과정 검증이 필요하면 별도 Windows 테스트 환경에서 1.1.0 설치 파일로 설치 및 첫 실행을 확인한다. 모델 설치와 실제 추론은 별도 검증 대상이다. 원격 반영 시에는 최신 원격 이력과 작업 트리 상태를 다시 확인한다.

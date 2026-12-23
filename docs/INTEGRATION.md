# GHOST v1.0.0 통합 실행과 시연

Windows 11 x64에서 `integration/ghost`의 네 역할 병합본 `1f127b2`를 기준으로 검증했다. 사용한 버전은 Python 3.12.16, Node 22.24.0, Electron 41.10.7, .NET SDK 10.0.401이다. 엔진은 이 브랜치에 병합된 `2c12994`다.

## 실행

[루트 설치 안내](../README.md)를 따라 가상환경과 npm 의존성을 준비한다. 아래 명령은 저장소 루트에서 가상환경을 활성화한 상태로 실행한다.

```powershell
.\.venv\Scripts\Activate.ps1
python tools/dev.py
```

Vite가 127.0.0.1:5173을 열고 준비 신호를 보내면 Electron이 실행된다. 포트가 사용 중이면 기존 프로세스를 유지하고 시작을 중단한다. Electron은 `tools/service.py`를 자식 프로세스로 시작한다. 서비스가 127.0.0.1:47831을 먼저 시도하고 점유 중이면 OS가 배정한 빈 포트를 사용한다. main이 인증된 health 응답과 버전 1.0.0을 확인한 뒤 ‘로컬 엔진 연결됨’이 표시된다. 창을 닫으면 표준 입력 종료로 서비스와 Vite가 종료된다. 서비스가 예기치 않게 끝나면 2초 후 새 토큰으로 다시 시작한다.

React는 preload의 `window.ghost`를 통해서만 상태와 명령을 주고받는다. Electron main이 API를 호출하고 FastAPI가 같은 Python 프로세스의 엔진을 사용한다. UI와 데스크톱은 모두 `contracts/ghost.ts`를 참조한다. 명령과 분석·통계 응답을 `contracts/schema.json`으로 검사한다. 통합 창에서는 브라우저 MockBridge와 원격 분석이 꺼져 있다.

실행 창의 전용 텍스트 영역이 시연 대상이다. 이 영역만 적용 가능한 합성 입력 대상으로 취급한다. 화면을 읽거나 메시지를 전송하는 기능은 없다. 직접 입력과 도움말은 별도 초안이며 개선문은 복사만 가능하다. 일반 실행 시 통계는 로컬 GHOST DB에 쌓인다. 자동 검사는 임시 DB를 쓴다.

## 90초 시연

| 시간 | 동작과 확인할 결과 |
| --- | --- |
| 0–15초 | ‘로컬 엔진 연결됨’을 확인하고 시연용 입력창에 “이 PPT 좀 줄여줘.”를 입력한다. 조합 종료 후 약 0.7초 기다린다. |
| 15–30초 | 슬라이드 수, 장당 글자 수, 발표 시간 중 **장당 글자 수**를 선택한다. |
| 30–45초 | 수정 전후와 팁을 펼친다. 본문을 줄이면서 장수·순서·수치·출처를 유지한다는 점과 입력창에 아직 원문이 남아 있음을 보여 준다. |
| 45–60초 | **Allow · 입력창에 적용**을 누른다. 같은 칸에서 바뀐 문장을 확인한 뒤 **되돌리기**로 복원한다. |
| 60–75초 | “대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.”로 바꿔 통과 상태를 확인한다. |
| 75–90초 | 유령을 누르고 도움말에서 MCP를 골라 질문한다. 대시보드에서 적용·복원 횟수와 ‘총절감량 · 측정 전’을 보여 준다. |

## 검증 재현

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

## Windows 설치 파일

최신 시연 빌드의 통합 커밋은 `606fdd5`, 엔진 커밋은 `0defc81`이다. 패키징 스크립트는 209개 스킬 카탈로그와 로컬 편집 데이터를 서비스에 포함한다. 엑셀 코칭을 확인하려면 시연 입력창에 “동아리 회비 관리할 엑셀 장부 만들어 줘”를 입력한다.

새 설치 파일에서 추출한 앱으로 로컬 서버 연결, PPT 개선문 적용·복원, MCP 팁, 오프라인 엑셀 코칭을 확인했다. 설치 파일의 스킬 데이터 7개는 엔진 소스와 일치했고, 엔진 테스트 95개가 통과했다.

```powershell
python -m pip install pyinstaller==6.22.3
python tools/package_windows.py
```

`release/installer/GHOST Setup 1.0.0.exe`는 서명되지 않은 x64 NSIS 설치 파일이다. `release/installer/win-unpacked/GHOST.exe`로 패키지를 직접 실행할 수 있다. UI, 스키마, Python 런타임을 포함한 서비스와 독립 UIA 도우미가 resources에 들어간다. Windows 11에서 이 실행 파일을 임시 프로필로 새로 열어 로컬 엔진 연결, PPT 선택과 적용, 두 가지 복원 경로, pass와 MCP tip까지 통과했다. 아래 명령으로 재현한다.

```powershell
python -c "import subprocess; raise SystemExit(subprocess.call(['release/installer/win-unpacked/GHOST.exe', '--ghost-test']))"
```

## 남은 범위

- 2번 병합본은 Windows UIA 시험 도우미까지 구현했다. 이번 통합에서는 Electron main과 preload, 앱 안의 입력창을 추가했다. 실제 Chrome이나 타 앱의 포커스 추적·입력창 교체, 트레이와 투명 오버레이, 로그인 시 시작은 연결되지 않았다.
- OCR 입력은 복사 전용 정책과 캡처 거부·중지 상태를 테스트했다. 실제 화면 스트림과 OCR, OS 권한 창, 실제 비밀번호 입력란, 물리 키보드의 한글 IME와 다른 앱으로 전환하는 동작은 별도 검증 대상이다.
- 실제 클라우드 모델과 macOS, 새 PC의 설치·제거 마법사는 검증하지 않았다.

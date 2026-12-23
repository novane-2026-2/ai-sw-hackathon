# GHOST desktop (2번 담당)

GHOST 2번 "데스크톱 앱과 화면 인식" 담당 영역이다. 구성:

- `uia-helper/` — Windows UI Automation 입력창 도우미(C#). 시험 명령 + Electron 용 상시 모드(`serve`).
- `src/` — Electron main·preload(TypeScript strict), 공용 규격 `src/contract.ts`, 시험용 간단 화면.
- `test/` — 자동 테스트(Node 내장 `node:test`). 실제 Chrome·ChatGPT 를 건드리지 않는다.

## Electron 앱

요구: Windows 11, Node.js 22.14 이상 22.x, npm, .NET SDK(도우미 빌드용).

```
cd desktop
npm install
npm run typecheck     # main·preload·test / renderer 두 설정 모두 strict 검사
npm test              # 자동 테스트(가짜 입력창·가짜 도우미·실제 GhostUia.exe 비대상 검사)
npm run build         # dist/ 생성 + UIA 도우미 Release 빌드
npm run smoke         # 실제 Electron 창을 띄워 브리지·창 속성·흐름을 스스로 검사하고 종료(가짜 입력창 사용)
npm run smoke:api     # 같은 검사를 가짜 분석 서버(HTTP·토큰)로. 직접 띄운 서버가 종료됐는지도 확인
npm run smoke:offline # 실사용 경로(python -m server.ghost_api). 서버가 없으면 "연결 안 됨"인지 확인
npm run dev           # 실사용: 루트 .venv Python 으로 분석 서버를 띄워 연결 + 실제 UIA 도우미
npm run dev:fakeapi   # 실사용 경로를 desktop/test 의 가짜 서버로 + 실제 UIA 도우미
npm run dev:demo      # 가짜 분석기(서버 없이) + 실제 UIA 도우미(실제 ChatGPT 입력창)
npm run dev:demo:fake # 가짜 분석기 + 가짜 입력창(Chrome 없이 화면만)
```

### 구조

`시험 화면(renderer) → window.ghost → preload → main(Session) → UIA 도우미(serve)`.
분석은 지금 `MockAnalyzer`(dev:demo 전용, `connection='demo'`, `usage.engine='mock'`)다.

- **preload**: `contextIsolation`·`sandbox`·`nodeIntegration=false`. `window.ghost`에는
  `getState`·`subscribe`·`command`만 공개한다.
- **main**: 정해진 화면(`dist/ui/renderer/overlay.html`)에서 온 IPC 만 받고, 명령은 키까지 정확히 검증한다.
  `apply`는 `suggestionId`·`draftId`·`revision`만 받으며 적용할 글은 main 이 저장한 제안이다.
- **오버레이 창**: `focusable:false`(Windows `WS_EX_NOACTIVATE`) + `showInactive`. 창을 눌러도 활성화되지
  않으므로 Chrome 입력창 포커스가 유지되고, 도우미의 "같은 입력창 포커스" 확인을 **풀지 않고** 통과한다.
- **도우미 연결**: `GhostUia.exe serve`를 자식 프로세스로 띄우고 stdin/stdout JSON 으로 주고받는다.
  입력창 글은 명령줄 인자로 넘기지 않는다. 250ms 마다 포커스된 입력창을 읽는다(읽기만).
- 직접 쓸 수 있으면 `canApply=true`로 Allow 시 바로 적용, 아니면 `canApply=false`로 **복사만**.
  자동 전송·자동 붙여넣기는 없다.
- `--demo`가 아니면 분석기는 "연결 안 됨"이며 **몰래 데모로 바꾸지 않는다.**
- 앱 종료: 트레이 메뉴의 "종료"(또는 실행한 터미널에서 `Ctrl+C`).

### 유령 창

- **투명·항상 위·테두리 없음**, 작업 표시줄에 나오지 않는다. 처음 위치는 주 모니터 오른쪽 아래.
- **포커스를 뺏지 않음:** `focusable:false`(WS_EX_NOACTIVATE) + `showInactive`. 버튼·캐릭터를 눌러도
  창이 활성화되지 않아 Chrome 입력창 포커스가 유지된다.
- **클릭 통과:** 처음엔 창 전체가 클릭 통과. preload 가 포인터가 `data-ghost-interactive` 위에 있다고
  알리면 그때만 마우스를 받고, 투명 영역으로 나가면 다시 통과시킨다(내부 IPC, `window.ghost`에 없음).
- **드래그:** 머리줄(`data-ghost-drag`)을 끌면 main 이 커서를 따라 창을 옮긴다. OS 제목 표시줄 끌기는
  창을 활성화할 수 있어 쓰지 않는다(규격과 다름 → `HANDOFF.md`). 커서가 있는 모니터의 작업 영역 안으로
  맞추고, 놓을 때 다시 맞춘다(다중 모니터·음수 좌표·배율은 Electron DIP 좌표로 처리).
- **트레이:** 상태·분석 연결 표시, 일시정지, 유령 보이기/숨기기, 되돌리지 못한 원문 복사, 종료.
  트레이 아이콘을 누르면 유령을 보이거나 숨긴다.
- **일시정지:** 화면의 "일시정지" 버튼, 트레이, `Ctrl+Alt+G`. 일시정지하면 입력창을 읽지 않고
  초안·제안·되돌리기를 지운다(캐릭터 `sleep`).
- **자동 검사(`npm run smoke`):** 실제 창 속성을 도우미로 읽어 `noActivate`·`topmost`·처음 클릭 통과·
  카드 위에서 마우스 받기·투명 영역에서 다시 통과·전경 창이 되지 않음·일시정지·트레이를 확인한다.
  포인터는 합성 마우스 이벤트로 흉내 낸 것이라 **실제 마우스 클릭으로 Chrome 포커스가 유지되는지는
  사용자 확인 항목**이다.

### 초안과 승인 관리 (main 메모리, 명세서 2번 블록 4항)

| 값 | 누가 | 언제 바뀌나 |
|----|------|-------------|
| `draftId` | main | 다른 입력창으로 바뀌거나, 입력창이 비었다가(보낸 뒤 등) 다시 쓰기 시작할 때 |
| `revision` | main | 글이 바뀔 때마다(사용자 입력, 적용, 되돌리기) +1 |
| `requestId` | main | 분석 요청마다 새로(선택지 응답 포함) |
| `suggestionId` | 분석 응답 | main 이 `{제안 글, 대상, draftId, revision}`과 묶어 저장 |
| `undoId` | main | 적용에 성공하면 발급, 한 번 쓰면 사라짐 |

- 글이 바뀌면 진행 중 분석을 취소하고, 이전 응답·승인을 버린다. 늦게 온 응답은 requestId·revision 이 달라 버린다.
- 새 분석을 시작하면 같은 초안이어도 이전 승인은 만료된다.
- Allow 는 `suggestionId`로만 받는다. 연속 클릭, 적용 뒤 재적용, 결과를 알 수 없는 적용 뒤 재적용을 막는다.
- 다른 입력창·탭·창: 포커스 대상이 바뀌면 새 draftId, 두 번 연속(약 0.5초) 대상이 없으면 초안·제안·되돌리기를 지운다.
  쓰기 직전에는 도우미가 다시 "같은 입력창 포커스 + 원문 일치"를 확인한다.
- 되돌리기는 `undoId`로 한 번만. 포커스가 없어 못 했으면 다시 시도할 수 있고, 적용 뒤 사용자가 고쳤으면
  되돌리지 않는다. 이때도 원문은 메모리에 남아 복사할 수 있다(트레이 메뉴, 4단계).
- 자동 분석(`autoLocal`, 기본 켬)은 **글이 700ms 동안 그대로일 때만**, revision 마다 한 번, `mode='auto'`,
  `remoteAllowed=false`, `context=''`. 조합 중이라고 알려지면 보류하고 조합이 끝난 뒤 700ms 를 다시 센다.
  main 이 직접 쓴 글(적용·되돌리기)은 다시 자동 분석하지 않는다.
- 빈 입력창(안내 문구 포함, 공백·폭 없는 문자만 있는 글)은 초안이 아니다. 도우미 판정 + main 의 2차 판정.

**한계:** UI Automation 으로는 한글 조합 중인지 알 수 없어 실제 도우미는 `composing=null`을 보낸다.
그래서 실제 앱에서는 "700ms 동안 글이 바뀌지 않음"만으로 판단한다. 마지막 글자를 조합하던 중 손을
멈추면 조합 중인 글자가 포함된 채 분석될 수 있다(분석은 읽기만 하므로 입력창은 바뀌지 않는다).

## uia-helper — 입력창 도우미 (C#, Windows 전용)

**현재 포커스된 편집 요소 하나**만 대상으로 한다. 안전 규칙은 `uia-helper/Uia.cs` 한곳에 있다.

### 안전 규칙 (규격 §2 반영)

- 대상은 다음을 **모두** 만족할 때만 허용한다. 아니면 거부한다.
  - 프로세스 이름이 정확히 `chrome`일 것
  - 포커스 요소의 조상에 **주소를 가진 웹 문서(Document)** 가 있고, 그 주소가 **`https://chatgpt.com`**
    (scheme=https, host=chatgpt.com) 일 것 — **주소를 읽을 수 없으면 추측하지 않고 거부**한다.
    → 크롬 **주소창·검색창·브라우저 UI**(웹 문서 밖이라 주소 없음)를 걸러낸다.
  - 포커스 요소가 **페이지 전체 문서 자체가 아닐 것**
  - **암호란이 아닐 것**, 그리고 Text/Value 패턴을 가진 **편집 요소**일 것
- 쓰기는 `GuardedWrite` 한 경로로만 한다. 순서: ① 같은 입력창에 포커스가 있는지 ② 주소가 그대로인지
  ③ 쓰기 패턴 확보 ④ **원문을 마지막에** 확인 ⑤ **곧바로** `ValuePattern.SetValue`.
  하나라도 다르면 쓰지 않고 중단한다.
- 쓰기는 **`ValuePattern`(직접 쓰기)만** 쓴다. 미지원/읽기전용이면 **canApply=false, 복사만**.
  SendKeys·클립보드 붙여넣기·가짜 타이핑·Enter 전송 같은 **우회는 하지 않는다.**
- 쓴 뒤 읽은 값이 기대와 다르면 **자동으로 되돌리지 않는다**(사용자가 고친 글일 수 있다).
  시험 명령은 원문을 화면에만 다시 보여 주고 멈춘다.
- **읽기 실패와 빈 글을 구분한다.** 읽기 실패는 오류(`READ_FAILED` / 종료 코드 3)이고 빈 글이 아니다.
- **빈 입력창의 안내 문구**("무엇이든 요청하세요" 등)는 빈 글로 본다. 읽힌 글이 알려진 안내 문구,
  요소 이름(Name), 도움말(HelpText) 중 하나와 같으면 빈 글이다. 사용자가 정확히 같은 문장을
  직접 쳤어도 빈 글로 보지만, 빈 글은 분석·적용하지 않으므로 입력창에 쓰지 않는다.
- 오류 메시지와 `probe`에는 **대화 주소 전체를 넣지 않는다**(호스트만 표시).

### 알려진 한계 (정직하게)

- **확인과 쓰기 사이 간격은 0이 아니다.** UI Automation 에는 잠금이 없어서, ④ 원문 확인과
  ⑤ 쓰기 사이(수 ms)에 사용자가 친 글자는 덮어써질 수 있다. 순서를 바꿔 간격을 최소로 줄였고,
  쓴 뒤 다시 읽어 다르면 "불일치"로 알린다. 완전히 없앨 수는 없다.
- **Chrome 접근성 정보는 화면보다 늦게 바뀔 수 있다(추정).** 그러면 방금 친 글자가 빠진 원문으로
  확인을 통과할 수 있다. 위 간격 한계와 같은 종류다.
- **시크릿 창을 확실히 구분할 방법을 찾지 못했다.** 시크릿 창도 프로세스는 `chrome`, 주소도 같다.
  창 제목 문구는 언어·버전마다 달라 확실한 기준이 아니다. 그래서 거부하지 않는다(한계).
- **메시지 입력창과 다른 편집 칸**(이전 메시지 수정 칸, 설정의 맞춤 지시, Canvas 등)을 가르는 기준을
  아직 정하지 않았다. 지금은 chatgpt.com 안의 포커스된 편집 칸이면 대상이다. `probe`가
  AutomationId·ClassName 을 보여 주니 칸마다 실행해 비교해 주세요(사용자 확인 항목).
- 일반 텍스트로만 읽고 쓴다. 서식(코드블록 등)이 있는 글을 되돌리면 서식이 사라질 수 있다(추정, 미확인).
- 한글 조합 중인지 UI Automation 으로는 확실히 알 수 없다(`serve`의 `composing`은 항상 `null`).

### 빌드

```
dotnet build desktop/uia-helper -c Release
```

결과: `desktop/uia-helper/bin/Release/net10.0-windows/GhostUia.exe`
(요구: .NET SDK, net10.0-windows. `System.Windows.Automation`을 위해 `UseWPF=true`.)

### 시험 명령 (사람이 터미널에서 직접)

각 명령은 기본 5초 기다린 뒤 **그 순간 포커스된** 요소를 대상으로 잡는다(`--delay 0`이면 즉시).

| 명령 | 하는 일 |
|------|---------|
| `GhostUia probe [--delay <초>]` | 프로세스·호스트·유형·Name·**AutomationId**·ClassName·패턴·쓰기 가능·빈 입력창 판정 (내용 출력 안 함) |
| `GhostUia read [--delay <초>]` | 현재 입력창 내용(논리 글)과 빈 입력창 판정을 화면에 표시 |
| `GhostUia roundtrip [--delay <초>] [--to <새글>]` | 읽기→바꾸기→되돌리기 (기본값: 한글 여러 줄 샘플) |
| `GhostUia replace [--delay <초>] --expect <원문> --to <새글>` | 현재 내용이 `원문`과 같을 때만 바꾸기. **`--to` 필수** |
| `GhostUia undo [--delay <초>] --expect <현재글> --to <원문>` | 현재 내용이 `현재글`과 같을 때만 되돌리기 |

> **주의(바로잡음):** 이전 README 는 "어떤 파일에도 저장하지 않는다"고 했지만, `--expect`/`--to`로
> 넘긴 글은 **명령줄에 들어가므로 PowerShell 기록 파일(PSReadLine `ConsoleHost_history.txt`)과
> 프로세스 목록에 남는다.** 시험에는 실제 대화 글 대신 시험용 문장을 쓴다. 도우미 자체는 파일에 쓰지 않는다.
> Electron 이 쓰는 `serve` 모드는 글을 명령줄로 받지 않는다.

종료 코드: `0` 성공, `2` 인자 오류, `3` 대상 오류·읽기 실패, `10` 직접 쓰기 불가(복사만),
`11` 중단(포커스·주소·내용이 달라짐), `12` 불일치(썼지만 읽은 값이 다름, 자동 되돌리기 안 함),
`13` 쓰기 거부.

### 상시 모드 `serve` (Electron main 전용)

표준 입출력으로 JSON 한 줄씩 주고받는다. 비ASCII 는 `\uXXXX`로 주고받아 코드페이지 문제가 없다.
글은 stdin 으로만 받고, stdout 에는 응답만 쓴다. 글·주소를 파일·로그에 쓰지 않는다.

| op | 하는 일 |
|----|---------|
| `capture` | 지금 포커스된 입력창을 확인·읽기 → `targetId`, `text`(논리 글), `empty`, `placeholder`, `canApply`, `composing:null` |
| `write` | `targetId`의 입력창에 포커스가 있고 내용이 `expect`일 때만 `to`로 쓰기 → `matched`, `text`, `undoId` |
| `undo` | `undoId`로 한 번만 되돌리기. 포커스가 없어 못 했으면 다시 시도 가능, 내용이 바뀌었으면 더는 안 함 |
| `original` | 되돌리기 실패 후에도 메모리에 남은 원문을 돌려줌(복사용) |
| `release` | 대상과 그 되돌리기 정보를 메모리에서 지움 |
| `ping` / `echo` / `windowStyle` | 연결·인코딩 시험 / 오버레이 창 속성(비활성 창 여부) 확인 |

실패 코드: `NOT_TARGET`, `READ_FAILED`, `TARGET_CHANGED`, `STALE`, `COPY_ONLY`, `WRITE_FAILED`, `BAD_REQUEST`, `INTERNAL`.

### 실제 확인 결과

- **코드로 확인됨:** 빌드 성공(경고 0). `serve`의 ping/echo(한글·이모지·줄바꿈 왕복)/비대상 거부/
  모르는 undoId 거부, `replace`의 `--to` 누락 거부, 비대상 `probe` 거부를 실행해 확인.
- **사용자가 실제 Chrome + ChatGPT에서 확인함 (2026-12-23, 이전 버전 도우미 기준):**
  - `probe`: 조상 Document 주소가 `https://chatgpt.com`으로 읽히고 편집 요소로 판정됨.
  - `roundtrip`: 읽기 → 바꾸기 → 되돌리기가 화면에도 반영됨.
  - `replace` 성공. 한글·이모지·줄바꿈 유지.
  - **바꾼 글이 ChatGPT에 실제로 전송되는 것까지 확인됨(2026-12-23).** (전송은 사용자가 직접 했다.
    도구는 전송을 절대 하지 않는다.)
- **미확인:** 이번에 고친 도우미(순서 변경·안내 문구 판정·serve 모드)를 실제 ChatGPT에서 다시 돌려 보지 않았다.
  빈 입력창에서 안내 문구가 실제로 접근성 텍스트에 나오는지도 아직 모른다(`probe`·`read`로 확인).

## 분석 서버 연결 (명세서 [Electron main ↔ FastAPI])

3번 서버가 아직 없어서 `desktop/test/fakeApiServer.ts`(가짜 서버)로 시험한다.

- **기동:** `npm run dev`는 루트 `.venv`의 Python 으로 `python -m server.ghost_api`를 자식 프로세스로 띄운다
  (cwd = 저장소 루트). 포트는 `GHOST_PORT` 또는 47831, **사용 중이면 빈 포트를 다시 고른다.**
- **토큰:** 실행마다 새 32바이트 hex(`crypto.randomBytes(32)`)를 만들어 **자식 환경변수로만** 넘긴다.
  모든 호출은 `Authorization: Bearer …`. URL·로그·renderer 에는 넣지 않는다(테스트로 URL 확인).
- **연결 확인:** `GET /v1/health`가 `{ok:true, version:"1.0.0"}`일 때만 연결한다. 토큰이 틀리면(401)이나
  버전이 다르면 바로 실패, 아직 안 떴으면 최대 20초 기다린다. 시작 중에 죽으면 바로 실패.
- **분석:** `POST /v1/analyze`, main 쪽 **10초 시간 제한**(넘으면 `TIMEOUT`). 다시 시도하지 않는다.
  응답은 규격 불변식과 requestId·draftId·revision 일치를 검사하고, 어긋나면 `INTERNAL`로 거부한다.
- **실패:** 400/401/503/504/500 → `BAD_REQUEST`/`UNAUTHORIZED`/`UNAVAILABLE`/`TIMEOUT`/`INTERNAL`.
  서버가 보낸 상세 문구는 화면에 내지 않는다. 연결이 끊기면 `connection='offline'` + `UNAVAILABLE`.
  **어떤 실패에서도 몰래 데모로 바꾸지 않는다.** 트레이의 "분석 서버 다시 연결"로 다시 시도한다.
- **종료:** 직접 띄운 서버 프로세스만 끝낸다(먼저 종료 요청, 2초 뒤에도 남으면 그 PID 트리만 강제 종료).
- **외부 서버:** `GHOST_API_EXTERNAL=1`이면 이미 떠 있는 개발 서버에 `GHOST_API_TOKEN`·`GHOST_PORT`로 붙고,
  프로세스를 띄우거나 끄지 않는다.

### 환경변수

| 이름 | 쓰임 |
|------|------|
| `GHOST_PORT` | 분석 서버 포트(기본 47831). 사용 중이면 다른 포트를 고른다 |
| `GHOST_API_TOKEN` | main 이 만들어 자식에게만 넘김. `GHOST_API_EXTERNAL=1`일 때만 사용자가 지정 |
| `GHOST_API_EXTERNAL` | `1`이면 실행 중인 개발 서버에 연결 |
| `GHOST_PYTHON` | 루트 `.venv` 대신 쓸 Python 경로 |
| `GHOST_UIA_HELPER` | 빌드된 `GhostUia.exe` 대신 쓸 도우미 경로 |

가짜 서버 전용: `FAKE_API_MODE`(normal·slow·wrong-version·bad-analysis·error-503·exit-on-analyze·exit-now·never-listen),
`FAKE_API_READY_MS`. 가짜 서버의 분석 결과는 `usage.engine='mock'`이다. `dev:fakeapi`에서는 화면에
"연결됨"이 보이지만 결과는 가짜다.

## 아직 안 만든 것 / 남은 연결 지점

- 3번 실제 서버(`server.ghost_api`)와의 연결은 **미검증**(서버가 아직 없음). 루트 `.venv`도 없다.
- `/v1/events`·`/v1/stats`·`/v1/history` 호출, 통계의 서버 집계(지금 통계는 main 메모리의 로컬 값).
- 4번 `ui/`와의 연결(지금은 desktop 안의 시험용 간단 화면). 끌기 방식 차이는 `HANDOFF.md`.
- `ask`·`manual`·원격 분석(동의 화면), 화면 인식·OCR, macOS, 다른 AI 사이트, 부팅 시 실행, 설치 패키지는 이번 범위 밖.

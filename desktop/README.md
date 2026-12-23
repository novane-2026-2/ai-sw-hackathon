# GHOST desktop (2번 담당)

## 통합 브랜치의 Electron 실행 경로

저장소 루트의 [설치 및 실행 안내](../README.md)를 따른다. `python tools/dev.py`가 Vite를 준비하고 Electron을 시작한다. main이 인증 토큰을 만들고 Python 서비스를 관리한다. `src/contract.ts`가 공용 타입을 내보내며 preload는 getState, subscribe, command를 제공한다.

기본 창은 항상 위에 표시되는 투명 펫이다. 클릭으로 코칭을 열고 드래그로 이동한다. 우클릭과 트레이에서 숨기기, 위치 복원과 종료를 선택할 수 있다. `--workspace`는 기존 시연 창을 연다. `pet-window.ts`가 디스플레이 좌표와 클릭 영역을 관리한다. `window.ghostPet`은 펫 문서의 창 제어 전용이며 공용 v1 명령은 그대로 유지한다.

앱 내부의 전용 입력창만 교체한다. 초안 변경이나 창 포커스 이탈은 기존 승인과 복원 권한을 만료시킨다. 로그인 시 실행, OCR, 원격 분석은 지원하지 않는다. 아래 도우미는 Chrome 대상의 독립 시험 도구다. Electron은 이 도구를 자동으로 실행하지 않는다.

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
npm run smoke:offline # 서버 폴더가 없을 때 "연결 안 됨"이고 데모로 바뀌지 않는지 확인
npm run test:real     # 실제 서버 + 엔진 자동 시험(GHOST_SERVER_ROOT 필요, 가짜 입력창·임시 DB)
npm run smoke:real    # 실제 Electron 창 + 실제 서버 + 엔진(GHOST_SERVER_ROOT 필요, 가짜 입력창·임시 DB)
npm run dev:real      # 실사용: 실제 UIA 도우미 + 실제 서버 + 엔진(GHOST_SERVER_ROOT 필요)
npm run dev           # dev:real 과 같지만 GHOST_API_EXTERNAL 등 개발용 옵션을 쓸 수 있다
npm run dev:fakeapi   # 실사용 경로를 desktop/test 의 가짜 서버로 + 실제 UIA 도우미
npm run dev:demo      # 가짜 분석기(서버 없이) + 실제 UIA 도우미(실제 ChatGPT 입력창)
npm run dev:demo:fake # 가짜 분석기 + 가짜 입력창(Chrome 없이 화면만)
```

### 구조

`시험 화면(renderer) → window.ghost → preload → main(Session) → UIA 도우미(serve)`.
분석은 실제 서버(`dev:real`)가 한다. `MockAnalyzer`는 `dev:demo` 전용이다(`connection='demo'`, `usage.engine='mock'`).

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

- 대상 목록은 `uia-helper/Targets.cs` 한곳에 있다. 표의 조건을 **모두** 만족해야 하고, **확인할 수 없는 값이
  하나라도 있으면 거부**한다. 쓰기 직전에도 같은 조건을 다시 확인한다.

  | 이름 | 프로세스 | 주소 | 서명자(유효해야 함) | 입력창 | 직접 적용 |
  |---|---|---|---|---|---|
  | `chatgpt-web` | chrome | https, chatgpt.com | - | 편집 요소 | 가능 |
  | `claude-web` | chrome | https, claude.ai | - | Edit, `box`, ProseMirror | 가능 |
  | `claude-app` | claude | https, claude.ai | Anthropic, PBC | Edit, `box`, ProseMirror | 가능 |
  | `chatgpt-app` | ChatGPT | 안 읽힘(읽히면 chatgpt.com) | OpenAI OpCo, LLC | Edit, ProseMirror | **이름이 "무엇이든 요청하세요"일 때만** |

  크롬 **주소창·검색창·브라우저 UI**는 웹 문서 밖이라 주소가 없어 걸러진다.
- ChatGPT 앱에는 메시지 입력창과 수정 칸을 가르는 AutomationId 가 없다. 그래서 요소 이름(Name)이 확인된 안내
  문구("무엇이든 요청하세요")와 같을 때만 쓴다. 다르거나 비어 있으면 `canApply=false`로 복사만 된다.
  앱 언어를 바꾸거나 문구가 바뀌면 복사만 되므로, 새 문구를 확인한 뒤 `Targets.cs`의 `WriteNames`에 더한다.
- `roundtrip`·`replace`에 `--target <이름>`을 적으면 그 대상이 아닐 때 거부한다. 새 대상을 더할 때는 `Verified`를
  빼 두면 복사만 되고, `--target`을 직접 적었을 때만 써 볼 수 있다.
- 다음도 만족해야 한다.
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

- **ChatGPT 앱은 주소를 알려 주지 않는다.** 그래서 대화를 바꿨는지 주소로는 알 수 없고, 같은 입력 요소인지와
  원문이 그대로인지만 확인한다.
- **빈 입력창 안내 문구가 바뀌면** 빈 입력창을 사용자 글로 볼 수 있다. `probe`로 확인하고 새 문구를
  `Targets.cs`와 `session.ts`에 더한다.

- **확인과 쓰기 사이 간격은 0이 아니다.** UI Automation 에는 잠금이 없어서, ④ 원문 확인과
  ⑤ 쓰기 사이(수 ms)에 사용자가 친 글자는 덮어써질 수 있다. 순서를 바꿔 간격을 최소로 줄였고,
  쓴 뒤 다시 읽어 다르면 "불일치"로 알린다. 완전히 없앨 수는 없다.
- **Chrome 접근성 정보는 화면보다 늦게 바뀔 수 있다(추정).** 그러면 방금 친 글자가 빠진 원문으로
  확인을 통과할 수 있다. 위 간격 한계와 같은 종류다.
- **시크릿 창을 확실히 구분할 방법을 찾지 못했다.** 시크릿 창도 프로세스는 `chrome`, 주소도 같다.
  창 제목 문구는 언어·버전마다 달라 확실한 기준이 아니다. 그래서 거부하지 않는다(한계).
- **메시지 입력창과 다른 편집 칸**(이전 메시지 수정 칸, 설정의 맞춤 지시, Canvas 등)을 가르는 기준을
  아직 정하지 않았다. `chatgpt-web`은 chatgpt.com 안의 포커스된 편집 칸이면 대상이다. `probe`가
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
| `GhostUia inspect [--delay <초>]` | **다른 앱 조사용(확인만).** 프로세스·서명자·웹 호스트·요소 종류·AutomationId·ClassName·읽기/쓰기 지원. 아래 참고 |
| `GhostUia read [--delay <초>]` | 현재 입력창 내용(논리 글)과 빈 입력창 판정을 화면에 표시 |
| `GhostUia roundtrip [--delay <초>] [--target <이름>] [--to <새글>]` | 읽기→바꾸기→되돌리기 (기본값: 한글 여러 줄 샘플) |
| `GhostUia replace [--delay <초>] [--target <이름>] --expect <원문> --to <새글>` | 현재 내용이 `원문`과 같을 때만 바꾸기. **`--to` 필수** |
| `GhostUia undo [--delay <초>] --expect <현재글> --to <원문>` | 현재 내용이 `현재글`과 같을 때만 되돌리기 |

> **주의(바로잡음):** 이전 README 는 "어떤 파일에도 저장하지 않는다"고 했지만, `--expect`/`--to`로
> 넘긴 글은 **명령줄에 들어가므로 PowerShell 기록 파일(PSReadLine `ConsoleHost_history.txt`)과
> 프로세스 목록에 남는다.** 시험에는 실제 대화 글 대신 시험용 문장을 쓴다. 도우미 자체는 파일에 쓰지 않는다.
> Electron 이 쓰는 `serve` 모드는 글을 명령줄로 받지 않는다.

종료 코드: `0` 성공, `2` 인자 오류, `3` 대상 오류·읽기 실패, `10` 직접 쓰기 불가(복사만),
`11` 중단(포커스·주소·내용이 달라짐), `12` 불일치(썼지만 읽은 값이 다름, 자동 되돌리기 안 함),
`13` 쓰기 거부.

#### `inspect` — 다른 앱 조사 (지원 추가 아님)

- **코드로 확인됨:** 빌드 성공. 인자 오류·비대상 거부는 개발 중 실행으로 확인.
- **실제 Chrome + ChatGPT에서 사용자가 확인함 (2026-12-23):**
  - `probe` 성공: 조상 Document 주소가 `https://chatgpt.com`으로 읽히고 편집 요소로 판정됨.
  - `roundtrip` 성공: 읽기 → 바꾸기 → 되돌리기가 화면에도 반영됨.
  - `replace` 성공.
  - 한글·이모지·줄바꿈이 바꾼 뒤에도 그대로 유지됨.
- **미확인:**
  - **바꾼 글이 ChatGPT에 실제로 전송되는지**(화면에 보이는 값과 전송 시 페이지 내부 상태가 같은지).
    사용자가 확인 중이다. 도구는 전송(Enter·버튼)을 절대 하지 않는다.
  - Chrome·ChatGPT 업데이트 후에도 `ValuePattern` 쓰기가 계속 지원되는지. 지원이 사라지면 도구는
    우회 없이 "복사만 가능"으로 보고하고 멈춘다(canApply=false 경로).

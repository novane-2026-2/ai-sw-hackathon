# desktop(2번) → 다른 파트 전달 사항

## 1. 창 이동 영역: `-webkit-app-region: drag` 대신 `data-ghost-drag` (규격 변경 제안)

**규격:** "창 이동 영역에는 CSS `-webkit-app-region:drag`, 버튼에는 `no-drag`를 쓴다."

**문제:** `-webkit-app-region: drag`는 Windows 의 제목 표시줄 끌기(HTCAPTION)로 동작한다. 이 방식은
창을 활성화할 수 있어(추정, Windows 기본 동작) Chrome 입력창의 포커스를 뺏는다. GHOST 는 적용 직전
"같은 입력창에 포커스가 있는지"를 확인하고, 이 확인은 약하게 만들지 않기로 했다. 그래서 끌기 때문에
포커스가 바뀌면 Allow 가 거부된다.

**desktop 의 현재 구현:** 오버레이는 `focusable:false`(WS_EX_NOACTIVATE)이고, 끌기는 preload 가
`[data-ghost-drag]` 요소에서 `mousedown`을 보면 main 이 커서를 따라 창을 옮긴다. 창은 활성화되지 않는다.

**호환 대안(4번 ui 에 요청):**
- 창 이동 영역에 `data-ghost-drag` 속성을 붙인다. `data-ghost-interactive` 영역 안에 있어야 마우스를 받는다.
- `-webkit-app-region: drag`는 **붙이지 않는다**(붙이면 OS 가 마우스를 가져가 preload 가 끌기를 못 본다).
- 버튼은 끌기 영역 안에 있어도 끌기를 시작하지 않는다(`button` 조상은 제외). `no-drag`는 있어도 무해하다.
- 통합 때 규격 문서의 해당 문장을 위 내용으로 바꾸는 것을 제안한다. 공용 브리지(`window.ghost`)는 바뀌지 않는다.

## 2. 실제 서버·엔진과 연결하며 찾은 것 (integration/ghost 606fdd5)

**1번 엔진**
- **제안에서 문장이 붙는다.** 원문 끝에 마침표가 없으면 덧붙인 문장과 구분되지 않는다.
  예: `발표 PPT 만들어줘` → `발표 PPT 만들어줘 처음 듣는 청중에게 설명하듯 용어부터 쉽게 풀어줘.`
  `교수님께 메일 써줘`, `이 코드 고쳐줘`도 같다. 원문 끝에 문장 부호가 없으면 `. `나 줄바꿈을 넣는 것을 제안한다.
  desktop 은 미리 본 문장을 그대로 적용해야 하므로 여기서 고치지 않는다.

- **모델 추천 질문의 형식:** desktop 은 `"<초안>\n\n이 작업엔 어떤 모델이 좋아?"`를 `mode='ask'`, `source='manual'`로 보낸다.
  지금은 초안에 PPT·MCP·이미지 같은 도구 이름이 있으면 모델이 아니라 도구 추천(`skill='skills'`)이 먼저 나온다.
  주제별 모델 추천을 만들 때, 이 질문이 붙어 있으면 `skill='model'`로 유형과 이유를 답해 주세요.

**3번 서버**
- 규격과 어긋난 점은 찾지 못했다. `contracts/ghost.ts`와 `desktop/src/contract.ts`는 주석과 빈 줄만 다르다.

**4번 화면**
- 적용에 성공하면 "적용했어요! 확인하고 직접 전송하세요."를 보여 준다. 공용 규격에 성공 문구 필드가 없으므로
  `undoId`가 새 값으로 바뀌고 `busy=false`, `error=null`일 때로 판단한다. 실패 이유는 `Snapshot.error.message`나 `Receipt`에 있다.
- **`ask`의 답**은 `draft.source='manual'`인 별도 초안과 그 `analysis`로 온다. 원래 제안으로 돌아가려면 그 초안의
  `draftId`·`revision`으로 `keep`을 보낸다(통계에 세지 않는다). 규격에 새 명령을 더하지 않았다.
- **적용 위치 이름:** 규격의 `platform`으로는 Claude 웹과 앱을 가를 수 없다. 그래서 preload 가
  `<html data-ghost-place="Claude 앱">`처럼 이름만 알려 준다(`window.ghost`와 규격은 그대로). 버튼에
  "Claude 앱에 적용"처럼 보여 준다. 값이 없으면 입력창 초안이 없는 것이다.
- `retry`·`completed` 버튼과 `clearHistory` 확인 단계는 화면에서 만든다. `stats`는 서버 값이다.

**5번 통합**
- 앱은 `<루트>/server/.venv`의 Python 을 쓴다. 합친 뒤에는 `GHOST_SERVER_ROOT` 없이 동작한다.

## 3. 그 밖에 알릴 것

- 되돌리기에 실패했을 때 남긴 원문 복사는 브리지 명령이 없어 **트레이 메뉴**로만 제공한다.
  화면에서도 버튼으로 주려면 규격에 명령을 추가해야 한다(제안만, 지금은 추가하지 않음).
- `Snapshot.capture`는 이번 단계에서 항상 `'off'`(화면 인식·OCR 미구현).

## 4. ChatGPT 앱의 대화 중 입력창에 직접 적용 (fix/chatgpt-app-apply)

- 대화를 시작하면 입력창 이름이 새 채팅 문구와 달라져 복사만 됐다. 이제 구조로 대화 아래 입력창이 확실하면 쓴다(조건은 README).
- **확인하지 못함: 보낸 메시지 수정 칸(C)의 실제 구조.** 사용자의 조사 세 번은 모두 대화 아래 입력창(B)이었다.
  그래서 수정 칸을 알아내 막는 방식이 아니라, 아래 입력창의 조건을 모두 확인했을 때만 연다. 수정 칸이 이 조건을 모두 만족하고
  취소·저장 버튼과 `user-message-edit`도 보이지 않는다면 막지 못한다. 실제 수정 칸에서 `inspect`로 확인해야 한다.
- **확인하지 못함: 실제 앱에서의 적용.** 합성 구조와 합성 창으로만 시험했다. 빈 칸·답변 생성 중에 전송 버튼이 어떻게 바뀌는지도 추정이다.
- 앱이 클래스 이름이나 버튼 문구를 바꾸면 다시 복사만 된다. `inspect`의 "대화 아래 입력창 판정"에 빠진 조건이 나온다.

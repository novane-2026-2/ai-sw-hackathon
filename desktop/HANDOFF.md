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

## 2. 그 밖에 알릴 것

- 되돌리기에 실패했을 때 남긴 원문 복사는 브리지 명령이 없어 **트레이 메뉴**로만 제공한다.
  화면에서도 버튼으로 주려면 규격에 명령을 추가해야 한다(제안만, 지금은 추가하지 않음).
- `Snapshot.capture`는 이번 단계에서 항상 `'off'`(화면 인식·OCR 미구현).

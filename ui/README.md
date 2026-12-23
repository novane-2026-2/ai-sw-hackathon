# GHOST · 4번 UI

Electron은 `pet.html`을 기본 화면으로 연다. ChatGPT나 Claude 입력창에 글을 쓴 다음 유령을 클릭하면 말풍선에 현재 위치와 초안이 보인다. 유령을 드래그해 위치를 바꾼다. 학사모를 누르면 성장 기록과 역량별 연습 목표가 나오고, 실제 기록을 바꾸지 않고 졸업식을 미리 볼 수 있다.

- **검토하기**는 기기 내 기본 코치를 사용한다. **모델 추천**은 초안을 바탕으로 적합한 모델을 물어본다. **원래 제안으로**를 누르면 초안으로 돌아간다.
- [Ollama 통합 검토](../desktop/README.md)를 켜면 **질문 다듬기**로 검토와 조언을 함께 요청할 수 있다. 입력 중에는 기본 코치만 동작한다. 실제로 로컬 모델의 개선문을 채택한 경우 결과에 **스킬 + Ollama 검토 결과**가 붙는다.
- **프롬프트 조언**은 설정된 Ollama, Google AI Studio 또는 OpenAI에 검토를 요청한다. 대상과 초안 전체를 확인하고 이번 한 번만 허용해야 한다. 초안이나 위치, 모델이 바뀌면 다시 확인한다. 모델이 연결되지 않았으면 기본 검토를 사용할 수 있다.
- 원문 뒤에 조건을 덧붙였을 때는 추가된 부분을 강조한다. 개선문을 실제 입력창에 쓰려면 **Allow**를 누른다. 적용 시점에 쓰기 권한이 거부되어도 같은 초안이라면 바로 개선문을 복사할 수 있다. 적용 후 되돌릴 수 있고, AI에게 보내는 동작은 사용자가 한다.
- **대화 이사**는 [별도 화면](src/handoff/README.md)을 연다. 현재 대화 내용이나 초안을 이 창에 전달하지 않는다.

브라우저에서는 Vite 개발 서버의 `/pet.html`에서 화면 안 드래그와 모의 코칭을 확인한다. 실제 데스크톱 이동과 트레이는 Electron이 처리한다. 루트 `/`는 기존 시연 화면이다.

펫의 9가지 GIF와 움직임 줄이기용 PNG는 `src/assets/ghost/pet/`에 들어 있다. 아트 수정 시에만 별도 환경의 sharp 0.35.6으로 `node ui/tools/animate-pet.cjs`를 저장소 루트에서 실행한다.

Node 22.14 이상 22.x와 npm을 사용한다. UI 단독 시연에 환경변수와 API 키는 필요 없다. 저장소 루트에서 실행한다.

```sh
npm --prefix ui ci
npm --prefix ui run dev
npm --prefix ui run typecheck
npm --prefix ui test
npm --prefix ui run build
```

http://127.0.0.1:5173 에서 장당 글자 수 → 미리보기 → Allow → 되돌리기를 확인한다. 유령이나 질문을 눌러 메뉴를 연다. Tab과 Enter로 선택하고 Esc로 접는다. 하단 데모 도구에서 지연을 켠 뒤 다시 입력하면 이전 응답을 버린다.

개발 중 브리지가 없을 때만 MockBridge가 동작한다. 분석은 예시 규칙이며 캡처·원격 요청·시작 설정·통계는 메모리 시뮬레이션이다. 복사는 브라우저 클립보드를 사용한다. 자동 전송은 없다. 실제 통계는 Snapshot.stats를 사용한다.

통합 화면에서는 `window.ghost`로 초안, 검토, 적용, 통계를 연동하고 `window.ghostPet`으로 위치 이동, 한 번 승인, 역량별 기록과 이사 창을 연동한다. 공용 타입은 `src/contract.ts`에서 다시 내보낸다.

저장소 루트에서 `node --test ui/tests/pet-check.mjs`로 정책을 검사한다. TypeScript와 Playwright, Chromium이 준비되어 있다면 `node ui/tests/pet-integration.cjs`로 실제 프리로드와 말풍선을 함께 검사한다. 설치된 Chrome을 쓸 때는 `GHOST_TEST_CHROME`에 실행 파일 경로를 지정한다. 이 테스트는 합성 초안과 가짜 Electron IPC만 사용하며 실제 입력창이나 모델에 연결하지 않는다.

사용자 제공 1680×1250 캐릭터 시트를 src/assets/ghost/sheet.png에 보관한다. src/sprite.ts에서 8개 영역을 읽는다. 같은 폴더의 idle, wave, reading, idea, thumbs-up, sparkle, sleep, fade 이름에 .png를 붙인 투명 이미지를 넣으면 각각 우선 사용한다.

# GHOST · 4번 UI

통합 브랜치의 Electron은 `pet.html`을 기본 화면으로 연다. 브라우저에서는 Vite 개발 서버의 `/pet.html`에서 화면 안 드래그와 모의 코칭을 확인한다. 실제 데스크톱 이동과 트레이는 Electron이 처리한다. 성장 기록은 학사모 버튼으로 열고, 기록 변화 없이 졸업식을 미리 볼 수 있다. 루트 `/`는 기존 시연 화면이다.

펫의 9가지 GIF와 움직임 줄이기용 PNG는 `src/assets/ghost/pet/`에 들어 있다. 아트 수정 시에만 별도 환경의 sharp 0.35.6으로 `node ui/tools/animate-pet.cjs`를 저장소 루트에서 실행한다.

Node 22.14 이상 22.x와 npm을 사용한다. 환경변수와 API 키는 필요 없다. feat/ui 워크트리 루트에서 실행한다.

```sh
npm --prefix ui ci
npm --prefix ui run dev
npm --prefix ui run typecheck
npm --prefix ui test
npm --prefix ui run build
```

http://127.0.0.1:5173 에서 장당 글자 수 → 미리보기 → Allow → 되돌리기를 확인한다. 유령이나 질문을 눌러 메뉴를 연다. Tab과 Enter로 선택하고 Esc로 접는다. 하단 데모 도구에서 지연을 켠 뒤 다시 입력하면 이전 응답을 버린다.

개발 중 브리지가 없을 때만 MockBridge가 동작한다. 분석은 예시 규칙이며 캡처·원격 요청·시작 설정·통계는 메모리 시뮬레이션이다. 복사는 브라우저 클립보드를 사용한다. 자동 전송은 없다. 실제 통계는 Snapshot.stats를 사용한다.

통합 실행은 저장소 루트에서 `python tools/dev.py`로 시작한다. Electron은 `#workspace`에서 전용 입력창과 실제 window.ghost 브리지를 사용한다. 이 경로에서는 개발 중에도 MockBridge를 주입하지 않는다. 공용 타입은 `src/contract.ts`에서 다시 내보낸다.

사용자 제공 1680×1250 캐릭터 시트를 src/assets/ghost/sheet.png에 보관한다. src/sprite.ts에서 8개 영역을 읽는다. 같은 폴더의 idle, wave, reading, idea, thumbs-up, sparkle, sleep, fade 이름에 .png를 붙인 투명 이미지를 넣으면 각각 우선 사용한다.

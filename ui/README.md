# GHOST · 4번 UI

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

2번은 개발 주소 또는 dist/index.html을 열고 window.ghost를 제공한다. 배포판은 브리지가 없으면 오류를 표시한다. 화면 선택은 startCapture 수신 시 데스크톱이 처리한다. 투명 창 위치와 클릭 통과, 실제 입력 대상 검증 및 적용·복원, 캡처 종료, 원격 요청, 데이터 삭제는 통합 확인 대상이다. 3번의 contracts/ghost.ts 병합 후 src/contract.ts를 타입 재수출로 바꾼다.

사용자 제공 1680×1250 캐릭터 시트를 src/assets/ghost/sheet.png에 보관한다. src/sprite.ts에서 8개 영역을 읽는다. 같은 폴더의 idle, wave, reading, idea, thumbs-up, sparkle, sleep, fade 이름에 .png를 붙인 투명 이미지를 넣으면 각각 우선 사용한다.

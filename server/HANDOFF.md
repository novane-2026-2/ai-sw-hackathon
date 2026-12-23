# 3번 파트에서 넘기는 사항

공통 규격 v1.0.0의 타입과 필드는 바꾸지 않았다. 아래는 규격에 없어 서버가 정한 동작이다.

## 1번 엔진

- 엔진은 서버와 다른 스레드의 이벤트 루프에서 `await`된다. import 시점에 이벤트 루프에 묶인 객체를 만들지 않는다.
- 8초를 넘기면 코루틴을 취소하고 504를 준다. `asyncio.CancelledError`를 삼키지 않는다.
- 응답은 규격 모델로 검사한다. 추가 키, 다른 ID, `remoteAllowed=false`인데 `usage.engine=remote`, `usage.engine=mock`은 500이다.
- `usage.basis`가 `measured`나 `estimated`면 두 토큰 수를 모두 채운다. 하나라도 모르면 `none`과 `null`을 쓴다.
- 연결 실패는 엔진 안에서 로컬로 복귀한다. `OSError`가 밖으로 나오면 503이다.

## 2번 데스크톱

- renderer가 아니라 main의 Node `fetch`나 `http`로 호출한다. `Origin` 헤더가 붙으면 401이다.
- 엔진을 불러오지 못하면 `/v1/health`가 503이다. 서버를 반복 재시작하지 말고 오프라인으로 표시한다. 이때도 통계, 이벤트, 삭제는 동작한다.
- 초안이 바뀌면 진행 중인 요청의 연결을 끊는다(`AbortController`). 서버가 분석을 취소하고 집계하지 않는다.
- `retryable=true`여도 원격 요청은 자동으로 다시 보내지 않는다. 사용자가 다시 누르면 새 `requestId`를 쓴다.
- `independent`는 같은 `draftId`에서 코칭이 필요했던 이전 `revision`과 통과한 현재 `revision`의 분석이 모두 서버에 있어야 집계된다. 처음부터 통과한 초안은 세지 않는다.

## 5번 통합

- `python -m server.smoke --real`을 실제 엔진으로 실행한다.
- `ui/src/contract.ts`와 `desktop/src/contract.ts`는 `contracts/ghost.ts`의 타입을 다시 내보낸다. `ghost.ts`는 `Window.ghost`를 전역 선언하므로 각 파트의 중복 선언을 지운다.
- `engine/requirements.txt`와 함께 설치한 뒤 `pip check`를 실행한다.

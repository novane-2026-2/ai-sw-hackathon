# GHOST 공통 규격 v1.0.0

3번 파트(`feat/api`)가 관리한다. 변경이 필요하면 각 파트의 `HANDOFF.md`에 이유와 호환 대안을 적는다.

| 파일 | 내용 |
|---|---|
| `ghost.ts` | UI와 Electron이 쓰는 타입. 통합 때 각 파트의 `src/contract.ts`가 이 파일의 타입을 다시 내보낸다 |
| `schema.json` | `server/ghost_api/models.py`에서 만든 JSON Schema 2020-12. 타입은 `#/$defs/<이름>`에 있다. 직접 고치지 않는다 |
| `fixtures.json` | 합성 예시. `http`는 정상·실패·지연 응답, `valid`와 `invalid`는 타입별 값이다 |

모델을 바꾼 뒤에는 루트에서 `python -m server.ghost_api.export_contracts`를 실행한다. `--check`는 최신인지만 확인한다.

`fixtures.json`의 `delayMs`는 테스트 대역이 응답 전에 기다릴 시간이다. `http` 항목의 `request`가 `null`이면 본문이 없다.

## 공통 규칙

- UTF-8 JSON, camelCase. 모든 필드가 필수이며 `null`과 `[]`도 생략하지 않는다. 추가 키는 거부한다.
- 숫자는 0 이상의 정수, `revision`은 1부터, `level`은 1~5다. `"1"`이나 `true`를 숫자로 받지 않는다.
- `text`는 공백만 있을 수 없고 최대 16,000자, `context`는 최대 2,000자다. 유니코드 코드 포인트로 세므로 JavaScript에서는 `[...text].length`를 쓴다.
- `mode=auto`면 `remoteAllowed=false`다. `choiceId`는 `review`에서만 쓴다. `remoteAllowed=true`면 `context`는 `""`다.
- `usage.basis=none`이면 두 토큰 수가 `null`이고, 그 외에는 둘 다 숫자다.

| status | question | choices | suggestionId, rewrite | tip |
|---|---|---|---|---|
| `pass` | null | [] | null | 빈 문자열 가능 |
| `clarify` | 필수 | ID가 서로 다른 2~4개 | null | 필수 |
| `suggest` | null | [] | 필수 | 필수 |
| `tip` | null | [] | null | 필수 |

JSON Schema로 표현하지 못해 Pydantic 모델만 검사하는 규칙은 세 가지다. 선택지 ID의 중복 금지, `Snapshot`에서 `draft`와 `analysis`의 `draftId`·`revision` 일치, `accessibility`가 아닌 초안의 `canApply=false`.

v1.0.0 문서에 수치가 없어 서버가 정한 한도: 요청의 `requestId`, `draftId`, `eventId`는 공백이 아닌 200자 이하, 정수는 2^53-1 이하, 요청 본문은 256 KiB 이하다.

## HTTP

모든 요청에 `Authorization: Bearer <GHOST_API_TOKEN>`이 필요하고, 본문이 있으면 `Content-Type: application/json`이어야 한다. `Origin` 헤더가 있거나 `Host`가 `127.0.0.1`·`localhost`가 아니면 401이다.

| 요청 | 200 응답 |
|---|---|
| `GET /v1/health` | `{ok:true,version:"1.0.0"}` |
| `POST /v1/analyze` (`AnalyzeRequest`) | `Analysis` |
| `POST /v1/events` (`GhostEvent`) | `{ok:true}` |
| `GET /v1/stats` | `Stats` |
| `DELETE /v1/history` | `{ok:true}` |

실패 본문은 항상 `Failure`다: 400 `BAD_REQUEST`(없는 경로와 메서드 포함), 401 `UNAUTHORIZED`, 503 `UNAVAILABLE`, 504 `TIMEOUT`, 500 `INTERNAL`. 나머지 코드는 Electron이 `Receipt`와 `Snapshot.error`에서 쓴다.

- **health**: 실제 엔진을 불러오지 못했으면 503이다. 서버가 켜졌다는 이유만으로 분석 가능하다고 표시하지 않기 위해서다.
- **같은 requestId**: 처리 중이면 같은 결과를 함께 받고, 끝난 뒤 약 10분(최근 256건) 동안은 저장된 결과를 받는다. 내용이 다르거나, 결과가 메모리에서 사라졌거나, 기록이 삭제된 ID는 400이다.
- **실패 후 재시도**: 로컬 요청은 같은 `requestId`로 다시 실행된다. `remoteAllowed=true` 요청은 이미 과금됐을 수 있어 400으로 거절하므로, 사용자가 다시 요청하면 새 `requestId`를 쓴다.
- **취소**: main이 연결을 끊으면 분석을 취소하고 집계하지 않는다.
- **같은 eventId**: 한 번만 반영하고 `{ok:true}`를 준다. 내용이 다르면 400이다.

## 통계

- `analyzed`: 성공한 고유 분석 요청 수. 실패, 시간 초과, 취소는 세지 않는다.
- `independent`: main이 보낸 `independent` 이벤트 중 서버 기록으로 확인된 초안 수. 같은 `draftId`에서 ① 더 낮은 `revision`의 분석이 `pass`가 아니었고 ② 이벤트와 같은 `revision`의 분석이 `pass`이며 ③ 그 `revision`까지 `applied`나 `copied`가 없어야 한다. 조건이 맞지 않아도 응답은 `{ok:true}`지만 세지 않는다.
- `measuredCoachTokens`, `estimatedCoachTokens`: `usage.basis`별 입력+출력 토큰 합.
- 나머지는 해당 이벤트 수다. `level` 산식은 `server/README.md`에 있다.

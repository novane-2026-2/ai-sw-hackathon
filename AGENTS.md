# GHOST 병렬 개발

작업 전에 git rev-parse --show-toplevel, git status -sb, git worktree list로 현재 위치와 브랜치를 확인한다. docs/의 「GHOST _ 4인 개발용 Codex 프롬프트와 통합 규격 v1.0.md」에서 담당 번호의 코드 블록 전체를 읽고 v1.0.0을 따른다.

| 번호 | 브랜치 | 수정 허용 경로 | 독립 검증 |
|---|---|---|---|
| 1 | feat/engine | engine/ | 루트에서 python -m unittest discover -s engine/tests 및 python -m engine.ghost_ai.demo |
| 2 | feat/desktop | desktop/ | desktop에서 npm run typecheck, npm test, npm run build |
| 3 | feat/api | server/, contracts/ | 루트에서 python -m unittest discover -s server/tests 및 python -m server.smoke |
| 4 | feat/ui | ui/ | ui에서 npm run typecheck, npm test, npm run build |

- 현재 브랜치와 역할이 다르면 작업을 멈추고 해당 체크아웃을 확인한다. 상위 저장소나 다른 워크트리를 수정하지 않는다.
- 1~4번은 루트 설정, docs/, 공용 도구를 수정하지 않는다. 의존성, 락파일, 테스트 대역과 README는 담당 폴더에 둔다. Python 3.12 가상환경은 engine/.venv 또는 server/.venv, Node 22.14 이상 22.x는 각 파트에서 npm을 쓴다.
- 3번만 contracts/를 관리한다. 2·4번은 각자 src/contract.ts를 사용한다. 규격 변경 제안은 담당 폴더의 HANDOFF.md에 이유와 호환 대안을 적는다.
- 같은 PC에서 Vite 127.0.0.1:5173은 4번만 실행한다. 2번은 독립 테스트 대역을 사용한다. API 기본 포트 47831이 사용 중이면 독립 테스트에서 GHOST_PORT를 바꾼다. 다른 프로세스를 종료하지 않는다.
- 비밀키, 원문, 화면, 토큰, 사용자 기록을 커밋하거나 로그에 남기지 않는다. 합성 데이터로 검증하고 자동 전송은 금지한다.
- 담당 경로만 명시해 스테이징하고 git diff --cached --name-status 및 git diff --cached --check를 확인한다. 강제 전환, reset, 임의 푸시를 하지 않는다.
- integration/ghost에서만 네 파트를 합친 뒤 5번을 한 번 실행한다. 이때 공용 타입 연결과 루트 실행 도구, 통합 문서 수정을 허용한다.

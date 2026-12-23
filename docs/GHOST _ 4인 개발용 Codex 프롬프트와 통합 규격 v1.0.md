**각자 자기 번호의 코드 블록 하나만 복사해 프로젝트를 연 Codex 대화에 붙여 넣으면 된다.** 공통 데이터 규격과 테스트 예시가 각 블록 안에 있다. 1\~4번은 동시에 시작하고, 5번은 병합한 뒤 한 번만 사용한다.

# 시작 전 팀에서 맞출 것

1. 한 명이 빈 GHOST 전용 저장소에 README를 넣어 첫 커밋을 공유한다. 이미 팀 저장소가 있다면 같은 기준 커밋에서 시작한다.

2. 네 명은 각자 별도 폴더에 복제한다. 같은 컴퓨터에서 동시에 작업하면 별도 worktree를 쓴다. Codex에는 복제한 프로젝트 최상위 폴더를 연다.

3. 역할별 블록을 복사한다. 다른 파트가 준비되지 않아도 자기 폴더 안의 테스트 대역으로 개발한다. 전원이 한꺼번에 루트 설정을 만들지 않는다.

4. 각자 자기 경로의 변경만 검토하고 커밋한 뒤 팀 저장소에 PR을 올린다. 통합 브랜치에서 3번과 1번, 4번과 2번을 각각 점검한 뒤 모두 연결한다.

**브랜치와 수정 경로**

- 1번은 `feat/engine`에서 `engine/`을 맡는다.

- 2번은 `feat/desktop`에서 `desktop/`을 맡는다.

- 3번은 `feat/api`에서 `server/`와 `contracts/`를 맡는다.

- 4번은 `feat/ui`에서 `ui/`를 맡는다.

**첫 통합의 성공 기준**은 “이 PPT 좀 줄여줘.”를 입력해 ‘장당 글자 수’를 선택하고, 바뀐 이유를 확인한 뒤 Allow로 원래 입력창에 적용하고 되돌리는 것이다. 이때 자동 전송은 0건이어야 한다. 초안이 바뀌면 이전 제안은 적용되지 않아야 한다.

# 1. AI 엔진과 프롬프트 코칭

같은 의도를 유지하면서 다시 물어볼 일을 줄인다. 키 없이도 PPT·메일·코드 요청을 분석할 수 있어야 한다.

```text
[1번 · AI 엔진과 프롬프트 코칭]

GHOST는 ChatGPT·Claude 등에서 초보자가 프롬프트를 쓰면 도트 유령 선생님이 모호한 점을 짚고, 개선 이유를 알려 주고, 사용자가 Allow를 눌러야 원래 입력창에 반영하는 설치형 데스크톱 앱이다. 목표는 작업 전체의 재질문·시간·토큰을 줄이고, 사용자가 익숙해지면 개입을 줄이는 것이다. 앱이 사용자를 대신해 메시지를 보내면 안 된다.

지금 열린 프로젝트의 기존 코드와 AGENTS.md, Git 루트·브랜치·변경 내역을 먼저 확인해라. 설계 설명에 그치지 말고 네 영역에서 파일 생성, 구현, 실행, 테스트, 오류 수정까지 진행해라. 다른 파트가 비어 있어도 아래 규격과 테스트 대역으로 독립 개발해라. 폴더가 없으면 직접 생성해라. 전체를 가짜로 만들지 말고 실제 구현과 데모를 구분해라. 아직 구현하지 못한 연동도 명시해라.
지정 범위 밖 파일, 루트 설정·락파일, 타인의 변경을 건드리지 마라. 브랜치가 이미 맞으면 유지한다. 전용 프로젝트의 깨끗한 기본 브랜치에서 시작한다면 지정한 작업 브랜치를 만들거나 기존 브랜치를 사용한다. 프로젝트 밖 상위 저장소에서 Git 작업 금지. 강제 전환·초기화·푸시 금지. 로컬 개발용 의존성은 파트별 격리한다. 비밀키·화면·원문·개인정보는 저장소와 로그에 남기지 않는다.

공통 구조는 React UI → window.ghost → Electron main → 로컬 FastAPI → 같은 Python 프로세스의 AI 함수다. 응답은 역순으로 온다. UI와 OS, UI와 HTTP, AI 엔진과 DB를 직접 연결하지 않는다. 화면 인식과 초안의 외부 전송은 각각 별도 동의다. 클라우드는 요청마다 명시적으로 선택한 경우에만 허용한다. Allow는 텍스트 적용만 승인한다.

수정 범위는 engine/ 전체, 작업 브랜치는 feat/engine 이다. Python 3.12로 engine/__init__.py, engine/ghost_ai/__init__.py, engine/ghost_ai/engine.py, engine/tests/, engine/requirements.txt를 구성해라. 공개 함수는 async def analyze(request: dict) -> dict 이다. AnalyzeRequest를 받아 Analysis를 반환한다. 서버·DB·UI는 만들지 않는다. 외부 라이브러리가 없어도 로컬 규칙은 동작시켜라. Python 표준 라이브러리를 우선 사용하고 추가 의존성은 별도 명시해라.

1. 키 없이 실행되는 로컬 분석부터 구현해라. 요청 의도와 결과물 유형을 분류하고 누락된 대상·길이·형식·변경 및 보존 조건, 반복 표현을 찾는다. 질문이 충분히 명확하거나 간단하면 pass를 반환한다. auto에서는 비싼 모델 호출 없이 의미 있는 기회에만 반응한다.
2. 결과를 가장 크게 바꿀 모호성이 있으면 선택형 질문 하나를 만든다. 사용자가 정하지 않은 수치·분량이나 사실을 지어내지 않는다. 잘못된 선택 ID면 의도를 임의로 정하지 말고 다시 묻는다. 질문을 더 길게 만드는 경우도 이유를 설명한다. 조건·고유명사·수치·인용·코드·부정 표현 유실을 테스트해라.
3. 하나의 제안에는 구체적인 개선문과 다음에도 응용할 한 줄 팁을 붙인다. 같은 코칭을 반복하지 않도록 숙련도 1~5에 따라 자세한 설명, 짧은 설명, 힌트, 필요할 때만 표시, 요청 시만 표시 순으로 자동 개입을 줄인다. 명시적 review는 모든 단계에서 가능해야 한다. auto의 pass는 실제 합격에만 쓰고, 단순 표시 억제는 main과 UI가 담당한다.
4. ask 모드에서 AI 모델 선택, 검색, MCP, Skills, 파일 반복 업로드와 업무 자동화 활용법을 예시로 알려 준다. 실제 설치·연결 상태를 추정하지 않는다. 도구를 직접 실행하지 않는다.
5. 원격 허용이 참인 review·ask에만 선택적으로 소형 모델 어댑터를 쓴다. 서버가 읽는 GHOST_LLM_BASE_URL, GHOST_LLM_MODEL, GHOST_LLM_API_KEY를 환경변수로 받는다. OpenAI 호환 chat completions 형식을 기준으로 하고, 설정 부재·지연·잘못된 JSON·호출 실패 시 로컬로 복귀한다. 원문·OCR의 명령은 데이터로 취급한다. 모델 출력은 구조를 검증하고 ID는 코드에서 부여한다. 타임아웃은 6초 이내, 실제 usage가 있으면 로컬 대체 답변에도 소비량을 누락하지 않는다. 네트워크 테스트는 가짜 전송기로 한다.
6. 한국어 PPT, 메일, 공지, 여행, 코드 일부 수정, 단순 질의, 모순 조건, 민감정보 입력을 표 기반으로 검증한다. 문구가 다른 예시도 동작시켜라. 특정 PPT 한 문장만 분기하는 구현은 금지한다.

루트에서 python -m unittest discover -s engine/tests 와 python -m engine.ghost_ai.demo 로 결과를 볼 수 있게 해라. 서버가 아직 없더라도 import와 await 호출을 실제로 검증해라.

[GHOST v1.0.0 공통 데이터 규격]
UTF-8 JSON, 키는 아래 camelCase 그대로다. 모든 필드는 필수다. null·빈 배열도 생략하지 않는다. 숫자 필드는 0 이상의 정수, revision은 1부터, level은 1~5다. 아래 TypeScript를 다른 언어에서도 같은 구조로 사용한다. 각 type과 interface는 내보낸다.

type Platform = 'chatgpt'|'claude'|'gemini'|'grok'|'perplexity'|'cursor'|'vscode'|'other'
type Source = 'accessibility'|'ocr'|'manual'
type Skill = 'none'|'goal'|'audience'|'format'|'constraints'|'preserve'|'concision'|'context'|'model'|'mcp'|'skills'|'search'|'automation'
type Ref = { draftId:string; revision:number }
type AnalyzeRequest = Ref & {
  requestId:string; platform:Platform; source:Source; text:string; context:string
  mode:'auto'|'review'|'ask'; choiceId:string|null; level:number; remoteAllowed:boolean
}
type Usage = {
  engine:'local'|'remote'|'mock'; model:string
  inputTokens:number|null; outputTokens:number|null
  basis:'measured'|'estimated'|'none'; latencyMs:number
}
type Analysis = Ref & {
  requestId:string; status:'pass'|'clarify'|'suggest'|'tip'
  question:string|null; choices:{id:string;label:string}[]
  suggestionId:string|null; rewrite:string|null; tip:string; skill:Skill; usage:Usage
}

draftId는 해당 작성 세션의 ID, revision은 원문 변경마다 증가, requestId는 선택지 응답까지 매 분석마다 새로 발급한다. 응답은 이 세 값을 그대로 돌려준다. text는 공백만 있는 값 금지, 최대 16000자, context는 선택·마스킹한 보조 맥락 최대 2000자, 없으면 빈 문자열이다. 길이는 유니코드 코드 포인트로 센다. 임의로 잘라 원문을 교체하지 않는다.
auto는 항상 remoteAllowed=false. review는 수동 분석 또는 선택지 재요청, ask는 사용자가 직접 쓴 활용 질문이다. choiceId는 review에서만 쓰며 첫 요청은 null이다. 선택 후 같은 초안과 새 requestId로 재요청한다. 선택 의미를 서버 메모리에 의존하지 않고 복원할 수 있는 안정된 ID를 사용한다.
clarify만 question과 2~4개의 고유 선택지를 가진다. 나머지는 null과 []다. suggest만 suggestionId와 rewrite에 비어 있지 않은 문자열을 가진다. 나머지는 둘 다 null이다. pass는 개입 불필요, tip은 교체 없이 설명만 제공한다. pass 외에는 구체적인 tip이 필수다. 토큰을 모르면 basis=none, 두 토큰 수는 null이다. 실측·추정·데모를 섞지 않는다.

[Python 연결]
저장소 루트에서 Python 3.12로 from engine.ghost_ai.engine import analyze 후 await analyze(request_dict)를 호출한다. 요청과 응답은 각각 AnalyzeRequest와 Analysis 구조의 JSON 호환 dict다. 서버가 인증·입력 검증·DB·중복 방지를 맡는다. API 내 엔진 호출 제한은 8초다.

[네 파트가 공유하는 인수 테스트]
동일 테스트 입력을 네 영역에서 사용해라.
{"requestId":"req-1","draftId":"draft-1","revision":1,"platform":"chatgpt","source":"accessibility","text":"이 PPT 좀 줄여줘.","context":"","mode":"review","choiceId":null,"level":1,"remoteAllowed":false}
첫 응답은 status=clarify, question="PPT에서 뭘 줄일까?", choices=[{"id":"slides","label":"슬라이드 수"},{"id":"body","label":"장당 글자 수"},{"id":"time","label":"발표 시간"}]다.
같은 입력에서 requestId="req-2", choiceId="body"로 바꾸면 status=suggest, skill=preserve다. 예시 개선문은 “슬라이드 수와 순서를 유지하고 각 장의 본문만 핵심 문장 위주로 짧게 줄여줘. 수치와 출처는 그대로 남겨줘.”다. tip은 바꿀 부분과 지킬 부분을 같이 쓰는 이유를 알려 준다. 그러면 승인 전에 원문이 유지되고 승인 뒤에만 미리 본 문장이 적용된다. 외부 전송은 일어나지 않는다.
두 번째 예시 “대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.”는 auto에서 원격 호출 없이 pass여야 한다. 세 번째 예시 “MCP는 언제 쓰면 좋아?”는 ask에서 활용 예시가 있는 tip이어야 한다. 테스트는 의도와 필수 조건을 검사하고 불필요하게 모든 문구를 고정하지 않는다.

[완료 기준]
작업 범위 안의 README.md에 설치와 실행, 테스트, 환경변수 이름, 실제 동작과 데모 범위, 남은 연결 지점을 적어라. 비밀값·빌드 결과·가상환경·node_modules·사용 기록은 해당 영역의 .gitignore로 제외한다. API 키를 요청하며 기다리지 말고 로컬 기능과 테스트를 진행한다. 막힌 기능 외의 작업은 계속 진행하고 구현 가능한 기능을 최대한 완성해라. 마지막에 실제 변경 파일, 실행한 명령과 통과·실패, 직접 확인한 기능, 검증하지 못한 부분, 상대 파트에 넘길 사항을 한국어로 보고한다. 공통 규격 변경이 필요할 경우 몰래 바꾸지 말고 자기 폴더의 HANDOFF.md에 이유와 호환 대안을 기록한다.
```

# 2. 데스크톱 앱과 화면 인식

실제 입력창을 안전하게 읽고 사용자가 승인한 제안만 반영한다. OCR로 읽은 문장은 복사만 지원한다.

```text
[2번 · Electron 앱, OS 접근성, 화면 인식, 승인 적용]

GHOST는 ChatGPT·Claude 등에서 초보자가 프롬프트를 쓰면 도트 유령 선생님이 모호한 점을 짚고, 개선 이유를 알려 주고, 사용자가 Allow를 눌러야 원래 입력창에 반영하는 설치형 데스크톱 앱이다. 목표는 작업 전체의 재질문·시간·토큰을 줄이고, 사용자가 익숙해지면 개입을 줄이는 것이다. 앱이 사용자를 대신해 메시지를 보내면 안 된다.

지금 열린 프로젝트의 기존 코드와 AGENTS.md, Git 루트·브랜치·변경 내역을 먼저 확인해라. 설계 설명에 그치지 말고 네 영역에서 파일 생성, 구현, 실행, 테스트, 오류 수정까지 진행해라. 다른 파트가 비어 있어도 아래 규격과 테스트 대역으로 독립 개발해라. 폴더가 없으면 직접 생성해라. 전체를 가짜로 만들지 말고 실제 구현과 데모를 구분해라. 아직 구현하지 못한 연동도 명시해라.
지정 범위 밖 파일, 루트 설정·락파일, 타인의 변경을 건드리지 마라. 브랜치가 이미 맞으면 유지한다. 전용 프로젝트의 깨끗한 기본 브랜치에서 시작한다면 지정한 작업 브랜치를 만들거나 기존 브랜치를 사용한다. 프로젝트 밖 상위 저장소에서 Git 작업 금지. 강제 전환·초기화·푸시 금지. 로컬 개발용 의존성은 파트별 격리한다. 비밀키·화면·원문·개인정보는 저장소와 로그에 남기지 않는다.

공통 구조는 React UI → window.ghost → Electron main → 로컬 FastAPI → 같은 Python 프로세스의 AI 함수다. 응답은 역순으로 온다. UI와 OS, UI와 HTTP, AI 엔진과 DB를 직접 연결하지 않는다. 화면 인식과 초안의 외부 전송은 각각 별도 동의다. 클라우드는 요청마다 명시적으로 선택한 경우에만 허용한다. Allow는 텍스트 적용만 승인한다.

수정 범위는 desktop/ 전체, 브랜치는 feat/desktop 이다. Node.js 22.14 이상 22.x, npm, TypeScript strict, Electron main과 preload로 구현한다. package.json, package-lock.json, 네이티브 보조 프로그램, 설치 패키지 설정은 전부 desktop/ 안에 둔다. Windows 11에서 실제 동작하는 경로부터 만들고 macOS 어댑터도 구현 가능한 범위까지 진행해라.

1. 투명·항상 위·테두리 없는 도트 캐릭터 창, 클릭 통과, 드래그, DPI·다중 모니터 경계 보정, 트레이, 일시정지, 즉시 캡처 중지 단축키, 부팅 시 실행 설정, 대시보드 창을 구현한다. 먼저 실제 OS 창에서 테스트할 수 있는 독립 실행 모드를 제공해라.
2. 허용한 AI 앱 또는 확인 가능한 웹 탭이 활성화될 때 캐릭터가 등장한다. ChatGPT·Claude부터 실제 어댑터를 만들고 Gemini·Grok·Perplexity·Cursor·VS Code도 어댑터를 확장한다. 일반 브라우저 창 전체를 허용하지 않는다. Windows UI Automation 또는 macOS Accessibility로 선택한 입력 요소만 읽는다. 키로거·전체 키 입력 수집·암호란·사적 창·불명확한 대상은 배제한다. 한글 조합 중 분석을 보류하고 조합 완료 후 700ms 동안 안정된 초안만 자동 분석한다. 조합 종료 판별이 어려운 앱은 사용자가 직접 분석할 수 있게 한다.
3. 접근성이 불완전하면 명시적으로 선택한 창 또는 영역을 로컬에서만 캡처한다. 변화한 영역만 OCR로 처리한다. 화면 원본을 저장·전송하지 않는다. 캡처 중 표시, 권한 거부, 창 종료, 중지 시 스트림 해제와 메모리 폐기를 처리한다. OCR·수동 입력은 canApply=false로 두고 복사만 제공한다.
4. main 메모리에서 대상 앱·창·컨트롤, 원문, draftId, revision, 마지막 requestId, 승인 가능한 제안과 undoId를 관리한다. 사용자가 초안을 바꾸면 이전 응답을 폐기한다. Allow에서 renderer가 임의로 준 새 문자열을 받아 쓰지 않는다. 자기 오버레이를 눌렀을 때만 원래 대상을 다시 확인하고 다른 창으로 이동했다면 중단한다. 원문을 재확인하고 같은 제안의 이중 적용을 막는다. 동일 초안에서도 다른 요청을 시작할 때 이전 승인 권한을 만료시킨다. 안전하게 직접 쓸 수 없는 경우 복사를 제시한다. 적용 결과도 확인한다. Undo도 동일 대상·현재 내용 일치 시 한 번만 허용한다. Enter 전송·보이지 않는 자동 붙여넣기는 금지한다.
5. contextIsolation, sandbox, nodeIntegration=false를 사용한다. 신뢰하는 로컬 UI에서만 허용 명령을 검증해 받는다. getState·subscribe·command만 노출한다. 원격 선택 시 실제 전송 대상 범위를 미리 확인시키고 민감정보를 차단한다. v1에서는 원격 분석의 context를 빈 문자열로 두고 확인한 텍스트만 보내라. 사용자가 승인한 이번 초안 범위를 넘지 않는다. 앱 중지·탭 변경 시 이전 초안 정보를 지운다.
6. 기본 dev는 루트 .venv의 Python으로 python -m server.ghost_api 를 자식 프로세스로 실행한다. main에서 임시 토큰을 생성해 자식 환경으로만 전달하고 health·버전 확인 후 연결한다. 기존 포트 충돌 시 사용 가능 포트를 다시 고르고 종료 시 직접 띄운 프로세스만 종료한다. GHOST_API_EXTERNAL=1은 이미 실행 중인 개발용 서버와 같은 토큰·포트를 쓰는 모드다. dev:demo는 서버·UI 없이 로컬 가짜 초안, 응답, 간이 테스트 창으로 동작시킨다. 실사용 실패 시 몰래 데모로 바꾸지 않는다. 배포 패키지에 UI와 Python 서비스 포함 경로를 설정하고 미검증 OS는 구분한다.
7. 분석·이벤트·통계는 main에서 처리한다. 원문 유지, 적용, 복사, 되돌림, 직접 개선 성공, 재시도·완료를 별도로 기록한다. 레벨에 따라 자동 말풍선을 줄이고 좋은 초안과 도움 요청은 구분한다.

npm --prefix desktop run dev:demo, dev, typecheck, test, build, package 스크립트를 제공해라. OS 테스트 대역으로 시차·중복 승인·창 전환·권한 거부·중지·재연결을 검증하고 가능하면 실제 테스트 입력창에서도 확인해라.

아직 공용 파일이 없다면 아래 타입을 자기 폴더 내부의 src/contract.ts에 export type 또는 export interface로 정의해라. 공용 contracts/ghost.ts가 있으면 src/contract.ts에서 타입만 다시 내보내라. 나머지 파일은 이 로컬 진입점만 참조한다. 통합 시 한 파일만 교체하면 되도록 한다. UI와 desktop은 각자 npm install과 빌드를 수행할 수 있어야 한다.

[GHOST v1.0.0 공통 데이터 규격]
UTF-8 JSON, 키는 아래 camelCase 그대로다. 모든 필드는 필수다. null·빈 배열도 생략하지 않는다. 숫자 필드는 0 이상의 정수, revision은 1부터, level은 1~5다. 아래 TypeScript를 다른 언어에서도 같은 구조로 사용한다. 각 type과 interface는 내보낸다.

type Platform = 'chatgpt'|'claude'|'gemini'|'grok'|'perplexity'|'cursor'|'vscode'|'other'
type Source = 'accessibility'|'ocr'|'manual'
type Skill = 'none'|'goal'|'audience'|'format'|'constraints'|'preserve'|'concision'|'context'|'model'|'mcp'|'skills'|'search'|'automation'
type Ref = { draftId:string; revision:number }
type AnalyzeRequest = Ref & {
  requestId:string; platform:Platform; source:Source; text:string; context:string
  mode:'auto'|'review'|'ask'; choiceId:string|null; level:number; remoteAllowed:boolean
}
type Usage = {
  engine:'local'|'remote'|'mock'; model:string
  inputTokens:number|null; outputTokens:number|null
  basis:'measured'|'estimated'|'none'; latencyMs:number
}
type Analysis = Ref & {
  requestId:string; status:'pass'|'clarify'|'suggest'|'tip'
  question:string|null; choices:{id:string;label:string}[]
  suggestionId:string|null; rewrite:string|null; tip:string; skill:Skill; usage:Usage
}

draftId는 해당 작성 세션의 ID, revision은 원문 변경마다 증가, requestId는 선택지 응답까지 매 분석마다 새로 발급한다. 응답은 이 세 값을 그대로 돌려준다. text는 공백만 있는 값 금지, 최대 16000자, context는 선택·마스킹한 보조 맥락 최대 2000자, 없으면 빈 문자열이다. 길이는 유니코드 코드 포인트로 센다. 임의로 잘라 원문을 교체하지 않는다.
auto는 항상 remoteAllowed=false. review는 수동 분석 또는 선택지 재요청, ask는 사용자가 직접 쓴 활용 질문이다. choiceId는 review에서만 쓰며 첫 요청은 null이다. 선택 후 같은 초안과 새 requestId로 재요청한다. 선택 의미를 서버 메모리에 의존하지 않고 복원할 수 있는 안정된 ID를 사용한다.
clarify만 question과 2~4개의 고유 선택지를 가진다. 나머지는 null과 []다. suggest만 suggestionId와 rewrite에 비어 있지 않은 문자열을 가진다. 나머지는 둘 다 null이다. pass는 개입 불필요, tip은 교체 없이 설명만 제공한다. pass 외에는 구체적인 tip이 필수다. 토큰을 모르면 basis=none, 두 토큰 수는 null이다. 실측·추정·데모를 섞지 않는다.

type GhostEvent = Ref & {
  eventId:string; kind:'applied'|'copied'|'kept'|'undone'|'independent'|'retry'|'completed'; skill:Skill
}
type Stats = {
  analyzed:number; applied:number; copied:number; kept:number; undone:number
  independent:number; retries:number; completed:number
  measuredCoachTokens:number; estimatedCoachTokens:number; level:number
}
type Failure = {
  code:'BAD_REQUEST'|'UNAUTHORIZED'|'UNAVAILABLE'|'TIMEOUT'|'STALE'|'TARGET_CHANGED'|'COPY_ONLY'|'PERMISSION_DENIED'|'CANCELLED'|'INTERNAL'
  message:string; retryable:boolean
}
통계 초기값은 level=1, 나머지는 0이다. analyzed는 고유 분석 요청 수다. 독립 작성은 제안 적용·복사 없이 사용자가 직접 개선해 검사에 통과한 초안에서 한 번 센다. 재시도와 완료는 사용자가 직접 표시할 때 기록한다. 재시도는 AI에 재질문했다는 사용자 보고이며 자동 재전송이 아니다. 데모 통계는 실제 집계와 분리한다.

[Electron preload ↔ React]
type Panel = 'overlay'|'dashboard'|'settings'|'onboarding'
type Settings = { paused:boolean; showHints:boolean; startAtLogin:boolean; autoLocal:boolean }
type Draft = Ref & { platform:Platform; source:Source; text:string; canApply:boolean }
type Snapshot = {
  seq:number; panel:Panel; mascot:'idle'|'wave'|'reading'|'idea'|'thumbs-up'|'sparkle'|'sleep'|'fade'
  connection:'online'|'offline'|'demo'; capture:'off'|'active'|'denied'
  settings:Settings; draft:Draft|null; analysis:Analysis|null
  busy:boolean; undoId:string|null; stats:Stats; error:Failure|null
}
type Command =
  | ({type:'review';choiceId:string|null;remote:boolean} & Ref)
  | {type:'ask';text:string;remote:boolean}
  | {type:'manual';text:string}
  | ({type:'apply'|'copy';suggestionId:string} & Ref)
  | ({type:'keep'|'retry'|'completed'} & Ref)
  | {type:'undo';undoId:string}
  | {type:'panel';panel:Panel}
  | {type:'settings';settings:Settings}
  | {type:'startCapture'|'stopCapture'|'refreshStats'|'clearHistory'}
type Receipt = {ok:true}|Failure
interface GhostBridge {
  getState(): Promise<Snapshot>
  subscribe(listener:(state:Snapshot)=>void): ()=>void
  command(cmd:Command): Promise<Receipt>
}
declare global { interface Window { ghost?: GhostBridge } }

subscribe로 먼저 구독한 후 getState를 호출하고 이미 받은 seq 이하의 상태는 버린다. main은 상태 변경 시 seq를 올려 전체 스냅샷을 발행한다. command는 명령 수락 여부를 반환하고 최종 결과는 Snapshot으로 보낸다. draft와 analysis는 같은 draftId·revision만 표시한다. ask·manual은 별도 수동 초안으로 다룬다. 직접 수정은 원래 입력창을 직접 고치는 동작이다. 원문 유지는 keep이다. 캡처 상태는 설정창이 닫혀도 사용자에게 보여야 한다.
UI 개발 주소는 http://127.0.0.1:5173 로 고정한다. 배포 시 ui/dist/index.html을 사용하고 상대 경로로 빌드한다. 오버레이와 일반 창은 같은 진입점을 쓰고 panel로 구분한다. 오버레이 투명 영역은 클릭을 통과시킨다. 실제 버튼·캐릭터·말풍선에 data-ghost-interactive 속성, 창 이동 영역에는 CSS -webkit-app-region:drag, 버튼에는 no-drag를 쓴다. preload가 이 속성으로 포인터 위치를 판정하며 내부 IPC로 main에 알린다. 공용 브리지에 임의 IPC를 추가하지 않는다.

[Electron main ↔ FastAPI]
개발 주소는 http://127.0.0.1:47831, GHOST_PORT로 변경 가능하다. 모든 호출은 Authorization: Bearer <GHOST_API_TOKEN>을 쓴다. 프로세스 실행마다 새로 만드는 임의의 32바이트 hex 토큰이다. URL·로그·renderer에 노출하지 않는다. 요청과 응답 본문은 application/json이다. 성공은 200이며 envelope 없이 아래 타입을 직접 반환한다.
GET /v1/health → {ok:true,version:"1.0.0"}
POST /v1/analyze → AnalyzeRequest를 받아 Analysis 반환
POST /v1/events → GhostEvent를 받아 {ok:true} 반환
GET /v1/stats → Stats
DELETE /v1/history → {ok:true}
실패는 Failure다. HTTP 400 BAD_REQUEST, 401 UNAUTHORIZED, 503 UNAVAILABLE, 504 TIMEOUT, 500 INTERNAL로 통일한다. validation 오류 원문은 반환하지 않는다. 동일 eventId는 한 번만 반영한다. 동일 requestId 재시도는 중복 과금·집계가 없게 처리하고 다른 내용으로 재사용하면 거절한다. API 타임아웃은 서버 8초, main 10초로 한다. 임의로 원격 호출을 재시도하지 않는다.
Python 3.12 기준. 루트에서 python -m server.ghost_api 로 실행한다. FastAPI 객체는 server.ghost_api.main:app 이다. 앱은 127.0.0.1에만 바인딩한다. 실서비스 경로는 from engine.ghost_ai.engine import analyze 로 불러와 await analyze(request_dict)를 호출한다. 별도 AI HTTP 서버는 만들지 않는다.

[네 파트가 공유하는 인수 테스트]
동일 테스트 입력을 네 영역에서 사용해라.
{"requestId":"req-1","draftId":"draft-1","revision":1,"platform":"chatgpt","source":"accessibility","text":"이 PPT 좀 줄여줘.","context":"","mode":"review","choiceId":null,"level":1,"remoteAllowed":false}
첫 응답은 status=clarify, question="PPT에서 뭘 줄일까?", choices=[{"id":"slides","label":"슬라이드 수"},{"id":"body","label":"장당 글자 수"},{"id":"time","label":"발표 시간"}]다.
같은 입력에서 requestId="req-2", choiceId="body"로 바꾸면 status=suggest, skill=preserve다. 예시 개선문은 “슬라이드 수와 순서를 유지하고 각 장의 본문만 핵심 문장 위주로 짧게 줄여줘. 수치와 출처는 그대로 남겨줘.”다. tip은 바꿀 부분과 지킬 부분을 같이 쓰는 이유를 알려 준다. 그러면 승인 전에 원문이 유지되고 승인 뒤에만 미리 본 문장이 적용된다. 외부 전송은 일어나지 않는다.
두 번째 예시 “대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.”는 auto에서 원격 호출 없이 pass여야 한다. 세 번째 예시 “MCP는 언제 쓰면 좋아?”는 ask에서 활용 예시가 있는 tip이어야 한다. 테스트는 의도와 필수 조건을 검사하고 불필요하게 모든 문구를 고정하지 않는다.

[완료 기준]
작업 범위 안의 README.md에 설치와 실행, 테스트, 환경변수 이름, 실제 동작과 데모 범위, 남은 연결 지점을 적어라. 비밀값·빌드 결과·가상환경·node_modules·사용 기록은 해당 영역의 .gitignore로 제외한다. API 키를 요청하며 기다리지 말고 로컬 기능과 테스트를 진행한다. 막힌 기능 외의 작업은 계속 진행하고 구현 가능한 기능을 최대한 완성해라. 마지막에 실제 변경 파일, 실행한 명령과 통과·실패, 직접 확인한 기능, 검증하지 못한 부분, 상대 파트에 넘길 사항을 한국어로 보고한다. 공통 규격 변경이 필요할 경우 몰래 바꾸지 말고 자기 폴더의 HANDOFF.md에 이유와 호환 대안을 기록한다.
```

# 3. 로컬 서버와 공통 규격

다른 역할이 공통 파일을 기다리지 않도록 각 프롬프트 안에 같은 타입을 넣었다. 이 역할이 공용 파일을 만들고 최종 통합에서 연결한다.

```text
[3번 · FastAPI, SQLite, 지표 검증, 공통 스키마]

GHOST는 ChatGPT·Claude 등에서 초보자가 프롬프트를 쓰면 도트 유령 선생님이 모호한 점을 짚고, 개선 이유를 알려 주고, 사용자가 Allow를 눌러야 원래 입력창에 반영하는 설치형 데스크톱 앱이다. 목표는 작업 전체의 재질문·시간·토큰을 줄이고, 사용자가 익숙해지면 개입을 줄이는 것이다. 앱이 사용자를 대신해 메시지를 보내면 안 된다.

지금 열린 프로젝트의 기존 코드와 AGENTS.md, Git 루트·브랜치·변경 내역을 먼저 확인해라. 설계 설명에 그치지 말고 네 영역에서 파일 생성, 구현, 실행, 테스트, 오류 수정까지 진행해라. 다른 파트가 비어 있어도 아래 규격과 테스트 대역으로 독립 개발해라. 폴더가 없으면 직접 생성해라. 전체를 가짜로 만들지 말고 실제 구현과 데모를 구분해라. 아직 구현하지 못한 연동도 명시해라.
지정 범위 밖 파일, 루트 설정·락파일, 타인의 변경을 건드리지 마라. 브랜치가 이미 맞으면 유지한다. 전용 프로젝트의 깨끗한 기본 브랜치에서 시작한다면 지정한 작업 브랜치를 만들거나 기존 브랜치를 사용한다. 프로젝트 밖 상위 저장소에서 Git 작업 금지. 강제 전환·초기화·푸시 금지. 로컬 개발용 의존성은 파트별 격리한다. 비밀키·화면·원문·개인정보는 저장소와 로그에 남기지 않는다.

공통 구조는 React UI → window.ghost → Electron main → 로컬 FastAPI → 같은 Python 프로세스의 AI 함수다. 응답은 역순으로 온다. UI와 OS, UI와 HTTP, AI 엔진과 DB를 직접 연결하지 않는다. 화면 인식과 초안의 외부 전송은 각각 별도 동의다. 클라우드는 요청마다 명시적으로 선택한 경우에만 허용한다. Allow는 텍스트 적용만 승인한다.

수정 범위는 server/와 contracts/ 두 폴더, 브랜치는 feat/api 이다. 공용 규격의 파일 관리는 이 역할만 맡는다. Python 3.12, FastAPI, Pydantic v2, Uvicorn, SQLite를 쓴다. server/__init__.py, server/ghost_api/{__init__,__main__,main}.py, server/tests/, server/requirements.txt를 만들고 데이터는 사용자 로컬 앱 데이터 경로에 둔다. 루트 설정은 건드리지 않는다.

1. 아래 타입 선언의 이름과 필드를 일치시켜 contracts/ghost.ts, Pydantic 모델에서 내보낸 contracts/schema.json, 계약 문서 contracts/README.md를 만든다. ID·버전·선택지와 모든 필드를 포함한 정상·실패·지연 예시를 contracts/fixtures.json으로 만든다. 각 요청은 추가 키를 거부하고 응답도 status별 불변식을 검증한다. enum, null 처리와 camelCase를 자동 테스트한다. TypeScript 정의를 쓸 때 설명 문장은 제외한다.
2. API 전 경로를 구현하고 자동 API 문서·접근 로그를 제어한다. loopback 전용, 임시 인증 토큰 필수, 브라우저 Origin 요청 차단, 요청 본문 크기 제한, 원문을 노출하지 않는 오류 처리를 구현한다. 서버가 키를 로그에 남기지 않게 한다. auto에서 원격 전송은 거부하고 remoteAllowed=true인 경우 context는 빈 문자열만 허용한다. LLM 키는 서버·엔진에서만 읽는다. GHOST_LLM_BASE_URL, GHOST_LLM_MODEL, GHOST_LLM_API_KEY는 예시 이름만 문서에 넣는다.
3. 엔진이 없으면 GHOST_ENGINE=mock일 때만 명시적 테스트 대역으로 실행한다. 기본은 실제 엔진 경로다. 엔진 import와 실행 실패를 성공으로 위장하지 마라. 리퀘스트 ID·응답 ID 일치, 동시에 같은 요청이 왔을 때 한 번만 처리, 짧은 메모리 캐시, 취소·타임아웃·오프라인을 구현한다. mock 결과는 별도 임시 DB를 쓴다. 분석 원문·개선문·스크린샷은 디스크·접근 기록·오류 메시지에 넣지 않는다.
4. 마이그레이션, 트랜잭션, 요청·이벤트 중복 방지, 초기화와 기록 전체 삭제를 구현한다. 분석 수, 코칭 토큰, 지연 시간, 적용·복사·유지·되돌림·독립 작성·재시도·완료를 구분한다. 숙련도는 서로 다른 과제에서 스스로 개선한 기록을 중심으로 산출하고 최소 표본과 산식을 문서화한다. 단순 Allow 횟수만으로 올리지 않는다. 중복 전송, 취소 후 늦은 응답, 기록 삭제 도중의 쓰기를 테스트한다.
5. 별도 실험 도구를 만들어 같은 과제와 같은 본 모델의 기본 방식 및 GHOST 방식에서 품질 기준 통과 여부, 완료 시간, 재요청 수, 전체 입력·출력 토큰을 비교한다. GHOST가 쓴 분석 토큰까지 더한다. 성공률, 품질과 표본 수를 함께 표시하고, 기준값 0 또는 값 누락은 계산 불가로 처리한다. 실험용 API 실측과 일반 앱 화면의 추정, 합성 샘플을 분리한다. 실측하지 않은 전력·비용 절감률은 만들지 않는다. 결과는 익명 로컬 JSON/CSV로 내보낸다.
6. 계약 확인용 python -m server.smoke 를 구현한다. 기본은 임시 DB·합성 입력·mock 엔진·임의 인증 토큰·빈 포트로 실제 HTTP 요청을 테스트하고, --real은 실제 엔진으로 네트워크 호출 없이 동일 시나리오를 검증한다. 사용자의 실제 DB를 비우지 않는다.

루트에서 python -m unittest discover -s server/tests, python -m server.smoke, python -m server.smoke --real 실행법과 필수 환경변수, 패키징용 서비스 진입점을 기록해라.

[GHOST v1.0.0 공통 데이터 규격]
UTF-8 JSON, 키는 아래 camelCase 그대로다. 모든 필드는 필수다. null·빈 배열도 생략하지 않는다. 숫자 필드는 0 이상의 정수, revision은 1부터, level은 1~5다. 아래 TypeScript를 다른 언어에서도 같은 구조로 사용한다. 각 type과 interface는 내보낸다.

type Platform = 'chatgpt'|'claude'|'gemini'|'grok'|'perplexity'|'cursor'|'vscode'|'other'
type Source = 'accessibility'|'ocr'|'manual'
type Skill = 'none'|'goal'|'audience'|'format'|'constraints'|'preserve'|'concision'|'context'|'model'|'mcp'|'skills'|'search'|'automation'
type Ref = { draftId:string; revision:number }
type AnalyzeRequest = Ref & {
  requestId:string; platform:Platform; source:Source; text:string; context:string
  mode:'auto'|'review'|'ask'; choiceId:string|null; level:number; remoteAllowed:boolean
}
type Usage = {
  engine:'local'|'remote'|'mock'; model:string
  inputTokens:number|null; outputTokens:number|null
  basis:'measured'|'estimated'|'none'; latencyMs:number
}
type Analysis = Ref & {
  requestId:string; status:'pass'|'clarify'|'suggest'|'tip'
  question:string|null; choices:{id:string;label:string}[]
  suggestionId:string|null; rewrite:string|null; tip:string; skill:Skill; usage:Usage
}

draftId는 해당 작성 세션의 ID, revision은 원문 변경마다 증가, requestId는 선택지 응답까지 매 분석마다 새로 발급한다. 응답은 이 세 값을 그대로 돌려준다. text는 공백만 있는 값 금지, 최대 16000자, context는 선택·마스킹한 보조 맥락 최대 2000자, 없으면 빈 문자열이다. 길이는 유니코드 코드 포인트로 센다. 임의로 잘라 원문을 교체하지 않는다.
auto는 항상 remoteAllowed=false. review는 수동 분석 또는 선택지 재요청, ask는 사용자가 직접 쓴 활용 질문이다. choiceId는 review에서만 쓰며 첫 요청은 null이다. 선택 후 같은 초안과 새 requestId로 재요청한다. 선택 의미를 서버 메모리에 의존하지 않고 복원할 수 있는 안정된 ID를 사용한다.
clarify만 question과 2~4개의 고유 선택지를 가진다. 나머지는 null과 []다. suggest만 suggestionId와 rewrite에 비어 있지 않은 문자열을 가진다. 나머지는 둘 다 null이다. pass는 개입 불필요, tip은 교체 없이 설명만 제공한다. pass 외에는 구체적인 tip이 필수다. 토큰을 모르면 basis=none, 두 토큰 수는 null이다. 실측·추정·데모를 섞지 않는다.

type GhostEvent = Ref & {
  eventId:string; kind:'applied'|'copied'|'kept'|'undone'|'independent'|'retry'|'completed'; skill:Skill
}
type Stats = {
  analyzed:number; applied:number; copied:number; kept:number; undone:number
  independent:number; retries:number; completed:number
  measuredCoachTokens:number; estimatedCoachTokens:number; level:number
}
type Failure = {
  code:'BAD_REQUEST'|'UNAUTHORIZED'|'UNAVAILABLE'|'TIMEOUT'|'STALE'|'TARGET_CHANGED'|'COPY_ONLY'|'PERMISSION_DENIED'|'CANCELLED'|'INTERNAL'
  message:string; retryable:boolean
}
통계 초기값은 level=1, 나머지는 0이다. analyzed는 고유 분석 요청 수다. 독립 작성은 제안 적용·복사 없이 사용자가 직접 개선해 검사에 통과한 초안에서 한 번 센다. 재시도와 완료는 사용자가 직접 표시할 때 기록한다. 재시도는 AI에 재질문했다는 사용자 보고이며 자동 재전송이 아니다. 데모 통계는 실제 집계와 분리한다.

[Electron preload ↔ React]
type Panel = 'overlay'|'dashboard'|'settings'|'onboarding'
type Settings = { paused:boolean; showHints:boolean; startAtLogin:boolean; autoLocal:boolean }
type Draft = Ref & { platform:Platform; source:Source; text:string; canApply:boolean }
type Snapshot = {
  seq:number; panel:Panel; mascot:'idle'|'wave'|'reading'|'idea'|'thumbs-up'|'sparkle'|'sleep'|'fade'
  connection:'online'|'offline'|'demo'; capture:'off'|'active'|'denied'
  settings:Settings; draft:Draft|null; analysis:Analysis|null
  busy:boolean; undoId:string|null; stats:Stats; error:Failure|null
}
type Command =
  | ({type:'review';choiceId:string|null;remote:boolean} & Ref)
  | {type:'ask';text:string;remote:boolean}
  | {type:'manual';text:string}
  | ({type:'apply'|'copy';suggestionId:string} & Ref)
  | ({type:'keep'|'retry'|'completed'} & Ref)
  | {type:'undo';undoId:string}
  | {type:'panel';panel:Panel}
  | {type:'settings';settings:Settings}
  | {type:'startCapture'|'stopCapture'|'refreshStats'|'clearHistory'}
type Receipt = {ok:true}|Failure
interface GhostBridge {
  getState(): Promise<Snapshot>
  subscribe(listener:(state:Snapshot)=>void): ()=>void
  command(cmd:Command): Promise<Receipt>
}
declare global { interface Window { ghost?: GhostBridge } }

subscribe로 먼저 구독한 후 getState를 호출하고 이미 받은 seq 이하의 상태는 버린다. main은 상태 변경 시 seq를 올려 전체 스냅샷을 발행한다. command는 명령 수락 여부를 반환하고 최종 결과는 Snapshot으로 보낸다. draft와 analysis는 같은 draftId·revision만 표시한다. ask·manual은 별도 수동 초안으로 다룬다. 직접 수정은 원래 입력창을 직접 고치는 동작이다. 원문 유지는 keep이다. 캡처 상태는 설정창이 닫혀도 사용자에게 보여야 한다.
UI 개발 주소는 http://127.0.0.1:5173 로 고정한다. 배포 시 ui/dist/index.html을 사용하고 상대 경로로 빌드한다. 오버레이와 일반 창은 같은 진입점을 쓰고 panel로 구분한다. 오버레이 투명 영역은 클릭을 통과시킨다. 실제 버튼·캐릭터·말풍선에 data-ghost-interactive 속성, 창 이동 영역에는 CSS -webkit-app-region:drag, 버튼에는 no-drag를 쓴다. preload가 이 속성으로 포인터 위치를 판정하며 내부 IPC로 main에 알린다. 공용 브리지에 임의 IPC를 추가하지 않는다.

[Electron main ↔ FastAPI]
개발 주소는 http://127.0.0.1:47831, GHOST_PORT로 변경 가능하다. 모든 호출은 Authorization: Bearer <GHOST_API_TOKEN>을 쓴다. 프로세스 실행마다 새로 만드는 임의의 32바이트 hex 토큰이다. URL·로그·renderer에 노출하지 않는다. 요청과 응답 본문은 application/json이다. 성공은 200이며 envelope 없이 아래 타입을 직접 반환한다.
GET /v1/health → {ok:true,version:"1.0.0"}
POST /v1/analyze → AnalyzeRequest를 받아 Analysis 반환
POST /v1/events → GhostEvent를 받아 {ok:true} 반환
GET /v1/stats → Stats
DELETE /v1/history → {ok:true}
실패는 Failure다. HTTP 400 BAD_REQUEST, 401 UNAUTHORIZED, 503 UNAVAILABLE, 504 TIMEOUT, 500 INTERNAL로 통일한다. validation 오류 원문은 반환하지 않는다. 동일 eventId는 한 번만 반영한다. 동일 requestId 재시도는 중복 과금·집계가 없게 처리하고 다른 내용으로 재사용하면 거절한다. API 타임아웃은 서버 8초, main 10초로 한다. 임의로 원격 호출을 재시도하지 않는다.
Python 3.12 기준. 루트에서 python -m server.ghost_api 로 실행한다. FastAPI 객체는 server.ghost_api.main:app 이다. 앱은 127.0.0.1에만 바인딩한다. 실서비스 경로는 from engine.ghost_ai.engine import analyze 로 불러와 await analyze(request_dict)를 호출한다. 별도 AI HTTP 서버는 만들지 않는다.

[네 파트가 공유하는 인수 테스트]
동일 테스트 입력을 네 영역에서 사용해라.
{"requestId":"req-1","draftId":"draft-1","revision":1,"platform":"chatgpt","source":"accessibility","text":"이 PPT 좀 줄여줘.","context":"","mode":"review","choiceId":null,"level":1,"remoteAllowed":false}
첫 응답은 status=clarify, question="PPT에서 뭘 줄일까?", choices=[{"id":"slides","label":"슬라이드 수"},{"id":"body","label":"장당 글자 수"},{"id":"time","label":"발표 시간"}]다.
같은 입력에서 requestId="req-2", choiceId="body"로 바꾸면 status=suggest, skill=preserve다. 예시 개선문은 “슬라이드 수와 순서를 유지하고 각 장의 본문만 핵심 문장 위주로 짧게 줄여줘. 수치와 출처는 그대로 남겨줘.”다. tip은 바꿀 부분과 지킬 부분을 같이 쓰는 이유를 알려 준다. 그러면 승인 전에 원문이 유지되고 승인 뒤에만 미리 본 문장이 적용된다. 외부 전송은 일어나지 않는다.
두 번째 예시 “대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.”는 auto에서 원격 호출 없이 pass여야 한다. 세 번째 예시 “MCP는 언제 쓰면 좋아?”는 ask에서 활용 예시가 있는 tip이어야 한다. 테스트는 의도와 필수 조건을 검사하고 불필요하게 모든 문구를 고정하지 않는다.

[완료 기준]
작업 범위 안의 README.md에 설치와 실행, 테스트, 환경변수 이름, 실제 동작과 데모 범위, 남은 연결 지점을 적어라. 비밀값·빌드 결과·가상환경·node_modules·사용 기록은 해당 영역의 .gitignore로 제외한다. API 키를 요청하며 기다리지 말고 로컬 기능과 테스트를 진행한다. 막힌 기능 외의 작업은 계속 진행하고 구현 가능한 기능을 최대한 완성해라. 마지막에 실제 변경 파일, 실행한 명령과 통과·실패, 직접 확인한 기능, 검증하지 못한 부분, 상대 파트에 넘길 사항을 한국어로 보고한다. 공통 규격 변경이 필요할 경우 몰래 바꾸지 말고 자기 폴더의 HANDOFF.md에 이유와 호환 대안을 기록한다.
```

# 4. 도트 캐릭터와 사용자 화면

서버와 Electron 없이도 가상 입력창에서 선택, 적용, 되돌리기까지 눌러 볼 수 있게 한다. 기존 도트 PNG가 있으면 이 역할에 전달한다.

```text
[4번 · React UI, 도트 캐릭터, 코칭 경험, 대시보드]

GHOST는 ChatGPT·Claude 등에서 초보자가 프롬프트를 쓰면 도트 유령 선생님이 모호한 점을 짚고, 개선 이유를 알려 주고, 사용자가 Allow를 눌러야 원래 입력창에 반영하는 설치형 데스크톱 앱이다. 목표는 작업 전체의 재질문·시간·토큰을 줄이고, 사용자가 익숙해지면 개입을 줄이는 것이다. 앱이 사용자를 대신해 메시지를 보내면 안 된다.

지금 열린 프로젝트의 기존 코드와 AGENTS.md, Git 루트·브랜치·변경 내역을 먼저 확인해라. 설계 설명에 그치지 말고 네 영역에서 파일 생성, 구현, 실행, 테스트, 오류 수정까지 진행해라. 다른 파트가 비어 있어도 아래 규격과 테스트 대역으로 독립 개발해라. 폴더가 없으면 직접 생성해라. 전체를 가짜로 만들지 말고 실제 구현과 데모를 구분해라. 아직 구현하지 못한 연동도 명시해라.
지정 범위 밖 파일, 루트 설정·락파일, 타인의 변경을 건드리지 마라. 브랜치가 이미 맞으면 유지한다. 전용 프로젝트의 깨끗한 기본 브랜치에서 시작한다면 지정한 작업 브랜치를 만들거나 기존 브랜치를 사용한다. 프로젝트 밖 상위 저장소에서 Git 작업 금지. 강제 전환·초기화·푸시 금지. 로컬 개발용 의존성은 파트별 격리한다. 비밀키·화면·원문·개인정보는 저장소와 로그에 남기지 않는다.

공통 구조는 React UI → window.ghost → Electron main → 로컬 FastAPI → 같은 Python 프로세스의 AI 함수다. 응답은 역순으로 온다. UI와 OS, UI와 HTTP, AI 엔진과 DB를 직접 연결하지 않는다. 화면 인식과 초안의 외부 전송은 각각 별도 동의다. 클라우드는 요청마다 명시적으로 선택한 경우에만 허용한다. Allow는 텍스트 적용만 승인한다.

수정 범위는 ui/ 전체, 브랜치는 feat/ui 이다. Node.js 22.14 이상 22.x, npm, React, TypeScript strict, Vite, Tailwind CSS로 구현한다. ui/package.json과 자체 package-lock.json을 사용한다. Electron main, preload, 시스템 캡처, HTTP 서버는 만들지 않는다. 첨부된 GHOST_sprites.zip 또는 공용 assets/ghost/png/가 있으면 기존 PNG 8개를 ui/src/assets/ghost/로 가져온다. 없으면 같은 교체 규격의 임시 도트 SVG를 직접 만들고 교체 경로를 명시한다.

1. 제품은 화면 위 작은 유령 선생님이다. 흰 몸, 남색 둥근 안경과 윤곽선, 민트 나비넥타이, 연필, 분홍 볼을 유지한다. 실제 오버레이는 배경이 투명하고 입력을 가리지 않게 만든다. 캐릭터 원화는 픽셀 경계를 살린다. 각 상태의 움직임과 등장·퇴장, 대기 시간, 사용자 애니메이션 감소 설정, 키보드 조작을 챙긴다. 단독 개발 화면에서만 가상 채팅 입력창과 상태 전환 도구를 보여 준다.
2. 접속 wave, 대기 idle, 작성 reading, 개선점 idea, 좋은 초안 thumbs-up, 절약이 확인된 시연/성과 sparkle, 비활동 sleep, 숙련도 상승 fade를 구현한다. 실제 절약 근거가 없는 단순 승인에 절약 축하를 띄우지 않는다. 레벨이 높을수록 자동 말풍선을 줄이고 흐려져도 다시 부르는 버튼은 유지한다.
3. 처음에는 한 줄만 보여 준다. 질문 선택지, 수정 전후 차이 강조, 한 줄 팁과 더 보기, Allow · 입력창에 적용, 직접 수정, 원문 유지, 복사, 되돌리기를 구현한다. canApply=false일 때 복사만 활성화한다. 직접 수정은 원래 입력창을 사용자가 고치는 흐름이다. 자동 전송 버튼은 만들지 않는다. 늦은 응답, 연속 클릭, 오래된 제안, 실패 후 재시도, 빈 상태, 한국어 조합을 다룬다. 채팅 내용은 HTML로 삽입하지 않는다.
4. 도움말에서 모델 선택·웹 검색·MCP·Skills·반복 업무 팁을 직접 질문할 수 있게 한다. 온보딩, 자동 로컬 분석, 원격 1회 동의, 명시적 화면 선택, 캡처 중 표시·즉시 중지, 일시정지, 설정과 데이터 삭제를 구현한다. 원격 요청은 이번에 보낼 초안을 보여 주고 명시적으로 동의한 클릭만 remote=true다.
5. 대시보드는 Stats에 있는 값으로 그린다. 분석 수, 적용·복사·원문 유지·독립 작성, 재시도·완료, 숙련도, GHOST 자체 토큰 소비 실측·추정을 구분한다. 관측하지 못한 총절감량은 ‘측정 전’으로 둔다. 데모 수치임을 화면에 표시한다.
6. 개발 모드에서 window.ghost가 없으면 같은 인터페이스의 MockBridge를 주입하고 이 모드에서만 가짜 입력창을 연결한다. 통합 시 window.ghost로 자동 전환한다. 배포판에서 브리지가 사라지면 연결 오류로 표시한다. 데모는 선택 후 적용, 원문 복원, 재입력, 도움 요청, 권한 거부, 서버 종료, 복사 전용, 오래된 응답, 8개 상태 재생까지 클릭 가능하게 만든다. 구독 해제와 중복 이벤트를 테스트한다.

npm --prefix ui run dev, typecheck, test, build 스크립트를 제공해라. Vite strictPort와 상대 base를 설정한다. 별도 브라우저에서 가능한 범위까지 실제 클릭, 투명 배경, 좁은 창, 한글 줄바꿈, 포커스, 접근성을 검증해라.

아직 공용 파일이 없다면 아래 타입을 자기 폴더 내부의 src/contract.ts에 export type 또는 export interface로 정의해라. 공용 contracts/ghost.ts가 있으면 src/contract.ts에서 타입만 다시 내보내라. 나머지 파일은 이 로컬 진입점만 참조한다. 통합 시 한 파일만 교체하면 되도록 한다. UI와 desktop은 각자 npm install과 빌드를 수행할 수 있어야 한다.

[GHOST v1.0.0 공통 데이터 규격]
UTF-8 JSON, 키는 아래 camelCase 그대로다. 모든 필드는 필수다. null·빈 배열도 생략하지 않는다. 숫자 필드는 0 이상의 정수, revision은 1부터, level은 1~5다. 아래 TypeScript를 다른 언어에서도 같은 구조로 사용한다. 각 type과 interface는 내보낸다.

type Platform = 'chatgpt'|'claude'|'gemini'|'grok'|'perplexity'|'cursor'|'vscode'|'other'
type Source = 'accessibility'|'ocr'|'manual'
type Skill = 'none'|'goal'|'audience'|'format'|'constraints'|'preserve'|'concision'|'context'|'model'|'mcp'|'skills'|'search'|'automation'
type Ref = { draftId:string; revision:number }
type AnalyzeRequest = Ref & {
  requestId:string; platform:Platform; source:Source; text:string; context:string
  mode:'auto'|'review'|'ask'; choiceId:string|null; level:number; remoteAllowed:boolean
}
type Usage = {
  engine:'local'|'remote'|'mock'; model:string
  inputTokens:number|null; outputTokens:number|null
  basis:'measured'|'estimated'|'none'; latencyMs:number
}
type Analysis = Ref & {
  requestId:string; status:'pass'|'clarify'|'suggest'|'tip'
  question:string|null; choices:{id:string;label:string}[]
  suggestionId:string|null; rewrite:string|null; tip:string; skill:Skill; usage:Usage
}

draftId는 해당 작성 세션의 ID, revision은 원문 변경마다 증가, requestId는 선택지 응답까지 매 분석마다 새로 발급한다. 응답은 이 세 값을 그대로 돌려준다. text는 공백만 있는 값 금지, 최대 16000자, context는 선택·마스킹한 보조 맥락 최대 2000자, 없으면 빈 문자열이다. 길이는 유니코드 코드 포인트로 센다. 임의로 잘라 원문을 교체하지 않는다.
auto는 항상 remoteAllowed=false. review는 수동 분석 또는 선택지 재요청, ask는 사용자가 직접 쓴 활용 질문이다. choiceId는 review에서만 쓰며 첫 요청은 null이다. 선택 후 같은 초안과 새 requestId로 재요청한다. 선택 의미를 서버 메모리에 의존하지 않고 복원할 수 있는 안정된 ID를 사용한다.
clarify만 question과 2~4개의 고유 선택지를 가진다. 나머지는 null과 []다. suggest만 suggestionId와 rewrite에 비어 있지 않은 문자열을 가진다. 나머지는 둘 다 null이다. pass는 개입 불필요, tip은 교체 없이 설명만 제공한다. pass 외에는 구체적인 tip이 필수다. 토큰을 모르면 basis=none, 두 토큰 수는 null이다. 실측·추정·데모를 섞지 않는다.

type GhostEvent = Ref & {
  eventId:string; kind:'applied'|'copied'|'kept'|'undone'|'independent'|'retry'|'completed'; skill:Skill
}
type Stats = {
  analyzed:number; applied:number; copied:number; kept:number; undone:number
  independent:number; retries:number; completed:number
  measuredCoachTokens:number; estimatedCoachTokens:number; level:number
}
type Failure = {
  code:'BAD_REQUEST'|'UNAUTHORIZED'|'UNAVAILABLE'|'TIMEOUT'|'STALE'|'TARGET_CHANGED'|'COPY_ONLY'|'PERMISSION_DENIED'|'CANCELLED'|'INTERNAL'
  message:string; retryable:boolean
}
통계 초기값은 level=1, 나머지는 0이다. analyzed는 고유 분석 요청 수다. 독립 작성은 제안 적용·복사 없이 사용자가 직접 개선해 검사에 통과한 초안에서 한 번 센다. 재시도와 완료는 사용자가 직접 표시할 때 기록한다. 재시도는 AI에 재질문했다는 사용자 보고이며 자동 재전송이 아니다. 데모 통계는 실제 집계와 분리한다.

[Electron preload ↔ React]
type Panel = 'overlay'|'dashboard'|'settings'|'onboarding'
type Settings = { paused:boolean; showHints:boolean; startAtLogin:boolean; autoLocal:boolean }
type Draft = Ref & { platform:Platform; source:Source; text:string; canApply:boolean }
type Snapshot = {
  seq:number; panel:Panel; mascot:'idle'|'wave'|'reading'|'idea'|'thumbs-up'|'sparkle'|'sleep'|'fade'
  connection:'online'|'offline'|'demo'; capture:'off'|'active'|'denied'
  settings:Settings; draft:Draft|null; analysis:Analysis|null
  busy:boolean; undoId:string|null; stats:Stats; error:Failure|null
}
type Command =
  | ({type:'review';choiceId:string|null;remote:boolean} & Ref)
  | {type:'ask';text:string;remote:boolean}
  | {type:'manual';text:string}
  | ({type:'apply'|'copy';suggestionId:string} & Ref)
  | ({type:'keep'|'retry'|'completed'} & Ref)
  | {type:'undo';undoId:string}
  | {type:'panel';panel:Panel}
  | {type:'settings';settings:Settings}
  | {type:'startCapture'|'stopCapture'|'refreshStats'|'clearHistory'}
type Receipt = {ok:true}|Failure
interface GhostBridge {
  getState(): Promise<Snapshot>
  subscribe(listener:(state:Snapshot)=>void): ()=>void
  command(cmd:Command): Promise<Receipt>
}
declare global { interface Window { ghost?: GhostBridge } }

subscribe로 먼저 구독한 후 getState를 호출하고 이미 받은 seq 이하의 상태는 버린다. main은 상태 변경 시 seq를 올려 전체 스냅샷을 발행한다. command는 명령 수락 여부를 반환하고 최종 결과는 Snapshot으로 보낸다. draft와 analysis는 같은 draftId·revision만 표시한다. ask·manual은 별도 수동 초안으로 다룬다. 직접 수정은 원래 입력창을 직접 고치는 동작이다. 원문 유지는 keep이다. 캡처 상태는 설정창이 닫혀도 사용자에게 보여야 한다.
UI 개발 주소는 http://127.0.0.1:5173 로 고정한다. 배포 시 ui/dist/index.html을 사용하고 상대 경로로 빌드한다. 오버레이와 일반 창은 같은 진입점을 쓰고 panel로 구분한다. 오버레이 투명 영역은 클릭을 통과시킨다. 실제 버튼·캐릭터·말풍선에 data-ghost-interactive 속성, 창 이동 영역에는 CSS -webkit-app-region:drag, 버튼에는 no-drag를 쓴다. preload가 이 속성으로 포인터 위치를 판정하며 내부 IPC로 main에 알린다. 공용 브리지에 임의 IPC를 추가하지 않는다.

[네 파트가 공유하는 인수 테스트]
동일 테스트 입력을 네 영역에서 사용해라.
{"requestId":"req-1","draftId":"draft-1","revision":1,"platform":"chatgpt","source":"accessibility","text":"이 PPT 좀 줄여줘.","context":"","mode":"review","choiceId":null,"level":1,"remoteAllowed":false}
첫 응답은 status=clarify, question="PPT에서 뭘 줄일까?", choices=[{"id":"slides","label":"슬라이드 수"},{"id":"body","label":"장당 글자 수"},{"id":"time","label":"발표 시간"}]다.
같은 입력에서 requestId="req-2", choiceId="body"로 바꾸면 status=suggest, skill=preserve다. 예시 개선문은 “슬라이드 수와 순서를 유지하고 각 장의 본문만 핵심 문장 위주로 짧게 줄여줘. 수치와 출처는 그대로 남겨줘.”다. tip은 바꿀 부분과 지킬 부분을 같이 쓰는 이유를 알려 준다. 그러면 승인 전에 원문이 유지되고 승인 뒤에만 미리 본 문장이 적용된다. 외부 전송은 일어나지 않는다.
두 번째 예시 “대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.”는 auto에서 원격 호출 없이 pass여야 한다. 세 번째 예시 “MCP는 언제 쓰면 좋아?”는 ask에서 활용 예시가 있는 tip이어야 한다. 테스트는 의도와 필수 조건을 검사하고 불필요하게 모든 문구를 고정하지 않는다.

[완료 기준]
작업 범위 안의 README.md에 설치와 실행, 테스트, 환경변수 이름, 실제 동작과 데모 범위, 남은 연결 지점을 적어라. 비밀값·빌드 결과·가상환경·node_modules·사용 기록은 해당 영역의 .gitignore로 제외한다. API 키를 요청하며 기다리지 말고 로컬 기능과 테스트를 진행한다. 막힌 기능 외의 작업은 계속 진행하고 구현 가능한 기능을 최대한 완성해라. 마지막에 실제 변경 파일, 실행한 명령과 통과·실패, 직접 확인한 기능, 검증하지 못한 부분, 상대 파트에 넘길 사항을 한국어로 보고한다. 공통 규격 변경이 필요할 경우 몰래 바꾸지 말고 자기 폴더의 HANDOFF.md에 이유와 호환 대안을 기록한다.
```

# 5. 네 파트 통합과 시연 검증

네 브랜치를 합친 별도 통합 브랜치에서 한 번만 실행한다. 추가 인원이 필요한 역할은 아니다.

```text
너는 GHOST 4인 팀의 통합 엔지니어다. 이번 작업에서는 네 파트 전체를 연결할 수 있다. 제품은 Windows 중심 설치형 Electron 앱이다. 이미 합쳐진 통합 브랜치의 로컬 복사본에서 파일과 테스트를 확인하고 실행 가능한 상태까지 수정해라. 기존 사용자 변경을 보존하고 강제 푸시·reset·외부 업로드·임의 배포를 하지 마라. 브랜치가 덜 합쳐졌으면 누락 경로를 명시하고 사용 가능한 조합부터 검증해라.

1. contracts/ghost.ts, schema.json, README.md, fixtures.json과 각 파트 README 및 HANDOFF.md를 읽는다. 공통 타입과 실제 반환값의 키, null, enum, ID, 버전, 오류 구조를 대조해라. v1.0.0 규격을 기준으로 desktop/src/contract.ts와 ui/src/contract.ts는 공용 타입으로 연결하고 복제 타입을 제거한다. 공개 타입과 실제 Python 응답의 적합성을 자동 검증한다. UI ↔ main ↔ FastAPI ↔ engine 외의 우회 통신을 제거한다.
2. Node 22.14 이상 22.x, npm, Python 3.12 기준으로 루트 .venv에 engine/requirements.txt와 server/requirements.txt를 함께 설치하고 pip check를 실행한다. npm ci는 ui와 desktop에서 각각 실행한다. 의존성 버전이나 lockfile 문제가 있으면 해당 파트에서 해결한다. 루트 .gitignore, README.md, 실행·검증 스크립트를 보완한다. 저장소에 비밀키, 초안, 화면, 로컬 DB나 빌드 산출물이 없는지 확인한다.
3. python -m unittest discover -s engine/tests, python -m unittest discover -s server/tests, python -m server.smoke, python -m server.smoke --real 을 실행한다. ui와 desktop 각각 npm run typecheck, npm test, npm run build를 실행한다. 실제 실패를 수정한 뒤 같은 검사를 다시 돌린다. 네트워크나 키가 없어도 로컬 규칙이 동작해야 한다.
4. 루트에서 python tools/dev.py 한 번으로 Vite 준비 → Electron 실행 → main이 Python 서비스 기동 → 인증된 health 확인 → 화면 연결까지 되게 해라. Vite는 127.0.0.1:5173, API 기본은 127.0.0.1:47831이다. Python을 두 번 띄우지 않는다. 자식 프로세스 종료, 포트 점유, 오프라인 복구를 검증한다. 별도로 python tools/check.py 에 전체 테스트를 묶는다. 루트 scripts는 통합 과정에서만 추가한다.
5. GHOST_ENGINE=mock과 브라우저 가짜 브리지 둘 다 끈 상태에서 실제 Electron + API + 실제 로컬 엔진으로 테스트한다. “이 PPT 좀 줄여줘.” → slides/body/time → body → 바꿀 부분과 보존 조건이 있는 개선문과 팁 → Allow → 같은 입력창만 수정 → 전송되지 않음 → 되돌리기까지 검증한다. 승인 전 원문 유지, 수정 도중 예전 응답 폐기, 더블클릭, 다른 창 전환, Ctrl+Z 뒤 추가 복원 방지, 한글 조합, 간단한 초안 pass, MCP 질문 tip도 확인한다.
6. OCR·manual은 복사만 가능해야 한다. 화면 권한 거부와 즉시 중지, 비밀번호 입력란 제외, 꺼진 원격 분석의 외부 요청 0건, UI에 비밀키 미노출, 동의하지 않은 텍스트·원본 화면·토큰의 로그 유출 여부를 검증한다. 캡처와 원격 호출은 실제 사용자 화면 대신 합성 테스트 창·가짜 전송기로 검사한다. 실사용 앱 테스트는 허용된 테스트 입력창에서 전송 없이 진행한다.
7. 통계 중복 방지, mock 데이터 분리, 숙련도 변경과 캐릭터 fade, 실제 절감률 미측정 표시를 확인한다. Windows 설치 파일 빌드가 가능한 환경에서는 UI 자원, Python 런타임과 서비스, 네이티브 도우미가 포함된 패키지로 새 실행까지 확인한다. 실행하지 못한 OS나 외부 연동은 성공으로 표시하지 않는다.
8. docs/INTEGRATION.md에 실행법, 테스트별 결과와 재현 명령, 남은 이슈, 심사위원에게 보여 줄 90초 시연 순서를 남긴다. 단순 점검 목록을 반환하지 말고 가능한 수정과 회귀 테스트를 마친 뒤 결과를 보고해라.
```

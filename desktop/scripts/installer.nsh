; The finish page launches GHOST as the installing user. Installer elevation,
; silent updates and unattended installation must not trigger a model download.
!ifndef BUILD_UNINSTALLER
  !define MUI_FINISHPAGE_RUN_TEXT "GHOST 실행 및 로컬 AI 설정"
  !define MUI_FINISHPAGE_TEXT "GHOST 설치가 끝났습니다.$\r$\n$\r$\n처음 실행할 때 Ollama와 qwen3.5:9b 설치 상태를 확인합니다. 모델 다운로드(약 6.6 GB)는 선택 사항입니다. 기본 코칭은 모델 없이도 사용할 수 있습니다."
!endif

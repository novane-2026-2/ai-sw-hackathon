@echo off
setlocal
set "TCL_LIBRARY=%~dp0runtime\tcl\tcl8.6"
set "TK_LIBRARY=%~dp0runtime\tcl\tk8.6"
if not "%GHOST_ENABLE_REMOTE%"=="1" (
    set "OPENAI_API_KEY="
    set "GHOST_LLM_API_KEY="
)
start "GHOST" "%~dp0runtime\pythonw.exe" -IB -X utf8 "%~dp0app\GHOST.pyw"
endlocal

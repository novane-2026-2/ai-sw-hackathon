# Windows 설치 파일 빌드

2026-12-24에 Windows 11, Miniconda Python 3.12.4, Node 22.23.3, .NET SDK 10.0.405에서 확인한 순서다. 저장소 루트의 PowerShell에서 실행한다.

## 준비 (처음 한 번)

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r engine/requirements.txt -r server/requirements-dev.txt "PyInstaller==6.22.3"
npm.cmd --prefix ui ci
npm.cmd --prefix desktop ci
```

`.venv`가 미니콘다로 만들어졌는지는 `Get-Content .venv\pyvenv.cfg`의 `home`에서 확인한다. 미니콘다가 아니면 아래의 PATH 줄은 필요 없다.

## 빌드

```powershell
# 이전 결과와 PyInstaller 캐시를 지운다. PATH를 바꿨다면 반드시 필요하다.
Remove-Item -Recurse -Force build\py, release\ghost-service, release\helper, release\installer -ErrorAction SilentlyContinue

$oldPath = $env:Path
try {
  $env:Path = "C:\ProgramData\miniconda3\Library\bin;$oldPath"   # 이 빌드에서만
  .\.venv\Scripts\python.exe tools/package_windows.py
  "종료 코드 $LASTEXITCODE"
} finally { $env:Path = $oldPath }
```

결과는 `release/installer/GHOST Setup 1.1.0.exe`와 `release/installer/win-unpacked/`다. `build/`와 `release/`는 커밋하지 않는다.

## 확인

```powershell
$p = Start-Process release\installer\win-unpacked\GHOST.exe -ArgumentList '--ghost-test' -Wait -PassThru -NoNewWindow
$p.ExitCode   # 0 이어야 한다. 출력에 "PASS Electron + FastAPI + local engine"
Get-FileHash "release\installer\GHOST Setup 1.1.0.exe" -Algorithm SHA256
```

시험은 합성 입력창과 임시 폴더를 쓰며, 실행 중인 다른 GHOST를 끄지 않아도 된다. 잠깐 창이 떠서 포커스를 가져간다.

## 막혔던 것

| 증상 | 원인 | 해결 |
|---|---|---|
| 빌드는 종료 코드 0인데 `--ghost-test`가 `service online false`를 되풀이하고 `FAIL ... startup` | 서비스가 `ImportError: DLL load failed while importing _ctypes`로 바로 종료된다. 미니콘다의 `ffi.dll`, `sqlite3.dll`, `liblzma.dll`, `LIBBZ2.dll`, `libexpat.dll`이 `Library\bin`에 있어 PyInstaller가 찾지 못했다 | 빌드하는 동안만 `C:\ProgramData\miniconda3\Library\bin`을 PATH 앞에 둔다 |
| PATH를 넣고 다시 빌드해도 똑같이 실패하고 경고도 안 나온다 | PyInstaller가 `build\py`에 남은 이전 분석을 재사용한다 | `build\py`를 지우고 다시 빌드한다 |

빌드 기록에 `Library not found: could not resolve`가 있으면 종료 코드가 0이어도 실패로 본다. 서비스만 따로 볼 때는 `release\ghost-service\ghost-service.exe`를 실행한다.

`Assuming this is not an Anaconda environment` 경고와 `Hidden import "tzdata" not found`는 나와도 시험이 통과했다. 설치 파일은 서명되지 않는다(인증서 없음).

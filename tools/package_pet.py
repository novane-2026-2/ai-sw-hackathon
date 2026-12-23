"""Build and smoke-test an offline Windows x64 pet with stock CPython 3.14 + Tk 8.6."""
from pathlib import Path
import os
import shutil
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
ASSETS = Path("ui/src/assets/ghost/pet")
ENGINE = Path("engine/ghost_ai")
APP = ("GHOST.pyw", "tools/native_pet.py", "tools/test_native_pet.py", "server/ghost_api/level.py",
       "server/ghost_api/__init__.py", "engine/__init__.py")
MODULES = "__init__ engine protocol skills skill_edits coach rules composite compression provider"
DLLS = """_asyncio.pyd _bz2.pyd _ctypes.pyd _decimal.pyd _hashlib.pyd _lzma.pyd
          _multiprocessing.pyd _overlapped.pyd _queue.pyd _socket.pyd _ssl.pyd _tkinter.pyd
          _uuid.pyd _wmi.pyd _zoneinfo.pyd _zstd.pyd libcrypto-3.dll libffi-8.dll libssl-3.dll
          pyexpat.pyd select.pyd tcl86t.dll tk86t.dll unicodedata.pyd zlib1.dll"""
LIBS = """asyncio collections compression concurrent ctypes email encodings http importlib
          json logging pathlib re string sysconfig tkinter unittest urllib xml zipfile"""


def copy(src, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


def runtime(folder):
    base = Path(sys.base_prefix)
    for name in ("pythonw.exe", "python314.dll", "python3.dll", "vcruntime140.dll",
                 "vcruntime140_1.dll", "LICENSE.txt"):
        copy(base / name, folder / name)
    for name in DLLS.split():
        copy(base / "DLLs" / name, folder / name)
    for name in ["tk8.6", "tcl8.6", "tcl8"]:
        for f in sorted((base / "tcl" / name).rglob("*")):
            rel = f.relative_to(base)
            if f.is_file() and not f.is_symlink() and "demos" not in rel.parts and (
                    f.suffix in (".tcl", ".tm", ".enc", ".msg", ".terms") or f.name == "tclIndex"):
                copy(f, folder / rel)
    lib = base / "Lib"
    # Never collect site-packages, environment files, the interpreter's installation
    # directory, or arbitrary scripts alongside it. Ship only named stdlib modules.
    with ZipFile(folder / "python314.zip", "w", ZIP_DEFLATED) as z:
        for name in sorted(sys.stdlib_module_names):
            file = lib / (name + ".py")
            if file.is_file() and not file.is_symlink():
                z.write(file, file.name)
        for name in LIBS.split():
            for f in sorted((lib / name).rglob("*.py")):
                rel = f.relative_to(lib)
                if "test" not in rel.parts and not f.is_symlink():
                    z.write(f, rel)
    (folder / "python314._pth").write_text("python314.zip\n.\n../app\n", encoding="ascii")


def application(folder):
    files = [Path(name) for name in APP] + [ENGINE / (m + ".py") for m in MODULES.split()]
    files += [ENGINE / "data" / name for name in ("agenticskills.json", "skill_policy.json",
                                                 "lessons.tsv", "topics.tsv", "variants.tsv",
                                                 "bench_tasks.tsv", "bench_writing.tsv")]
    for face in "idle wave reading idea thumbs-up sparkle sleep fade graduate".split():
        files.extend(ASSETS / (face + ext) for ext in (".gif", ".png"))
    for file in files:
        copy(ROOT / file, folder / file)


def main():
    if sys.platform != "win32" or sys.version_info[:2] != (3, 14) or struct.calcsize("P") != 8:
        raise SystemExit("Build with Windows x64 CPython 3.14 from python.org, including Tcl/Tk.")
    release = ROOT / "release"
    release.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=release) as tmp:
        base = Path(tmp)
        bundle = base / "GHOST"
        runtime(bundle / "runtime")
        application(bundle / "app")
        copy(ROOT / "tools/GHOST.cmd", bundle / "GHOST.cmd")
        (bundle / "README.txt").write_text(
            "GHOST  |  Windows x64\n\n압축을 모두 풀고 GHOST.cmd를 실행해 주세요.\n"
            "드래그로 이동 · 클릭으로 코칭 · 우클릭으로 성장 기록, 움직임 설정, 종료\n"
            "초안에 ‘이 PPT 좀 줄여줘.’를 입력한 뒤 ‘장당 글자 수’를 선택해 보세요.\n"
            "직접 고쳤다면 검토하기를 눌러 확인하세요. 새 작업은 새 초안으로 시작하세요.\n"
            "우클릭 → 나의 성장 → 졸업식 미리보기로 성장 기록을 바꾸지 않고 졸업 연출을 볼 수 있어요.\n"
            "최근 최대 20건 중 직접 개선 15건 이상, 비율 80% 이상이면 졸업해요.\n"
            "이 버전은 말풍선에 적은 내용만 로컬에서 검토합니다. 외부 앱을 읽거나 보내지 않습니다.\n"
            "위치와 성장 기록은 %LOCALAPPDATA%\\GHOST\\native-pet.json에 보관합니다.\n"
            "Python 및 포함된 소프트웨어의 라이선스는 runtime/LICENSE.txt와 runtime/tcl에 있습니다.\n",
            encoding="utf-8-sig")
        env = dict(os.environ, PYTHONUTF8="1", TCL_LIBRARY=str(bundle / "runtime/tcl/tcl8.6"),
                   TK_LIBRARY=str(bundle / "runtime/tcl/tk8.6"))
        copy(Path(sys.base_prefix) / "python.exe", bundle / "runtime/python.exe")
        subprocess.run([bundle / "runtime/python.exe", "-IB", "-X", "utf8", "-m", "unittest",
                        "-v", "tools.test_native_pet"], cwd=bundle / "app", env=env, check=True, timeout=60)
        archive = Path(shutil.make_archive(str(base / "GHOST-Pet-Windows"), "zip", base, "GHOST"))
        target = release / archive.name
        archive.replace(target)
        print("Portable self-test passed.", target, target.stat().st_size)


if __name__ == "__main__":
    main()

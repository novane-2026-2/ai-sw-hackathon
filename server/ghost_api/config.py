import os
import re
import sys
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

DEFAULT_PORT = 47831


class ConfigError(Exception):
    """메시지에 비밀값을 넣지 않는다."""


@dataclass(frozen=True)
class Config:
    token: str = field(repr=False)
    port: int
    engine: Literal["real", "mock"]
    data_dir: Path | None  # None이면 실행할 때 임시 폴더를 만들고 종료할 때 지운다
    engine_timeout: float = 8.0
    enable_remote: bool = False


def default_data_dir(env: Mapping[str, str], platform: str = sys.platform) -> Path:
    if platform == "win32":
        base = env.get("LOCALAPPDATA")
        return (Path(base) if base else Path.home() / "AppData" / "Local") / "GHOST"
    if platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "GHOST"
    base = env.get("XDG_DATA_HOME")
    return (Path(base) if base else Path.home() / ".local" / "share") / "ghost"


def load_config(env: Mapping[str, str] = os.environ) -> Config:
    token = env.get("GHOST_API_TOKEN", "")
    if not re.fullmatch(r"[0-9a-fA-F]{64}", token):
        raise ConfigError("GHOST_API_TOKEN 은 32바이트 hex(64자)여야 합니다.")

    raw_port = env.get("GHOST_PORT") or str(DEFAULT_PORT)
    if not re.fullmatch(r"[0-9]{1,5}", raw_port) or not 1 <= int(raw_port) <= 65535:
        raise ConfigError("GHOST_PORT 는 1~65535 사이의 정수여야 합니다.")

    engine = env.get("GHOST_ENGINE") or "real"
    if engine not in ("real", "mock"):
        raise ConfigError("GHOST_ENGINE 은 비워 두거나 mock 이어야 합니다.")

    data_dir = None
    if engine == "real":
        override = env.get("GHOST_DATA_DIR")
        data_dir = Path(override) if override else default_data_dir(env)
    return Config(token=token, port=int(raw_port), engine=engine, data_dir=data_dir,
                  enable_remote=engine == "real" and env.get("GHOST_ENABLE_REMOTE") == "1")

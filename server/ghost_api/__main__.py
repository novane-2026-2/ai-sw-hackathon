"""서비스 진입점: python -m server.ghost_api (패키징 도구도 이 파일을 진입점으로 쓴다)."""

import logging
import sys

import uvicorn

from server.ghost_api.config import ConfigError, load_config
from server.ghost_api.main import create_app


def main() -> int:
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    try:
        config = load_config()
    except ConfigError as error:
        print(f"설정 오류: {error}", file=sys.stderr)
        return 2
    if config.engine == "mock":
        logging.getLogger("ghost_api").warning("GHOST_ENGINE=mock: test double, temporary database")
    server = uvicorn.Server(
        uvicorn.Config(
            create_app(config),
            host="127.0.0.1",
            port=config.port,
            access_log=False,
            log_level="warning",
            proxy_headers=False,  # X-Forwarded-For로 호출자 주소를 속이지 못하게 한다
            server_header=False,
            ws="none",
            lifespan="on",
            timeout_graceful_shutdown=3,
        )
    )
    server.run()
    return 0 if server.started else 1


if __name__ == "__main__":
    sys.exit(main())

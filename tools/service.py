"""Electron owns this process. A closed stdin also covers an unexpected parent exit."""
import socket
import sys
import threading

import uvicorn

from server.ghost_api.config import load_config
from server.ghost_api.main import create_app


def main():
    config = load_config()
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", config.port))
        except OSError:
            sock.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(
            create_app(config), access_log=False, log_level="warning", ws="none",
            proxy_headers=False, server_header=False, timeout_graceful_shutdown=2,
        ))

        def watch_parent():
            sys.stdin.buffer.read(1)
            server.should_exit = True

        threading.Thread(target=watch_parent, daemon=True).start()
        print(sock.getsockname()[1], flush=True)
        server.run(sockets=[sock])
        return 0 if server.started else 1


if __name__ == "__main__":
    sys.exit(main())

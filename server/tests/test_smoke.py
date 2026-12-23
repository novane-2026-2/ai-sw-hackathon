import os
import subprocess
import sys
import unittest
from unittest import mock

from server.smoke import BLOCKED, ROOT, isolated_env


class SmokeTest(unittest.TestCase):
    def test_mock_smoke_passes(self):
        result = subprocess.run(
            [sys.executable, "-m", "server.smoke"], cwd=ROOT, capture_output=True, timeout=60,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        self.assertEqual(result.returncode, 0, result.stdout.decode() + result.stderr.decode())

    def test_missing_token_stops_the_service(self):
        env = {key: value for key, value in os.environ.items() if not key.startswith("GHOST_")}
        result = subprocess.run([sys.executable, "-m", "server.ghost_api"], cwd=ROOT, env=env, capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 2)

    def test_network_guard_blocks_outside_connections(self):
        code = (
            "import server.ghost_api.__main__ as m, server.smoke as s, socket, urllib.request\n"
            "m.main = lambda: 0\n"
            "s.guarded_server()\n"
            "try: socket.create_connection(('192.0.2.1', 9), 1)\n"
            "except ConnectionRefusedError: pass\n"
            "try: urllib.request.urlopen('https://example.invalid', timeout=1)\n"
            "except OSError: pass\n"
        )
        with mock.patch.dict(os.environ, {"https_proxy": "http://127.0.0.1:9"}):
            env = isolated_env()
        result = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, capture_output=True, timeout=30)
        errors = result.stderr.decode()
        self.assertEqual((result.returncode, errors.count(BLOCKED)), (0, 2), errors)


if __name__ == "__main__":
    unittest.main()

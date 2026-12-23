"""Offline launcher checks using synthetic configuration and fake child processes."""
import io
import os
import subprocess
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import MagicMock, Mock, patch

from tools import check, dev

BASE = "http://127.0.0.1:11434/v1"
GOOGLE = "https://generativelanguage.googleapis.com/v1beta/openai"
ENV = {
    "GHOST_LLM_MODEL": "synthetic:4b", "GHOST_LLM_BASE_URL": BASE, "GHOST_API_TOKEN": "session",
    "GHOST_LLM_API_KEY": "example-google", "OPENAI_API_KEY": "example-openai", "GHOST_ENABLE_REMOTE": "1",
    "GEMINI_API_KEY": "example", "GOOGLE_API_KEY": "example", "ELECTRON_RUN_AS_NODE": "1",
    "GHOST_SMOKE": "1", "OPENAI_BASE_URL": "https://example.invalid", "PATH": "test",
}
UI = {"GHOST_DEV": "1", "PATH": "test"}


class LaunchTests(unittest.TestCase):
    def test_first_run_mode_uses_local_preferences_without_provider_keys(self):
        self.assertEqual(dev.launch_mode(["--setup-model"]), (["--real", "--setup-model"], None))
        self.assertEqual(dev.environments(ENV, ["--setup-model"]), (UI, UI))

    def test_oneway_opt_in_stays_in_local_desktop_service(self):
        source = ENV | {"GHOST_LLM_BASE_URL": BASE, "GHOST_ONEWAY": "1"}
        ui, desktop = dev.environments(source, [])
        self.assertNotIn("GHOST_ONEWAY", ui)
        self.assertEqual(desktop["GHOST_ONEWAY"], "1")
        for changes in ({"GHOST_LLM_MODEL": "synthetic:cloud"}, {"GHOST_LLM_BASE_URL": GOOGLE},
                        {"GHOST_LLM_BASE_URL": ""}, {"GHOST_ONEWAY": "0"}):
            self.assertNotIn("GHOST_ONEWAY", dev.environments(source | changes, [])[1])
        for flag in ("--smoke", "--workspace", "--smoke-pet"):
            self.assertNotIn("GHOST_ONEWAY", dev.environments(source, [flag])[1])

    def test_ollama_receives_only_local_endpoint_and_model(self):
        for host in ("localhost", "127.0.0.1", "[::1]"):
            base = f"http://{host}:11434/v1"
            for flag in ("0", "1"):
                env = ENV | {"GHOST_ENABLE_REMOTE": flag, "GHOST_LLM_BASE_URL": base + "/"}
                ui, desktop = dev.environments(env, [])
                self.assertEqual(ui, UI)
                self.assertEqual(desktop, UI | {"GHOST_LLM_MODEL": "synthetic:4b", "GHOST_LLM_BASE_URL": base})

    def test_remote_only_opted_in_provider_gets_its_key(self):
        google = ENV | {"GHOST_LLM_BASE_URL": GOOGLE}
        ui, desktop = dev.environments(google, [])
        self.assertEqual(ui, UI)
        self.assertEqual(desktop, UI | {k: google[k] for k in (
            "GHOST_LLM_MODEL", "GHOST_LLM_BASE_URL", "GHOST_LLM_API_KEY", "GHOST_ENABLE_REMOTE")})
        openai = ENV | {"GHOST_LLM_BASE_URL": "", "GHOST_LLM_API_KEY": ""}
        self.assertEqual(dev.environments(openai, [])[1], UI | {k: openai[k] for k in (
            "GHOST_ENABLE_REMOTE", "GHOST_LLM_MODEL", "OPENAI_API_KEY")})
        for source in (openai, google):
            for opt_in in ("", "true", "0"):
                self.assertEqual(dev.environments(source | {"GHOST_ENABLE_REMOTE": opt_in}, []), (UI, UI))
        for invalid in ("http://localhost:8000/v1", GOOGLE + "#bad", BASE + "?x", "https://example.invalid"):
            self.assertEqual(dev.environments(ENV | {"GHOST_LLM_BASE_URL": invalid}, []), (UI, UI))

    def test_workspace_and_both_smoke_modes_are_model_free(self):
        for base in (BASE, GOOGLE):
            for flag in ("--workspace", "--smoke", "--smoke-pet"):
                ui, desktop = dev.environments(ENV | {"GHOST_LLM_BASE_URL": base}, [flag])
                self.assertEqual(ui, UI)
                self.assertEqual(desktop, UI | ({"GHOST_SMOKE": "1"} if flag == "--smoke" else {}))

    def test_isolated_run_uses_root_and_fails_on_error(self):
        with patch.dict(os.environ, ENV, clear=True), patch.object(subprocess, "run") as run:
            dev.run("npm", "test")
            run.assert_called_once_with(("npm", "test"), cwd=dev.ROOT, env={"PATH": "test"}, check=True)
            run.side_effect = subprocess.CalledProcessError(2, "npm")
            with self.assertRaises(subprocess.CalledProcessError):
                dev.run("npm", "test")

    def test_combining_modes_is_an_error(self):
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            dev.launch_mode(["--smoke", "--smoke-pet"])

    def test_only_exact_mode_specific_success_and_clean_exit_pass(self):
        def exited(text, expected=dev.PET_OK, code=0):
            process = Mock(stdout=io.BytesIO(text.encode()))
            process.wait.return_value = code
            with redirect_stdout(io.StringIO()):
                return dev.wait_for_electron(process, expected)

        self.assertEqual(exited(dev.PET_OK + "\r\n"), 0)
        self.assertEqual(exited(dev.WORKSPACE_OK, dev.WORKSPACE_OK), 0)
        self.assertEqual(exited(dev.PET_OK, code=4), 4)
        self.assertEqual(exited("", None), 0)
        for text in ("", dev.WORKSPACE_OK, dev.PET_OK + " (연결 안 됨, 데모로 바꾸지 않음)",
                     " " + dev.PET_OK, dev.PET_OK + " ", dev.PET_OK + "\n[ghost-smoke] FAIL"):
            self.assertNotEqual(exited(text), 0)
        self.assertNotEqual(exited(dev.PET_OK, dev.WORKSPACE_OK), 0)

    def test_pet_smoke_starts_real_server_mode_and_shuts_down_vite(self):
        vite, electron = MagicMock(), MagicMock()
        vite.__enter__.return_value = vite
        vite.stdout.readline.return_value = b"ready\n"
        electron.__enter__.return_value = electron
        electron.stdout = io.BytesIO(b"[ghost-smoke] OK\r\n")
        electron.wait.return_value = 0
        with (patch.dict(os.environ, ENV, clear=True), patch("sys.argv", ["tools/dev.py", "--smoke-pet"]),
              patch.object(dev.Path, "exists", return_value=True), patch.object(dev.Path, "is_dir", return_value=True),
              patch.object(subprocess, "run") as build, patch.object(subprocess, "check_output", return_value="electron\n"),
              patch.object(subprocess, "Popen", side_effect=(vite, electron)) as launch, redirect_stdout(io.StringIO())):
            self.assertEqual(dev.main(), 0)
        self.assertEqual(build.call_args.kwargs["env"], UI)
        self.assertEqual(launch.call_args_list[0].kwargs["env"], UI)
        self.assertEqual(launch.call_args.args[0], ["electron", ".", "--real", "--smoke"])
        self.assertEqual(launch.call_args.kwargs["env"], UI)
        vite.stdin.close.assert_called_once()
        vite.wait.assert_called_once()

    def test_check_builds_before_tests_and_runs_both_smokes(self):
        with patch.dict(os.environ), patch.object(check, "run") as run:
            check.main()
        commands = [c.args for c in run.call_args_list]
        for part in ("ui", "desktop"):
            build = commands.index((dev.NPM, "--prefix", part, "run", "build"))
            test = commands.index((dev.NPM, "--prefix", part, "run", "test"))
            self.assertLess(build, test)
        self.assertEqual(commands[-3:], [
            (dev.NPM, "--prefix", "desktop", "run", "test:real"),
            (dev.PYTHON, "tools/dev.py", "--smoke"),
            (dev.PYTHON, "tools/dev.py", "--smoke-pet"),
        ])


if __name__ == "__main__":
    unittest.main()

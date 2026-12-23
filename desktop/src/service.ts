import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import type { Api } from "./session";
import type { RemoteTarget } from "./remote";
import { parseProfile, type Profile } from "./profile";
import type { Analysis, AnalyzeRequest, GhostEvent, Stats } from "./contract";
import Ajv from "ajv/dist/2020";

const schema = require(join(process.resourcesPath && !process.defaultApp ? process.resourcesPath : join(__dirname, "../../../.."), "contracts/schema.json"));
const validator = new Ajv({ strict: false });
function check<T>(type: string) {
  return validator.compile<T>({ $defs: schema.$defs, $ref: "#/$defs/" + type });
}
export const validCommand = check<import("./contract").Command>("Command");
const validAnalysis = check<Analysis>("Analysis");
const validStats = check<Stats>("Stats");

export class Service implements Api {
  remoteTarget?: RemoteTarget;
  private child?: ChildProcess;
  private token = "";
  private port = 0;
  private stopped = false;
  private retry?: NodeJS.Timeout;

  constructor(private root: string, private connection: (online: boolean) => void,
              private packaged = false, private provider: NodeJS.ProcessEnv = {}) {}

  start() {
    if (this.stopped || this.child) return;
    this.token = randomBytes(32).toString("hex");
    const python = process.platform === "win32" ? "Scripts/python.exe" : "bin/python";
    const executable = this.packaged ? join(this.root, "service/ghost-service.exe")
      : join(this.root, ".venv", python);
    const child = this.child = spawn(executable, this.packaged ? [] : ["-m", "tools.service"], {
      cwd: this.root, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
      env: { ...process.env, ...this.provider, GHOST_ENABLE_REMOTE: this.provider.GHOST_ENABLE_REMOTE ?? "0",
        GHOST_API_TOKEN: this.token, GHOST_ENGINE: "real" },
    });
    const timeout = setTimeout(() => child.stdin.end(), 25000);
    child.stdin.on("error", () => {});
    child.once("close", () => {
      clearTimeout(timeout);
      if (this.child !== child) return;
      this.child = undefined;
      this.remoteTarget = undefined;
      this.port = 0;
      this.connection(false);
      if (!this.stopped) this.retry = setTimeout(() => this.start(), 2000);
    });
    child.once("error", () => this.connection(false));
    createInterface({ input: child.stdout }).once("line", async line => {
      if (!/^\d{1,5}$/.test(line)) return;
      this.port = Number(line);
      while (!this.stopped && this.child === child) {
        try {
          const response = await this.fetch("health");
          const health = await response.json() as { ok: boolean; version: string };
          if (health.ok && health.version === schema.version && this.child === child && !this.stopped) {
            const label = response.headers.get("X-Ghost-Remote");
            this.remoteTarget = this.provider.GHOST_ENABLE_REMOTE === "1" &&
              (label === "openai" || label === "configured") ? label : undefined;
            clearTimeout(timeout);
            this.connection(true);
            return;
          }
        } catch { /* Uvicorn may still be starting. */ }
        await delay(150);
      }
    });
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.child?.stdin?.end();
  }

  private async fetch(path: string, method = "GET", body?: unknown, signal?: AbortSignal) {
    if (!this.port) throw new Error("offline");
    const timeout = AbortSignal.timeout(10000);
    const response = await fetch("http://127.0.0.1:" + this.port + "/v1/" + path, {
      method, redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Authorization: "Bearer " + this.token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("Local API error " + response.status);
    return response;
  }
  private async call(path: string, method = "GET", body?: unknown, signal?: AbortSignal) {
    return (await this.fetch(path, method, body, signal)).json();
  }
  async analyze(request: AnalyzeRequest, signal: AbortSignal) {
    if (request.remoteAllowed && !this.remoteTarget) throw new Error("Remote analysis disabled");
    const result = await this.call("analyze", "POST", request, signal);
    if (!validAnalysis(result)) throw new Error("Invalid analysis");
    return result;
  }
  async stats(withProfile?: (profile: Profile) => void) {
    const response = await this.fetch("stats");
    const result = await response.json();
    if (!validStats(result)) throw new Error("Invalid stats");
    withProfile?.(parseProfile(response.headers.get("X-Ghost-Profile")));
    return result;
  }
  async record(event: GhostEvent) { await this.call("events", "POST", event); }
  async clear() { await this.call("history", "DELETE"); }
}

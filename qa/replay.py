"""Fixed synthetic Korean tasks. Only local GHOST reviews run; GPT turns and seconds are scenarios."""
import argparse
import asyncio
from contextlib import asynccontextmanager
import csv
from http.client import HTTPConnection
import json
import math
import os
from pathlib import Path
import random
import secrets
import statistics
import subprocess
import sys
import tempfile
import time
from uuid import uuid4

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(Path.cwd()))
if not (HERE / "writing.py").is_file():
    sys.path.insert(0, str(HERE.parent / "ghost10k"))
import coding, writing, reports
from engine.ghost_ai import benchmark as bench, engine, oneway
from engine.ghost_ai.demo import sample

SEED = 20261224
BUILDERS = {"ppt": writing, "mail": writing, "code": coding, "research": reports, "report": reports}
norm = bench._normalized


def material(smoke):
    rows, seen = [], set()
    bank = bench.select_cases(5 if smoke else 50)
    for index, case in enumerate(bank):
        domain = bench._domain(case.id)
        for j in range(1 if smoke else 20):
            i = 20 * ((index + j) % 10) + j
            x, required, a, z = BUILDERS[domain].make(case, i)
            key = f"{case.id}-{i+1:03}"
            if not (len(set(required)) == 3 and bool(a) == bool(case.choice)
                    and norm(x) not in seen and norm(x) not in norm(z)
                    and all(norm(k) in norm(x) and norm(k) in norm(z) for k in required)
                    and bench.format_ok(case.id, z) and (not a or norm(a) != norm(z))):
                raise ValueError(f"Fixture validation failed: {key}")
            rows.append((key, domain, x, required, case.choice, a or "", z))
            seen.add(norm(x))
    random.Random(SEED).shuffle(rows)
    if len(rows) != (5 if smoke else 1000):
        raise ValueError("Unexpected sample size")
    return rows


def request(port, token, draft=None):
    c = HTTPConnection("127.0.0.1", port, timeout=15 if draft else 2)
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    try:
        if draft:
            c.request("POST", "/v1/analyze", json.dumps(draft).encode(), headers)
        else:
            c.request("GET", "/v1/health", headers=headers)
        with c.getresponse() as r:
            if r.status != 200:
                raise RuntimeError(f"Local service status {r.status}")
            return json.loads(r.read(262144)), r.getheader("X-Ghost-Oneway") == "1"
    finally:
        c.close()


@asynccontextmanager
async def service(args):
    if not args.exe:
        yield engine.analyze
        return
    keep = {"SYSTEMROOT", "WINDIR", "PATH", "PATHEXT", "TEMP", "TMP", "COMSPEC", "LANG"}
    token = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix="ghost-replay-") as temp:
        env = {k: v for k, v in os.environ.items() if k.upper() in keep}
        env.update(GHOST_API_TOKEN=token, GHOST_ENGINE="real", GHOST_DATA_DIR=temp,
                   GHOST_ENABLE_REMOTE="0", PYTHONUTF8="1", PYTHONNOUSERSITE="1")
        if args.oneway:
            env.update(GHOST_LLM_BASE_URL="http://127.0.0.1:11434/v1",
                       GHOST_LLM_MODEL="qwen3.5:9b", GHOST_ONEWAY="1")
        p = await asyncio.create_subprocess_exec(
            str(args.exe.resolve()), cwd=temp, env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        try:
            line = await asyncio.wait_for(p.stdout.readline(), 45)
            if not line.strip().isdigit() or not 1 <= int(line) <= 65535:
                raise RuntimeError("Service did not publish a port")
            port = int(line)
            for _ in range(100):
                try:
                    health, active = request(port, token)
                    break
                except ConnectionRefusedError:
                    await asyncio.sleep(.15)
            else:
                raise RuntimeError("Service unavailable")
            if health.get("ok") is not True or active != args.oneway:
                raise RuntimeError("Incorrect local service mode")

            async def analyze(draft):
                return request(port, token, draft)[0]
            yield analyze
        finally:
            p.stdin.close()
            try:
                await asyncio.wait_for(p.wait(), 8)
            except TimeoutError:
                p.kill()
                await p.wait()


def token_counts(data, adapter):
    texts = list(dict.fromkeys(["이 PPT 좀 줄여줘.", "안녕하세요", ""] + [s for row in data for s in row]))
    if adapter:
        buf = subprocess.check_output(["node", str(adapter)], input=json.dumps(texts).encode(),
                                      env={**os.environ, "GHOST_TOKEN_ENCODING": "o200k_base"})
        counts = json.loads(buf)
    else:
        import tiktoken
        enc = tiktoken.get_encoding("o200k_base")
        counts = [len(enc.encode_ordinary(s)) for s in texts]
    if counts[:3] != [7, 2, 0] or len(counts) != len(texts):
        raise ValueError("Tokenizer verification failed")
    return dict(zip(texts, counts))

async def collect(args):
    cases = material(args.smoke)
    rows, data = [], []
    async with service(args) as analyze:
        for key, domain, x, required, choice, a, z in cases:
            req = dict(sample(x), source="accessibility", remoteAllowed=False)
            history = []
            seconds = 0
            for n in range(2):
                start = time.perf_counter()
                res = await analyze(req)
                seconds += time.perf_counter() - start
                if res["usage"]["engine"] != "local" or any(
                        res[k] != req[k] for k in ("requestId", "draftId", "revision")):
                    raise RuntimeError(f"Invalid response: {key}")
                history.append((req, res))
                if n or res["status"] != "clarify" or not choice or choice not in {c["id"] for c in res["choices"]}:
                    break
                req = dict(req, choiceId=choice, requestId=uuid4().hex)
            y = res["rewrite"] or x
            kept = all(norm(k) in norm(y) for k in required)
            if not kept:
                y = x
            q = y[len(x):].strip() if y.startswith(x) and len(history) == 2 and a else ""
            usage = [r["usage"] for _, r in history]
            measured = [u for u in usage if u["basis"] == "measured"]
            routes = 0
            if args.oneway:
                # Shadow only for routing counts. Outside the service timing; no model.
                for d, _ in history:
                    routes += int(oneway.plan(d, await engine.analyze(d)) is not None)
            rows.append(dict(id=key, domain=domain, calls=len(history),
                             asked=int(history[0][1]["status"] == "clarify"),
                             selected=int(len(history) == 2), eligible=int(bool(q)),
                             kept=int(kept), changed=int(y != x), review_ms=round(1000 * seconds, 3),
                             planned=routes, accepted=sum(u["model"] == "ghost-oneway" for u in usage),
                             usage_reports=len(measured),
                             reported_in=sum(u["inputTokens"] for u in measured) if measured else None,
                             reported_out=sum(u["outputTokens"] for u in measured) if measured else None))
            data.append((x, y, a, q, z))
    lookup = token_counts(data, args.adapter)
    for row, vals in zip(rows, data):
        row.update({k: lookup[v] for k, v in zip("xyaqz", vals)})
    return rows


def summary(rows):
    def total(k):
        return sum(r[k] or 0 for r in rows)
    n = len(rows)
    ms = sorted(r["review_ms"] for r in rows)
    base = total("x") + total("z")
    ghost = total("y") + total("z")
    extra = {k: sum((r[k] + 2*r["a"] + r["q"]) * r["eligible"] for r in rows) for k in "xy"}
    stats = {k: total(k) for k in ("x", "y", "z", "asked", "selected", "eligible", "changed",
                                  "kept", "calls", "planned", "accepted", "usage_reports")}
    stats.update(n=n, review_s=round(sum(ms)/1000, 4), median_ms=statistics.median(ms),
                 p95_ms=ms[math.ceil(.95*n)-1], shorter=sum(r["y"] < r["x"] for r in rows),
                 longer=sum(r["y"] > r["x"] for r in rows),
                 reported_local_tokens=(total("reported_in")+total("reported_out")) if total("usage_reports") else None,
                 avoid_to_break_even_if_g0=(math.ceil((ghost-base)*total("eligible")/extra["x"])
                                            if extra["x"] and ghost>base else 0 if ghost <= base else None))
    # Time scenario assumes a fixed 20 s for every GPT turn (including user work),
    # a 1 s review action on each task, plus 2 s per selected clarification.
    burden = sum(ms)/1000 + n + 2*total("selected")
    scenarios = {}
    for p, g in [(0,0), (.25,.10), (.5,.25), (.5,.10), (1,0)]:
        x = base + p*extra["x"]
        y = ghost + g*extra["y"]
        avoided = total("eligible") * (p-g)
        scenarios[f"{round(p*100)}/{round(g*100)}"] = dict(
            plain=round(x, 2), ghost=round(y, 2), save_pct=round(100*(1-y/x), 3),
            avoided=round(avoided, 2), save_s=round(20*avoided-burden, 2),
            break_even_turn_s=round(burden/avoided, 3) if avoided > 0 else None)
    stats["scenarios"] = scenarios
    return stats


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--exe", type=Path)
    parser.add_argument("--oneway", action="store_true")
    parser.add_argument("--adapter", type=Path)
    parser.add_argument("--output", type=Path, default=Path("results"))
    parser.add_argument("--smoke", action="store_true")
    args = parser.parse_args()
    if args.oneway and not args.exe:
        parser.error("--oneway requires --exe")
    rows = await collect(args)
    args.output.mkdir(parents=True, exist_ok=True)
    with (args.output/"metrics.csv").open("w", newline="", encoding="utf8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    out = dict(seed=SEED, mode="installed-oneway" if args.oneway else "installed-basic" if args.exe else "engine",
               gpt_calls=0, encoding="o200k_base", assumptions="synthetic equal final; retry % on eligible only; GPT 20s/turn; review 1s + selection 2s; local tokens separate",
               overall=summary(rows), domains={k:summary([r for r in rows if r["domain"] == k]) for k in BUILDERS})
    eligible = [r for r in rows if r["eligible"]]
    out["eligible_only"] = summary(eligible) if eligible else None
    print(json.dumps(out, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    asyncio.run(main())

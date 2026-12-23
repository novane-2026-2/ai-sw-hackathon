// Build ui first. Browser test uses the real packaged page and synthetic setup
// state only. No Ollama process, installer, package manager or network required.
const { chromium } = require("playwright");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..", "dist");

async function test() {
  const browser = await chromium.launch({ executablePath: process.env.GHOST_TEST_CHROME, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 510, height: 570 }, locale: "ko-KR" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    await page.route(/^https?:/, route => {
      errors.push("External request");
      return route.abort();
    });
    await page.addInitScript(() => {
      window.actions = [];
      window.ghostSetup = {
        subscribe(listener) {
          window.publish = listener;
          listener({seq: 2, phase: "install", active: false});
          return () => { window.publish = null; };
        },
        async getState() { return {seq: 1, phase: "checking", active: false}; },
        async action(name) { window.actions.push(name); },
      };
    });
    await page.goto(pathToFileURL(path.join(root, "setup.html")).href);
    const el = id => page.locator("#" + id);
    const actions = () => page.evaluate(() => window.actions);
    let seq = 2;
    const fits = async () => {
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth && document.body.scrollHeight <= innerHeight));
    };
    const show = async (phase, attrs = {}) => {
      await page.evaluate(s => window.publish(s), {seq: ++seq, phase, active: false, ...attrs});
      await fits();
    };
    await fits();
    assert.equal(await el("primary").textContent(), "Ollama 설치하기");
    await el("primary").evaluate(b => b.click());
    assert.deepEqual(await actions(), []);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await show("waiting");
    await el("extra").click();
    await el("primary").click();
    await show("starting");
    assert.ok(await el("primary").isDisabled());
    await show("missing", {freeGB: 15.1});
    assert.match(await el("note").textContent(), /6\.6 GB.*15\.1 GB/);
    assert.deepEqual(await actions(), ["install", "website", "retry"]);
    await el("primary").click();
    await show("pulling");
    assert.ok(await el("skip").isHidden());
    assert.equal(await el("progress").getAttribute("value"), null);
    await show("pulling", {completed: 3_300_000_000, total: 6_600_000_000});
    assert.equal(await el("model").textContent(), "50%");
    await page.evaluate(() => window.publish({seq: 2, phase: "install", active: false}));
    assert.equal(await el("model").textContent(), "50%");
    await el("primary").click();
    await show("missing");
    await el("primary").click();
    await show("pulling", {verifying:true});
    assert.match(await el("model").textContent(), /검증/);
    await show("ready");
    assert.ok(await el("progress").isHidden());
    assert.equal(await el("primary").textContent(), "로컬 AI 사용하기");
    await el("primary").click();
    await show("ready", {active: true});
    assert.equal(await el("primary").textContent(), "완료");
    await el("primary").click();
    await el("skip").click();
    assert.deepEqual(await actions(), ["install", "website", "retry", "pull", "cancel", "pull", "enable", "close", "skip"]);
    for (const reason of ["disk", "download", "connection", "invalid", "start", "install", "save"]) {
      await show("error", {reason});
      assert.ok(await el("skip").isVisible());
      assert.equal(await el("extra").isVisible(), reason === "install");
      assert.equal(await el("primary").textContent(), "다시 확인하기");
    }
    await show("checking");
    await page.setViewportSize({width: 360, height: 380});
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.waitForFunction(() => document.querySelector("#ghost").currentSrc.startsWith("data:image/png"));
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await el("skip").click();
    await page.keyboard.press("Escape");
    assert.deepEqual((await actions()).slice(-2), ["skip", "close"]);
    assert.deepEqual(errors, []);
    console.log("PASS setup: no automatic installs, keyboard, retry, download, progress, cancel, verify, opt-in, disable, error recovery, reduced motion");
  } finally { await browser.close(); }
}
test().catch(e => {console.error(e); process.exitCode = 1;});

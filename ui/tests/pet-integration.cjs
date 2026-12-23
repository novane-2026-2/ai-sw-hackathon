// Optional browser integration. Use the real preload with a synthetic IPC transport.
// Run with TypeScript, Playwright and Chromium, or set GHOST_TEST_CHROME.
const { chromium } = require("playwright");
const path = require("node:path");
const fs = require("node:fs");
const ts = require("typescript");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");

function syntheticBridge() {
  const s = {
    connection: "online", draft: null, analysis: null, seq: 1, undoId: null, busy: false,
    stats: {analyzed: 0, independent: 0, applied: 0, level: 1},
    settings: {paused: false, autoLocal: true, showHints: true},
  };
  const events = window.events = [];
  let beforeAsk, original;
  const handlers = new Map();
  const publish = (channel, ...args) => handlers.get(channel)?.({}, ...args);
  let target = "ollama";
  const emit = () => {
    s.seq++;
    publish("ghost:state", structuredClone(s));
  };
  window.navigate = (text, canApply = true) => {
    publish("ghost:place", canApply ? "ChatGPT 웹" : "Claude 앱");
    s.draft = text ? {text, draftId: "demo", revision:s.seq, source:"accessibility", canApply} : null;
    s.analysis = null;
    s.undoId = null;
    emit();
  };
  window.provider = name => { target = name; publish("ghostpet:event", "advisor", name); };
  window.setPlace = name => publish("ghost:place", name);
  window.graduate = () => { s.stats = {...s.stats, level:5, analyzed:20, independent:16}; emit(); };
  const result = (status, usage) => {
    s.analysis = {
      ...s.draft, requestId: "r"+s.seq, skill:"format", status,
      question:"PPT에서 뭘 줄일까?", choices:[{id:"body", label:"장당 글자 수"}],
      suggestionId:"s"+s.seq, rewrite:usage?.model === "ghost-oneway"
        ? s.draft.text + " 원래 순서를 유지해줘." : "장수는 그대로 두고 본문만 줄여줘.",
      tip:"범위를 알려 줘.", usage,
    };
    s.stats.analyzed++;
    emit();
  };
  const endpoints = {
    "ghostpet:advisor": async () => target,
    "ghostpet:profile": async () => ({format:[2,3,0,1]}),
    "ghostpet:handoff": async () => { events.push({type:"handoff"}); },
    "ghostpet:advise": async approval => {
      const preview = document.getElementById("remotePreview");
      if (!preview.offsetWidth || preview.textContent !== approval.text) throw Error("Missing preview");
      events.push({type:"advise", ...approval});
      result("suggest", target === "ollama" ? {engine:"local", model:"ollama"} : {engine:"remote"});
      return {ok:true};
    },
    "ghost:getState": async () => structuredClone(s),
    "ghost:command": async command => {
      events.push(command);
      switch (command.type) {
        case "review":
          if (target === "oneway") result("suggest", {engine:"local", model:"ghost-oneway"});
          else result(command.choiceId ? "suggest" : "clarify");
          break;
        case "apply":
          original = s.draft.text;
          s.draft.text = s.analysis.rewrite;
          s.draft.revision++;
          s.analysis = null;
          s.undoId = "undo";
          emit();
          break;
        case "undo":
          s.draft.text = original;
          s.draft.revision++;
          s.undoId = null;
          emit();
          break;
        case "ask":
          beforeAsk = structuredClone({draft:s.draft, analysis:s.analysis});
          s.draft = {draftId:"ask", revision:1, source:"manual", text:command.text, canApply:false};
          s.analysis = {...s.draft, requestId:"ask", status:"tip", skill:"model", tip:"추론에 강한 모델"};
          emit();
          break;
        case "keep":
          if (s.draft.source === "manual") Object.assign(s, beforeAsk);
          else s.analysis = null;
          emit();
          break;
      }
      return {ok:true};
    },
  };
  return {
    contextBridge: { exposeInMainWorld: (name, value) => { window[name] = value; } },
    ipcRenderer: {
      send: (channel, type) => { if (channel === "ghostpet:send") events.push({type}); },
      on: (channel, listener) => handlers.set(channel, listener),
      removeListener: channel => handlers.delete(channel),
      invoke: (channel, ...args) => endpoints[channel](...args),
    },
  };
}

async function smoke() {
  const browser = await chromium.launch({executablePath:process.env.GHOST_TEST_CHROME, headless:true});
  try {
    const page = await browser.newPage({viewport:{width:396,height:640}, locale:"ko-KR"});
    const errors = [];
    page.setDefaultTimeout(4500);
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, "." + url.pathname);
      if (url.host !== "ghost.invalid" || !file.startsWith(root + path.sep)) {
        errors.push("Unexpected network request");
        return route.abort();
      }
      return route.fulfill({path:file, ...(file.endsWith("mjs") ? {contentType:"application/javascript"} : {})});
    });
    const preload = ts.transpileModule(
      fs.readFileSync(path.join(root, "..", "desktop", "src", "preload", "preload.ts"), "utf8"),
      {compilerOptions: {target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS}}).outputText;
    await page.addInitScript({content:
      `(() => {const exports = {}; const electronMock = (${syntheticBridge.toString()})();
      const require = n => { if (n === "electron") return electronMock; throw Error("Unexpected module"); };
      ${preload} })();`});
    await page.goto("http://ghost.invalid/pet.html");
    assert.deepEqual(errors, []);
    const el = id => page.locator("#"+id);
    const calls = type => page.evaluate(t => window.events.filter(e => e.type === t), type);
    const click = id => el(id).click();
    const draft = "  합성 초안\n이 PPT 좀 줄여줘. ";
    await page.setViewportSize({width:360, height:480});
    assert.ok(await el("tutorialPage").isVisible());
    await page.evaluate(text => { window.provider("oneway"); window.navigate(text); }, draft);
    await click("tutorialStart");
    assert.equal(await el("tutorialReview").textContent(), "질문 다듬기");
    await click("tutorialReview");
    const choose = choice => page.locator(`[data-tutorial-choice="${choice}"]`).click();
    const practiceDraft = el("tutorialPage").locator('[data-tutorial-step="apply"] [data-tutorial-draft]');
    const sample = "이 PPT 좀 줄여줘.";
    await choose("slides");
    assert.match(await el("tutorialRewrite").textContent(), /슬라이드 수를 줄여줘/);
    await click("tutorialBack");
    await choose("time");
    assert.match(await el("tutorialRewrite").textContent(), /5분 분량/);
    await click("tutorialBack");
    await choose("body");
    const rewrite = await el("tutorialRewrite").textContent();
    assert.match(rewrite, /수치와 출처/);
    assert.equal(await practiceDraft.textContent(), sample);
    await click("tutorialApply");
    assert.equal(await practiceDraft.textContent(), rewrite);
    await click("tutorialUndo");
    assert.equal(await practiceDraft.textContent(), sample);
    await click("tutorialNext");
    assert.equal(await el("tutorialReviewLabel").textContent(), "질문 다듬기");
    await click("tutorialDone");
    assert.equal(await el("draftView").textContent(), draft);
    for (const command of ["review", "apply", "undo", "settings", "advise"]) {
      assert.deepEqual(await calls(command), []);
    }
    assert.equal(await el("review").textContent(), "질문 다듬기");
    assert.ok(await el("advise").isHidden());
    await click("review");
    assert.deepEqual((await calls("review")).map(c => c.remote), [false]);
    assert.deepEqual(await calls("advise"), []);
    assert.deepEqual(await calls("apply"), []);
    assert.match(await el("reply").textContent(), /Ghost 모델 통합 검토 결과/);
    assert.equal(await el("reply").locator("mark").textContent(), " 원래 순서를 유지해줘.");
    assert.equal(await el("draftView").textContent(), draft);
    await click("apply");
    assert.equal(await el("draftView").textContent(), draft + " 원래 순서를 유지해줘.");
    await click("undo");
    assert.equal(await el("draftView").textContent(), draft);

    await page.reload();
    assert.ok(await el("tutorialPage").isHidden());
    await click("pet");
    await click("prefs");
    await click("showTutorial");
    assert.equal(await el("tutorialReview").textContent(), "검토하기");
    assert.match(await el("tutorialTitle").textContent(), /첫 코칭/);
    await click("tutorialSkip");
    assert.ok(await el("editorPage").isVisible());

    // Skipping on the first launch also prevents automatic reopening.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await click("tutorialSkip");
    await page.reload();
    assert.ok(await el("tutorialPage").isHidden());
    await page.setViewportSize({width:396, height:640});
    await click("pet");
    await page.evaluate(text => window.navigate(text), draft);
    assert.equal(await el("draftView").textContent(), draft);
    await click("review");
    await page.locator('[data-choice-id="body"]').click();
    assert.match(await el("apply").textContent(), /ChatGPT 웹/);
    await click("apply");
    await click("undo");
    assert.equal(await el("draftView").textContent(), draft);
    await click("askModel");
    assert.equal((await calls("ask"))[0].text, draft + "\n\n이 작업엔 어떤 모델이 좋아?");
    assert.match(await el("reply").textContent(), /추론에 강한 모델/);
    await click("askBack");
    await click("advise");
    assert.equal(await el("remotePreview").textContent(), draft);
    assert.match(await el("remoteScope").textContent(), /ChatGPT 웹.*Ghost 모델/);
    await el("adviseConfirmOk").evaluate(button => button.click()); // untrusted input
    await click("adviseConfirmCancel");
    await click("advise");
    await page.evaluate(() => window.navigate("새 초안"));
    assert.equal(await el("remotePreview").textContent(), "");
    await click("advise");
    await page.evaluate(() => window.setPlace(null));
    assert.ok(await el("remotePage").isHidden());
    assert.ok(await el("advise").isDisabled());
    await page.evaluate(() => window.setPlace("ChatGPT 웹"));
    await click("advise");
    await page.evaluate(() => window.provider("google"));
    assert.ok(await el("remotePage").isHidden());
    assert.equal((await calls("advise")).length, 0);
    await click("advise");
    assert.match(await el("remoteScope").textContent(), /Google AI Studio/);
    const expected = await el("remotePreview").evaluate(f => ({
      type:"advise", draftId:f.dataset.draftId, revision:+f.dataset.revision, text:f.textContent, target:f.dataset.target
    }));
    await click("adviseConfirmOk");
    assert.deepEqual(await calls("advise"), [expected]);
    await page.evaluate(({type,...approval}) => window.ghostPet.advise(approval), expected);
    assert.deepEqual(await calls("advise"), [expected]); // no reuse
    assert.match(await el("reply").textContent(), /외부 조언 결과/);
    await click("keep");
    await page.setViewportSize({width:360, height:480});
    await page.evaluate(() => {
      window.provider("ollama");
      window.navigate("다른 앱의 초안".repeat(230), false);
    });
    await click("advise");
    await click("adviseConfirmOk");
    assert.match(await el("reply").textContent(), /Ghost 모델 조언 결과/);
    assert.equal(await el("apply").count(), 0);
    await click("copy");
    assert.equal((await calls("copy")).length, 1);
    await click("progress");
    assert.match(await el("practice").textContent(), /자주 놓침.*3회/);
    await click("previewDegree");
    assert.equal(await el("pet").getAttribute("data-pose"), "graduate");
    await click("resume");
    await click("handoff");
    assert.equal((await calls("handoff")).length, 1);
    await page.evaluate(() => window.graduate());
    assert.ok(await el("recordPage").isVisible());
    assert.equal(await el("pet").getAttribute("data-pose"), "graduate");
    assert.equal(await el("tally").locator("div").filter({hasText:"직접 고쳤어"}).locator("dd").textContent(), "16");
    await click("resume");
    await click("review");
    await el("replyActions").locator("[data-choice-id]").click();
    await click("askModel");
    await click("askBack");
    assert.ok(await el("copy").isVisible()); // explicit review survives an Ask round-trip, including Lv.5
    const box = await el("pet").boundingBox();
    await page.mouse.move(box.x + 64, box.y + 64);
    await page.mouse.down();
    await page.mouse.move(box.x + 90, box.y + 55);
    await page.mouse.up();
    assert.ok((await calls("move")).length);
    assert.ok(await el("speech").isHidden());
    assert.equal((await calls("review")).some(c => c.remote), false);
    assert.deepEqual(errors, []);
    console.log("PASS synthetic pet overlay, onboarding and replay, one-way review, choice/apply/undo, model guide, one-shot approval, copy-only, skills, handoff");
  } finally { await browser.close(); }
}
smoke().catch(error => { console.error(error); process.exitCode = 1; });

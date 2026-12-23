import { levelOf, opacity, position, practicePlan, remotePreview, samePreview, stages, visibleAdvice } from "./policy.mjs";

const el = id => document.getElementById(id);
const pet = el("pet"), editor = el("ghost-editor"), question = el("ghost-question");
const host = window.ghostPet;
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const get = key => { try { return localStorage.getItem("ghost." + key); } catch { return null; } };
function save(key, enabled) {
  try {
    if (enabled) localStorage.setItem("ghost." + key, "1");
    else localStorage.removeItem("ghost." + key);
  } catch { /* Storage may be disabled. */ }
}
let reduced = !!get("quietMotion");
let api = window.ghost, demo;
let snapshot, lastSeq = -1, busy = false, composing = false;
let page = "hello", ask = false, explicit = false, editing = false, asleep = false;
let greeting = "안녕! 난 고스트야.", transient = "wave", face = "";
let sleepTimer, noticeTimer, greetingTimer, faceTimer, eraseTimer, layoutFrame, editTimer;
let anchor = { x: innerWidth - 126, y: innerHeight - 107 };
let drag = null, manualQuestion = "", latestRegions = "", confirmErase = false;
let degreeShown = !!get("graduated"), previewDegree = false;
let lastResponse = "", pendingGraduation = false;
let remoteTarget = null, preview = null;
let profile = {};

function schedule() {
  cancelAnimationFrame(layoutFrame);
  layoutFrame = requestAnimationFrame(place);
}
function place() {
  const speech = el("speech");
  if (drag?.moved && page === "hello" && anchor.y < speech.offsetHeight + 86) {
    show("");
    return;
  }
  const visible = !speech.hidden;
  const geometry = position(innerWidth, innerHeight, anchor, speech.offsetWidth, speech.offsetHeight,
    ["idea", "graduate", "sleep"].includes(face) ? 4 : face === "sparkle" ? 12 : 30);
  pet.style.left = geometry.petLeft + "px";
  pet.style.top = geometry.petTop + "px";
  speech.style.left = geometry.left + "px";
  speech.style.top = geometry.top + "px";
  speech.style.setProperty("--tail", geometry.tail + "px");
  const rects = [{ x: geometry.petLeft + 7, y: geometry.petTop + 15, width: 114, height: 111 }];
  if (visible) rects.push({ x: geometry.left, y: geometry.top, width: speech.offsetWidth, height: speech.offsetHeight + 10 });
  const next = JSON.stringify(rects);
  if (next !== latestRegions) { host?.send("hit", rects); latestRegions = next; }
}
new ResizeObserver(schedule).observe(el("speech"));
window.addEventListener("resize", schedule);

function wake() {
  clearTimeout(sleepTimer);
  if (asleep) { asleep = false; paintFace(); }
  sleepTimer = setTimeout(() => { asleep = true; paintFace(); }, 45000);
}
function showPose(name, ms) {
  clearTimeout(faceTimer);
  transient = name;
  paintFace();
  faceTimer = setTimeout(() => { transient = ""; paintFace(); }, ms);
}
function paintFace() {
  const level = levelOf(snapshot?.stats);
  const resting = !page || page === "hello";
  const result = currentAnswer();
  const coaching = visibleAdvice(result, level, explicit, snapshot?.settings.showHints, profile);
  const next = snapshot?.settings.paused ? "sleep"
    : drag?.moved ? "wave"
    : page === "record" && (level === 5 || previewDegree) ? "graduate"
    : transient || (asleep && resting ? "sleep"
      : !resting && page === "editor" && (editing || snapshot?.busy) ? "reading"
      : page === "editor" && coaching ? (result.status === "pass" ? "thumbs-up" : "idea")
      : "idle");
  const still = reduced || motion.matches;
  const image = el("character");
  if (face !== next || image.dataset.still !== String(still)) {
    face = next;
    image.dataset.still = String(still);
    image.src = still
      ? new URL(`../assets/ghost/pet/${next}.png`, import.meta.url).href
      : new URL(`../assets/ghost/pet/${next}.gif`, import.meta.url).href;
    pet.dataset.pose = next;
    schedule();
  }
  pet.style.setProperty("--alpha", opacity(level, !!page || !!transient || !!drag));
  document.body.classList.toggle("reduced", still);
}
motion.addEventListener("change", paintFace);

function show(pageName, focus = false, preview = false) {
  previewDegree = preview;
  if (pageName !== "remote") clearPreview();
  clearTimeout(greetingTimer);
  clearTimeout(eraseTimer);
  confirmErase = false;
  if (pageName !== "hello") {
    clearTimeout(faceTimer);
    transient = "";
  }
  page = pageName;
  wake();
  render();
  el("scroll").scrollTop = 0;
  if (focus && page === "editor" && !snapshot?.settings.paused) (ask ? question : editor).focus();
  if (!page) pet.focus({ preventScroll: true });
}

function clearPreview() {
  preview = null;
  el("remotePreview").textContent = "";
}
function currentPreview() {
  return remotePreview(snapshot, ask, (ask ? question : editor).value, remoteTarget);
}
function previewRemote() {
  if (busy || composing || snapshot?.busy || page !== "editor") return;
  preview = currentPreview();
  if (!preview) return;
  const receiver = preview.target === "openai" ? "OpenAI" : "설정된 모델 제공자";
  const mode = ask ? "사용법 질문" : "프롬프트 검토";
  el("remoteScope").textContent = receiver + "에게 아래 글 전체와 " + mode +
    " 모드, 현재 레벨(" + preview.level + ")만 보낼 수 있어.";
  const field = el("remotePreview");
  field.textContent = preview.text;
  Object.assign(field.dataset, { mode: preview.mode, level: preview.level, target: preview.target });
  show("remote");
  field.scrollTop = 0;
  el("remoteCancel").focus({ preventScroll: true });
}
function confirmRemote(event) {
  if (!event.isTrusted || page !== "remote" || busy || composing || snapshot?.busy ||
      !samePreview(preview, currentPreview())) return;
  const { command } = preview;
  explicit = true;
  if (ask) manualQuestion = command.text;
  show("editor");
  void send(command);
}

function greet(message, duration = 5200) {
  greeting = message;
  show("hello");
  greetingTimer = setTimeout(() => { if (page === "hello") { page = ""; render(); } }, duration);
}

function currentAnswer() {
  const a = snapshot?.analysis, d = snapshot?.draft;
  if (!a || !d || a.draftId !== d.draftId || a.revision !== d.revision) return null;
  if (ask ? d.source !== "manual" || question.value !== manualQuestion
          : !d.canApply || d.text !== editor.value) return null;
  return a;
}
function message(text) {
  clearTimeout(noticeTimer);
  el("notice").textContent = text;
  if (text) noticeTimer = setTimeout(() => message(""), 5000);
}
function reference(draft) {
  return { draftId: draft.draftId, revision: draft.revision };
}
async function send(cmd) {
  if (busy || !api) return false;
  busy = true;
  message("");
  render();
  try {
    const receipt = await api.command(cmd);
    if (!receipt?.ok) { message(receipt?.message || "다시 확인해 줘."); return false; }
    return true;
  } catch { message("코치와 연결이 끊겼어."); return false; }
  finally { busy = false; render(); }
}

async function review(choiceId = null) {
  if (busy || composing || snapshot?.busy || snapshot?.settings.paused) return;
  explicit = true;
  if (ask) {
    if (!question.value.trim()) return;
    manualQuestion = question.value;
    await send({ type: "ask", text: manualQuestion, remote: false });
  } else {
    const draft = snapshot?.draft;
    if (!draft?.canApply || editor.value !== draft.text) return;
    await send({ type: "review", ...reference(draft), remote: false, choiceId });
  }
}

function add(parent, tag, text = "", className = "") {
  const child = document.createElement(tag);
  child.textContent = text;
  if (className) child.className = className;
  parent.append(child);
  return child;
}
function action(parent, label, fn, kind = "") {
  const button = add(parent, "button", label, kind);
  button.type = "button";
  button.onclick = fn;
  button.disabled = busy;
}

function updateProfile(data) {
  profile = data || {};
  const area = el("practice");
  const rows = practicePlan(profile);
  area.replaceChildren();
  area.hidden = rows.length === 0;
  if (!rows.length) return;
  add(area, "strong", "역량별 연습");
  for (const row of rows) {
    const line = add(area, "div", row.label);
    add(line, "b", "Lv. " + row.level);
    if (row.misses >= 2) add(line, "span", "자주 놓침 · " + row.misses + "회");
  }
  add(area, "p", "다음 목표 · " + rows[0].goal);
}

function renderReply(level) {
  const area = el("reply"), d = snapshot?.draft;
  const a = currentAnswer();
  const undo = !ask && snapshot?.undoId;
  const visible = visibleAdvice(a, level, explicit, snapshot?.settings.showHints, profile);
  const id = [a?.requestId, visible, undo, busy, ask, d?.revision, snapshot?.error?.code, snapshot?.settings.paused].join("|");
  if (lastResponse === id) return;
  lastResponse = id;
  area.replaceChildren();
  area.hidden = false;
  if (visible && a?.usage?.engine === "remote") add(area, "p", "외부 검토 결과", "source");
  else if (visible && a?.usage?.basis === "measured")
    add(area, "p", "로컬 결과 · 외부 사용량 집계됨", "source");
  else if (visible && remoteTarget) add(area, "p", "로컬 검토 결과", "source");
  if (snapshot?.settings.paused) {
    action(area, "코칭 다시 시작", () => changeSetting("paused", false), "primary wide");
  } else if (snapshot?.error) {
    add(area, "p", snapshot.error.message);
  } else if (undo) {
    add(area, "strong", "이 초안에만 적용했어.");
    action(area, "되돌리기", () => send({ type: "undo", undoId: undo }));
  } else if (!visible) {
    area.hidden = true;
  } else if (a.status === "pass") {
    add(area, "strong", "좋아, 이대로 물어봐도 돼!");
    if (a.tip) add(area, "p", a.tip);
    add(area, "p", "다음 작업을 시작할 땐 새 초안을 눌러 줘.");
  } else if (a.status === "clarify") {
    add(area, "strong", a.question);
    const row = add(area, "div", "", "row");
    for (const choice of a.choices) action(row, choice.label, () => review(choice.id), "choice");
    add(area, "p", a.tip);
  } else if (a.status === "suggest") {
    add(area, "strong", "이렇게 물어보면 어때?");
    add(area, "p", a.rewrite, "suggestion");
    add(area, "p", a.tip);
    const row = add(area, "div", "", "actions");
    const ref = reference(d);
    const acceptRewrite = async type => {
      if (!await send({type, ...ref, suggestionId:a.suggestionId})) return;
      if (type === "copy") message("개선문을 복사했어.");
      if ([...a.rewrite].length < [...d.text].length) showPose("sparkle", 1800);
    };
    if (d.canApply) action(row, "초안에 적용", () => acceptRewrite("apply"), "primary");
    action(row, "복사", () => acceptRewrite("copy"));
    action(row, "직접 수정", () => { editor.focus(); editor.setSelectionRange(editor.value.length, editor.value.length); }, "plain");
    action(row, "원문 유지", () => send({ type:"keep", ...ref }), "plain");
  } else {
    add(area, "p", a.tip);
  }
}

function render() {
  const level = levelOf(snapshot?.stats);
  const options = snapshot?.settings;
  const connected = snapshot && snapshot.connection !== "offline";
  if (page === "remote") {
    if (!samePreview(preview, currentPreview())) {
      clearPreview();
      page = "editor";
    } else {
      el("remotePreview").dataset.seq = String(snapshot.seq);
      el("remoteConfirm").disabled = !!(busy || composing || snapshot.busy);
    }
  }
  el("speech").hidden = !page;
  el("greeting").hidden = page !== "hello";
  el("panel").hidden = !page || page === "hello";
  el("helloText").textContent = greeting;
  pet.setAttribute("aria-expanded", String(!!page && page !== "hello"));
  el("editorPage").hidden = page !== "editor";
  el("remotePage").hidden = page !== "remote";
  el("recordPage").hidden = page !== "record";
  el("settingsPage").hidden = page !== "settings";
  el("progress").setAttribute("aria-pressed", String(page === "record"));
  el("prefs").setAttribute("aria-pressed", String(page === "settings"));
  el("level").textContent = level === 5 ? "졸업" : "Lv. " + level;
  el("status").textContent = snapshot?.connection === "demo" ? "로컬 데모" : !connected ? "로컬 코치 연결 중"
    : options.paused ? "잠시 쉬는 중" : level === 5 ? "요청할 때만 코칭" : "로컬 코치 연결됨";
  el("lamp").className = connected && !options.paused ? "online" : "offline";
  el("detail").textContent = remoteTarget ? "외부 검토는 매번 동의" : "외부 전송 꺼짐";
  el("reviewMode").setAttribute("aria-pressed", String(!ask));
  el("askMode").setAttribute("aria-pressed", String(ask));
  editor.hidden = ask;
  question.hidden = !ask;
  const field = ask ? question : editor;
  const inSync = ask || (snapshot?.draft?.canApply && snapshot.draft.text === editor.value);
  el("review").disabled = !!(busy || composing || !inSync || snapshot?.busy || !connected || options.paused ||
    !field.value.trim() || [...field.value].length > 16000);
  el("review").textContent = snapshot?.busy ? "읽는 중…" : ask ? "물어보기" : "검토하기";
  el("remote").hidden = !remoteTarget;
  el("remote").disabled = el("review").disabled || !currentPreview();
  el("fresh").textContent = ask ? "새 질문" : "새 초안";
  el("fresh").disabled = busy;
  renderReply(level);
  const [name, description] = stages[previewDegree ? 4 : level - 1];
  el("recordPage").classList.toggle("diploma", level === 5 || previewDegree);
  el("previewDegree").hidden = level === 5 || options?.paused;
  el("previewDegree").textContent = previewDegree ? "성장 기록으로" : "졸업식 미리보기";
  el("ribbon").textContent = previewDegree ? "미리보기 · 성장 기록은 그대로예요"
    : level === 5 ? "GRADUATE   ·   LV. 5" : "LEVEL 0" + level + " / 05";
  el("stage").textContent = name;
  el("stageTip").textContent = description;
  el("done").textContent = snapshot?.stats.independent ?? 0;
  el("adopted").textContent = snapshot?.stats.applied ?? 0;
  el("checked").textContent = snapshot?.stats.analyzed ?? 0;
  document.querySelectorAll(".steps i").forEach((step, i) => step.classList.toggle("done", previewDegree || i < level));
  for (const key of ["paused", "autoLocal", "showHints"]) {
    el(key).checked = !!options?.[key] && !(key !== "paused" && level === 5);
    el(key).disabled = !options || busy || (key !== "paused" && level === 5);
  }
  el("reduce").checked = reduced || motion.matches;
  el("reduce").disabled = motion.matches;
  el("preferenceNote").textContent = level === 5 ? "졸업 후에는 검토하기를 누를 때만 도와줄게."
    : remoteTarget ? "외부 검토를 매번 직접 허용할 때만 이 글을 보낼 수 있어. 자동 검토는 항상 로컬에서 해."
    : "여기 적은 초안만 확인해. 다른 앱의 화면을 읽거나 메시지를 보내지 않아.";
  el("erase").textContent = confirmErase ? "삭제 확정" : "기록 삭제";
  el("erase").classList.toggle("confirm", confirmErase);
  paintFace();
  schedule();
}

function accept(next) {
  if (!next || next.seq <= lastSeq) return;
  lastSeq = next.seq;
  const before = snapshot;
  const priorLevel = levelOf(before?.stats), level = levelOf(next.stats);
  snapshot = next;
  if (demo && next.draft?.canApply && !composing) editor.value = next.draft.text;
  if (next.analysis && next.analysis.requestId !== before?.analysis?.requestId) {
    editing = false;
    clearTimeout(editTimer);
    if (next.analysis.status === "pass" && next.settings.showHints && level <= 2) showPose("thumbs-up", 2100);
  }
  if (level >= 4 && page === "hello" && !pendingGraduation) show("");
  if (level === 5 && !degreeShown && next.connection === "online") {
    degreeShown = true;
    save("graduated", true);
    pendingGraduation = true;
    if (!page || page === "hello") {
      greet("졸업을 축하해! 졸업장 보기", 10000);
      showPose("graduate", 10000);
    } else if (!next.settings.paused) openRecord();
  } else if (level > priorLevel && before?.stats.analyzed && level < 5) {
    showPose("fade", 2800);
    if (page === "editor") message("레벨 " + level + " 달성! 이제 한 걸음 물러날게.");
  }
  if (level < 5 && next.connection === "online" && next.stats.analyzed > 0) pendingGraduation = false;
  render();
}

function openRecord() {
  pendingGraduation = false;
  show("record");
  if (api) void api.command({ type: "refreshStats" }).catch(() => {});
}
function toggle() {
  if (page && page !== "hello") { show(""); return; }
  if (pendingGraduation) { openRecord(); return; }
  show("editor", true);
}
function newDraft() {
  const field = ask ? question : editor;
  field.value = "";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.focus();
  message("");
}
function switchMode(toAsk) {
  if (ask === toAsk) return;
  ask = toAsk;
  explicit = false;
  message("");
  if (!ask && editor.value && snapshot?.draft?.source === "manual")
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  show("editor", true);
}
function changeSetting(key, value) {
  if (snapshot) return send({ type: "settings", settings: { ...snapshot.settings, [key]: value } });
}

el("hello").onclick = toggle;
el("previewDegree").onclick = () => show("record", false, !previewDegree);
el("back").onclick = el("resume").onclick = () => show("editor", true);
el("progress").onclick = el("level").onclick = () => page === "record" ? show("editor", true) : openRecord();
el("prefs").onclick = () => show(page === "settings" ? "editor" : "settings");
el("reviewMode").onclick = () => switchMode(false);
el("askMode").onclick = () => switchMode(true);
el("fresh").onclick = newDraft;
el("review").onclick = () => review();
el("remote").onclick = previewRemote;
el("remoteCancel").onclick = () => show("editor", true);
el("remoteConfirm").onclick = confirmRemote;
el("quit").onclick = () => host ? host.send("quit") : show("");
el("position").onclick = () => {
  if (host) host.send("home");
  else { anchor = { x: innerWidth - 126, y: innerHeight - 107 }; show(""); }
};
el("erase").onclick = async () => {
  if (!confirmErase) {
    confirmErase = true;
    render();
    eraseTimer = setTimeout(() => { confirmErase = false; render(); }, 4000);
    return;
  }
  if (await send({ type: "clearHistory" })) {
    save("graduated", false);
    degreeShown = pendingGraduation = false;
    ask = false;
    question.value = "";
    newDraft();
    show("editor");
    message("코칭 기록을 삭제했어.");
  }
};
for (const key of ["paused", "autoLocal", "showHints"]) el(key).onchange = () => changeSetting(key, el(key).checked);
el("reduce").onchange = () => { reduced = el("reduce").checked; save("quietMotion", reduced); paintFace(); };
document.querySelectorAll("[data-close]").forEach(button => button.onclick = () => show(""));
for (const field of [editor, question]) {
  field.addEventListener("compositionstart", () => { composing = true; });
  field.addEventListener("compositionend", () => { composing = false; render(); });
  field.addEventListener("input", () => {
    wake();
    message("");
    explicit = false;
    transient = "";
    editing = !!field.value && levelOf(snapshot?.stats) < 5;
    clearTimeout(editTimer);
    editTimer = setTimeout(() => { editing = false; paintFace(); }, 1200);
    if (field === editor && demo) demo.edit(editor.value, true, false, !composing);
    render();
  });
}
document.addEventListener("keydown", event => {
  wake();
  if (event.isComposing || composing) return;
  if (event.key === "Escape") page === "remote" ? show("editor", true) : show("");
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && page === "editor") {
    event.preventDefault();
    if (!el("review").disabled) void review();
  }
});

const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
pet.onkeydown = e => {
  if (!deltas[e.key]) return;
  e.preventDefault();
  const [x, y] = deltas[e.key].map(v => v * (e.shiftKey ? 32 : 8));
  if (host) host.send("step", { x, y });
  else { anchor = { x: anchor.x + x, y: anchor.y + y }; schedule(); }
};
pet.onpointerdown = event => {
  if (event.button !== 0 || !event.isPrimary || drag) return;
  wake();
  const origin = {x: pet.offsetLeft + 64, y: pet.offsetTop + 64};
  drag = { id: event.pointerId, x: event.screenX, y: event.screenY, origin, moved: false };
  pet.setPointerCapture(event.pointerId);
  host?.send("start", origin);
};
pet.onpointermove = event => {
  if (!drag || drag.id !== event.pointerId) return;
  const dx = event.screenX - drag.x, dy = event.screenY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 5) return;
  if (!drag.moved && page && page !== "hello") show("");
  drag.moved = true;
  pet.classList.add("grabbed");
  if (host) host.send("move");
  else {
    anchor = { x: Math.min(innerWidth - 64, Math.max(64, drag.origin.x + dx)),
      y: Math.min(innerHeight - 76, Math.max(64, drag.origin.y + dy)) };
    schedule();
  }
  paintFace();
};
function endDrag(event) {
  if (!drag || (event && drag.id !== event.pointerId)) return;
  const clicked = !drag.moved && event?.type === "pointerup";
  const id = drag.id;
  drag = null;
  pet.classList.remove("grabbed");
  if (pet.hasPointerCapture(id)) pet.releasePointerCapture(id);
  host?.send("stop");
  if (clicked) toggle();
  else paintFace();
}
pet.onpointerup = pet.onpointercancel = pet.onlostpointercapture = endDrag;
pet.onclick = event => { if (event.detail === 0) toggle(); };
pet.oncontextmenu = event => {
  event.preventDefault();
  if (host) host.send("menu"); else show("settings");
};
window.addEventListener("blur", () => {
  endDrag();
  if (page && page !== "hello") show("");
});

host?.listen((event, value) => {
  if (event === "profile") {
    updateProfile(value);
    render();
  }
  if (event === "remote") {
    remoteTarget = value === "openai" || value === "configured" ? value : null;
    render();
  }
  if (event === "anchor") { anchor = value; schedule(); }
  if (event === "action") {
    if (value === "open") show("editor", true);
    if (value === "progress") openRecord();
    if (value === "home") greet("여기 있을게!");
  }
});
host?.send("ready");
greet(greeting);
showPose("wave", 3300);

if (!api && import.meta.env?.DEV && !host) {
  demo = new (await import("../mock.ts")).MockBridge();
  demo.s.draft = null;
  api = demo;
}
if (api) {
  const off = api.subscribe(accept);
  window.addEventListener("pagehide", off, {once:true});
  api.getState().then(accept).catch(() => message("코치와 연결할 수 없어."));
} else {
  message("연결이 끊겼어. GHOST 앱을 다시 열어 줘.");
}

import { levelOf, opacity, position, stages, visibleAdvice } from "./policy.mjs";

// GHOST 유령(pet) 오버레이. desktop 과 통합할 때는 ChatGPT·Claude 입력창의 글을
// window.ghost 로 읽어 말풍선에 보여 준다. 말풍선 안에서 직접 글을 쓰지 않는다.
// 창은 활성화되지 않으므로(focusable:false) 입력칸 포커스를 뺏지 않는다 — focus() 를 부르지 않는다.
// 움직임·드래그·말풍선 모양·졸업식 미리보기는 그대로 둔다.

const MODEL_QUESTION = "이 작업엔 어떤 모델이 좋아?";
const MAX_DRAFT = 15000; // 질문까지 합쳐 규격의 16,000자를 넘지 않게
const modelQuestion = (draft) => [...draft].slice(0, MAX_DRAFT).join("") + "\n\n" + MODEL_QUESTION;
/** preload 가 상태와 함께 알려 주는 적용 위치(예: "Claude 앱"). */
const place = () => document.documentElement.dataset["ghostPlace"] ?? "입력창";

const el = id => document.getElementById(id);
const pet = el("pet");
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
let snapshot, lastSeq = -1, busy = false;
let page = "hello", explicit = false, asleep = false;
let greeting = "안녕! 난 고스트야.", transient = "wave", face = "";
let sleepTimer, noticeTimer, greetingTimer, faceTimer, eraseTimer, layoutFrame;
let anchor = { x: innerWidth - 126, y: innerHeight - 107 };
let drag = null, latestRegions = "", confirmErase = false;
let degreeShown = !!get("graduated"), previewDegree = false;
let lastResponse = "", pendingGraduation = false;
// 적용 성공 안내. 그 적용이 그대로 있는 동안만 보여 준다.
let applied = null;

function schedule() {
  cancelAnimationFrame(layoutFrame);
  layoutFrame = requestAnimationFrame(layout);
}
function layout() {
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
function analysisFor() {
  const a = snapshot?.analysis, d = snapshot?.draft;
  return a && d && a.draftId === d.draftId && a.revision === d.revision ? a : null;
}
function paintFace() {
  const level = levelOf(snapshot?.stats);
  const resting = !page || page === "hello";
  const a = analysisFor();
  const coaching = visibleAdvice(a, level, explicit, snapshot?.settings?.showHints);
  const next = snapshot?.settings?.paused ? "sleep"
    : drag?.moved ? "wave"
    : page === "record" && (level === 5 || previewDegree) ? "graduate"
    : transient || (asleep && resting ? "sleep"
      : !resting && page === "editor" && snapshot?.busy ? "reading"
      : page === "editor" && coaching ? (a.status === "pass" ? "thumbs-up" : "idea")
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

// 입력창 포커스를 지키려고 이 화면은 어떤 요소에도 focus() 를 걸지 않는다.
function show(pageName, preview = false) {
  previewDegree = preview;
  clearTimeout(greetingTimer);
  clearTimeout(eraseTimer);
  confirmErase = false;
  if (pageName !== "hello") { clearTimeout(faceTimer); transient = ""; }
  page = pageName;
  wake();
  render();
  el("scroll").scrollTop = 0;
}

function greet(text, duration = 5200) {
  greeting = text;
  show("hello");
  greetingTimer = setTimeout(() => { if (page === "hello") { page = ""; render(); } }, duration);
}

function message(text) {
  clearTimeout(noticeTimer);
  el("notice").textContent = text;
  if (text) noticeTimer = setTimeout(() => message(""), 5000);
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

// ---- window.ghost 로 보내는 명령들 -----------------------------------------
async function review(choiceId = null) {
  const d = snapshot?.draft;
  if (busy || snapshot?.busy || snapshot?.settings?.paused || !d || d.source === "manual") return;
  explicit = true;
  await send({ type: "review", draftId: d.draftId, revision: d.revision, choiceId, remote: false });
}
async function askModel() {
  const d = snapshot?.draft;
  if (busy || snapshot?.busy || snapshot?.settings?.paused || !d || d.source === "manual") return;
  explicit = true;
  await send({ type: "ask", text: modelQuestion(d.text), remote: false });
}
async function askBack() {
  const d = snapshot?.draft;
  if (busy || !d || d.source !== "manual") return;
  await send({ type: "keep", draftId: d.draftId, revision: d.revision });
}
async function applySuggestion(a, ref, type) {
  if (!a.suggestionId) return;
  const before = [...(snapshot?.draft?.text ?? "")].length;
  const ok = await send({ type, suggestionId: a.suggestionId, draftId: ref.draftId, revision: ref.revision });
  if (!ok) return;
  if (type === "copy") message("개선문을 복사했어.");
  if (a.rewrite && [...a.rewrite].length < before) showPose("sparkle", 1800);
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

function renderReply(level) {
  const area = el("reply");
  const d = snapshot?.draft;
  const asking = d?.source === "manual";
  const a = analysisFor();
  const undo = !asking && snapshot?.undoId;
  const showApplied = !!applied;
  const visible = asking ? !!a : visibleAdvice(a, level, explicit, snapshot?.settings?.showHints);
  const id = [a?.requestId, visible, undo, busy, asking, d?.revision, snapshot?.error?.code, snapshot?.settings?.paused, showApplied, place()].join("|");
  if (lastResponse === id) return;
  lastResponse = id;
  area.replaceChildren();
  area.hidden = false;
  if (snapshot?.settings?.paused) {
    action(area, "코칭 다시 시작", () => changeSetting("paused", false), "primary wide");
  } else if (snapshot?.error) {
    add(area, "p", snapshot.error.message);
  } else if (showApplied) {
    add(area, "strong", "적용했어요! 확인하고 직접 전송하세요.");
    if (undo) action(area, "되돌리기", () => send({ type: "undo", undoId: undo }));
  } else if (undo) {
    add(area, "strong", "이 초안에만 적용했어.");
    action(area, "되돌리기", () => send({ type: "undo", undoId: undo }));
  } else if (asking) {
    add(area, "strong", a?.skill === "model" ? "이런 모델이 잘 맞아." : "이 작업에 도움이 될 방법이야.");
    if (a?.tip) add(area, "p", a.tip);
    action(area, "원래 제안으로", askBack, "plain");
  } else if (!visible) {
    area.hidden = true;
  } else if (a.status === "pass") {
    add(area, "strong", "좋아, 이대로 물어봐도 돼!");
    add(area, "p", "새 글을 쓰면 다시 살펴볼게.");
  } else if (a.status === "clarify") {
    add(area, "strong", a.question);
    const row = add(area, "div", "", "row");
    for (const choice of a.choices) action(row, choice.label, () => review(choice.id), "choice");
    if (a.tip) add(area, "p", a.tip);
  } else if (a.status === "suggest" && a.rewrite !== null) {
    add(area, "strong", "이렇게 물어보면 어때?");
    add(area, "p", "수정 전", "label");
    add(area, "p", d.text, "before");
    add(area, "p", "수정 후", "label");
    add(area, "p", a.rewrite, "suggestion");
    if (a.tip) add(area, "p", a.tip);
    const row = add(area, "div", "", "actions");
    const ref = { draftId: d.draftId, revision: d.revision };
    if (d.canApply) action(row, `Allow · ${place()}에 적용`, () => applySuggestion(a, ref, "apply"), "primary");
    else add(row, "span", `${place()}: 복사만 가능`, "plain");
    action(row, "복사", () => applySuggestion(a, ref, "copy"));
    action(row, "원문 유지", () => send({ type: "keep", ...ref }), "plain");
  } else if (a.tip) {
    add(area, "p", a.tip);
  } else {
    area.hidden = true;
  }
}

function render() {
  const level = levelOf(snapshot?.stats);
  const options = snapshot?.settings;
  const connected = snapshot && snapshot.connection !== "offline";
  const d = snapshot?.draft;
  const asking = d?.source === "manual";
  el("speech").hidden = !page;
  el("greeting").hidden = page !== "hello";
  el("panel").hidden = !page || page === "hello";
  el("helloText").textContent = greeting;
  pet.setAttribute("aria-expanded", String(!!page && page !== "hello"));
  el("editorPage").hidden = page !== "editor";
  el("recordPage").hidden = page !== "record";
  el("settingsPage").hidden = page !== "settings";
  el("progress").setAttribute("aria-pressed", String(page === "record"));
  el("prefs").setAttribute("aria-pressed", String(page === "settings"));
  el("level").textContent = level === 5 ? "졸업" : "Lv. " + level;
  el("status").textContent = snapshot?.connection === "demo" ? "로컬 데모" : !connected ? "로컬 코치 연결 중"
    : options?.paused ? "잠시 쉬는 중" : level === 5 ? "요청할 때만 코칭" : "로컬 코치 연결됨";
  el("lamp").className = connected && !options?.paused ? "online" : "offline";

  // 입력창에서 읽은 글(초안)을 보여 준다. 여기서는 쓰지 않는다.
  const view = el("draftView");
  view.textContent = !d ? "ChatGPT·Claude 입력창에 글을 쓰면 여기 보여요. (빈 입력창은 초안이 아니에요)"
    : asking ? "물어본 내용 · " + d.text
    : d.text;
  view.classList.toggle("empty", !d);
  el("review").hidden = asking;
  el("review").disabled = !!(busy || !d || asking || snapshot?.busy || !connected || options?.paused);
  el("review").textContent = snapshot?.busy && !asking ? "읽는 중…" : "검토하기";
  el("askModel").hidden = !d || asking;
  el("askModel").disabled = !!(busy || snapshot?.busy || options?.paused || !connected);
  el("askBack").hidden = !asking;
  el("askBack").disabled = !!busy;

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
    : "입력창에서 읽은 글만 확인해. 다른 앱 화면을 읽거나 메시지를 보내지 않아.";
  el("erase").textContent = confirmErase ? "삭제 확정" : "기록 삭제";
  el("erase").classList.toggle("confirm", confirmErase);
  paintFace();
  schedule();
}

function trackApplied(prev, s) {
  const d = s.draft;
  if (s.undoId !== null && d && !s.busy && !s.error && prev !== null && prev.undoId !== s.undoId) {
    applied = { undoId: s.undoId, draftId: d.draftId, revision: d.revision };
  } else if (applied && d?.source !== "manual" && (s.undoId !== applied.undoId || d?.draftId !== applied.draftId || d?.revision !== applied.revision)) {
    applied = null;
  }
}

function accept(next) {
  if (!next || next.seq <= lastSeq) return;
  const before = snapshot;
  trackApplied(before, next);
  const priorLevel = levelOf(before?.stats), level = levelOf(next.stats);
  lastSeq = next.seq;
  // 새 초안이 오면 자동 조언을 다시 숨긴다(검토하기를 누르면 다시 보인다).
  if (next.draft && next.draft.source !== "manual" &&
      (next.draft.draftId !== before?.draft?.draftId || next.draft.revision !== before?.draft?.revision)) explicit = false;
  snapshot = next;
  if (next.analysis && next.analysis.requestId !== before?.analysis?.requestId) {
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
  show("editor");
}
function changeSetting(key, value) {
  if (snapshot) return send({ type: "settings", settings: { ...snapshot.settings, [key]: value } });
}

el("hello").onclick = toggle;
el("previewDegree").onclick = () => show("record", !previewDegree);
el("back").onclick = el("resume").onclick = () => show("editor");
el("progress").onclick = el("level").onclick = () => page === "record" ? show("editor") : openRecord();
el("prefs").onclick = () => show(page === "settings" ? "editor" : "settings");
el("review").onclick = () => review();
el("askModel").onclick = askModel;
el("askBack").onclick = askBack;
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
    show("editor");
    message("코칭 기록을 삭제했어.");
  }
};
for (const key of ["paused", "autoLocal", "showHints"]) el(key).onchange = () => changeSetting(key, el(key).checked);
el("reduce").onchange = () => { reduced = el("reduce").checked; save("quietMotion", reduced); paintFace(); };
document.querySelectorAll("[data-close]").forEach(button => button.onclick = () => show(""));

document.addEventListener("keydown", event => {
  wake();
  if (event.isComposing) return;
  if (event.key === "Escape") show("");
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
  const origin = { x: pet.offsetLeft + 64, y: pet.offsetTop + 64 };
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
  if (event === "anchor") { anchor = value; schedule(); }
  if (event === "action") {
    if (value === "open") show("editor");
    if (value === "progress") openRecord();
    if (value === "home") greet("여기 있을게!");
  }
});
host?.send("ready");
greet(greeting);
showPose("wave", 3300);

if (!api && import.meta.env?.DEV && !host) {
  demo = new (await import("../mock.ts")).MockBridge();
  api = demo;
}
if (api) {
  const off = api.subscribe(accept);
  window.addEventListener("pagehide", off, { once: true });
  api.getState().then(accept).catch(() => message("코치와 연결할 수 없어."));
} else {
  message("연결이 끊겼어. GHOST 앱을 다시 열어 줘.");
}

import { advisorName, advisorPreview, sameAdvisorPreview, canCopyAfterRefusal, levelOf, opacity,
  practicePlan, visibleAdvice } from "./policy.mjs";
import { createTutorial } from "./tutorial.mjs";
import { canNudge, emptyMoves, markNudged, nudgeFor, nudgeText, outdated, parseUsage, trackConversation, trackMoves } from "./handoff.mjs";
import { clampBubble, defaultBubble, layoutBubble, TEXT_SCALE, clampTextScale, passedBySelf,
  diffSpans, hasChange, resultName, resultTally, graduationView } from "./view.mjs";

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
const tutorialKey = "tutorial.v1";
const tutorial = createTutorial(el("tutorialPage"), () => show("editor"));
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const get = key => { try { return localStorage.getItem("ghost." + key); } catch { return null; } };
function save(key, enabled) {
  try {
    if (enabled) localStorage.setItem("ghost." + key, "1");
    else localStorage.removeItem("ghost." + key);
  } catch { /* Storage may be disabled. */ }
}
let reduced = !!get("quietMotion");
let api = window.ghost;
let snapshot, lastSeq = -1, busy = false;
let page = "hello", requested = null, asleep = false;
let greeting = "안녕! 난 고스트야.", transient = "wave", face = "";
let sleepTimer, noticeTimer, greetingTimer, faceTimer, eraseTimer, layoutFrame;
let anchor = { x: innerWidth - 126, y: innerHeight - 107 };
let drag = null, latestRegions = "", confirmErase = false;
let degreeShown = !!get("graduated"), previewDegree = false;
let lastResponse = "", pendingGraduation = false;
let profile = {}, profileRequest = 0, profileVersion = "";
let advisor = null, oneWay = false, advisorRequest = 0, preview = null;
// 적용 성공 안내. 그 적용이 그대로 있는 동안만 보여 준다.
let applied = null;
// 같은 대상에서 새 초안을 다룬 횟수(메모리). 길이·토큰이 아니라 횟수다.
// 토큰 측정값이나 횟수가 기준을 넘으면 유령이 한 대화에 한 번만 "이사"를 먼저 권한다. nudge 는 떠 있는 권유.
let moveState = emptyMoves, nudge = null;
// 말풍선 크기(내용 영역). 저장값을 쓰되 화면 안으로 맞춘다. resize 는 끌기 중 상태, resizeTimer 는 안전 타임아웃.
let bubble = null, resize = null, resizeTimer;
// 말풍선 본문 글씨 배율. 지적 뒤 "직접 고침"을 알아보려고 지적이 있었던 초안·개정을 기억한다.
let textScale = 1, advised = null;

function saveNum(key, value) {
  try { localStorage.setItem("ghost." + key, String(Math.round(value))); } catch { /* optional */ }
}
// 화면(작업 영역)이 말풍선의 최대 크기다. 창이 작아도 모니터 기준으로 잰다.
const viewport = () => ({
  width: self.screen?.availWidth || innerWidth,
  height: self.screen?.availHeight || innerHeight,
});
// 사용자가 정한 말풍선 크기(desired)를 저장한다. 모니터보다 크지 않게만 제한한다.
// 실제 표시 크기는 layout 이 유령 위치의 남은 공간에 맞춰 더 줄일 수 있고(req: 좁으면 줄임),
// 넓은 곳으로 옮기면 desired 그대로 다시 커진다(req: 원래 크기 복원).
function applyBubble(next) {
  bubble = clampBubble(next, viewport());
  saveNum("bubbleW", bubble.width);
  saveNum("bubbleH", bubble.height);
  schedule();
}
function loadBubble() {
  const d = defaultBubble();
  const w = Number(get("bubbleW")), h = Number(get("bubbleH"));
  bubble = clampBubble({ width: w > 0 ? w : d.width, height: h > 0 ? h : d.height }, viewport());
  schedule();
}
// 말풍선 본문 글씨 배율. --text-scale 로 반영하고 % 를 저장한다.
function applyTextScale(value) {
  textScale = clampTextScale(value);
  document.documentElement.style.setProperty("--text-scale", String(textScale));
  saveNum("textScale", Math.round(textScale * 100));
  const pct = el("textPct");
  if (pct) pct.textContent = Math.round(textScale * 100) + "%";
}
function loadTextScale() {
  const v = Number(get("textScale"));
  applyTextScale(v > 0 ? v / 100 : TEXT_SCALE.default);
}

function schedule() {
  cancelAnimationFrame(layoutFrame);
  layoutFrame = requestAnimationFrame(layout);
}
let lastLayout = null;
function layout() {
  const speech = el("speech");
  const visible = !speech.hidden;
  // 창은 유령이 있는 모니터의 작업 영역 전체. 유령 위치(anchor)를 기준으로 말풍선을 넓은 쪽으로 연다.
  const g = layoutBubble({ width: innerWidth, height: innerHeight }, anchor, bubble ?? defaultBubble());
  lastLayout = g;
  // 유령 위치는 말풍선과 무관하게 anchor 를 따른다(열림·닫힘·방향 전환에도 고정 — 화면에서 안 튄다).
  pet.style.left = g.petLeft + "px";
  pet.style.top = g.petTop + "px";
  // 이 위치에서 가능한 말풍선 상한. 내용이 짧으면 실제 높이는 더 작을 수 있다.
  const root = document.documentElement.style;
  root.setProperty("--bubble-w", g.width + "px");
  root.setProperty("--bubble-h", g.height + "px");
  speech.classList.toggle("down", g.dir === "down");
  speech.style.setProperty("--tail", g.tail + "px");
  speech.style.left = g.left + "px";
  const h = speech.offsetHeight;
  const top = g.dir === "up" ? g.nearY - h : g.nearY;   // 가까운 변을 유령에 붙인다(꼬리가 유령을 가리킴)
  speech.style.top = top + "px";
  placeResizer(g.dir, anchor.x <= innerWidth / 2);       // 손잡이는 유령에서 먼 모서리(넓은 쪽)
  // 받는 영역: 유령 + 말풍선. 끄는 중엔 창 전체(방향 깜빡임·포인터 놓침 방지).
  const rects = resize
    ? [{ x: 0, y: 0, width: innerWidth, height: innerHeight }]
    : [{ x: g.petLeft + 7, y: g.petTop + 15, width: 114, height: 111 }];
  if (!resize && visible) rects.push({ x: g.left, y: Math.max(0, top), width: g.width, height: h + 10 });
  const next = JSON.stringify(rects);
  if (next !== latestRegions) { host?.send("hit", rects); latestRegions = next; }
}
// 크기 손잡이를 유령에서 먼 "실제" 모서리에 둔다. 헤더·푸터 양끝을 비워 두었으므로(pet.css)
// 모서리에 붙여도 버튼을 가리지 않는다. 34px 손잡이는 둥근 모서리(21px) 안에 다 들어온다.
function placeResizer(dir, farRight) {
  const r = el("resizer");
  const up = dir !== "down";
  r.style.top = up ? "2px" : "auto";
  r.style.bottom = up ? "auto" : "2px";
  r.style.left = farRight ? "auto" : "2px";
  r.style.right = farRight ? "2px" : "auto";
  r.dataset.corner = (up ? "t" : "b") + (farRight ? "r" : "l");
}
new ResizeObserver(schedule).observe(el("speech"));
window.addEventListener("resize", schedule);   // 창(모니터) 크기가 바뀌면 다시 배치한다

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
function explicitlyRequested() {
  const d = snapshot?.draft;
  return !!requested && requested.draftId === d?.draftId && requested.revision === d?.revision;
}
function paintFace() {
  const level = levelOf(snapshot?.stats);
  const resting = !page || page === "hello";
  const a = analysisFor();
  const coaching = visibleAdvice(a, level, explicitlyRequested(), snapshot?.settings?.showHints, profile);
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
  if (page === "tutorial" && pageName !== page) save(tutorialKey, true);
  previewDegree = preview;
  if (pageName !== "remote") clearPreview();
  clearTimeout(greetingTimer);
  clearTimeout(eraseTimer);
  confirmErase = false;
  if (pageName !== "hello") { clearTimeout(faceTimer); transient = ""; }
  page = pageName;
  wake();
  render();
  el("scroll").scrollTop = 0;
}

function openTutorial() {
  tutorial.reset();
  show("tutorial");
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
async function dispatch(run) {
  if (busy || !api) return false;
  busy = true;
  message("");
  render();
  try {
    const receipt = await run();
    if (!receipt?.ok) { message(receipt?.message || "다시 확인해 줘."); return false; }
    return true;
  } catch { message("코치와 연결이 끊겼어."); return false; }
  finally { busy = false; render(); }
}
const send = cmd => dispatch(() => api.command(cmd));

function clearPreview() {
  preview = null;
  const field = el("remotePreview");
  field.textContent = "";
  for (const key of Object.keys(field.dataset)) delete field.dataset[key];
  el("remoteScope").textContent = "";
}
// The generic input label is useful while loading, but insufficient for consent.
const currentPreview = () => advisorPreview(snapshot, advisor, document.documentElement.dataset.ghostPlace);
if (host) new MutationObserver(render).observe(document.documentElement, {
  attributes: true, attributeFilter: ["data-ghost-place"],
});
function previewAdvisor() {
  if (busy || page !== "editor") return;
  if (!advisor) {
    message("조언 모델이 연결되지 않았어. 검토하기를 누르면 기본 코치가 살펴볼게.");
    return;
  }
  preview = currentPreview();
  if (!preview) return;
  const local = advisor === "ollama";
  el("remoteTitle").textContent = local ? "이 PC에서 조언을 받아볼까?" : "이 글만 외부에 보낼까?";
  el("remoteScope").textContent = preview.place + " → " + advisorName(advisor) +
    " · 아래 초안 전체를 보낼게. GHOST는 현재 단계(Lv. " + preview.level + ")에 맞춰 검토해.";
  el("remoteNote").textContent = local
    ? "로컬 모델이 이 초안을 검토해. 실제 입력창에 적용하려면 다시 허용해야 해."
    : "개인정보는 먼저 지워 줘. 외부 모델 사용료가 발생할 수 있어. 입력창 수정은 따로 허용해야 해.";
  const field = el("remotePreview");
  field.textContent = preview.text;
  const {draftId, revision, target, level, seq} = preview;
  Object.assign(field.dataset, {draftId, revision, target, level, seq, place:preview.place});
  show("remote");
  field.scrollTop = 0;
}
function confirmAdvisor(event) {
  if (!event.isTrusted || busy || page !== "remote" || !sameAdvisorPreview(preview, currentPreview()) ||
      el("remotePreview").textContent !== preview.text || !host?.advise) return;
  const {draftId, revision, text, target} = preview;
  requested = {draftId, revision};
  // Keep the preview visible until the isolated preload checks this same click.
  void dispatch(() => host.advise({draftId, revision, text, target}));
  show("editor");
}

function setAdvisor(target) {
  // "oneway" is display-only. It is not an approvable external destination.
  oneWay = target === "oneway";
  advisor = advisorName(target) ? target : null;
  render();
}

async function refreshAdvisor() {
  const request = ++advisorRequest;
  let target = null;
  if (snapshot?.connection === "online") {
    try { target = await host?.advisor?.(); } catch { /* offline */ }
  }
  if (request !== advisorRequest) return;
  setAdvisor(target);
}

// ---- window.ghost 로 보내는 명령들 -----------------------------------------
async function review(choiceId = null) {
  const d = snapshot?.draft;
  if (busy || snapshot?.busy || snapshot?.settings?.paused || !d || d.source === "manual") return;
  requested = {draftId: d.draftId, revision: d.revision};
  await send({ type: "review", draftId: d.draftId, revision: d.revision, choiceId, remote: false });
}
async function askModel() {
  const d = snapshot?.draft;
  if (busy || snapshot?.busy || snapshot?.settings?.paused || !d || d.source === "manual") return;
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
  button.disabled = !!(busy || snapshot?.busy);
  return button;
}

async function refreshProfile() {
  const request = ++profileRequest;
  let data;
  if (snapshot?.connection === "online") {
    try { data = await host?.profile?.(); } catch { /* optional */ }
  }
  if (request !== profileRequest) return;
  updateProfile(data);
  render();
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

// 바뀐 부분만 강조한 제안문을 그린다. 강조는 보여주기용 — 적용·복사는 엔진의 원래 제안문을 쓴다.
function renderSuggestion(parent, before, after) {
  const spans = diffSpans(before ?? "", after);
  if (hasChange(spans)) {
    const legend = add(parent, "p", "", "diff-legend");
    legend.append("바뀐 부분은 ");
    add(legend, "u", "강조");
    legend.append("했어. 적용·복사에는 강조 없이 들어가.");
  }
  const box = add(parent, "p", "", "suggestion");
  for (const s of spans) {
    if (s.changed && s.text.trim()) {
      const m = add(box, "mark", s.text, "chg");
      m.setAttribute("aria-label", "바뀐 부분: " + s.text);
    } else box.append(s.text);
  }
}

function renderReply(level) {
  const area = el("reply");
  const acts = el("replyActions");
  const d = snapshot?.draft;
  const asking = d?.source === "manual";
  const a = analysisFor();
  const undo = !asking && snapshot?.undoId;
  const showApplied = !asking && !!applied && !a;
  const copyOnly = canCopyAfterRefusal(snapshot);
  const visible = asking ? !!a : copyOnly || visibleAdvice(a, level, explicitlyRequested(), snapshot?.settings?.showHints, profile);
  const id = [a?.requestId, visible, undo, busy, snapshot?.busy, asking, d?.draftId, d?.revision,
    d?.canApply, d?.source, a?.rewrite, snapshot?.error?.code, snapshot?.settings?.paused, showApplied, place()].join("|");
  if (lastResponse === id) return;
  lastResponse = id;
  area.replaceChildren();
  acts.replaceChildren();
  area.hidden = false;
  if (visible && !asking && !snapshot.error && !snapshot.settings.paused) {
    const usage = a.usage;
    const origin = usage?.engine === "remote" ? "외부 조언 결과" :
      usage?.model === "ghost-oneway" ? "Ghost 모델 통합 검토 결과" :
      usage?.model === "ollama" ? "Ghost 모델 조언 결과" : "로컬 검토 결과";
    const tokens = usage?.basis === "measured"
      ? " · 입력 " + usage.inputTokens + " / 출력 " + usage.outputTokens + " 토큰" : "";
    add(area, "p", origin + tokens, "source");
  }
  if (snapshot?.settings?.paused) {
    action(acts, "코칭 다시 시작", () => changeSetting("paused", false), "primary wide");
  } else if (snapshot?.error && !copyOnly) {
    add(area, "p", snapshot.error.message);
  } else if (snapshot?.busy) {
    add(area, "p", asking ? "이 작업에 맞는 모델을 찾고 있어." : "잠깐만, 초안을 살펴보고 있어.");
  } else if (showApplied) {
    // 결과 이름표 + 입력창에 들어간 글(위 draftView 가 그 글을 "지금 입력창에 들어간 글"로 보여 준다).
    add(area, "strong", resultName("used"));
    add(area, "p", "내용 확인 후 직접 전송해 줘.");
  } else if (asking) {
    add(area, "strong", a?.skill === "model" ? "이런 모델이 잘 맞아." : "이 작업에 도움이 될 방법이야.");
    if (a?.tip) add(area, "p", a.tip);
  } else if (!visible) {
    area.hidden = true;
  } else if (a.status === "pass") {
    // 지적을 받은 뒤 직접 고쳐 통과했으면 "직접 고쳤어", 아니면 "이대로 충분해".
    // (처음부터 잘 썼는지/코칭이 필요 없었는지는 나누어 단정하지 않는다. 졸업 계산과도 무관.)
    const self = passedBySelf(advised, d, applied);
    add(area, "strong", resultName(self ? "self" : "enough"));
    add(area, "p", self ? "지적한 부분을 직접 고쳐서 통과했어." : (a.tip || "새 글을 쓰면 다시 살펴볼게."));
  } else if (a.status === "clarify") {
    add(area, "strong", a.question);
    const row = add(acts, "div", "", "row");
    for (const choice of a.choices) action(row, choice.label, () => review(choice.id), "choice").dataset.choiceId = choice.id;
    if (a.tip) add(area, "p", a.tip);
  } else if (a.status === "suggest" && a.rewrite !== null) {
    add(area, "strong", copyOnly ? "입력창에 쓰지 못했어. 아래 글을 복사해 줘." : "이렇게 물어보면 어때?");
    // 수정 전후 구분: 위 "내가 쓴 글"(회색)과 아래 "GHOST 제안"(보라, 바뀐 부분 강조).
    add(area, "p", "GHOST 제안", "label ghost");
    renderSuggestion(area, d?.text, a.rewrite);
    if (a.tip) add(area, "p", a.tip, "tip");
    const ref = { draftId: d.draftId, revision: d.revision };
    if (d.canApply && d.source === "accessibility") {
      const row = add(acts, "div", "", "actions");
      action(row, `Allow · ${place()}에 적용`, () => applySuggestion(a, ref, "apply"), "primary").id = "apply";
      action(row, "복사", () => applySuggestion(a, ref, "copy")).id = "copy";
      action(row, "원문 유지", () => send({ type: "keep", ...ref }), "plain").id = "keep";
    } else {
      add(area, "p", "여기서는 바로 바꿀 수 없어. 복사해서 입력창에 붙여 넣어 줘.", "note copy-only");
      const row = add(acts, "div", "", "actions");
      action(row, "복사", () => applySuggestion(a, ref, "copy"), "primary").id = "copy";
      action(row, "원문 유지", () => send({ type: "keep", ...ref }), "plain").id = "keep";
    }
  } else if (a.tip) {
    add(area, "p", a.tip);
  } else {
    area.hidden = true;
  }
  if (undo && !snapshot.settings.paused) {
    action(acts, "되돌리기", () => send({ type: "undo", undoId: undo })).id = "undo";
  }
}

function render() {
  const level = levelOf(snapshot?.stats);
  const options = snapshot?.settings;
  const connected = snapshot && snapshot.connection !== "offline";
  const d = snapshot?.draft;
  const asking = d?.source === "manual";
  if (page === "remote") {
    if (!sameAdvisorPreview(preview, currentPreview())) {
      clearPreview();
      page = "editor";
      message("초안이나 연결 상태가 바뀌어 조언 요청을 취소했어.");
    } else el("adviseConfirmOk").disabled = busy;
  }
  el("speech").hidden = !page;
  el("greeting").hidden = page !== "hello";
  el("panel").hidden = !page || page === "hello";
  el("helloText").textContent = greeting;
  pet.setAttribute("aria-expanded", String(!!page && page !== "hello"));
  el("editorPage").hidden = page !== "editor";
  el("tutorialPage").hidden = page !== "tutorial";
  el("panel").classList.toggle("tall", page === "editor");
  el("remotePage").hidden = page !== "remote";
  el("recordPage").hidden = page !== "record";
  el("settingsPage").hidden = page !== "settings";
  el("progress").setAttribute("aria-pressed", String(page === "record"));
  el("prefs").setAttribute("aria-pressed", String(page === "settings"));
  el("level").textContent = level === 5 ? "졸업" : "Lv. " + level;
  el("status").textContent = snapshot?.connection === "demo" ? "로컬 데모" : !connected ? "로컬 코치 연결 중"
    : options?.paused ? "잠시 쉬는 중" : level === 5 ? "요청할 때만 코칭" : "로컬 코치 연결됨";
  el("lamp").className = connected && !options?.paused ? "online" : "offline";
  el("detail").textContent = oneWay ? "필요할 때만 기기 내 Ghost 모델 사용" :
    advisor === "ollama" ? "Ghost 모델 · 기기 내 검토" :
    advisor ? "외부 검토는 매번 동의" : "외부 전송 꺼짐";

  // 입력창에서 읽은 글(초안)을 보여 준다. 여기서는 쓰지 않는다.
  const view = el("draftView");
  el("placeLabel").textContent = !d ? "입력창 연결" : asking ? "모델 추천 질문" :
    (applied && !analysisFor()) ? "지금 입력창에 들어간 글" : place() + " · 내가 쓴 글";
  const content = options?.paused ? "코칭을 다시 시작하면 초안을 확인할게."
    : !d ? "ChatGPT나 Claude 입력창에 쓴 글을 여기에 보여줄게." : d.text;
  if (view.textContent !== content) view.textContent = content;
  view.classList.toggle("empty", !d);
  el("review").hidden = asking;
  el("review").disabled = !!(busy || !d || asking || snapshot?.busy || !connected || options?.paused);
  const reviewLabel = oneWay ? "질문 다듬기" : "검토하기";
  el("tutorialReview").textContent = el("tutorialReviewLabel").textContent = reviewLabel;
  el("review").textContent = snapshot?.busy && !asking ? "읽는 중…" : reviewLabel;
  el("review").title = oneWay ? "규칙과 스킬로 검토하고 필요하면 이 PC의 Ghost 모델로 다듬어. 입력창은 승인 후에만 바뀌어." : "기본 코치로 검토하기";
  el("handoff").hidden = !host?.handoff;
  el("handoff").disabled = !!(busy || snapshot?.busy);
  el("moveNudge").hidden = !nudge || asking || !!options?.paused || !host?.handoff;
  if (nudge) {
    const words = nudgeText(nudge);
    for (const [tag, text] of [["strong", words.title], ["p", words.body]]) {
      const line = el("moveNudge").querySelector(tag);
      if (line.textContent !== text) line.textContent = text;
    }
  }
  el("moveGo").disabled = !!busy;
  el("moveStay").disabled = !!busy;
  el("advise").hidden = asking || oneWay || !host?.advise;
  el("advise").disabled = !!(el("review").disabled || (advisor && !currentPreview()));
  el("advise").title = advisorName(advisor) || "조언 모델 미연결";
  el("askModel").hidden = !d || asking;
  el("askModel").disabled = !!(busy || snapshot?.busy || options?.paused || !connected);
  el("askBack").hidden = !asking;
  el("askBack").disabled = busy;

  renderReply(level);

  const g = graduationView(previewDegree ? 5 : level);
  el("recordPage").classList.toggle("diploma", level === 5 || previewDegree);
  el("previewDegree").hidden = level === 5 || options?.paused;
  el("previewDegree").textContent = previewDegree ? "성장 기록으로" : "졸업식 미리보기";
  el("ribbon").textContent = previewDegree ? "미리보기 · 성장 기록은 그대로예요"
    : g.graduated ? "GRADUATE · LV. 5" : "LEVEL 0" + g.level + " / 05";
  el("stage").textContent = g.current[0];
  el("stageTip").textContent = g.current[1];
  el("nextLabel").textContent = g.graduated ? "졸업" : "다음 단계";
  el("nextName").textContent = g.graduated ? "GHOST 졸업장" : g.next[0];
  el("whyGraduate").textContent = g.why;
  const crit = el("criteria");
  if (crit.dataset.key !== g.level + ":" + g.graduated) {
    crit.replaceChildren();
    for (const item of g.criteria) add(crit, "li", item, g.graduated ? "done" : "");
    crit.dataset.key = g.level + ":" + g.graduated;
  }
  const tallyEl = el("tally");
  const tally = resultTally(snapshot?.stats);
  const sig = tally.map(r => r.count).join(",");
  if (tallyEl.dataset.sig !== sig) {
    tallyEl.replaceChildren();
    for (const row of tally) {
      const cell = add(tallyEl, "div");
      add(cell, "dt", row.label);
      add(cell, "dd", row.count === null ? "집계 전" : String(row.count), row.count === null ? "na" : "");
    }
    tallyEl.dataset.sig = sig;
  }
  el("recordNote").textContent = "‘이대로 충분해’ 수와 ‘최근 20개’ 기준 진행률은 아직 집계하지 못해 숫자로 보여주지 못해.";
  document.querySelectorAll(".steps i").forEach((step, i) => step.classList.toggle("done", i < g.level));
  for (const key of ["paused", "autoLocal", "showHints"]) {
    el(key).checked = !!options?.[key] && !(key !== "paused" && level === 5);
    el(key).disabled = !options || busy || (key !== "paused" && level === 5);
  }
  el("reduce").checked = reduced || motion.matches;
  el("reduce").disabled = motion.matches;
  el("preferenceNote").textContent = level === 5 ? "졸업 후에는 검토하기를 누를 때만 도와줄게."
    : "지원하는 AI 입력창의 초안만 확인해. 자동 검토는 기기에서 하고 메시지는 직접 전송해야 해.";
  el("erase").textContent = confirmErase ? "삭제 확정" : "기록 삭제";
  el("erase").classList.toggle("confirm", confirmErase);
  paintFace();
  schedule();
}

function trackApplied(prev, s) {
  const d = s.draft;
  if (s.undoId && d && !s.busy && !s.error && prev?.undoId !== s.undoId) {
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
  snapshot = next;
  // Preserve explicit coaching only for that exact draft, including a round-trip through Ask.
  if (next.draft?.source !== "manual" && !explicitlyRequested()) requested = null;
  // 같은 대상에서 새 초안을 다룬 횟수를 센다(길이·토큰이 아니다). 대상이 바뀌면 새 대화로 보고 다시 센다.
  const beforeMove = moveState;
  moveState = trackMoves(moveState, next.draft, place());
  if (moveState.target !== beforeMove.target) nudge = null;
  considerMove();
  if (next.connection !== before?.connection) {
    oneWay = false;
    advisor = null;
    void refreshAdvisor();
  }
  const version = JSON.stringify([next.connection, next.stats]);
  if (version !== profileVersion) {
    profileVersion = version;
    void refreshProfile();
  }
  if (next.analysis && next.analysis.requestId !== before?.analysis?.requestId) {
    // 지적(suggest/clarify)을 받은 초안·개정을 기억한다 — 뒤에 직접 고쳐 통과하면 "직접 고쳤어"로 알려 준다.
    const st = next.analysis.status;
    if ((st === "suggest" || st === "clarify") && next.draft &&
        next.analysis.draftId === next.draft.draftId && next.analysis.revision === next.draft.revision) {
      // 글(text)과 제안(rewrite)을 함께 기억한다 — 뒤에 글이 실제로 바뀌어 통과했는지, 제안을 그대로
      // 붙인 건 아닌지 가려내기 위해서다. 메모리에만 두고 디스크에는 쓰지 않는다.
      advised = { draftId: next.analysis.draftId, revision: next.analysis.revision,
        text: next.draft.text, suggestion: next.analysis.rewrite ?? null };
    }
    if (next.analysis.status === "pass" && next.settings.showHints && level <= 2) showPose("thumbs-up", 2100);
    // No draft text or excerpts on a closed bubble.
    else if (!page && !explicitlyRequested() && !pendingGraduation && !next.settings.paused &&
        next.draft?.source === "accessibility" && level < 5 && next.analysis.status !== "pass" &&
        visibleAdvice(analysisFor(), level, false, next.settings.showHints, profile)) {
      greet("초안을 더 또렷하게 다듬어 볼까?", 3800);
      showPose("idea", 3800);
    }
  }
  if (level >= 4 && page === "hello" && !pendingGraduation) show("");
  if (level === 5 && !degreeShown && next.connection === "online") {
    degreeShown = true;
    save("graduated", true);
    pendingGraduation = true;
    if (!page || page === "hello") {
      greet("졸업을 축하해! 졸업장 보기", 10000);
      showPose("graduate", 10000);
    } else if (page !== "tutorial" && !next.settings.paused) openRecord();
  } else if (level > priorLevel && before?.stats.analyzed && level < 5) {
    showPose("fade", 2800);
    if (page === "editor") message("레벨 " + level + " 달성! 이제 한 걸음 물러날게.");
  }
  if (level < 5 && next.connection === "online" && next.stats.analyzed > 0) pendingGraduation = false;
  render();
}

// 이사를 권할지 다시 본다. 상태가 바뀔 때와 토큰 측정값이 늦게 왔을 때 부른다.
function considerMove() {
  const usage = parseUsage(document.documentElement.dataset.ghostUsage);
  const was = moveState.conversation;
  moveState = trackConversation(moveState, usage);
  if ((was != null && moveState.conversation !== was) || outdated(nudge, moveState, usage)) nudge = null;
  // 지금 쓰는 초안이 있을 때만 권한다(보낸 뒤나 질문 화면에서는 권하지 않는다).
  if (snapshot?.draft?.draftId !== moveState.key || !canNudge(snapshot)) return;
  const next = nudgeFor(moveState, usage);
  if (!next) return;
  moveState = markNudged(moveState);
  nudge = next;
  if (!page || page === "hello") show("editor");
  showPose("idea", next.strong ? 5200 : 2600);
}
if (host) new MutationObserver(() => {
  // 초안이 끝나면 값이 먼저 지워지고 상태가 뒤따른다. 그 사이에 횟수로 권하지 않도록 지금 초안의 값일 때만 본다.
  if (parseUsage(document.documentElement.dataset.ghostUsage)?.draftId !== moveState.key) return;
  considerMove();
  render();
}).observe(document.documentElement, {
  attributes: true, attributeFilter: ["data-ghost-usage"],
});

function openRecord() {
  pendingGraduation = false;
  show("record");
  void refreshProfile();
  if (api) void api.command({ type: "refreshStats" }).catch(() => {});
}
function toggle() {
  if (page === "tutorial") { show("editor"); return; }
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
el("showTutorial").onclick = openTutorial;
el("review").onclick = () => review();
el("advise").onclick = previewAdvisor;
el("adviseConfirmOk").onclick = confirmAdvisor;
el("adviseConfirmCancel").onclick = () => show("editor");
// 지금 있는 이사 창을 그대로 연다. 오버레이는 글을 못 고치므로 host 가 일반 창을 띄운다.
async function openHandoff() {
  if (!host?.handoff) return;
  try { await host.handoff(); }
  catch { message("대화 이사 창을 열 수 없어. 잠시 후 다시 시도해 줘."); }
}
el("handoff").onclick = event => {
  if (event.isTrusted && host?.handoff && page === "editor") void openHandoff();
};
// 유령이 먼저 권할 때의 두 선택. 어느 쪽을 눌러도 이 대화에서는 다시 권하지 않는다.
el("moveGo").onclick = event => {
  if (!event.isTrusted) return;
  nudge = null;
  render();
  void openHandoff();
};
el("moveStay").onclick = () => { nudge = null; render(); };
el("askModel").onclick = askModel;
el("askBack").onclick = askBack;
el("quit").onclick = () => host ? host.send("quit") : show("");
el("position").onclick = () => {
  if (host) host.send("home");
  else { anchor = { x: innerWidth - 126, y: innerHeight - 107 }; show(""); }
};
el("resetSize").onclick = () => applyBubble(defaultBubble());

// 모서리 손잡이로 말풍선 폭·높이 조절. 창은 활성화되지 않아 입력창 포커스를 뺏지 않는다.
// 끌기 중에는 window 에서 move·up 을 듣는다 — 포인터 캡처가 끊겨도(끌다 손잡이 밖으로 나가도)
// 끝맺음을 놓치지 않아 "resize 상태가 남아 다음 끌기를 막는" 문제를 피한다.
const resizer = el("resizer");
function onResizeMove(event) {
  if (!resize || resize.id !== event.pointerId) return;
  // 유령에서 먼 쪽으로 끌면 커진다. 유령은 그대로 있고 말풍선만 커진다.
  const dw = resize.farRight ? event.screenX - resize.x : resize.x - event.screenX;
  const dh = resize.up ? resize.y - event.screenY : event.screenY - resize.y;
  applyBubble({ width: resize.w + dw, height: resize.h + dh });
}
function endResize() {
  if (!resize) return;
  clearTimeout(resizeTimer);
  const id = resize.id;
  resize = null;
  document.body.classList.remove("resizing");
  if (resizer.hasPointerCapture(id)) resizer.releasePointerCapture(id);
  window.removeEventListener("pointermove", onResizeMove);
  window.removeEventListener("pointerup", endResize);
  window.removeEventListener("pointercancel", endResize);
  latestRegions = "";       // 정상 받기 영역(캐릭터·말풍선)으로 복구
  schedule();
}
resizer.onpointerdown = event => {
  if (event.button !== 0 || !event.isPrimary || resize || !lastLayout) return;
  event.preventDefault();
  const b = bubble ?? defaultBubble();
  resize = { id: event.pointerId, x: event.screenX, y: event.screenY, w: b.width, h: b.height,
    up: lastLayout.dir !== "down", farRight: anchor.x <= innerWidth / 2 };
  try { resizer.setPointerCapture(event.pointerId); } catch { /* 캡처는 선택 사항 */ }
  window.addEventListener("pointermove", onResizeMove);
  window.addEventListener("pointerup", endResize);
  window.addEventListener("pointercancel", endResize);
  document.body.classList.add("resizing");
  latestRegions = "";       // 다음 layout 에서 "창 전체 받기"를 다시 보낸다
  // 마우스를 놓치거나 15초가 지나면 끌기를 끝내고 유령·말풍선만 눌리는 상태로 돌아온다.
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(endResize, 15000);
  schedule();
};
resizer.onlostpointercapture = endResize;
el("erase").onclick = async () => {
  if (!confirmErase) {
    confirmErase = true;
    render();
    eraseTimer = setTimeout(() => { confirmErase = false; render(); }, 4000);
    return;
  }
  if (await send({ type: "clearHistory" })) {
    ++profileRequest;
    updateProfile({});
    save("graduated", false);
    degreeShown = pendingGraduation = false;
    show("editor");
    message("코칭 기록을 삭제했어.");
  }
};
for (const key of ["paused", "autoLocal", "showHints"]) el(key).onchange = () => changeSetting(key, el(key).checked);
el("reduce").onchange = () => { reduced = el("reduce").checked; save("quietMotion", reduced); paintFace(); };
el("textDown").onclick = () => applyTextScale(textScale - TEXT_SCALE.step);
el("textUp").onclick = () => applyTextScale(textScale + TEXT_SCALE.step);
document.querySelectorAll("[data-close]").forEach(button => button.onclick = () => show(""));

document.addEventListener("keydown", event => {
  wake();
  if (event.isComposing) return;
  if (event.key === "Escape") show(page === "remote" ? "editor" : "");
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
  if (!drag.moved && page && page !== "hello" && page !== "tutorial") show("");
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
  endResize();   // 창을 벗어나 마우스를 놓치면 끌기를 끝내고 유령·말풍선만 눌리는 상태로
  if (page && page !== "hello" && page !== "tutorial") show("");
});

host?.listen((event, value) => {
  if (event === "advisor") {
    ++advisorRequest;
    setAdvisor(value);
  }
  if (event === "profile") {
    ++profileRequest;
    updateProfile(value);
    render();
  }
  if (event === "anchor") { anchor = value; schedule(); }
  if (event === "action") {
    if (value === "open") show("editor");
    if (value === "progress") openRecord();
    if (value === "home") greet("여기 있을게!");
  }
});
host?.send("ready");
loadBubble();        // 저장된 말풍선 크기를 화면 안으로 맞춰 적용하고 창 크기를 요청한다
loadTextScale();     // 저장된 본문 글씨 배율을 적용한다
if (!get(tutorialKey) && (api || import.meta.env?.DEV)) openTutorial();
else greet(greeting);
showPose("wave", 3300);

if (!api && import.meta.env?.DEV && !host) {
  api = new (await import("../mock.ts")).MockBridge();
}
if (api) {
  const off = api.subscribe(accept);
  window.addEventListener("pagehide", () => { clearPreview(); off(); }, { once: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && page === "remote") show("");
  });
  api.getState().then(accept).catch(() => message("코치와 연결할 수 없어."));
} else {
  message("연결이 끊겼어. GHOST 앱을 다시 열어 줘.");
}

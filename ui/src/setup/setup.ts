import wave from "../assets/ghost/pet/wave.gif";
import waveStill from "../assets/ghost/pet/wave.png";
import reading from "../assets/ghost/pet/reading.gif";
import readingStill from "../assets/ghost/pet/reading.png";
import sparkle from "../assets/ghost/pet/sparkle.gif";
import sparkleStill from "../assets/ghost/pet/sparkle.png";

const errors = {
  disk: ["저장 공간이 부족해요", "모델을 저장할 드라이브의 공간을 확보한 뒤 다시 확인해 주세요."],
  download: ["모델을 받지 못했어요", "인터넷 연결을 확인한 뒤 다시 시도해 주세요."],
  connection: ["Ollama에 연결할 수 없어요", "시작 메뉴에서 Ollama를 실행한 뒤 다시 확인해 주세요."],
  invalid: ["Ollama 응답을 확인할 수 없어요", "다른 앱이 11434 포트를 사용 중인지 확인하고 Ollama를 다시 실행해 주세요."],
  start: ["Ollama가 실행되지 않았어요", "시작 메뉴에서 Ollama를 실행한 뒤 다시 확인해 주세요."],
  install: ["Ollama 설치를 마치지 못했어요", "공식 사이트에서 Windows용 Ollama를 설치한 뒤 다시 확인해 주세요."],
  save: ["설정을 저장할 수 없어요", "앱 데이터 폴더의 저장 공간과 쓰기 권한을 확인해 주세요."],
};
type State = {
  seq: number;
  phase: "checking" | "install" | "starting" | "waiting" | "missing" | "pulling" | "ready" | "error";
  active: boolean;
  completed?: number;
  total?: number;
  verifying?: boolean;
  freeGB?: number;
  reason?: keyof typeof errors;
};
type Action = "install" | "website" | "retry" | "pull" | "cancel" | "enable" | "skip" | "close";
type Bridge = {
  subscribe(listener: (s: State) => void): () => void;
  getState(): Promise<State>;
  action(name: Action): Promise<void>;
};
const bridge = (window as Window & {ghostSetup?: Bridge}).ghostSetup;
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const title = byId("title"), detail = byId("detail"), note = byId("note");
const runtime = byId("runtime"), model = byId("model"), progress = byId<HTMLProgressElement>("progress");
const primary = byId<HTMLButtonElement>("primary"), extra = byId<HTMLButtonElement>("extra");
const skip = byId<HTMLButtonElement>("skip");

let seq = -1;
let pending: Action | null = null;

function label(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text;
}
function status(el: HTMLElement, text: string, tone: "ok" | "current" | "issue" | "" = "") {
  label(el, text);
  el.dataset.tone = tone;
}
function button(el: HTMLButtonElement, text: string, action?: Action) {
  label(el, text);
  el.hidden = !text;
  el.disabled = !action || pending === action;
  el.onclick = action ? async event => {
    // A double click must not approve the next step on a fast transition.
    if (!bridge || !event.isTrusted || event.detail > 1 || pending === action) return;
    pending = action;
    el.disabled = true;
    try {
      await bridge.action(action);
    } catch {
      label(note, "설정 요청을 처리하지 못했어요. 다시 시도해 주세요.");
    } finally {
      if (pending === action) {
        pending = null;
        el.disabled = false;
      }
    }
  } : null;
}

function render(s: State) {
  if (!Number.isSafeInteger(s.seq) || s.seq <= seq) return;
  seq = s.seq;
  const { phase, active, reason, completed = 0, total = 0 } = s;
  if (pending !== "cancel" || phase !== "pulling") pending = null;
  const [animated, still] = phase === "ready" ? [sparkle, sparkleStill]
    : phase === "install" || phase === "missing" ? [wave, waveStill] : [reading, readingStill];
  const ghost = byId<HTMLImageElement>("ghost");
  if (ghost.getAttribute("src") !== animated) {
    byId<HTMLSourceElement>("still").srcset = still;
    ghost.src = animated;
  }
  const space = s.freeGB !== undefined && Number.isFinite(s.freeGB) ? " · 여유 공간 " + s.freeGB.toFixed(1) + " GB" : "";
  const isPull = phase === "pulling";
  progress.hidden = !isPull;
  status(runtime, "연결됨", "ok");
  status(model, "대기 중");
  button(extra, "");
  button(skip, active ? "기본 코칭만 사용" : "기본 코칭으로 시작", "skip");
  label(note, "프롬프트는 이 PC에서만 검토해요.");

  switch (phase) {
    case "checking":
    case "starting":
      label(title, phase === "checking" ? "설치 상태를 확인하고 있어요" : "Ollama를 준비하고 있어요");
      label(detail, "이 PC에서 사용할 수 있는 모델을 찾고 있어요.");
      status(runtime, phase === "checking" ? "확인 중" : "실행 중", "current");
      button(primary, "확인 중…");
      break;
    case "install":
      label(title, "이 PC에 로컬 AI를 준비할까요?");
      label(detail, "먼저 AI 모델을 실행할 Ollama를 설치해요.\n설치가 끝나면 모델을 따로 받을 수 있어요.");
      status(runtime, "설치 필요", "current");
      status(model, "연결 후 확인");
      label(note, "필요한 공간은 Ollama 4 GB 이상, 모델 약 6.6 GB예요.");
      button(primary, "Ollama 설치하기", "install");
      button(extra, "이미 설치했어요", "retry");
      break;
    case "waiting":
      label(title, "Ollama 연결을 기다리고 있어요");
      label(detail, "Windows 설치를 마치고 Ollama를 실행해 주세요.\n연결되면 자동으로 모델을 확인해요.");
      status(runtime, "연결 대기", "current");
      button(primary, "다시 확인하기", "retry");
      button(extra, "공식 사이트 열기", "website");
      break;
    case "missing":
      label(title, "AI 모델을 다운로드할까요?");
      label(detail, "Ollama가 연결됐어요. 모델을 받으면 ‘질문 다듬기’에서\n필요할 때만 이 PC의 AI를 사용할 수 있어요.");
      status(model, "다운로드 필요", "current");
      label(note, "예상 다운로드 약 6.6 GB" + space);
      button(primary, "모델 다운로드", "pull");
      button(extra, "설치 상태 다시 확인", "retry");
      break;
    case "pulling": {
      const known = !s.verifying && total > 0 && completed >= 0;
      label(title, s.verifying ? "모델을 확인하고 있어요" : "모델을 다운로드하고 있어요");
      label(detail, "다운로드와 확인이 끝날 때까지 창을 열어 두세요.");
      if (known) {
        progress.max = total;
        progress.value = Math.min(completed, total);
        status(model, Math.floor(progress.value / total * 100) + "%", "current");
      } else {
        progress.removeAttribute("value");
        status(model, s.verifying ? "검증 중" : "준비 중", "current");
      }
      label(note, known ? (progress.value / 1e9).toFixed(2) + " / " + (total / 1e9).toFixed(2) + " GB" :
        s.verifying ? "설치한 모델을 Ollama에서 찾고 있어요." : "Ollama에서 필요한 파일을 확인하고 있어요.");
      button(primary, "다운로드 취소", "cancel");
      button(skip, "");
      break;
    }
    case "ready":
      label(title, active ? "로컬 AI를 사용하고 있어요" : "로컬 AI가 준비됐어요!");
      label(detail, "‘질문 다듬기’를 누르면 필요한 경우에만 모델이 도와줘요.\n입력 중에는 기본 코치만 작동해요.");
      status(model, "설치됨", "ok");
      button(primary, active ? "완료" : "로컬 AI 사용하기", active ? "close" : "enable");
      break;
    case "error": {
      const [headline, hint] = errors[reason ?? "connection"];
      label(title, headline);
      label(detail, hint);
      if (reason === "download" || reason === "disk") {
        status(model, "다운로드 중단", "issue");
        label(note, "예상 다운로드 약 6.6 GB" + space);
      } else {
        status(runtime, reason === "save" ? "다시 확인" : "연결 안 됨", "issue");
        if (reason === "install") button(extra, "공식 사이트 열기", "website");
      }
      button(primary, "다시 확인하기", "retry");
      break;
    }
  }
}

function unavailable() {
  if (seq >= 0) return;
  label(title, "설정 창을 다시 열어 주세요");
  label(detail, "GHOST 앱에 연결할 수 없어요.");
  status(runtime, "연결 안 됨", "issue");
  button(primary, "");
}
if (bridge) {
  const unsubscribe = bridge.subscribe(render);
  window.addEventListener("pagehide", unsubscribe, {once: true});
  window.addEventListener("keydown", event => {
    if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
    if (event.key === "Escape" && !event.repeat && event.isTrusted) void bridge.action("close").catch(unavailable);
  });
  void bridge.getState().then(render).catch(unavailable);
} else unavailable();

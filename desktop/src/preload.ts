import { contextBridge, ipcRenderer } from "electron";
import type { GhostBridge, Snapshot } from "./contract";
import type { Approval } from "./remote";

// The public v1 command has no authority to manufacture a click. Capture a
// single click on the visible preview in the isolated world, then consume it.
let approval: Approval | undefined;

const bridge: GhostBridge = {
  getState: () => ipcRenderer.invoke("state"),
  command: cmd => {
    const current = approval;
    approval = undefined;
    return ipcRenderer.invoke("command", cmd, current);
  },
  subscribe(listener) {
    const handler = (_: unknown, snapshot: Snapshot) => listener(snapshot);
    ipcRenderer.on("snapshot", handler);
    return () => ipcRenderer.removeListener("snapshot", handler);
  },
};
contextBridge.exposeInMainWorld("ghost", bridge);

// Keep the v1 API intact. Only the trusted pet document gets window controls.
if (location.pathname.endsWith("/pet.html")) {
  document.addEventListener("click", event => {
    approval = undefined;
    const button = event.target;
    if (!event.isTrusted || !document.hasFocus() || !(button instanceof HTMLButtonElement) ||
        button.id !== "remoteConfirm" || button.disabled || !button.getClientRects().length) return;
    const preview = document.getElementById("remotePreview");
    if (!preview?.getClientRects().length) return;
    const { mode, target, seq, level } = preview.dataset;
    if ((mode !== "ask" && mode !== "review") || (target !== "openai" && target !== "configured")) return;
    const field = document.getElementById(mode === "ask" ? "ghost-question" : "ghost-editor");
    if (!(field instanceof HTMLTextAreaElement) || field.value !== preview.textContent) return;
    approval = { mode, target, text: field.value, seq: Number(seq), level: Number(level) };
    setTimeout(() => { approval = undefined; }, 0);
  }, true);
  contextBridge.exposeInMainWorld("ghostPet", {
    send(action: string, value?: unknown) { ipcRenderer.send("pet", action, value); },
    listen(listener: (event: string, value: unknown) => void) {
      const anchor = (_: unknown, p: unknown) => listener("anchor", p);
      const action = (_: unknown, name: unknown) => listener("action", name);
      const remote = (_: unknown, target: unknown) => listener("remote", target);
      const profile = (_: unknown, counts: unknown) => listener("profile", counts);
      ipcRenderer.on("pet:anchor", anchor);
      ipcRenderer.on("pet:action", action);
      ipcRenderer.on("pet:remote", remote);
      ipcRenderer.on("pet:profile", profile);
      return () => {
        ipcRenderer.removeListener("pet:anchor", anchor);
        ipcRenderer.removeListener("pet:action", action);
        ipcRenderer.removeListener("pet:remote", remote);
        ipcRenderer.removeListener("pet:profile", profile);
      };
    },
  });
}

// Only the dedicated multiline control can receive a local edit.
let target: HTMLTextAreaElement | null = null;
let composing = false;
let changing = false;
function observe(event: Event) {
  const field = event.target;
  if (changing || !(field instanceof HTMLTextAreaElement) || field.id !== "ghost-editor") return;
  if (target !== field) composing = false;
  target = field;
  if (event.type === "compositionstart") composing = true;
  if (event.type === "compositionend") composing = false;
  ipcRenderer.send("edit", composing ? "" : field.value, composing);
}
for (const name of ["input", "compositionstart", "compositionend"]) {
  document.addEventListener(name, observe, true);
}
ipcRenderer.on("replace", (_, id: string, before: string, after: string) => {
  let success = false;
  try {
    if (!target || !document.hasFocus() || composing || target.value !== before ||
        target !== document.getElementById("ghost-editor") || !target.getClientRects().length) return;
    target.focus();
    if (document.activeElement !== target || target.value !== before) return;
    changing = true;
    target.select();
    // insertText keeps the edit in Chromium's native Ctrl+Z history.
    document.execCommand("insertText", false, after);
    success = target.value === after;
  } finally {
    changing = false;
    ipcRenderer.send("replaced", id, success);
  }
});

import { contextBridge, ipcRenderer } from "electron";
import type { GhostBridge, Snapshot } from "./contract";

const bridge: GhostBridge = {
  getState: () => ipcRenderer.invoke("state"),
  command: cmd => ipcRenderer.invoke("command", cmd),
  subscribe(listener) {
    const handler = (_: unknown, snapshot: Snapshot) => listener(snapshot);
    ipcRenderer.on("snapshot", handler);
    return () => ipcRenderer.removeListener("snapshot", handler);
  },
};
contextBridge.exposeInMainWorld("ghost", bridge);

// Keep the v1 API intact. Only the trusted pet document gets window controls.
if (location.pathname.endsWith("/pet.html")) {
  contextBridge.exposeInMainWorld("ghostPet", {
    send(action: string, value?: unknown) { ipcRenderer.send("pet", action, value); },
    listen(listener: (event: string, value: unknown) => void) {
      const anchor = (_: unknown, p: unknown) => listener("anchor", p);
      const action = (_: unknown, name: unknown) => listener("action", name);
      ipcRenderer.on("pet:anchor", anchor);
      ipcRenderer.on("pet:action", action);
      return () => {
        ipcRenderer.removeListener("pet:anchor", anchor);
        ipcRenderer.removeListener("pet:action", action);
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

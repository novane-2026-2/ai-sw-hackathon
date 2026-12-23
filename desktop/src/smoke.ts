import type { BrowserWindow } from "electron";
import type { Snapshot } from "./contract";

// Runs only against the app's own isolated, synthetic editor.
async function exercise() {
  const bridge = window.ghost!;
  async function until(check: (s: Snapshot) => boolean, stage: string) {
    console.log("stage:", stage);
    for (let attempt = 0; attempt < 130; attempt++) {
      const state = await bridge.getState();
      if (check(state)) return state;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(stage);
  }
  const button = (label: string) => Array.from(document.querySelectorAll("button"))
    .find(b => b.textContent?.includes(label) && !b.disabled);
  const editor = () => document.querySelector<HTMLTextAreaElement>("#ghost-editor")!;
  await until(s => s.connection === "online" && !!editor(), "startup");
  const field = editor();
  function type(text: string) {
    field.focus();
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const original = "이 PPT 좀 줄여줘.";
  field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  type("이 피");
  if ((await bridge.getState()).draft) throw new Error("composition");
  field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  type(original);
  await until(s => s.analysis?.choices.map(c => c.id).join() === "slides,body,time" &&
    !!button("장당 글자 수"), "choices");
  button("장당 글자 수")!.click();
  const proposal = await until(s => s.analysis?.status === "suggest" && !!button("Allow"), "preview");
  const rewrite = proposal.analysis!.rewrite!;
  if (field.value !== original || !proposal.analysis!.tip || !rewrite.includes("유지") ||
      !rewrite.includes("본문") || proposal.analysis!.usage.engine !== "local") throw new Error("preserve");
  const allow = button("Allow")!;
  allow.click();
  allow.click();
  await until(s => !!s.undoId && s.stats.applied === 1 && field.value === rewrite && !!button("되돌리기"), "apply");
  button("되돌리기")!.click();
  await until(s => !s.undoId && s.stats.undone === 1 && field.value === original, "undo");
  type(original);
  await until(s => s.analysis?.status === "clarify" && !!button("장당 글자 수"), "second choices");
  button("장당 글자 수")!.click();
  await until(s => !!s.analysis?.rewrite && !!button("Allow"), "second preview");
  button("Allow")!.click();
  const applied = await until(s => !!s.undoId && field.value === rewrite, "second apply");
  field.focus();
  if (!document.execCommand("undo")) throw new Error("native undo");
  await until(s => !s.undoId && field.value === original, "native undo");
  const replay = await bridge.command({ type: "undo", undoId: applied.undoId! });
  if ("ok" in replay || field.value !== original) throw new Error("replayed undo");
  type("대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.");
  await until(s => s.analysis?.status === "pass", "pass");
  await bridge.command({ type: "ask", text: "MCP는 언제 쓰면 좋아?", remote: false });
  await until(s => s.analysis?.status === "tip" && s.analysis.skill === "mcp", "ask");
  const spreadsheet = "동아리 회비 관리할 엑셀 장부 만들어 줘";
  type(spreadsheet);
  await until(s => s.analysis?.status === "suggest" &&
    s.analysis.skill === "skills" &&
    s.analysis.usage.engine === "local" &&
    s.analysis.usage.model === "ghost-skill-edit-v2" &&
    s.analysis.rewrite?.includes("합계") === true, "offline spreadsheet coaching");
  if (editor().value !== spreadsheet) throw new Error("spreadsheet preview changed the draft");
  if (Object.keys(bridge).sort().join() !== "command,getState,subscribe") throw new Error("bridge");
  return true;
}

export async function smoke(win: BrowserWindow) {
  win.focus();
  await win.webContents.executeJavaScript("(" + exercise.toString() + ")()");
}

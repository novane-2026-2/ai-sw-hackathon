import { app, ipcMain, Menu, nativeImage, screen, Tray, type BrowserWindow, type IpcMainEvent } from "electron";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { contains, home, layout, point, regions, type Point, type Rect } from "./pet-geometry";
import type { Session } from "./session";

const positionFile = () => join(app.getPath("userData"), "pet-position.json");
function startingPoint() {
  try {
    const p: unknown = JSON.parse(readFileSync(positionFile(), "utf8"));
    if (point(p)) return p;
  } catch { /* First launch, or the preference file has been removed. */ }
  return home(screen.getPrimaryDisplay().workArea);
}

export function attachPet(win: BrowserWindow, session: Session, root: string,
                          trusted: (event: IpcMainEvent) => boolean) {
  let center = startingPoint();
  let anchor: Point | null = null;
  let hit: Rect[] = [];
  let ignored = false;
  let dragging: { start: Point; origin: Point } | undefined;
  const web = win.webContents;
  const send = (name: string, value?: unknown) => {
    if (!web.isDestroyed()) web.send("pet:" + name, value);
  };
  function place(p: Point) {
    const display = screen.getDisplayNearestPoint(p);
    const next = layout(display.workArea, p);
    center = next.center;
    win.setBounds(next.bounds, false);
    if (!anchor || anchor.x !== next.offset.x || anchor.y !== next.offset.y) {
      anchor = next.offset;
      send("anchor", anchor);
    }
  }
  function save() {
    try { writeFileSync(positionFile(), JSON.stringify(center)); } catch { /* Position is optional. */ }
  }
  function stopDrag() {
    if (!dragging) return;
    dragging = undefined;
    save();
  }
  // Keep transparent pixels available to the app underneath. Poll only the
  // cursor position, never the content of another window or keyboard input.
  function routePointer() {
    if (win.isDestroyed() || !win.isVisible()) return;
    const cursor = screen.getCursorScreenPoint();
    const box = win.getContentBounds();
    const local = { x: cursor.x - box.x, y: cursor.y - box.y };
    const pass = !dragging && hit.length > 0 && !hit.some(r => contains(r, local));
    if (pass !== ignored) {
      ignored = pass;
      win.setIgnoreMouseEvents(pass);
    }
  }

  function reveal(action = "open") {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    send("action", action);
  }
  function reset() {
    stopDrag();
    place(home(screen.getPrimaryDisplay().workArea));
    save();
    reveal("home");
  }
  function menu() {
    const settings = session.state.settings;
    Menu.buildFromTemplate([
      { label: "GHOST 부르기", click: () => reveal() },
      { label: "성장 기록", click: () => reveal("progress") },
      { label: settings.paused ? "코칭 다시 켜기" : "코칭 쉬기", click: () => {
        void session.command({ type: "settings", settings: { ...settings, paused: !settings.paused } });
      } },
      { type: "separator" },
      { label: "기본 위치로", click: reset },
      { label: win.isVisible() ? "숨기기" : "다시 표시", click: () => {
        if (win.isVisible()) win.hide(); else reveal("home");
      } },
      { label: "GHOST 종료", click: () => app.quit() },
    ]).popup();
  }
  const icon = app.isPackaged ? join(root, "tray.png") : join(root, "ui/src/assets/ghost/pet/tray.png");
  let tray: Tray | undefined;
  if (existsSync(icon)) {
    tray = new Tray(nativeImage.createFromPath(icon));
    tray.setToolTip("GHOST · 프롬프트 코치");
    tray.on("click", () => reveal());
    tray.on("right-click", menu);
  }
  const ipc = (event: IpcMainEvent, action: unknown, value: unknown) => {
    if (!trusted(event) || win.isDestroyed()) return;
    switch (action) {
      case "ready":
        send("anchor", anchor);
        send("remote", session.remoteTarget ?? null);
        send("profile", session.profile);
        return;
      case "hit": {
        const next = regions(value, win.getContentBounds());
        if (next) { hit = next; routePointer(); }
        return;
      }
      case "start": {
        // Near the top edge the open panel may temporarily displace the sprite.
        const box = win.getContentBounds();
        const origin = point(value) && contains({ ...box, x: 0, y: 0 }, value)
          ? { x: box.x + value.x, y: box.y + value.y } : center;
        dragging = { start: screen.getCursorScreenPoint(), origin };
        routePointer();
        return;
      }
      case "move":
        if (dragging) {
          const p = screen.getCursorScreenPoint();
          place({ x: dragging.origin.x + p.x - dragging.start.x,
            y: dragging.origin.y + p.y - dragging.start.y });
        }
        return;
      case "stop": stopDrag(); routePointer(); return;
      case "step":
        if (point(value) && Math.abs(value.x) + Math.abs(value.y) <= 40) {
          place({ x: center.x + value.x, y: center.y + value.y });
          save();
        }
        return;
      case "menu": menu(); return;
      case "home": reset(); return;
      case "quit": app.quit(); return;
    }
  };
  const reposition = () => { stopDrag(); place(center); };
  ipcMain.on("pet", ipc);
  screen.on("display-metrics-changed", reposition);
  screen.on("display-removed", reposition);
  win.on("blur", stopDrag);
  win.on("hide", stopDrag);
  place(center);
  win.setAlwaysOnTop(true, "floating");
  const timer = setInterval(routePointer, 38);
  timer.unref();
  win.once("closed", () => {
    clearInterval(timer);
    ipcMain.off("pet", ipc);
    screen.off("display-metrics-changed", reposition);
    screen.off("display-removed", reposition);
    tray?.destroy();
  });
  return { reveal };
}

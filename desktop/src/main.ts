import { app, BrowserWindow, clipboard, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Service, validCommand } from "./service";
import { Session, failure } from "./session";
import { attachPet } from "./pet-window";
import { isolateProvider, type Approval } from "./remote";
import type { Profile } from "./profile";

const root = app.isPackaged ? process.resourcesPath : resolve(__dirname, "../../../..");
const testing = process.env.GHOST_SMOKE === "1" || process.argv.includes("--ghost-test");
if (testing) {
  process.env.GHOST_DATA_DIR = mkdtempSync(join(tmpdir(), "ghost-smoke-"));
  app.setPath("userData", process.env.GHOST_DATA_DIR);
  console.log("Starting isolated Electron smoke");
  setTimeout(() => app.exit(2), 60000).unref();
}
const pet = !testing && !process.argv.includes("--workspace");
const entry = pet ? "pet.html" : "index.html";
const url = (!app.isPackaged && process.env.GHOST_DEV === "1"
  ? "http://127.0.0.1:5173/" + entry : pathToFileURL(join(root, "ui/dist", entry)).href)
  + (pet ? "" : "#workspace");
const provider = isolateProvider(process.env, pet);
if (pet && !app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  const win = new BrowserWindow({
    ...(pet ? {
      width: 396, height: 640, frame: false, transparent: true, show: false,
      alwaysOnTop: true, hasShadow: false, resizable: false, skipTaskbar: true,
      maximizable: false, fullscreenable: false, backgroundColor: "#00000000",
    } : {
      width: 940, height: 880, minWidth: 480, minHeight: 500, backgroundColor: "#faf7f8",
    }),
    title: "GHOST", autoHideMenuBar: true, webPreferences: {
      preload: join(__dirname, "preload.js"), sandbox: true, contextIsolation: true,
      nodeIntegration: false, backgroundThrottling: !testing, devTools: !app.isPackaged,
    },
  });
  const web = win.webContents;
  if (testing) web.on("console-message", details => {
    if (details.message.startsWith("stage:")) console.log(details.message);
  });
  web.setWindowOpenHandler(() => ({ action: "deny" }));
  web.on("will-navigate", event => event.preventDefault());
  web.session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  web.session.setPermissionCheckHandler(() => false);
  web.session.webRequest.onBeforeRequest((request, done) => {
    const address = new URL(request.url);
    const local = (address.protocol === "file:" && address.href.startsWith(new URL(".", url).href)) ||
      address.protocol === "data:" ||
      address.protocol === "blob:" || (!app.isPackaged && address.host === "127.0.0.1:5173" &&
        ["http:", "ws:"].includes(address.protocol));
    done({ cancel: !local });
  });
  function trusted(event: IpcMainEvent | IpcMainInvokeEvent) {
    return !web.isDestroyed() && event.sender === web && event.senderFrame === web.mainFrame &&
      event.senderFrame.url === url;
  }
  const service = new Service(root, online => {
    if (win.isDestroyed()) return;
    if (testing) console.log("service online", online);
    if (!online) session.invalidate();
    session.update({ connection: online ? "online" : "offline" });
    if (pet && !web.isDestroyed()) web.send("pet:remote", session.remoteTarget ?? null);
    if (online) void session.refresh();
  }, app.isPackaged, provider);
  let sentProfile: Profile | undefined;
  const session = new Session(service, {
    copy: text => clipboard.writeText(text),
    replace: (before, after) => new Promise<boolean>(resolveEdit => {
      if (!win.isFocused()) return resolveEdit(false);
      const id = randomUUID();
      const timeout = setTimeout(() => finish(false), 1500);
      function finish(success: boolean) {
        clearTimeout(timeout);
        ipcMain.off("replaced", received);
        resolveEdit(success);
      }
      function received(event: IpcMainEvent, key: string, success: boolean) {
        if (trusted(event) && key === id) finish(success === true);
      }
      ipcMain.on("replaced", received);
      web.send("replace", id, before, after);
    }),
  }, snapshot => {
    if (web.isDestroyed()) return;
    if (pet && sentProfile !== session.profile) {
      sentProfile = session.profile;
      web.send("pet:profile", sentProfile);
    }
    web.send("snapshot", snapshot);
  });

  ipcMain.handle("state", event => trusted(event) ? session.state : null);
  ipcMain.handle("command", (event, cmd, approval?: Approval) => {
    if (!trusted(event) || !validCommand(cmd)) return failure("BAD_REQUEST", "잘못된 명령이에요.");
    return session.command(cmd, pet && win.isFocused() && win.isVisible() ? approval : undefined);
  });
  ipcMain.on("edit", (event, text, composing) => {
    if (trusted(event) && typeof text === "string") session.edit(text, composing === true);
  });
  if (pet) {
    const overlay = attachPet(win, session, root, trusted);
    app.on("second-instance", () => overlay.reveal());
    app.on("activate", () => overlay.reveal());
  }
  win.on("blur", () => session.invalidate());
  web.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) session.edit("");
  });
  let finished = false;
  win.on("closed", () => {
    service.stop();
    if (!finished) app.exit(testing ? 1 : 0);
  });
  service.start();
  await win.loadURL(url);
  if (pet && !win.isDestroyed()) win.showInactive();
  if (testing) {
    console.log("Loaded test UI");
    try {
      const { smoke } = await import("./smoke.js");
      await smoke(win);
      console.log("PASS Electron + FastAPI + local engine");
      finished = true;
      service.stop();
      app.exit(0);
    } catch (error) {
      console.error("FAIL Electron integration", error instanceof Error ? error.message : "unknown");
      finished = true;
      service.stop();
      app.exit(1);
    }
  }
}).catch(() => app.exit(1));

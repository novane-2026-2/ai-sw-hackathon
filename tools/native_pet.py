"""Local-first Windows companion for PCs without the Electron toolchain.

The editor owns its text. External coaching requires one-time approval per request.
No desktop capture, key hooks, external input control, or chat submission.
"""
import asyncio
import ctypes as ct
from ctypes import wintypes as wt
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
import json
import os
from pathlib import Path
import sys
import time
import tkinter as tk
from urllib.parse import urlsplit
from uuid import uuid4

from engine.ghost_ai import personalization, provider
from server.ghost_api.level import WINDOW, compute_level


ASSETS = Path(__file__).resolve().parents[1] / "ui/src/assets/ghost/pet"
DELAYS = {"idle": 110, "wave": 70, "reading": 100, "idea": 80, "thumbs-up": 80,
          "sparkle": 70, "sleep": 130, "fade": 100, "graduate": 80}
KEY, WHITE, INK, MUTED = "#00fa03", "#ffffff", "#221f45", "#666181"
VIOLET, PALE, MINT, BORDER = "#6844d8", "#f2efff", "#21b392", "#d4c9ff"


SKILL_NAMES = {
    "goal": "목표", "audience": "독자", "format": "출력 형식", "constraints": "조건",
    "preserve": "원문 보존", "concision": "간결한 표현", "context": "배경 설명",
    "model": "모델 선택", "mcp": "MCP", "skills": "작업 도구", "search": "자료 조사",
    "automation": "자동화", "skills/xlsx": "엑셀", "skills/pptx": "슬라이드", "skills/docx": "문서",
}


def skill_name(key):
    return SKILL_NAMES.get(key, key.removeprefix("skills/"))


@dataclass
class Profile:
    position: tuple[int, int] | None = None
    outcomes: list[bool] = field(default_factory=list)
    celebrated: bool = False
    skills: dict = field(default_factory=personalization.empty_profile)

    @classmethod
    def load(cls, path):
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            pos, scores, seen = raw["position"], raw["outcomes"], raw["celebrated"]
            if pos is not None and not (type(pos) is list and len(pos) == 2 and
                                        all(type(n) is int and abs(n) < 1_000_000 for n in pos)):
                return cls()
            if type(scores) is list and all(type(ok) is bool for ok in scores) and type(seen) is bool:
                skills = raw.get("skills", {})
                try:
                    personalization.summary(skills)  # Allow only catalog keys and numeric counters.
                except ValueError:
                    skills = {}
                return cls(tuple(pos) if pos else None, scores[-WINDOW:], seen, skills)
        except (OSError, KeyError, TypeError, ValueError, RecursionError):
            pass
        return cls()

    @property
    def level(self):
        return compute_level(self.outcomes)

    def next_goal(self):
        """Simulate a streak so the rolling window and ratio stay identical to the server."""
        level = self.level
        if level < 5:
            for n in range(1, WINDOW + 1):
                if compute_level(self.outcomes + [True] * n) > level:
                    return n
        return None

    def record(self, keys, event):
        for key in keys:
            self.skills = personalization.record(self.skills, key, event)

    def save(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        safe = dict(position=self.position, outcomes=self.outcomes[-WINDOW:], celebrated=self.celebrated)
        if self.skills:
            personalization.summary(self.skills)
            safe["skills"] = self.skills
        temp = path.with_name(uuid4().hex + ".tmp")
        temp.write_text(json.dumps(safe), encoding="utf-8")
        temp.replace(path)

    def add(self, independent: bool):
        previous = self.level
        self.outcomes = [*self.outcomes, independent][-WINDOW:]
        if self.level == 5 and not self.celebrated:
            self.celebrated = True
            return "graduate"
        return "fade" if self.level > previous else None


class Task:
    """Count one outcome per draft after matching its revision and request."""
    def __init__(self):
        self.id = uuid4().hex
        self.revision = 0
        self.request_id = None
        self.text = ""
        self.answer = None
        self.external_review = self.manual_review = False
        self.issue = 0
        self.topics = ()
        self.preferences = {}
        self.missed = set()
        self.undo_topics = ()
        # In-memory only, scoped to this draft. Never write the text or hashes to disk.
        self.excluded = set()
        self.counted = False
        self.undo = None

    def change(self, text):
        self.request_id = self.answer = self.undo = None
        self.undo_topics = ()
        self.revision += 1
        self.text = text

    def request(self, level, mode, choice=None):
        self.request_id = uuid4().hex
        return dict(requestId=self.request_id, draftId=self.id, revision=self.revision,
                    text=self.text, platform="other", source="accessibility", context="",
                    mode=mode, choiceId=choice, level=level, remoteAllowed=False)

    def receive(self, request, result, profile=None, *, visible=True):
        if (request["requestId"] != self.request_id or result["requestId"] != self.request_id
                or result["draftId"] != self.id or result["revision"] != self.revision):
            return False
        self.request_id = None
        self.answer = result if visible else None
        self.external_review = request["remoteAllowed"]
        self.manual_review = request["mode"] == "review"
        if visible and request["mode"] != "ask" and result["status"] in ("clarify", "suggest"):
            topics = personalization.feedback_keys(result)
            if (profile is not None and not self.counted and request["mode"] == "review"
                    and request["choiceId"] is None and self.independently_revised()):
                # A deliberate revision still missed the same point. Typing, dismissing,
                # undoing and simply clicking review again are never evidence of a miss.
                missed = set(self.topics).intersection(topics) - self.missed
                profile.record(missed, "missed")
                self.missed.update(missed)
            self.topics = topics
            self.issue = self.revision
            self.excluded.add(hash("".join(self.text.split())))
            if result.get("rewrite"):
                self.excluded.add(hash("".join(result["rewrite"].split())))
        return True

    def independently_revised(self):
        normalized = "".join(self.text.split())
        return bool(0 < self.issue < self.revision and normalized and hash(normalized) not in self.excluded)

    def preference(self, profile, topics, event):
        """Keep one current decision per topic per task. Undo replaces the acceptance."""
        changed = False
        for topic in topics:
            previous = self.preferences.get(topic)
            if previous == event:
                continue
            profile.record((topic,), event)
            if previous:
                profile.skills[topic][previous] -= 1
            self.preferences[topic] = event
            changed = True
        return changed

    def finish(self, profile, independent):
        if not self.answer:
            return None
        if independent:
            if not (self.manual_review and self.answer["status"] == "pass" and self.independently_revised()):
                return None
        elif self.answer["status"] == "suggest":
            self.preference(profile, self.topics, "accepted")
        else:
            return None
        if self.counted:
            return None
        self.counted = True
        if independent:
            profile.record(self.topics, "independent")
        return profile.add(independent)


def work_area(root, point=None):
    """Monitor work rectangle, excluding the taskbar, including negative origins."""
    if sys.platform == "win32":
        user = ct.windll.user32

        class Monitor(ct.Structure):
            _fields_ = (("size", wt.DWORD), ("rect", wt.RECT), ("work", wt.RECT), ("flags", wt.DWORD))

        info = Monitor()
        info.size = ct.sizeof(info)
        user.MonitorFromPoint.argtypes = (wt.POINT, wt.DWORD)
        user.MonitorFromPoint.restype = wt.HANDLE
        user.GetMonitorInfoW.argtypes = (wt.HANDLE, ct.POINTER(Monitor))
        monitor = user.MonitorFromPoint(wt.POINT(*(point or (0, 0))), 2)
        if user.GetMonitorInfoW(monitor, ct.byref(info)):
            r = info.work
            return r.left, r.top, r.right, r.bottom
    return 0, 0, root.winfo_screenwidth(), root.winfo_screenheight()


def clamp(value, low, high):
    return max(low, min(high, value))


def layout(area, point, size, bw=0, bh=0):
    left, top, right, bottom = area
    x = clamp(point[0], left, right - size)
    y = clamp(point[1], top + bh, max(top + bh, bottom - size))
    bx = clamp(x + size // 2 - bw // 2, left, right - bw)
    return x, y, bx, y - bh, x + size // 2 - bx


def auto_hint(level, answer):
    status = answer["status"]
    if level >= 5:
        return False
    if level == 4:
        return status == "clarify" or (status == "tip" and answer["skill"] in ("context", "constraints"))
    return level == 1 or status in ("tip", "clarify") or (level == 2 and status != "pass")


def remote_host():
    """Show only the configured origin. Never retain credentials or display the URL path."""
    if os.getenv("GHOST_ENABLE_REMOTE") != "1":
        return None
    config = provider.configuration()
    if not config:
        return None
    try:
        base = config[0]
        url = urlsplit(base)
        host = url.hostname
        if (not host or not host.isascii() or url.username is not None or url.password is not None
                or url.query or url.fragment or "\\" in base or not all(
                    c.isalnum() or c in ".-:" for c in host)):
            return None
        if url.scheme != "https" and not (url.scheme == "http" and host in ("localhost", "127.0.0.1", "::1")):
            return None
        address = f"[{host}]" if ":" in host else host
        return f"{url.scheme}://{address}" + (f":{url.port}" if url.port is not None else "")
    except ValueError:
        return None


def run_engine(request, destination=None, skills=None):
    # Recheck after queuing. An external approval never carries over to a different target.
    if request["remoteAllowed"] and (not destination or request["mode"] not in ("ask", "review")
                                     or request["choiceId"] is not None or remote_host() != destination):
        request = dict(request, remoteAllowed=False)
    return asyncio.run(personalization.analyze_personalized(request, skills or {}))


class Pet:
    def __init__(self, root, profile_path):
        self.root = root
        self.path = profile_path
        self.profile = Profile.load(self.path)
        self.task = Task()
        self.reduced = self.paused = self.dragged = False
        self.drag = self.animation = self.close_timer = self.review_timer = None
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.pending_consent = self.job = None
        self.faces = {}
        self.face = ""
        self.mode = ""
        self.scale = clamp(min(root.winfo_fpixels("1i") / 96, (root.winfo_screenheight() - 24) / 690), 1, 2)
        self.zoom = 2 if self.scale >= 1.35 else 1
        self.size = self.zoom * 128
        self.bubble = tk.Toplevel(root)
        for window in (root, self.bubble):
            window.withdraw()
            window.configure(bg=KEY)
            window.overrideredirect(True)
            window.attributes("-topmost", True)
            if sys.platform == "win32":
                window.attributes("-transparentcolor", KEY, "-toolwindow", True)
            window.bind("<Escape>", lambda _: self.close_card())
            window.protocol("WM_DELETE_WINDOW", self.quit)
        self.pet = tk.Label(root, bg=KEY, bd=0, padx=0, pady=0, cursor="hand2", highlightthickness=0)
        self.pet.pack()
        self.pet.bind("<ButtonPress-1>", self.press)
        self.pet.bind("<B1-Motion>", self.move)
        self.pet.bind("<ButtonRelease-1>", self.release)
        self.pet.bind("<Button-3>", self.menu)
        self.pet.bind("<Enter>", lambda _: self.wake())
        self.pet.bind("<Leave>", lambda _: self.opacity())
        self.paper = tk.Canvas(self.bubble, bg=KEY, highlightthickness=0)
        self.paper.pack(fill="both", expand=True)
        self.viewport = tk.Canvas(self.paper, bg=WHITE, highlightthickness=0)
        self.outer_scroll = tk.Scrollbar(self.paper, command=self.viewport.yview, bd=0, highlightthickness=0)
        self.viewport.configure(yscrollcommand=self.outer_scroll.set)
        self.body = tk.Frame(self.viewport, bg=WHITE)
        self.body_item = self.viewport.create_window(0, 0, window=self.body, anchor="nw")
        self.bubble.bind("<MouseWheel>", self.wheel)
        self.bubble.bind("<FocusIn>", self.reveal_focus)
        self.bw = self.bh = 0
        self.point = self.profile.position
        _, _, right, bottom = work_area(root)
        if self.point is None:
            self.point = right - self.size - self.p(56), bottom - self.size - self.p(24)
        self.place()
        self.point = self.x, self.y
        self.pose("wave" if self.profile.level < 4 else "idle")
        root.deiconify()
        if self.profile.level < 4:
            self.greet()
        else:
            self.opacity()
        self.touched = time.monotonic()
        self.idle()

    def p(self, n):
        return round(n * self.scale)

    def font(self, n=13, bold=False):
        return "Malgun Gothic", -self.p(n), "bold" if bold else "normal"

    def pose(self, face):
        if self.paused:
            face = "sleep"
        if face == self.face:
            return
        self.face = face
        if self.animation is not None:
            self.root.after_cancel(self.animation)
            self.animation = None
        if self.reduced:
            key = face + ".png"
            if key not in self.faces:
                self.faces[key] = tk.PhotoImage(file=str(ASSETS / key)).zoom(self.zoom)
            self.pet.configure(image=self.faces[key])
            return
        frames = self.faces.setdefault(face, {})
        blob = (ASSETS / (face + ".gif")).read_bytes()

        def tick(index):
            if index not in frames:
                frames[index] = tk.PhotoImage(data=blob, format=f"gif -index {index}").zoom(self.zoom)
            self.pet.configure(image=frames[index])
            if face == "sparkle" and index == 31:
                self.animation = self.root.after(DELAYS[face], self.pose, "idle")
            else:
                self.animation = self.root.after(DELAYS[face], tick, (index + 1) % 32)
        tick(0)

    def persist(self):
        self.profile.position = self.point
        try:
            self.profile.save(self.path)
            self.unsaved = False
        except OSError:
            self.unsaved = True

    def opacity(self):
        opaque = self.mode or self.drag
        self.root.attributes("-alpha", 1 if opaque else (1, .93, .82, .65, .43)[self.profile.level - 1])

    def place(self, monitor=None):
        mid = self.size // 2
        area = monitor or work_area(self.root, (self.point[0] + mid, self.point[1] + mid))
        if self.mode:
            capacity = max(self.p(50), area[3] - area[1] - self.size - self.p(54))
            height = min(self.content_height, capacity)
            if self.bh != height + self.p(54):
                self.bh = height + self.p(54)
                width = self.bw - self.p(40)
                self.viewport.place(x=self.p(20), y=self.p(15), width=width, height=height)
                self.viewport.itemconfigure(self.body_item, width=width)
                self.viewport.configure(scrollregion=(0, 0, width, self.content_height))
                if height < self.content_height:
                    self.outer_scroll.place(x=self.bw - self.p(18), y=self.p(20),
                                            width=self.p(11), height=height - self.p(10))
                else:
                    self.outer_scroll.place_forget()
                self.tail = None
        x, y, bx, by, tip = layout(area, self.point, self.size, self.bw, self.bh)
        self.x, self.y = x, y
        self.root.geometry(f"{self.size}x{self.size}+{x}+{y}")
        if self.mode:
            self.bubble.geometry(f"{self.bw}x{self.bh}+{bx}+{by + self.p(4)}")
            if tip != self.tail:
                self.paint(tip)

    def paint(self, tip):
        self.tail = tip
        paper, p = self.paper, self.p
        paper.delete("all")
        x, y, w, h, r = p(3), p(3), self.bw - p(3), self.bh - p(18), p(20)
        for dy, color, border in [(p(4), "#c0b3f0", "#c0b3f0"), (0, WHITE, BORDER)]:
            paper.create_polygon(x+r,y+dy, w-r,y+dy, w,y+dy, w,y+r+dy, w,h-r+dy, w,h+dy,
                                 w-r,h+dy, x+r,h+dy, x,h+dy, x,h-r+dy, x,y+r+dy, x,y+dy,
                                 smooth=True, splinesteps=18, fill=color, outline=border, width=p(1.5))
            paper.create_polygon(tip-p(10),h+dy-p(1),tip,h+dy+p(10),tip+p(10),h+dy-p(1),
                                 fill=color, outline=color)

    def press(self, e):
        self.wake()
        self.drag = e.x_root, e.y_root, self.x, self.y
        self.dragged = False
        self.pet.configure(cursor="fleur")

    def move(self, e):
        if not self.drag:
            return
        px, py, x, y = self.drag
        dx, dy = e.x_root - px, e.y_root - py
        if not self.dragged and max(abs(dx), abs(dy)) < self.p(4):
            return
        self.dragged = True
        self.point = x + dx, y + dy
        area = work_area(self.root, (e.x_root, e.y_root))
        if self.mode and self.point[1] < area[1] + self.bh:
            self.close_card()
        self.place(area)
        self.point = self.x, self.y

    def release(self, e):
        if not self.drag:
            return
        self.drag = None
        self.pet.configure(cursor="hand2")
        if self.dragged:
            self.persist()
        elif self.paused:
            self.pause()
        elif self.mode == "editor":
            self.close_card()
        else:
            self.editor()
        self.opacity()

    def wake(self):
        self.touched = time.monotonic()
        self.root.attributes("-alpha", 1)
        if not self.mode and self.face == "sleep":
            self.pose("idle")

    def idle(self):
        if not self.mode and not self.drag and time.monotonic() - self.touched > 45:
            self.pose("sleep")
        if self.drag is None:
            self.place()
        self.idle_timer = self.root.after(3000, self.idle)

    def cancel(self):
        for job in (self.close_timer, self.review_timer):
            if job:
                self.root.after_cancel(job)
        self.close_timer = self.review_timer = None
        self.pending_consent = None
        if self.job is not None:
            self.job.cancel()
            self.job = None
        self.task.request_id = None
        if getattr(self, "ask", False):
            self.question.request_id = None

    def close_card(self):
        self.cancel()
        self.mode = ""
        self.bubble.withdraw()
        self.bw = self.bh = 0
        self.touched = time.monotonic()
        self.pose("idle")
        self.place()
        self.opacity()

    def label(self, frame, value, size=13, color=INK, bold=False, **kwargs):
        return tk.Label(frame, text=value, font=self.font(size, bold), bg=WHITE, fg=color,
                        anchor="w", justify="left", padx=0, pady=0, **kwargs)

    def button(self, frame, title, action, primary=False, plain=False):
        p = self.p
        bg = VIOLET if primary else WHITE if plain else PALE
        fg = WHITE if primary else MUTED if plain else VIOLET
        hover = "#5235bb" if primary else "#ebe6ff"
        btn = tk.Canvas(frame, bg=WHITE, highlightthickness=0, cursor="hand2", takefocus=True)
        txt = btn.create_text(0, 0, text=title, fill=fg, font=self.font(12, True))
        width = btn.bbox(txt)[2] * 2 + p(10 if plain else 20)
        height, r = p(30), p(11)
        btn.configure(width=width, height=height)
        btn.coords(txt, width // 2, height // 2)
        shape = btn.create_polygon(r,0, width-r,0, width,0, width,r, width,height-r,
                                    width,height, width-r,height, r,height, 0,height, 0,height-r,
                                    0,r, 0,0, fill=bg, smooth=True)
        btn.tag_lower(shape)
        for event in ("<Enter>", "<FocusIn>"):
            btn.bind(event, lambda _: btn.itemconfigure(shape, fill=hover))
        for event in ("<Leave>", "<FocusOut>"):
            btn.bind(event, lambda _: btn.itemconfigure(shape, fill=bg))
        for event in ("<Button-1>", "<Return>", "<space>"):
            btn.bind(event, lambda _: action())
        return btn

    def card(self, mode, width=338):
        self.cancel()
        self.mode = mode
        for child in self.body.winfo_children():
            child.destroy()
        self.bw = self.p(width)
        self.tail = None
        self.head = head = tk.Frame(self.body, bg=WHITE, width=self.bw - self.p(40), height=self.p(30))
        head.pack_propagate(False)
        head.pack()
        self.label(head, "●", 11, MINT).pack(side="left")
        self.label(head, " GHOST", 13, VIOLET, True).pack(side="left")
        self.badge = self.button(head, "Lv. " + str(self.profile.level), self.progress, plain=True)
        self.badge.pack(side="left", padx=self.p(3))
        self.button(head, " ✕ ", self.close_card, plain=True).pack(side="right")

    def wheel(self, event):
        if isinstance(event.widget, tk.Text):
            low, high = event.widget.yview()
            if (event.delta > 0 and low > 0) or (event.delta < 0 and high < 1):
                return
        self.viewport.yview_scroll(-1 if event.delta > 0 else 1, "units")

    def reveal_focus(self, event):
        if self.mode and isinstance(event.widget, (tk.Text, tk.Canvas)) and event.widget != self.viewport:
            top = event.widget.winfo_rooty() - self.body.winfo_rooty()
            offset = self.viewport.canvasy(0)
            bottom = top + event.widget.winfo_height()
            if top < offset or bottom > offset + self.viewport.winfo_height():
                self.viewport.yview_moveto(max(0, top - self.p(6)) / self.content_height)

    def fit(self):
        self.body.update_idletasks()
        self.content_height = self.body.winfo_reqheight()
        self.bh = 0
        self.viewport.yview_moveto(0)
        self.tail = None
        self.place()
        self.opacity()
        self.bubble.deiconify()
        self.bubble.lift()

    def greet(self):
        self.card("greeting", 228)
        self.label(self.body, "반가워! 나는 고스트야.", 16, INK, True).pack(fill="x", pady=self.p(3))
        self.label(self.body, "클릭해서 초안을 보여 줘.", 13, MUTED).pack(fill="x")
        self.fit()
        self.close_timer = self.root.after(6000, self.close_card)

    def menu(self, event):
        menu = tk.Menu(self.root, tearoff=False, font=self.font())
        menu.add_command(label="다시 깨우기" if self.paused else "잠시 재우기", command=self.pause)
        if not self.paused:
            menu.add_command(label="프롬프트 코칭", command=self.editor)
            menu.add_command(label="AI 사용법 묻기", command=lambda: self.editor(True))
        menu.add_command(label="나의 성장  ·  Lv. " + str(self.profile.level), command=self.progress)
        menu.add_command(label="움직임 켜기" if self.reduced else "움직임 줄이기", command=self.motion)
        menu.add_separator()
        menu.add_command(label="GHOST 종료", command=self.quit)
        try:
            menu.tk_popup(event.x_root, event.y_root)
        finally:
            try:
                menu.destroy()
            except tk.TclError:
                pass

    def pause(self):
        self.paused = not self.paused
        self.close_card()

    def motion(self):
        self.reduced = not self.reduced
        old, self.face = self.face, ""
        self.pose(old)

    def preview_degree(self):
        """A replay of the animation, never a change to the user's stats."""
        self.card("preview")
        self.pose("graduate")
        self.label(self.body, "✦  졸업식 미리보기  ✦", 13, VIOLET, True).pack(pady=self.p(6))
        self.label(self.body, "GHOST 졸업장", 21, INK, True).pack(pady=self.p(3))
        self.label(self.body, "혼자서도 잘할 수 있게 됐구나!", 14, INK, True).pack(pady=self.p(5))
        self.label(self.body, "이제 필요할 때만 나를 불러 줘.", 14, INK).pack()
        self.label(self.body, "미리보기는 성장 기록에 반영되지 않아요.", 12, MUTED).pack(pady=self.p(12))
        self.button(self.body, "성장 기록으로", self.progress, primary=True).pack()
        self.fit()

    def progress(self):
        self.card("progress")
        p, profile = self.p, self.profile
        level, count, total = profile.level, sum(profile.outcomes), len(profile.outcomes)
        ratio = 100 * count // total if total else 0
        self.pose("graduate" if level == 5 else "idle")
        title = ("첫 만남", "방향 잡기", "스스로 고치기", "혼자서도 척척", "GHOST 졸업장")[level - 1]
        self.label(self.body, title, 19, INK, True).pack(fill="x", pady=p(4))
        bars = tk.Frame(self.body, bg=WHITE)
        bars.pack(fill="x", pady=p(7))
        for n in range(5):
            tk.Frame(bars, height=p(6), bg=VIOLET if n < level else PALE).pack(
                side="left", fill="x", expand=True, padx=p(2))
        self.label(self.body, f"최근 {total}건 중 혼자 고친 초안 {count}건  ·  {ratio}%",
                   color=MUTED).pack(fill="x", pady=p(3))
        if level < 5:
            text = (f"연속으로 {profile.next_goal()}건을 직접 고쳐 통과하면 Lv. {level + 1}이 돼요.\n"
                    "최근 20건 중 직접 개선이 15건 이상이고 비율이 80% 이상이면 졸업해요.")
        else:
            text = "이제 혼자서도 잘할 수 있어요!\n필요할 때 클릭하면 다시 도와줄게요."
        self.label(self.body, text, wraplength=p(292)).pack(fill="x", pady=p(6))
        weak = personalization.summary(profile.skills)["weaknesses"]
        if weak:
            self.label(self.body, f"다음 연습  ·  {skill_name(weak[0])}", 13, VIOLET, True,
                       wraplength=p(292)).pack(fill="x", pady=p(4))
        links = tk.Frame(self.body, bg=WHITE)
        links.pack(fill="x", pady=p(4))
        self.button(links, "역량별 기록", self.skill_report).pack(side="left")
        if level < 5 and not self.paused:
            self.button(links, "졸업식 미리보기", self.preview_degree).pack(side="right")
        if getattr(self, "unsaved", False):
            self.label(self.body, "이 기기에 기록을 저장하지 못했어요.", color=MUTED).pack(fill="x")
        row = tk.Frame(self.body, bg=WHITE)
        row.pack(fill="x", pady=(p(9), 0))
        self.button(row, "기록 초기화", self.confirm_reset, plain=True).pack(side="left")
        self.button(row, "닫기" if self.paused else "코칭으로", self.close_card if self.paused else self.editor,
                    primary=True).pack(side="right")
        self.fit()

    def skill_report(self):
        self.card("skills")
        self.pose("idle")
        p = self.p
        self.label(self.body, "역량별 기록", 18, INK, True).pack(fill="x", pady=p(4))
        self.label(self.body, "직접 고치면 역량이 자라요. 거절하거나 되돌린 제안은 다음부터 줄여요.",
                   color=MUTED, wraplength=p(292)).pack(fill="x", pady=p(4))
        stats = personalization.summary(self.profile.skills)
        if not stats["skills"]:
            self.label(self.body, "코칭을 받고 초안을 다듬어 보세요.", color=VIOLET).pack(fill="x", pady=p(10))
        entries = sorted(stats["skills"].items(), key=lambda item: (-item[1]["recentMisses"], item[0]))
        for key, row in entries:
            title = f"{skill_name(key)}   Lv. {row['level']}"
            if key in stats["weaknesses"]:
                title += "   ·   연습 추천"
            self.label(self.body, title, 14, VIOLET, True, wraplength=p(292)).pack(fill="x", pady=(p(8), 0))
            detail = (f"직접 {row['independent']}  ·  수락 {row['accepted']}  ·  "
                      f"거절 {row['dismissed']}  ·  놓침 {row['missed']}")
            self.label(self.body, detail, color=MUTED, wraplength=p(292)).pack(fill="x")
        self.button(self.body, "성장 기록으로", self.progress, primary=True).pack(pady=(p(12), 0))
        self.fit()

    def confirm_reset(self):
        self.card("clear")
        self.label(self.body, "성장 기록을 모두 지울까요?", 16, INK, True).pack(fill="x")
        self.label(self.body, "현재 초안도 지우고 1단계로 돌아가요.", color=MUTED).pack(fill="x", pady=self.p(6))
        row = tk.Frame(self.body, bg=WHITE)
        row.pack(fill="x", pady=(self.p(8), 0))
        self.button(row, "취소", self.progress).pack(side="left")
        self.button(row, "초기화", self.clear, primary=True).pack(side="right")
        self.fit()

    def clear(self):
        self.cancel()
        self.ask = False
        self.question = Task()
        self.task = Task()
        self.profile = Profile()
        self.persist()
        self.progress()

    def editor(self, ask=False):
        if self.paused:
            return
        self.card("editor")
        self.ask = ask
        if remote_host():
            self.button(self.head, "외부 코칭", self.confirm_remote).pack(side="right", padx=self.p(5))
        p = self.p
        self.pose("idle")
        self.label(self.body, "무엇이 궁금해?" if ask else "초안을 같이 다듬어 볼까?",
                   16, INK, True).pack(fill="x", pady=(p(3), p(8)))
        self.input = tk.Text(self.body, height=3, width=1, wrap="char", font=self.font(14),
                             fg=INK, bg="#f8f7ff", insertbackground=VIOLET, bd=0, undo=True,
                             padx=p(10), pady=p(8), highlightthickness=1, highlightcolor=VIOLET,
                             highlightbackground=BORDER, relief="flat", takefocus=True)
        self.input.pack(fill="x")
        if not ask:
            self.input.insert("1.0", self.task.text)
        self.input.edit_reset()
        self.input.edit_modified(False)
        self.input.bind("<<Modified>>", self.changed)
        self.input.bind("<Control-Return>", lambda _: self.review() or "break")
        self.input.bind("<Tab>", lambda e: e.widget.tk_focusNext().focus_set() or "break")
        bar = tk.Frame(self.body, bg=WHITE)
        bar.pack(fill="x", pady=(p(9), 0))
        if ask:
            self.question = Task()
            self.button(bar, "초안으로", self.editor, plain=True).pack(side="left")
        else:
            self.button(bar, "새 초안", self.new_task, plain=True).pack(side="left")
            self.button(bar, "AI 사용법", lambda: self.editor(True), plain=True).pack(side="left")
        self.button(bar, "질문하기" if ask else "검토하기", self.review, primary=True).pack(side="right")
        self.feedback = tk.Frame(self.body, bg=WHITE)
        self.feedback.pack(fill="x")
        if not ask and self.task.undo:
            self.applied()
        elif not ask and self.task.answer:
            self.display(self.task.answer)
        else:
            self.fit()
        self.bubble.focus_force()
        self.input.focus_set()
        self.input.mark_set("insert", "end-1c")

    def new_task(self):
        self.task = Task()
        self.editor()

    def value(self):
        return self.input.get("1.0", "end-1c")

    def clear_feedback(self):
        for child in self.feedback.winfo_children():
            child.destroy()

    def note(self, text, *, accent=False):
        self.label(self.feedback, text, 13, VIOLET if accent else MUTED, accent,
                   wraplength=self.p(292)).pack(fill="x", pady=(self.p(9), 0))

    def changed(self, event):
        if self.mode != "editor" or event.widget != self.input or not self.input.edit_modified():
            return
        self.input.edit_modified(False)
        self.cancel()
        text = self.value()
        task = self.question if self.ask else self.task
        if text == task.text:
            return
        task.change(text)
        self.clear_feedback()
        self.pose("reading" if text.strip() else "idle")
        if not self.ask and text.strip() and self.profile.level < 5:
            self.review_timer = self.root.after(850, lambda: self.review(auto=True))
        elif not self.ask and not text:
            self.review_timer = self.root.after(850, self.forget_empty)
        self.fit()

    def forget_empty(self):
        if self.mode == "editor" and not self.ask and not self.value():
            self.task = Task()

    def prepare_review(self):
        self.cancel()
        task = self.question if self.ask else self.task
        text = self.value()
        if text != task.text:
            task.change(text)
        self.clear_feedback()
        if not text.strip() or len(text) > 16000:
            self.note("먼저 한 줄 적어 줘." if not text.strip() else "16,000자 이내로 적어 줘.")
            self.fit()
            return None
        return task

    def confirm_remote(self):
        if self.mode != "editor" or self.paused:
            return
        task = self.prepare_review()
        if not task:
            return
        destination = remote_host()
        if not destination:
            self.note("외부 코칭을 사용할 수 없어요. 기기에서 검토해 주세요.")
            self.fit()
            return
        permit = (task.id, task.revision, self.ask, self.profile.level, destination)
        self.pending_consent = permit
        self.pose("idea")
        self.note("이번 한 번만 외부 코칭을 허용할까요?", accent=True)
        self.note(destination)
        kind = "질문" if self.ask else "초안"
        self.note(f"필요하면 위 {kind} 전체와 코칭 종류, Lv. {self.profile.level}을 전송해요. "
                  "비용이 발생할 수 있어요. 민감한 정보는 먼저 지워 주세요.")
        row = tk.Frame(self.feedback, bg=WHITE)
        row.pack(fill="x", pady=(self.p(9), 0))
        self.button(row, "취소", self.decline_remote).pack(side="left")
        self.button(row, "이번 한 번 허용", lambda: self.review(approval=permit), primary=True).pack(side="right")
        self.fit()

    def decline_remote(self):
        self.cancel()
        self.clear_feedback()
        self.pose("idle")
        self.fit()
        self.input.focus_set()

    def review(self, choice=None, *, auto=False, approval=None):
        if self.mode != "editor" or self.paused or (auto and self.profile.level >= 5):
            return
        if approval is not None and approval is not self.pending_consent:
            return
        current = self.question if self.ask else self.task
        stale_choice = choice is not None and self.value() != current.text
        task = self.prepare_review()
        if not task or stale_choice:
            return
        destination = None
        if approval is not None:
            destination = remote_host()
            if auto or choice is not None or not destination or approval != (
                    task.id, task.revision, self.ask, self.profile.level, destination):
                self.note("요청이 바뀌었어요. 다시 허용해 주세요.")
                self.fit()
                return
            self.note("외부 코칭 가능 여부를 확인하고 있어요.")
            self.fit()
        mode = "auto" if auto else "ask" if self.ask else "review"
        request = task.request(self.profile.level, mode, choice)
        request["remoteAllowed"] = approval is not None
        text = task.text
        self.pose("reading")
        self.job = future = self.pool.submit(run_engine, request, destination, self.profile.skills)

        def ready():
            if self.mode != "editor" or request["requestId"] != task.request_id or text != self.value():
                return
            if not future.done():
                self.review_timer = self.root.after(35, ready)
                return
            try:
                result = future.result()
            except Exception:
                self.note("분석에 실패했어요. 다시 검토해 주세요.")
                self.pose("idle")
                self.fit()
                return
            status, level = result["status"], self.profile.level
            personal = personalization.display_policy(self.profile.skills, result, mode, level)
            quiet = status != "pass" and not personal["show"]
            if auto and status in ("clarify", "suggest"):
                topics = personalization.feedback_keys(result)
                quiet = quiet or (bool(topics) and all(task.preferences.get(k) == "dismissed" for k in topics))
            visible = not auto or (auto_hint(level, result) and not quiet)
            skills = self.profile.skills
            if not task.receive(request, result, self.profile, visible=visible):
                return
            if skills is not self.profile.skills:
                self.persist()
            if not auto and not self.ask and result["status"] == "pass":
                before = task.counted
                reward = task.finish(self.profile, True)
                if not before and task.counted:
                    self.persist()
                    self.display(result, reward or "independent")
                    return
            if not visible:
                self.pose("idle" if level >= 4 or quiet else "thumbs-up" if status == "pass" else "idea")
                self.fit()
                return
            self.display(result)
        self.review_timer = self.root.after(80, ready)

    def read_only(self, text, lines):
        frame = tk.Frame(self.feedback, bg=PALE)
        frame.pack(fill="x", pady=(self.p(9), 0))
        box = tk.Text(frame, height=lines, width=1, wrap="char", font=self.font(),
                      fg=INK, bg=PALE, bd=0, padx=self.p(9), pady=self.p(7),
                      relief="flat", highlightthickness=0)
        box.insert("1.0", text)
        scroll = tk.Scrollbar(frame, command=box.yview, width=self.p(11), highlightthickness=0, bd=0)
        box.configure(state="disabled", yscrollcommand=scroll.set)
        box.pack(side="left", fill="x", expand=True)

        box.update_idletasks()
        if (box.count("1.0", "end-1c", "displaylines") or (0,))[0] >= lines:
            scroll.pack(side="right", fill="y", before=box)

    def display(self, answer, reward=None):
        self.clear_feedback()
        if (self.question if self.ask else self.task).external_review:
            usage = answer["usage"]
            origin = "외부 코칭 결과" if usage["engine"] == "remote" else "로컬 검토 결과"
            if usage["basis"] == "measured":
                origin += f"  ·  외부 입력 {usage['inputTokens']} / 출력 {usage['outputTokens']} 토큰"
            self.note(origin)
        if reward == "graduate":
            self.pose("graduate")
            self.note("축하해! 고스트 졸업생이야.", accent=True)
            self.note("이제 요청할 때만 도와줄게. 언제든 다시 불러 줘!")
        elif answer["status"] == "pass":
            self.pose("fade" if reward == "fade" else "thumbs-up")
            self.note("정말 잘했어! 직접 고친 초안으로 기록했어." if reward else
                      "지금도 충분히 명확해!", accent=True)
            if reward == "fade":
                self.note(f"Lv. {self.profile.level} 달성! 이제 조금씩 도움을 줄일게.")
            elif not reward and not self.task.counted and self.task.independently_revised():
                self.note("직접 고친 초안이라면 검토하기로 확인해 줘.")
        else:
            self.pose("idea")
            tip = answer["tip"]
            if answer["question"]:
                self.note(answer["question"], accent=True)
                if "예상 후속 요청" in tip and "\n" in tip:
                    prediction, tip = tip.split("\n", 1)
                    self.note(prediction)
                for option in answer["choices"]:
                    self.button(self.feedback, option["label"],
                                lambda i=option["id"]: self.review(i)).pack(anchor="w", pady=self.p(2))
            if answer["rewrite"]:
                self.read_only(answer["rewrite"], 4)
            if len(tip) > 84 or tip.count("\n") >= 3:
                self.read_only(tip, 3)
            else:
                self.note(tip)
            if answer["rewrite"]:
                row = tk.Frame(self.feedback, bg=WHITE)
                row.pack(fill="x", pady=(self.p(10), 0))
                self.button(row, "직접 고칠게", self.diy, plain=True).pack(side="left")
                self.button(row, "복사", lambda: self.accept(answer, True)).pack(side="right")
                self.button(row, "초안에 적용", lambda: self.accept(answer, False),
                            primary=True).pack(side="right", padx=self.p(6))
        if reward or self.task.undo:
            self.refresh_badge()
        self.fit()

    def refresh_badge(self):
        self.badge.destroy()
        self.badge = self.button(self.head, "Lv. " + str(self.profile.level), self.progress, plain=True)
        self.badge.pack(side="left", padx=self.p(3))

    def diy(self):
        if (self.mode != "editor" or self.ask or not self.task.answer
                or self.value() != self.task.text or self.task.answer["status"] != "suggest"):
            return
        if self.task.preference(self.profile, self.task.topics, "dismissed"):
            self.persist()
        self.task.answer = None
        self.clear_feedback()
        self.note("직접 고친 다음 검토하기를 눌러 줘.")
        self.fit()
        self.input.focus_set()

    def replace(self, text):
        self.task.change(text)
        self.input.edit_separator()
        self.input.replace("1.0", "end-1c", text)
        self.input.edit_separator()
        self.input.edit_modified(False)

    def accept(self, answer, copy):
        if (self.mode != "editor" or self.ask or self.task.answer is not answer or
                not answer.get("rewrite") or self.value() != self.task.text):
            return
        self.cancel()
        previous = self.task.text
        replacement = answer["rewrite"]
        if copy:
            try:
                self.root.clipboard_clear()
                self.root.clipboard_append(replacement)
            except tk.TclError:
                self.note("복사할 수 없어요.")
                self.fit()
                return
        self.task.finish(self.profile, False)
        self.persist()
        self.task.answer = None
        if copy:
            self.clear_feedback()
            self.note("개선문을 복사했어.", accent=True)
            self.pose("idle")
            self.refresh_badge()
            self.fit()
        else:
            self.replace(replacement)
            self.task.undo = previous
            self.task.undo_topics = self.task.topics
            self.applied()
        if len(replacement) < len(previous):
            self.pose("sparkle")

    def applied(self):
        self.clear_feedback()
        self.note("여기 있는 초안만 바꿨어.", accent=True)
        self.button(self.feedback, "되돌리기", self.undo).pack(anchor="w", pady=(self.p(8), 0))
        self.pose("idle")
        self.refresh_badge()
        self.fit()

    def undo(self):
        if (self.mode == "editor" and not self.ask and self.task.undo and
                self.task.text == self.value()):
            if self.task.preference(self.profile, self.task.undo_topics, "dismissed"):
                self.persist()
            self.replace(self.task.undo)
            self.clear_feedback()
            self.pose("idle")
            self.note("원래 초안으로 돌렸어.")
            self.fit()

    def quit(self):
        self.cancel()
        self.root.after_cancel(self.idle_timer)
        if self.animation:
            self.root.after_cancel(self.animation)
        self.pool.shutdown(wait=False, cancel_futures=True)
        self.root.destroy()


def main():
    if sys.platform == "win32":
        ct.windll.user32.SetProcessDPIAware()
    root = tk.Tk()
    root.title("GHOST")
    path = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "GHOST" / "native-pet.json"
    Pet(root, path)
    root.mainloop()

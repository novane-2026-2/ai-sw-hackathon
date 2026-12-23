using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Windows.Automation;

namespace GhostUia
{
    // 계속 켜두는 모드: Electron main 이 자식 프로세스로 띄우고 표준 입출력으로 JSON 한 줄씩 주고받는다.
    //
    //  - 입력창 글은 명령줄 인자로 받지 않는다. stdin JSON 으로만 받는다.
    //  - stdout 에는 응답 JSON 한 줄씩만 쓴다. 비ASCII 는 \uXXXX 로 내보내 코드페이지 문제가 없다.
    //  - 입력창 글·주소를 stderr·파일·로그에 쓰지 않는다. 오류 메시지에도 넣지 않는다.
    //  - capture 로 처음 읽은 입력창을 targetId 로 기억하고, write 는 그 입력창에 포커스가 있을 때만 한다.
    //  - write 성공 시 undoId 를 준다. undo 는 그 undoId 로 한 번만 성공한다. 실패해도 원문은
    //    메모리에 남아 "original" 로 다시 받아 복사할 수 있다(디스크에는 쓰지 않는다).
    //
    // 요청:  {"id":1,"op":"ping"}
    //        {"id":2,"op":"echo","text":"..."}                     인코딩 자체 시험
    //        {"id":3,"op":"capture"}                                 지금 포커스된 입력창 확인·읽기
    //        {"id":4,"op":"write","targetId":"t1","expect":"원문","to":"새 글"}
    //        {"id":5,"op":"undo","undoId":"u1"}
    //        {"id":6,"op":"original","undoId":"u1"}                 되돌리기 실패 후 복사용 원문
    //        {"id":7,"op":"release","targetId":"t1"}
    //        {"id":8,"op":"windowStyle","hwnd":1234}                 오버레이 창 속성 확인(비활성 창 여부)
    //        {"id":9,"op":"usage","salt":"무작위 값"}               Claude 앱에 보이는 /context 결과의 숫자와 상태(대화 글 없음)
    //          요청은 하나씩 처리하므로 usage 는 글 읽기·쓰기와 다른 프로세스에 보낸다(src/main/usageWatch.ts).
    // 응답:  {"id":..,"ok":true,...} 또는 {"id":..,"ok":false,"code":"...","message":"..."}
    internal static class Serve
    {
        private const int MaxLineChars = 1_000_000;
        private const int MaxTextCodePoints = 16000;
        private const int MaxTargets = 4;
        private const int MaxUndo = 4;

        private sealed class UndoEntry
        {
            public string UndoId = "";
            public string TargetId = "";
            public string Applied = "";   // 쓴 뒤 실제로 읽힌 글(되돌리기 직전 이 값이어야 한다)
            public string Original = "";  // 되돌릴 원문
            public bool Done;             // 되돌리기 성공 또는 더는 불가
        }

        private static readonly List<(string id, Target target)> Targets = new();
        private static readonly List<UndoEntry> Undos = new();
        private static int _nextTarget = 1, _nextUndo = 1;

        public static int Run()
        {
            var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };

            string? line;
            while ((line = input.ReadLine()) != null)
            {
                if (line.Length == 0) continue;
                string reply;
                try { reply = Handle(line); }
                catch (Exception ex) { reply = Fail(null, "INTERNAL", "도우미 내부 오류(" + ex.GetType().Name + ")"); }
                output.WriteLine(reply);
            }
            return 0; // stdin 이 닫히면(main 종료) 함께 끝난다. 메모리의 글도 함께 사라진다.
        }

        private static string Handle(string line)
        {
            if (line.Length > MaxLineChars) return Fail(null, "BAD_REQUEST", "요청이 너무 큽니다.");
            JsonDocument doc;
            try { doc = JsonDocument.Parse(line); }
            catch (JsonException) { return Fail(null, "BAD_REQUEST", "JSON 형식이 아닙니다."); }
            using (doc)
            {
                JsonElement root = doc.RootElement;
                if (root.ValueKind != JsonValueKind.Object) return Fail(null, "BAD_REQUEST", "객체가 아닙니다.");
                long? id = root.TryGetProperty("id", out JsonElement idEl) && idEl.ValueKind == JsonValueKind.Number && idEl.TryGetInt64(out long v) ? v : null;
                try
                {
                    switch (Str(root, "op"))
                    {
                        case "ping": return Ok(id, new() { ["version"] = "3" });
                        case "echo":
                        {
                            string? text = Str(root, "text");
                            if (text is null) return Fail(id, "BAD_REQUEST", "text 가 필요합니다.");
                            return Ok(id, new() { ["text"] = text, ["codePoints"] = Uia.CodePoints(text) });
                        }
                        case "capture": return Capture(id);
                        case "write": return Write(id, Str(root, "targetId"), Str(root, "expect"), Str(root, "to"));
                        case "undo": return UndoOp(id, Str(root, "undoId"));
                        case "original":
                        {
                            UndoEntry? u = FindUndo(Str(root, "undoId"));
                            return u is null ? Fail(id, "STALE", "해당 원문이 없습니다.") : Ok(id, new() { ["text"] = u.Original });
                        }
                        case "release":
                        {
                            string? tid = Str(root, "targetId");
                            Targets.RemoveAll(x => x.id == tid);
                            Undos.RemoveAll(x => x.TargetId == tid);
                            return Ok(id, new());
                        }
                        case "usage": return ReadUsage(id, Str(root, "salt"));
                        case "windowStyle": return WindowStyle(id, root);
                        default: return Fail(id, "BAD_REQUEST", "알 수 없는 op 입니다.");
                    }
                }
                catch (ElementNotAvailableException) { return Fail(id, "TARGET_CHANGED", "입력창 요소가 사라졌습니다(창·탭 종료 등)."); }
                catch (TargetException ex) { return Fail(id, "NOT_TARGET", ex.Message); }
            }
        }

        private static string Capture(long? id)
        {
            Target t = Uia.ResolveFocused();
            DraftRead d = Uia.ReadDraft(t.Element);
            if (!d.Ok) return Fail(id, "READ_FAILED", "입력창 내용을 읽을 수 없습니다(빈 글과 다름).");
            string targetId = FindOrAdd(t);
            bool canApply = FindTarget(targetId)!.MayShowApply(d.Empty) && Uia.CanWrite(t.Element, out _);
            AttachmentCount? files = FindTarget(targetId)!.Attachments();
            return Ok(id, new()
            {
                ["targetId"] = targetId,
                ["target"] = t.Allowed.Id,
                ["platform"] = t.Allowed.Platform,
                ["text"] = d.Text,
                ["empty"] = d.Empty,
                ["placeholder"] = d.PlaceholderSource != null,
                ["canApply"] = canApply,
                // 한글 조합 중인지 UI Automation 으로는 확실히 알 수 없다. null = 알 수 없음.
                ["composing"] = null,
                // 종류별 수만 보낸다. null = 모름. 파일 이름은 보내지 않는다.
                ["attachments"] = files is null ? null : new { image = files.Image, pdf = files.Pdf, other = files.Other },
            });
        }

        // 숫자와 정해 둔 상태만 보낸다. 판정 이유도 보내지 않는다.
        private static string ReadUsage(long? id, string? salt)
        {
            if (string.IsNullOrEmpty(salt)) return Fail(id, "BAD_REQUEST", "salt 가 필요합니다.");
            if (Usage.ReadApp(salt) is not { } r) return Fail(id, "NOT_TARGET", "Claude 앱에서만 읽습니다.");
            Usage.Found f = r.found;
            return Ok(id, new()
            {
                ["status"] = f.Status, ["age"] = f.Age, ["used"] = f.Used, ["max"] = f.Max, ["messages"] = f.Messages,
                ["conversation"] = r.conversation,
            });
        }

        private static string Write(long? id, string? targetId, string? expect, string? to)
        {
            if (targetId is null || expect is null || to is null) return Fail(id, "BAD_REQUEST", "targetId, expect, to 가 필요합니다.");
            if (Uia.CodePoints(to) > MaxTextCodePoints) return Fail(id, "BAD_REQUEST", "새 글이 너무 깁니다.");
            Target? t = FindTarget(targetId);
            if (t is null) return Fail(id, "TARGET_CHANGED", "원래 입력창 정보가 없습니다. 입력창을 다시 클릭하세요.");

            WriteOutcome w = Uia.GuardedWrite(t, expect, to);
            t.ForgetShown();
            if (w.Code != WriteCode.Ok) return Fail(id, CodeOf(w.Code), w.Message);

            var u = new UndoEntry
            {
                UndoId = "u" + (_nextUndo++).ToString(CultureInfo.InvariantCulture),
                TargetId = targetId,
                Applied = w.After ?? to,
                Original = expect,
            };
            Undos.Add(u);
            if (Undos.Count > MaxUndo) Undos.RemoveAt(0);
            return Ok(id, new() { ["matched"] = w.Matched, ["text"] = w.After, ["undoId"] = u.UndoId });
        }

        private static string UndoOp(long? id, string? undoId)
        {
            UndoEntry? u = FindUndo(undoId);
            if (u is null) return Fail(id, "STALE", "되돌릴 수 있는 적용이 없습니다.");
            if (u.Done) return Fail(id, "STALE", "이미 되돌렸거나 더는 되돌릴 수 없습니다.");
            Target? t = FindTarget(u.TargetId);
            if (t is null) { u.Done = true; return Fail(id, "TARGET_CHANGED", "원래 입력창 정보가 없습니다. 원문은 복사할 수 있습니다."); }

            WriteOutcome w = Uia.GuardedWrite(t, u.Applied, u.Original);
            t.ForgetShown();
            switch (w.Code)
            {
                case WriteCode.Ok:
                    u.Done = true;
                    return Ok(id, new() { ["matched"] = w.Matched, ["text"] = w.After });
                case WriteCode.TargetChanged:
                    // 아무것도 쓰지 않았다. 입력창을 다시 클릭하면 다시 시도할 수 있다.
                    return Fail(id, "TARGET_CHANGED", w.Message + " 원문은 복사할 수 있습니다.");
                default:
                    // 내용이 바뀌었거나 쓸 수 없다. 다시 시도하지 않는다. 원문은 메모리에 남긴다.
                    u.Done = true;
                    return Fail(id, CodeOf(w.Code), w.Message + " 원문은 복사할 수 있습니다.");
            }
        }

        // 같은 요소 + 같은 주소면 같은 targetId. 주소가 바뀌면(다른 대화) 새 대상이다.
        private static string FindOrAdd(Target t)
        {
            foreach ((string id, Target existing) in Targets)
            {
                bool same;
                try { same = Automation.Compare(existing.Element, t.Element) && Uia.Same(existing.Address, t.Address); }
                catch (ElementNotAvailableException) { same = false; }
                if (same) return id;
            }
            string nid = "t" + (_nextTarget++).ToString(CultureInfo.InvariantCulture);
            Targets.Add((nid, t));
            if (Targets.Count > MaxTargets)
            {
                string old = Targets[0].id;
                Targets.RemoveAt(0);
                Undos.RemoveAll(x => x.TargetId == old);
            }
            return nid;
        }

        private static Target? FindTarget(string targetId)
        {
            foreach ((string id, Target t) in Targets) if (id == targetId) return t;
            return null;
        }

        private static UndoEntry? FindUndo(string? undoId)
        {
            if (undoId is null) return null;
            foreach (UndoEntry u in Undos) if (u.UndoId == undoId) return u;
            return null;
        }

        private static string CodeOf(WriteCode c) => c switch
        {
            WriteCode.TargetChanged => "TARGET_CHANGED",
            WriteCode.Stale => "STALE",
            WriteCode.CopyOnly => "COPY_ONLY",
            WriteCode.ReadFailed => "READ_FAILED",
            WriteCode.WriteFailed => "WRITE_FAILED",
            _ => "INTERNAL",
        };

        // ---- 오버레이 창 속성 확인 (읽기만) --------------------------------
        private const int GWL_EXSTYLE = -20;
        private const long WS_EX_TOPMOST = 0x00000008, WS_EX_TRANSPARENT = 0x00000020, WS_EX_LAYERED = 0x00080000, WS_EX_NOACTIVATE = 0x08000000;

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
        private static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        private static string WindowStyle(long? id, JsonElement root)
        {
            if (!root.TryGetProperty("hwnd", out JsonElement h) || !h.TryGetInt64(out long raw) || raw <= 0)
                return Fail(id, "BAD_REQUEST", "hwnd 가 필요합니다.");
            var hwnd = new IntPtr(raw);
            if (!IsWindow(hwnd)) return Fail(id, "BAD_REQUEST", "창이 없습니다.");
            long ex = GetWindowLongPtr(hwnd, GWL_EXSTYLE).ToInt64();
            return Ok(id, new()
            {
                ["noActivate"] = (ex & WS_EX_NOACTIVATE) != 0,
                ["topmost"] = (ex & WS_EX_TOPMOST) != 0,
                ["layered"] = (ex & WS_EX_LAYERED) != 0,
                ["clickThrough"] = (ex & WS_EX_TRANSPARENT) != 0,
                ["foreground"] = GetForegroundWindow() == hwnd,
            });
        }

        private static string? Str(JsonElement root, string name) =>
            root.TryGetProperty(name, out JsonElement e) && e.ValueKind == JsonValueKind.String ? e.GetString() : null;

        private static string Ok(long? id, Dictionary<string, object?> fields)
        {
            var d = new Dictionary<string, object?> { ["id"] = id, ["ok"] = true };
            foreach (var kv in fields) d[kv.Key] = kv.Value;
            return JsonSerializer.Serialize(d); // 기본 인코더: 비ASCII 를 \uXXXX 로 내보낸다.
        }

        private static string Fail(long? id, string code, string message) =>
            JsonSerializer.Serialize(new Dictionary<string, object?> { ["id"] = id, ["ok"] = false, ["code"] = code, ["message"] = message });
    }
}

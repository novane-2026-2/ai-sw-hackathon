using System;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

namespace GhostUia
{
    // 시험 명령(Program)과 계속 켜두는 모드(Serve)가 함께 쓰는 안전 핵심.
    //
    //  - 대상: Chrome 프로세스 + 조상 Document 주소가 https://chatgpt.com + 페이지 문서 자체 아님
    //          + 암호란 아님 + 편집 요소. 주소를 못 읽으면 추측하지 않고 거부한다.
    //  - 쓰기: GuardedWrite 하나로만 한다. 순서는 ① 포커스 ② 주소 ③ 쓰기 패턴 확보 ④ 원문(마지막)
    //          ⑤ 곧바로 SetValue. 확인과 쓰기 사이 간격을 완전히 없앨 수는 없다(UIA 에 잠금이 없음).
    //  - 쓰기는 ValuePattern 만. 안 되면 COPY_ONLY. SendKeys·클립보드·Enter 같은 우회는 없다.
    //  - 쓴 뒤 읽은 값이 기대와 달라도 자동으로 되돌리지 않는다(사용자가 고친 글일 수 있다).
    //  - 오류 메시지에는 입력창 글이나 대화 주소 전체를 넣지 않는다.
    internal static class Uia
    {
        // ChatGPT 입력창이 비어 있으면 Chrome 이 안내 문구를 CSS 생성 내용으로 접근성 텍스트에 노출할 수 있다.
        // 읽은 글이 안내 문구 후보와 같으면 "비어 있음"으로 본다. (사용자가 정확히 같은 문장을 쳤어도 빈 글로 본다)
        internal static readonly string[] KnownPlaceholders =
        {
            "무엇이든 요청하세요", "무엇이든 물어보세요", "Ask anything", "Message ChatGPT",
        };

        internal static Target ResolveFocused()
        {
            AutomationElement? el;
            try { el = AutomationElement.FocusedElement; }
            catch (Exception ex) when (ex is COMException || ex is InvalidOperationException) { el = null; }
            if (el is null)
                throw new TargetException("포커스된 요소를 찾지 못했습니다. ChatGPT 입력창을 클릭했는지 확인하세요.");

            string proc = SafeProcessName(el);
            if (!proc.Equals("chrome", StringComparison.OrdinalIgnoreCase))
                throw new TargetException("대상이 Chrome이 아닙니다(프로세스: " + proc + "). 일반 브라우저/앱은 허용하지 않습니다.");

            (AutomationElement doc, string url)? web = FindWebDocument(el);
            if (web is null)
                throw new TargetException("웹 문서의 주소를 읽을 수 없습니다. 주소창·검색창·브라우저 UI는 허용하지 않습니다.");

            if (!IsChatGptUrl(web.Value.url))
                throw new TargetException("허용 주소가 아닙니다. https://chatgpt.com 에서만 동작합니다.", "읽은 주소의 호스트: " + HostOf(web.Value.url));

            if (Automation.Compare(el, web.Value.doc))
                throw new TargetException("페이지 전체 문서가 선택됐습니다. 페이지 본문이 아니라 입력창(편집 요소)을 클릭하세요.");

            if (el.Current.IsPassword)
                throw new TargetException("암호 입력란은 제외합니다.");

            bool editable = el.TryGetCurrentPattern(ValuePattern.Pattern, out _)
                            || el.TryGetCurrentPattern(TextPattern.Pattern, out _);
            if (!editable)
                throw new TargetException("편집 가능한 입력 요소가 아닙니다(유형: " + SafeControlType(el) + ").");

            return new Target(el, web.Value.doc, web.Value.url);
        }

        // 쓰기 전 확인과 쓰기를 한곳에서 한다. expected / to 는 "논리 글"(안내 문구는 빈 글)이다.
        internal static WriteOutcome GuardedWrite(Target t, string expected, string to)
        {
            // ① 같은 입력창에 아직 포커스가 있는가.
            AutomationElement? focused;
            try { focused = AutomationElement.FocusedElement; }
            catch (Exception ex) when (ex is COMException || ex is InvalidOperationException) { focused = null; }
            if (focused is null || !Automation.Compare(focused, t.Element))
                return WriteOutcome.Fail(WriteCode.TargetChanged, "포커스가 원래 입력창에 없습니다. 적용하지 않았습니다.");

            // ② 같은 주소인가. (주소 값은 메시지에 넣지 않는다)
            (AutomationElement doc, string url)? web = FindWebDocument(t.Element);
            if (web is null || !Same(web.Value.url, t.Address))
                return WriteOutcome.Fail(WriteCode.TargetChanged, "페이지 주소가 바뀌었거나 읽을 수 없습니다. 적용하지 않았습니다.");

            // ③ 쓰기 패턴을 원문 확인 전에 미리 확보해, ④와 ⑤ 사이에 다른 호출이 끼지 않게 한다.
            if (!t.Element.TryGetCurrentPattern(ValuePattern.Pattern, out object? raw) || raw is not ValuePattern vp)
                return WriteOutcome.Fail(WriteCode.CopyOnly, "이 입력창은 ValuePattern 을 지원하지 않습니다(복사만 가능).");
            if (vp.Current.IsReadOnly)
                return WriteOutcome.Fail(WriteCode.CopyOnly, "이 입력창은 읽기 전용입니다(복사만 가능).");

            // ④ 원문을 마지막에 확인한다.
            DraftRead cur = ReadDraft(t.Element);
            if (!cur.Ok)
                return WriteOutcome.Fail(WriteCode.ReadFailed, "현재 내용을 읽을 수 없습니다. 적용하지 않았습니다.");
            if (!Same(cur.Text, expected))
                return WriteOutcome.Fail(WriteCode.Stale, "입력창 내용이 바뀌었습니다. 적용하지 않았습니다.");

            // ⑤ 곧바로 쓴다.
            try { vp.SetValue(to); }
            catch (ElementNotAvailableException) { return WriteOutcome.Fail(WriteCode.TargetChanged, "입력창이 사라졌습니다."); }
            catch (Exception ex) when (ex is InvalidOperationException || ex is COMException)
            { return WriteOutcome.Fail(WriteCode.WriteFailed, "입력창이 쓰기를 거부했습니다."); }

            // 결과 확인. 달라도 자동으로 되돌리지 않는다.
            Thread.Sleep(150);
            DraftRead after = ReadDraft(t.Element);
            if (!after.Ok)
                return new WriteOutcome(WriteCode.Ok, "썼지만 결과를 읽지 못했습니다.", false, null);
            return new WriteOutcome(WriteCode.Ok, "", Same(after.Text, to), after.Text);
        }

        // 읽기 실패(Ok=false)와 빈 글(Ok=true, Empty=true)을 구분한다.
        internal static DraftRead ReadDraft(AutomationElement el)
        {
            (string? text, string how) = ReadRaw(el);
            if (text is null) return DraftRead.Failed(how);
            string norm = NormalizeForEmpty(text);
            if (norm.Length == 0) return new DraftRead(true, "", text, how, true, null);

            if (KnownPlaceholders.Any(p => NormalizeForEmpty(p) == norm))
                return new DraftRead(true, "", text, how, true, "알려진 안내 문구");
            string name = NormalizeForEmpty(SafeName(el));
            if (name.Length > 0 && name == norm)
                return new DraftRead(true, "", text, how, true, "요소 이름(Name)");
            string help = NormalizeForEmpty(SafeHelpText(el));
            if (help.Length > 0 && help == norm)
                return new DraftRead(true, "", text, how, true, "도움말 텍스트(HelpText)");
            return new DraftRead(true, text, text, how, false, null);
        }

        // null = 읽기 실패. "" = 정말 빈 글.
        private static (string? text, string how) ReadRaw(AutomationElement el)
        {
            try
            {
                if (el.TryGetCurrentPattern(TextPattern.Pattern, out object? tpObj) && tpObj is TextPattern tp)
                    return (tp.DocumentRange.GetText(-1), "TextPattern");
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out object? vpObj) && vpObj is ValuePattern vp)
                    return (vp.Current.Value, "ValuePattern");
                return (null, "none");
            }
            catch (ElementNotAvailableException) { throw; }
            catch (Exception ex) when (ex is InvalidOperationException || ex is COMException)
            {
                return (null, "error");
            }
        }

        internal static bool CanWrite(AutomationElement el, out string reason)
        {
            if (!el.TryGetCurrentPattern(ValuePattern.Pattern, out object? raw) || raw is not ValuePattern vp)
            {
                reason = "이 요소는 ValuePattern을 지원하지 않습니다.";
                return false;
            }
            if (vp.Current.IsReadOnly)
            {
                reason = "ValuePattern이 읽기 전용입니다.";
                return false;
            }
            reason = "";
            return true;
        }

        internal static string NormalizeForEmpty(string s)
        {
            var sb = new StringBuilder(s.Length);
            foreach (char c in s)
            {
                if (c == '\u200B' || c == '\uFEFF' || c == '\u2060') continue; // 폭 없는 문자
                sb.Append(c == '\u00A0' ? ' ' : c);
            }
            return sb.ToString().Trim();
        }

        internal static string DescribeEmpty(DraftRead d) =>
            !d.Ok ? "읽기 실패(빈 글과 다름)"
            : !d.Empty ? "내용 있음(사용자 글로 처리)"
            : d.PlaceholderSource is null ? "비어 있음"
            : "비어 있음 — 읽힌 글이 안내 문구와 같아 무시함(일치: " + d.PlaceholderSource + ")";

        // 포커스 요소에서 위로 올라가며, 주소(http/https)를 가진 Document(=웹 페이지)를 찾는다.
        internal static (AutomationElement doc, string url)? FindWebDocument(AutomationElement el)
        {
            TreeWalker walker = TreeWalker.ControlViewWalker;
            AutomationElement root = AutomationElement.RootElement;
            AutomationElement? cur = el;
            int guard = 0;
            while (cur != null && guard++ < 60)
            {
                try
                {
                    if (Automation.Compare(cur, root)) break;
                    if (cur.Current.ControlType.Id == ControlType.Document.Id
                        && cur.TryGetCurrentPattern(ValuePattern.Pattern, out object? vobj)
                        && vobj is ValuePattern vp)
                    {
                        string v = vp.Current.Value ?? "";
                        if (Uri.TryCreate(v, UriKind.Absolute, out Uri? u)
                            && (u.Scheme == Uri.UriSchemeHttp || u.Scheme == Uri.UriSchemeHttps))
                            return (cur, v);
                    }
                    cur = walker.GetParent(cur);
                }
                catch (ElementNotAvailableException) { return null; }
                catch (COMException) { return null; }
            }
            return null;
        }

        internal static bool IsChatGptUrl(string url) =>
            Uri.TryCreate(url, UriKind.Absolute, out Uri? u)
            && u.Scheme == Uri.UriSchemeHttps
            && u.Host.Equals("chatgpt.com", StringComparison.OrdinalIgnoreCase);

        // 대화 ID 가 들어 있는 경로는 버리고 호스트만 보여 준다.
        internal static string HostOf(string url) =>
            Uri.TryCreate(url, UriKind.Absolute, out Uri? u) ? u.Scheme + "://" + u.Host : "(알 수 없음)";

        internal static string SafeProcessName(AutomationElement el)
        {
            try
            {
                using Process p = Process.GetProcessById(el.Current.ProcessId);
                return p.ProcessName;
            }
            catch { return "(알 수 없음)"; }
        }

        internal static string SafeControlType(AutomationElement el)
        {
            try { return el.Current.ControlType.ProgrammaticName; }
            catch { return "(알 수 없음)"; }
        }

        internal static string SafeName(AutomationElement el)
        {
            try { return el.Current.Name ?? ""; }
            catch { return ""; }
        }

        internal static string SafeHelpText(AutomationElement el)
        {
            try { return el.Current.HelpText ?? ""; }
            catch { return ""; }
        }

        internal static string SafeAutomationId(AutomationElement el)
        {
            try { return el.Current.AutomationId ?? ""; }
            catch { return ""; }
        }

        internal static string SafeClassName(AutomationElement el)
        {
            try { return el.Current.ClassName ?? ""; }
            catch { return ""; }
        }

        // 유니코드 코드 포인트 기준 완전 일치.
        internal static bool Same(string a, string b) => string.Equals(a, b, StringComparison.Ordinal);

        internal static int CodePoints(string s) => s.EnumerateRunes().Count();
    }

    internal sealed class Target
    {
        public AutomationElement Element { get; }
        public AutomationElement Doc { get; }
        public string Address { get; }
        public Target(AutomationElement element, AutomationElement doc, string address)
        {
            Element = element;
            Doc = doc;
            Address = address;
        }
    }

    internal sealed class DraftRead
    {
        public bool Ok { get; }
        public string Text { get; }      // 논리 글. 안내 문구만 보이면 "".
        public string Raw { get; }       // 접근성에서 읽힌 그대로.
        public string How { get; }
        public bool Empty { get; }
        public string? PlaceholderSource { get; }
        public DraftRead(bool ok, string text, string raw, string how, bool empty, string? placeholderSource)
        {
            Ok = ok; Text = text; Raw = raw; How = how; Empty = empty; PlaceholderSource = placeholderSource;
        }
        public static DraftRead Failed(string how) => new DraftRead(false, "", "", how, false, null);
    }

    internal enum WriteCode { Ok, TargetChanged, Stale, CopyOnly, ReadFailed, WriteFailed }

    internal sealed class WriteOutcome
    {
        public WriteCode Code { get; }
        public string Message { get; }
        public bool Matched { get; }
        public string? After { get; }  // null = 쓴 뒤 읽기 실패
        public WriteOutcome(WriteCode code, string message, bool matched, string? after)
        {
            Code = code; Message = message; Matched = matched; After = after;
        }
        public static WriteOutcome Fail(WriteCode code, string message) => new WriteOutcome(code, message, false, null);
    }

    // Message 는 serve 모드에서 main 으로 넘어갈 수 있으므로 주소 전체·입력 내용을 넣지 않는다.
    internal sealed class TargetException : Exception
    {
        public string? Detail { get; }
        public TargetException(string message, string? detail = null) : base(message) { Detail = detail; }
    }

    internal sealed class UsageException : Exception
    {
        public UsageException(string message) : base(message) { }
    }
}

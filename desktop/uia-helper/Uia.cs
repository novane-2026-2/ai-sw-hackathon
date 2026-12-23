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
    //  - 대상: Targets.cs 의 목록에 있고 + 페이지 문서 자체 아님 + 암호란 아님 + 편집 요소.
    //          주소나 서명자를 확인하지 못하면 추측하지 않고 거부한다.
    //  - 쓰기: GuardedWrite 하나로만 한다. 순서는 ① 포커스 ② 앱·서명자·주소 ③ 쓰기 패턴 확보 ④ 원문(마지막)
    //          ⑤ 곧바로 SetValue. 확인과 쓰기 사이 간격을 완전히 없앨 수는 없다(UIA 에 잠금이 없음).
    //  - 쓰기는 ValuePattern 만. 안 되면 COPY_ONLY. SendKeys·클립보드·Enter 같은 우회는 없다.
    //  - 쓴 뒤 읽은 값이 기대와 달라도 자동으로 되돌리지 않는다(사용자가 고친 글일 수 있다).
    //  - 오류 메시지에는 입력창 글이나 대화 주소 전체를 넣지 않는다.
    internal static class Uia
    {
        // trialId: roundtrip·replace 에서 사용자가 --target 으로 직접 적은 대상. 그 대상일 때만 쓰기를 연다.
        internal static Target ResolveFocused(string? trialId = null)
        {
            AutomationElement? el;
            try { el = AutomationElement.FocusedElement; }
            catch (Exception ex) when (ex is COMException || ex is InvalidOperationException) { el = null; }
            if (el is null)
                throw new TargetException("포커스된 요소를 찾지 못했습니다. AI 입력창을 클릭했는지 확인하세요.");

            (AllowedTarget? allowed, string reason, (AutomationElement doc, string url)? web) = Identify(el);
            if (allowed is null)
                throw new TargetException(reason, web is null ? null : "읽은 주소의 호스트: " + HostOf(web.Value.url));
            if (trialId is not null && trialId != allowed.Id)
                throw new TargetException("--target 에 적은 대상과 다른 입력창입니다(실제: " + allowed.Id + ").");

            if (web is not null && Automation.Compare(el, web.Value.doc))
                throw new TargetException("페이지 전체 문서가 선택됐습니다. 페이지 본문이 아니라 입력창(편집 요소)을 클릭하세요.");

            if (el.Current.IsPassword)
                throw new TargetException("암호 입력란은 제외합니다.");

            bool editable = el.TryGetCurrentPattern(ValuePattern.Pattern, out _)
                            || el.TryGetCurrentPattern(TextPattern.Pattern, out _);
            if (!editable)
                throw new TargetException("편집 가능한 입력 요소가 아닙니다(유형: " + SafeControlType(el) + ").");

            return new Target(el, allowed, web?.url ?? "", trialId == allowed.Id);
        }

        // 지금 이 요소가 허용 목록(Targets.cs)의 어느 대상인지 본다. 확인할 수 없으면 null.
        private static (AllowedTarget? allowed, string reason, (AutomationElement doc, string url)? web) Identify(AutomationElement el)
        {
            string proc = SafeProcessName(el);
            (AutomationElement doc, string url)? web = FindWebDocument(el);
            Uri? u = web is null ? null : new Uri(web.Value.url);
            var o = new Observed(proc, u?.Scheme, u?.Host, SafeControlType(el), SafeAutomationId(el), SafeClassName(el), SafeName(el));
            AllowedTarget? t = Targets.Match(o, () => Signature.OfProcess(el.Current.ProcessId), out string reason);
            return (t, reason, web);
        }

        // 쓰기 전 확인과 쓰기를 한곳에서 한다. expected / to 는 "논리 글"(안내 문구는 빈 글)이다.
        internal static WriteOutcome GuardedWrite(Target t, string expected, string to)
        {
            // ⓪ 확인하지 않은 앱이거나 메시지 입력창인지 알 수 없으면 쓰지 않는다. 이름과 주변 구조는 지금 다시 읽는다.
            if (!t.MayWrite(out string denied))
                return WriteOutcome.Fail(WriteCode.CopyOnly, denied);

            // ① 같은 입력창에 아직 포커스가 있는가.
            AutomationElement? focused;
            try { focused = AutomationElement.FocusedElement; }
            catch (Exception ex) when (ex is COMException || ex is InvalidOperationException) { focused = null; }
            if (focused is null || !Automation.Compare(focused, t.Element))
                return WriteOutcome.Fail(WriteCode.TargetChanged, "포커스가 원래 입력창에 없습니다. 적용하지 않았습니다.");

            // ② 같은 앱·서명자·주소인가. (주소 값은 메시지에 넣지 않는다)
            (AllowedTarget? allowed, _, (AutomationElement doc, string url)? web) = Identify(t.Element);
            if (allowed is null || allowed.Id != t.Allowed.Id)
                return WriteOutcome.Fail(WriteCode.TargetChanged, "허용된 입력창인지 다시 확인하지 못했습니다. 적용하지 않았습니다.");
            if (!Same(web?.url ?? "", t.Address))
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
            return Judge(text, how, SafeName(el), SafeHelpText(el));
        }

        // 읽힌 글이 빈 글인지, 안내 문구인지, 사용자 글인지 가른다.
        // (사용자가 안내 문구와 정확히 같은 문장을 쳤어도 빈 글로 본다)
        internal static DraftRead Judge(string text, string how, string elementName, string helpText)
        {
            string norm = NormalizeForEmpty(text);
            if (norm.Length == 0) return new DraftRead(true, "", text, how, true, null);

            string bare = TrimEllipsis(norm);
            if (Targets.Placeholders.Any(p => p == bare))
                return new DraftRead(true, "", text, how, true, "알려진 안내 문구");
            string name = NormalizeForEmpty(elementName);
            if (name.Length > 0 && name == norm)
                return new DraftRead(true, "", text, how, true, "요소 이름(Name)");
            string help = NormalizeForEmpty(helpText);
            if (help.Length > 0 && help == norm)
                return new DraftRead(true, "", text, how, true, "도움말 텍스트(HelpText)");
            return new DraftRead(true, text, text, how, false, null);
        }

        private static string TrimEllipsis(string s) =>
            s.EndsWith("...", StringComparison.Ordinal) ? s.Substring(0, s.Length - 3).TrimEnd() : s.TrimEnd('…').TrimEnd();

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

        internal static bool CanWrite(Target t, out string reason)
        {
            return t.MayWrite(out reason) && CanWrite(t.Element, out reason);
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
        public AllowedTarget Allowed { get; }
        public string Address { get; }   // 주소를 알려 주지 않는 앱은 ""
        private readonly bool _trial;
        public Target(AutomationElement element, AllowedTarget allowed, string address, bool trial)
        {
            Element = element;
            Allowed = allowed;
            Address = address;
            _trial = trial;
        }
        // 화면 표시용(canApply). 구조 읽기는 수십 ms 걸릴 수 있어 250ms 마다 하지 않고 입력창이 바뀔 때만 다시 읽는다.
        // 쓰기 직전 확인(GuardedWrite)은 이 값을 쓰지 않고 항상 새로 읽는다.
        private (string name, bool empty, bool allowed, long at)? _shown;
        internal bool MayShowApply(bool empty)
        {
            string name = Uia.SafeName(Element);
            long now = Environment.TickCount64;
            if (_shown is { } c && CanReuse(c.name == name, c.empty == empty, c.allowed, now - c.at)) return c.allowed;
            bool allowed = MayWrite(out _);
            _shown = (name, empty, allowed, now);
            return allowed;
        }
        internal void ForgetShown() => _shown = null;

        // 글을 쓰기 시작하거나 지우면 전송 버튼이 바뀔 수 있어 다시 본다. 허용되지 않은 동안은 1초에 한 번까지만 다시 본다.
        internal static bool CanReuse(bool sameName, bool sameEmpty, bool allowed, long ageMs) => sameName && sameEmpty && (allowed || ageMs < 1000);

        // 지금 입력창 상자의 첨부 수. null = 모름. 첨부를 읽지 못해도 글 읽기와 쓰기에는 영향이 없다.
        private AttachmentWatch? _attachments;
        internal AttachmentCount? Attachments() => Allowed.ReadsAttachments ? (_attachments ??= new AttachmentWatch(Element)).Read() : null;

        internal bool MayWrite(out string reason) => Allowed.MayWrite(Uia.SafeName(Element), _trial, () => Composer.Judge(Composer.Read(Element)), out reason);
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

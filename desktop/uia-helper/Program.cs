using System;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Threading;
using System.Windows.Automation;

namespace GhostUia
{
    // GHOST 2번(desktop) 입력창 시험 도우미.
    // 목적: "크롬 ChatGPT 입력창을 UI Automation으로 안전하게 읽고, 직접 바꾸고, 되돌릴 수 있는가?"만 확인한다.
    //
    // 규격(§2) 준수 사항:
    //  - 현재 "포커스된" 편집 요소 하나만 다룬다. (선택한 입력 요소만 읽는다)
    //  - 대상은 Chrome 프로세스이고, 포커스 요소의 조상에 "주소를 가진 웹 문서"가 있으며
    //    그 주소가 https://chatgpt.com 일 때만. 주소창·검색창·브라우저 UI·페이지 전체 문서는 거부.
    //  - 쓰기 직전에 "같은 입력창에 아직 포커스가 있는지 + 주소가 그대로인지 + 원문이 그대로인지"를
    //    다시 확인하고, 하나라도 다르면 중단한다.
    //  - 쓰기는 ValuePattern(직접 쓰기)만 쓴다. 미지원이면 "복사만 가능"으로 보고하고 멈춘다.
    //    SendKeys, 클립보드 붙여넣기, 가짜 타이핑, Enter 전송 같은 우회는 하지 않는다.
    //  - 입력창 글은 이 시험 중 stdout 에만 표시한다. 어떤 파일/로그에도 저장하지 않는다.
    internal static class Program
    {
        // 바꾸기 시험 기본값: 한글 + 여러 줄바꿈 + 이모지/숫자/기호가 유지되는지 보려는 샘플.
        private const string SampleText =
            "줄바꿈 시험 1번째 줄입니다.\n" +
            "한글 조합 테스트: 안녕하세요 GHOST 👻\n" +
            "세 번째 줄 — 숫자 12345, 기호 !@#, 마지막 줄.";

        private const int DefaultDelaySeconds = 5;

        private static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            try
            {
                string cmd = args.Length > 0 ? args[0].ToLowerInvariant() : "help";
                int delay = GetDelay(args);
                switch (cmd)
                {
                    case "probe": return Probe(delay);
                    case "read": return Read(delay);
                    case "roundtrip": return Roundtrip(delay, GetOption(args, "--to") ?? SampleText);
                    case "replace": return Replace(delay, RequireOption(args, "--expect"), GetOption(args, "--to") ?? SampleText);
                    case "undo": return Undo(delay, RequireOption(args, "--expect"), RequireOption(args, "--to"));
                    default: return Help();
                }
            }
            catch (UsageException ex) { Console.Error.WriteLine("인자 오류: " + ex.Message); return 2; }
            catch (TargetException ex) { Console.Error.WriteLine("대상 오류: " + ex.Message); return 3; }
            catch (ElementNotAvailableException) { Console.Error.WriteLine("대상 오류: 대상 요소가 사라졌습니다(창/탭 종료 등). 중단합니다."); return 3; }
            catch (Exception ex) { Console.Error.WriteLine("예상치 못한 오류: " + ex.GetType().Name + ": " + ex.Message); return 1; }
        }

        // ---- 명령들 -------------------------------------------------------

        private static int Help()
        {
            Console.WriteLine("GHOST UIA 입력창 시험 도우미 (Windows 전용)");
            Console.WriteLine();
            Console.WriteLine("터미널에서 실행하면 포커스가 터미널에 있으므로, 각 명령은 기본 5초 기다린 뒤 대상을 잡는다.");
            Console.WriteLine("기다리는 동안 Chrome의 ChatGPT(https://chatgpt.com) 입력창을 클릭해 커서를 두세요.");
            Console.WriteLine();
            Console.WriteLine("  GhostUia probe     [--delay <초>]                 대상/유형/주소/쓰기 가능 여부만 점검(내용 출력 안 함)");
            Console.WriteLine("  GhostUia read      [--delay <초>]                 현재 입력창 내용을 읽어 화면에 표시");
            Console.WriteLine("  GhostUia roundtrip [--delay <초>] [--to <새글>]   읽기→바꾸기→되돌리기를 한 번에 안전 시험");
            Console.WriteLine("  GhostUia replace   [--delay <초>] --expect <원문> --to <새글>   원문이 그대로일 때만 바꾸기");
            Console.WriteLine("  GhostUia undo      [--delay <초>] --expect <현재글> --to <원문>  현재글이 그대로일 때만 되돌리기");
            Console.WriteLine();
            Console.WriteLine("--delay 기본값은 5초다. --delay 0 이면 기다리지 않고 바로 현재 포커스를 잡는다.");
            Console.WriteLine("직접 쓰기가 안 되면 우회하지 않고 '복사만 가능'으로 보고하고 멈춘다.");
            return 0;
        }

        private static int Probe(int delay)
        {
            Target t = ResolveTarget(delay);
            Console.WriteLine("대상 확인됨 (웹 페이지 안의 편집 요소):");
            Console.WriteLine("  프로세스        : " + SafeProcessName(t.Element));
            Console.WriteLine("  웹 문서 주소    : " + t.Address + "   (https://chatgpt.com 확인됨)");
            Console.WriteLine("  입력 요소 유형  : " + SafeControlType(t.Element));
            Console.WriteLine("  요소 이름(라벨) : " + QuoteName(SafeName(t.Element)));
            Console.WriteLine("  암호란 여부     : " + t.Element.Current.IsPassword);
            Console.WriteLine("  TextPattern     : " + t.Element.TryGetCurrentPattern(TextPattern.Pattern, out _));
            bool hasValue = t.Element.TryGetCurrentPattern(ValuePattern.Pattern, out object? vpObj);
            Console.WriteLine("  ValuePattern    : " + hasValue);
            if (hasValue && vpObj is ValuePattern vp)
                Console.WriteLine("  읽기 전용       : " + vp.Current.IsReadOnly);
            Console.WriteLine();
            Console.WriteLine(CanWrite(t.Element, out string reason)
                ? "판정: 직접 바꾸기 가능해 보입니다. (실제 반영은 roundtrip으로 확인하세요)"
                : "판정: 직접 바꾸기 불가 — " + reason + " (이 입력창은 복사만 대상)");
            return 0;
        }

        private static int Read(int delay)
        {
            Target t = ResolveTarget(delay);
            (string text, bool ok, string how) = ReadText(t.Element);
            if (!ok)
            {
                Console.Error.WriteLine("읽기 실패: TextPattern·ValuePattern 둘 다 없습니다.");
                return 3;
            }
            PrintText("현재 입력창 내용", text, how);
            return 0;
        }

        private static int Roundtrip(int delay, string newText)
        {
            Target t = ResolveTarget(delay);

            (string orig, bool ok, string how) = ReadText(t.Element);
            if (!ok) { Console.Error.WriteLine("읽기 실패: 텍스트/값 패턴 없음."); return 3; }
            Console.WriteLine("=== 1) 원문 읽기 ===");
            PrintText("원문", orig, how);

            // 손대기 전에 직접 쓰기 가능 여부부터 확인한다. 불가하면 아무것도 바꾸지 않고 멈춘다.
            if (!CanWrite(t.Element, out string reason))
            {
                Console.WriteLine();
                Console.WriteLine("=== 2) 바꾸기 불가 ===");
                Console.WriteLine("직접 바꾸기를 할 수 없습니다: " + reason);
                Console.WriteLine("규격에 따라 우회(가짜 타이핑/클립보드/Enter)는 하지 않습니다. 이 입력창은 '복사만' 대상입니다.");
                return 10; // COPY_ONLY
            }

            // 쓰기 직전 재확인: 같은 입력창에 포커스 + 주소 동일 + 원문 동일.
            if (!GuardBeforeWrite(t, orig, "쓰기")) return 11; // STALE/TARGET_CHANGED

            Console.WriteLine();
            Console.WriteLine("=== 2) 바꾸기 (포커스·주소·원문 일치 확인됨) ===");
            if (!TryWrite(t.Element, newText, out reason)) { Console.Error.WriteLine("쓰기 실패: " + reason); return 10; }
            Thread.Sleep(150);
            (string after, _, string how2) = ReadText(t.Element);
            bool match = Same(after, newText);
            Console.WriteLine("기대한 새 내용과 읽은 내용 일치(한글·줄바꿈 보존): " + (match ? "예" : "아니오"));
            Console.WriteLine("코드포인트 수(기대/실제): " + CodePoints(newText) + " / " + CodePoints(after));
            PrintText("바꾼 뒤 읽은 내용", after, how2);
            if (!match) ReportDiff(newText, after);

            Console.WriteLine();
            Console.WriteLine("=== 3) 되돌리기 ===");
            // 되돌리기 직전 재확인: 같은 입력창 포커스 + 주소 동일 + 현재 내용이 '우리가 쓴 값' 그대로.
            if (!GuardBeforeWrite(t, after, "되돌리기")) return 11;
            if (!TryWrite(t.Element, orig, out reason)) { Console.Error.WriteLine("복원 실패: " + reason); return 10; }
            Thread.Sleep(150);
            (string restored, _, _) = ReadText(t.Element);
            bool rmatch = Same(restored, orig);
            Console.WriteLine("원문 복원 성공: " + (rmatch ? "예" : "아니오"));
            if (!rmatch) ReportDiff(orig, restored);

            Console.WriteLine();
            Console.WriteLine(match && rmatch
                ? "결과: 읽기/바꾸기/되돌리기 모두 성공(코드 기준). 실제 화면도 함께 확인하세요."
                : "결과: 일부 불일치. 위 차이를 확인하세요.");
            return match && rmatch ? 0 : 12;
        }

        private static int Replace(int delay, string expect, string to)
        {
            Target t = ResolveTarget(delay);
            (string _, bool ok, string how) = ReadText(t.Element);
            if (!ok) { Console.Error.WriteLine("읽기 실패: 텍스트/값 패턴 없음."); return 3; }

            // 쓰기 직전 재확인: 포커스·주소·원문(expect) 동일.
            if (!GuardBeforeWrite(t, expect, "바꾸기")) return 11;

            if (!TryWrite(t.Element, to, out string reason))
            {
                Console.Error.WriteLine("직접 바꾸기 불가: " + reason + " (우회하지 않음, 복사만 가능)");
                return 10;
            }
            Thread.Sleep(150);
            (string after, _, _) = ReadText(t.Element);
            bool match = Same(after, to);
            Console.WriteLine("바꾸기 적용됨. 기대 내용과 일치(한글·줄바꿈 보존): " + (match ? "예" : "아니오"));
            PrintText("바꾼 뒤 읽은 내용", after, how);
            if (!match) ReportDiff(to, after);
            return match ? 0 : 12;
        }

        private static int Undo(int delay, string expect, string to)
        {
            Target t = ResolveTarget(delay);
            (string _, bool ok, string how) = ReadText(t.Element);
            if (!ok) { Console.Error.WriteLine("읽기 실패: 텍스트/값 패턴 없음."); return 3; }

            // 되돌리기 직전 재확인: 포커스·주소·현재글(expect) 동일.
            if (!GuardBeforeWrite(t, expect, "되돌리기")) return 11;

            if (!TryWrite(t.Element, to, out string reason))
            {
                Console.Error.WriteLine("직접 되돌리기 불가: " + reason + " (우회하지 않음)");
                return 10;
            }
            Thread.Sleep(150);
            (string after, _, _) = ReadText(t.Element);
            bool match = Same(after, to);
            Console.WriteLine("되돌리기 적용됨. 원문과 일치: " + (match ? "예" : "아니오"));
            PrintText("되돌린 뒤 읽은 내용", after, how);
            if (!match) ReportDiff(to, after);
            return match ? 0 : 12;
        }

        // ---- 대상 찾기 ----------------------------------------------------

        private static Target ResolveTarget(int delaySeconds)
        {
            if (delaySeconds > 0)
            {
                Console.WriteLine($"{delaySeconds}초 안에 Chrome의 ChatGPT(https://chatgpt.com) 입력창을 클릭해 커서를 두세요...");
                for (int s = delaySeconds; s > 0; s--)
                {
                    Console.WriteLine($"  대기 {s}초...");
                    Thread.Sleep(1000);
                }
            }

            AutomationElement? el = AutomationElement.FocusedElement;
            if (el is null)
                throw new TargetException("포커스된 요소를 찾지 못했습니다. ChatGPT 입력창을 클릭했는지 확인하세요.");

            string proc = SafeProcessName(el);
            if (proc.IndexOf("chrome", StringComparison.OrdinalIgnoreCase) < 0)
                throw new TargetException($"대상이 Chrome이 아닙니다(프로세스: {proc}). 일반 브라우저/앱은 허용하지 않습니다.");

            // 포커스 요소의 조상에서 "주소를 가진 웹 문서"를 찾는다.
            // 없으면 주소창·검색창·브라우저 UI이므로 거부한다(주소를 추측하지 않는다).
            (AutomationElement doc, string url)? web = FindWebDocument(el);
            if (web is null)
                throw new TargetException("웹 문서의 주소를 읽을 수 없습니다. 주소창·검색창·브라우저 UI는 허용하지 않습니다.");

            if (!IsChatGptUrl(web.Value.url))
                throw new TargetException($"허용 주소가 아닙니다(읽은 주소: {web.Value.url}). https://chatgpt.com 에서만 동작합니다.");

            if (Automation.Compare(el, web.Value.doc))
                throw new TargetException("페이지 전체 문서가 선택됐습니다. 페이지 본문이 아니라 입력창(편집 요소)을 클릭하세요.");

            if (el.Current.IsPassword)
                throw new TargetException("암호 입력란은 제외합니다.");

            bool editable = el.TryGetCurrentPattern(ValuePattern.Pattern, out _)
                            || el.TryGetCurrentPattern(TextPattern.Pattern, out _);
            if (!editable)
                throw new TargetException($"편집 가능한 입력 요소가 아닙니다(유형: {SafeControlType(el)}).");

            return new Target(el, web.Value.doc, web.Value.url);
        }

        // 쓰기 직전 재확인: 같은 입력창 포커스 + 주소 동일 + 현재 내용이 expected 그대로.
        private static bool GuardBeforeWrite(Target t, string expected, string action)
        {
            AutomationElement? focused;
            try { focused = AutomationElement.FocusedElement; }
            catch { focused = null; }
            if (focused is null || !Automation.Compare(focused, t.Element))
            {
                Console.Error.WriteLine($"중단({action}): 포커스가 다른 요소로 이동했습니다.");
                return false;
            }

            (AutomationElement doc, string url)? web = FindWebDocument(t.Element);
            if (web is null)
            {
                Console.Error.WriteLine($"중단({action}): 웹 문서 주소를 다시 읽을 수 없습니다.");
                return false;
            }
            if (!Same(web.Value.url, t.Address))
            {
                Console.Error.WriteLine($"중단({action}): 주소가 바뀌었습니다. (이전: {t.Address} → 현재: {web.Value.url})");
                return false;
            }

            (string cur, bool ok, _) = ReadText(t.Element);
            if (!ok)
            {
                Console.Error.WriteLine($"중단({action}): 현재 내용을 읽을 수 없습니다.");
                return false;
            }
            if (!Same(cur, expected))
            {
                Console.Error.WriteLine($"중단({action}): 현재 내용이 기대한 값과 다릅니다. 손대지 않습니다.");
                ReportDiff(expected, cur);
                return false;
            }
            return true;
        }

        // 포커스 요소에서 위로 올라가며, 주소(http/https)를 가진 Document(=웹 페이지)를 찾는다.
        private static (AutomationElement doc, string url)? FindWebDocument(AutomationElement el)
        {
            TreeWalker walker = TreeWalker.ControlViewWalker;
            AutomationElement root = AutomationElement.RootElement;
            AutomationElement? cur = el;
            int guard = 0;
            while (cur != null && guard++ < 60)
            {
                if (Automation.Compare(cur, root)) break;
                try
                {
                    if (cur.Current.ControlType.Id == ControlType.Document.Id
                        && cur.TryGetCurrentPattern(ValuePattern.Pattern, out object? vobj)
                        && vobj is ValuePattern vp)
                    {
                        string v = vp.Current.Value ?? "";
                        if (Uri.TryCreate(v, UriKind.Absolute, out Uri? u)
                            && (u.Scheme == Uri.UriSchemeHttp || u.Scheme == Uri.UriSchemeHttps))
                            return (cur, v);
                    }
                }
                catch (ElementNotAvailableException) { return null; }
                cur = walker.GetParent(cur);
            }
            return null;
        }

        private static bool IsChatGptUrl(string url) =>
            Uri.TryCreate(url, UriKind.Absolute, out Uri? u)
            && u.Scheme == Uri.UriSchemeHttps
            && u.Host.Equals("chatgpt.com", StringComparison.OrdinalIgnoreCase);

        private static string SafeProcessName(AutomationElement el)
        {
            try
            {
                using Process p = Process.GetProcessById(el.Current.ProcessId);
                return p.ProcessName;
            }
            catch { return "(알 수 없음)"; }
        }

        private static string SafeControlType(AutomationElement el)
        {
            try { return el.Current.ControlType.ProgrammaticName; }
            catch { return "(알 수 없음)"; }
        }

        private static string SafeName(AutomationElement el)
        {
            try { return el.Current.Name ?? ""; }
            catch { return ""; }
        }

        // ---- 읽기/쓰기 ----------------------------------------------------

        private static (string text, bool ok, string how) ReadText(AutomationElement el)
        {
            if (el.TryGetCurrentPattern(TextPattern.Pattern, out object? tpObj) && tpObj is TextPattern tp)
                return (tp.DocumentRange.GetText(-1), true, "TextPattern");
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out object? vpObj) && vpObj is ValuePattern vp)
                return (vp.Current.Value ?? "", true, "ValuePattern");
            return ("", false, "none");
        }

        private static bool CanWrite(AutomationElement el, out string reason)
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

        private static bool TryWrite(AutomationElement el, string value, out string reason)
        {
            if (!CanWrite(el, out reason)) return false;
            ((ValuePattern)el.GetCurrentPattern(ValuePattern.Pattern)).SetValue(value);
            return true;
        }

        // ---- 보조 ---------------------------------------------------------

        // 유니코드 코드 포인트 기준 완전 일치. (규격: 길이는 코드 포인트로 센다)
        private static bool Same(string a, string b) => string.Equals(a, b, StringComparison.Ordinal);

        private static int CodePoints(string s) => s.EnumerateRunes().Count();

        private static void PrintText(string label, string text, string how)
        {
            int lines = text.Replace("\r\n", "\n").Replace("\r", "\n").Split('\n').Length;
            Console.WriteLine($"[{label}] 읽기방식={how}, 코드포인트={CodePoints(text)}, 줄수={lines}");
            Console.WriteLine("----- 내용(줄바꿈은 ↵ 표시) -----");
            Console.WriteLine(WithMarkers(text));
            Console.WriteLine("--------------------------------");
        }

        // 줄바꿈 종류를 눈으로 확인할 수 있게 표시하되 실제 줄바꿈도 유지한다.
        // 한 번에 스캔해 CRLF/CR/LF가 중복 표시되지 않게 한다.
        private static string WithMarkers(string s)
        {
            var sb = new StringBuilder(s.Length + 16);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c == '\r')
                {
                    if (i + 1 < s.Length && s[i + 1] == '\n') { sb.Append("↵(CRLF)\n"); i++; }
                    else sb.Append("↵(CR)\n");
                }
                else if (c == '\n')
                {
                    sb.Append("↵(LF)\n");
                }
                else
                {
                    sb.Append(c);
                }
            }
            return sb.ToString();
        }

        private static void ReportDiff(string expected, string actual)
        {
            Rune[] e = expected.EnumerateRunes().ToArray();
            Rune[] a = actual.EnumerateRunes().ToArray();
            int n = Math.Min(e.Length, a.Length);
            int i = 0;
            while (i < n && e[i] == a[i]) i++;
            Console.WriteLine($"  차이: 코드포인트 {i}번째에서 처음 달라짐 (기대 길이 {e.Length}, 실제 길이 {a.Length}).");
            if (i < n)
                Console.WriteLine($"  기대 U+{e[i].Value:X4} vs 실제 U+{a[i].Value:X4}");
            else
                Console.WriteLine("  한쪽 끝부분이 추가/누락됨 (흔히 줄바꿈 처리 차이).");
        }

        private static string QuoteName(string s) => "\"" + s + "\"";

        // ---- 인자 파싱 ----------------------------------------------------

        private static int GetDelay(string[] args)
        {
            string? v = GetOption(args, "--delay");
            if (v is null) return DefaultDelaySeconds;
            if (!int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out int n) || n < 0)
                throw new UsageException("--delay 는 0 이상의 정수(초)여야 합니다.");
            return n;
        }

        private static string? GetOption(string[] args, string name)
        {
            for (int i = 1; i < args.Length - 1; i++)
                if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase))
                    return args[i + 1];
            return null;
        }

        private static string RequireOption(string[] args, string name) =>
            GetOption(args, name) ?? throw new UsageException($"{name} 값이 필요합니다.");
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

    internal sealed class UsageException : Exception
    {
        public UsageException(string message) : base(message) { }
    }

    internal sealed class TargetException : Exception
    {
        public TargetException(string message) : base(message) { }
    }
}

using System;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Threading;
using System.Windows.Automation;

namespace GhostUia
{
    // GHOST 2번(desktop) 입력창 도우미.
    //  - 시험 명령(probe/inspect/inspect-conversation/inspect-attachment/inspect-usage/read/roundtrip/replace/undo): 터미널에서 사람이 직접 실행해 확인하는 용도.
    //  - serve: Electron main 이 자식 프로세스로 띄워 표준 입출력 JSON 으로 쓰는 상시 모드(Serve.cs).
    // 안전 규칙은 Uia.cs 한곳에 있다.
    //
    // 주의: 시험 명령의 --expect/--to 로 넘긴 글은 명령줄에 들어가므로 PowerShell 기록 파일
    // (PSReadLine ConsoleHost_history.txt)과 프로세스 목록에 남는다. 실제 대화 글 대신 시험용 문장을 쓴다.
    // serve 모드는 글을 명령줄로 받지 않는다.
    internal static class Program
    {
        // 바꾸기 시험 기본값(roundtrip 전용): 한글 + 여러 줄바꿈 + 이모지/숫자/기호.
        private const string SampleText =
            "줄바꿈 시험 1번째 줄입니다.\n" +
            "한글 조합 테스트: 안녕하세요 GHOST 👻\n" +
            "세 번째 줄 — 숫자 12345, 기호 !@#, 마지막 줄.";

        private const int DefaultDelaySeconds = 5;

        // 종료 코드
        private const int ExitOk = 0, ExitError = 1, ExitUsage = 2, ExitTarget = 3,
            ExitCopyOnly = 10, ExitAborted = 11, ExitMismatch = 12, ExitWriteFailed = 13;

        private static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            try
            {
                string cmd = args.Length > 0 ? args[0].ToLowerInvariant() : "help";
                if (cmd == "serve") return Serve.Run();
                if (cmd == "classify") return Classify.Run();
                string? trial = GetOption(args, "--target");
                if (trial is not null && cmd != "roundtrip" && cmd != "replace") throw new UsageException("--target 은 roundtrip 과 replace 에서만 씁니다.");
                if (trial is not null && !Targets.TrialIds.Contains(trial)) throw new UsageException("--target 은 " + string.Join(", ", Targets.TrialIds) + " 중 하나여야 합니다.");
                int delay = GetDelay(args);
                switch (cmd)
                {
                    case "probe": return Probe(delay);
                    case "inspect": return InspectFocused(delay);
                    case "inspect-conversation": return InspectConversation(delay);
                    case "inspect-attachment": return InspectAttachment(delay);
                    case "inspect-usage": return InspectUsage(delay);
                    case "read": return Read(delay);
                    case "roundtrip": return Roundtrip(delay, trial, GetOption(args, "--to") ?? SampleText);
                    case "replace": return Replace(delay, trial, RequireOption(args, "--expect"), RequireOption(args, "--to"));
                    case "undo": return Undo(delay, RequireOption(args, "--expect"), RequireOption(args, "--to"));
                    default: return Help();
                }
            }
            catch (UsageException ex) { Console.Error.WriteLine("인자 오류: " + ex.Message); return ExitUsage; }
            catch (TargetException ex) { Console.Error.WriteLine("대상 오류: " + ex.Message + (ex.Detail is null ? "" : " (" + ex.Detail + ")")); return ExitTarget; }
            catch (ElementNotAvailableException) { Console.Error.WriteLine("대상 오류: 대상 요소가 사라졌습니다(창/탭 종료 등). 중단합니다."); return ExitTarget; }
            catch (Exception ex) { Console.Error.WriteLine("예상치 못한 오류: " + ex.GetType().Name); return ExitError; }
        }

        private static int Help()
        {
            Console.WriteLine("GHOST UIA 입력창 도우미 (Windows 전용)");
            Console.WriteLine();
            Console.WriteLine("터미널에서 실행하면 포커스가 터미널에 있으므로, 시험 명령은 기본 5초 기다린 뒤 대상을 잡는다.");
            Console.WriteLine("기다리는 동안 ChatGPT 나 Claude 입력창을 클릭해 커서를 두세요.");
            Console.WriteLine();
            Console.WriteLine("  GhostUia probe     [--delay <초>]                 대상/유형/AutomationId/쓰기 가능/빈 입력창 판정(내용 출력 안 함)");
            Console.WriteLine("  GhostUia inspect   [--delay <초>]                 다른 앱 조사: 앱·서명자·호스트·요소·읽기/쓰기 지원(확인만, 내용 출력 안 함)");
            Console.WriteLine("  GhostUia inspect-conversation [--delay <초>]      대화가 얼마나 읽히는지 조사: 글자 수·메시지 수·읽은 범위(확인만, 본문 출력 안 함)");
            Console.WriteLine("  GhostUia inspect-attachment [--delay <초>]        입력창에 붙은 파일이 읽히는지 조사: 개수·확장자·표시 종류(확인만, 파일 이름 출력 안 함)");
            Console.WriteLine("  GhostUia inspect-usage [--delay <초>]             직접 보낸 /context 결과의 토큰 사용량 읽기: 숫자만(확인만, 대화 글 출력 안 함)");
            Console.WriteLine("  GhostUia read      [--delay <초>]                 현재 입력창 내용을 읽어 화면에 표시");
            Console.WriteLine("  GhostUia roundtrip [--delay <초>] [--target <이름>] [--to <새글>]   읽기→바꾸기→되돌리기를 한 번에 안전 시험");
            Console.WriteLine("  GhostUia replace   [--delay <초>] [--target <이름>] --expect <원문> --to <새글>   원문이 그대로일 때만 바꾸기");
            Console.WriteLine("  GhostUia undo      [--delay <초>] --expect <현재글> --to <원문>  현재글이 그대로일 때만 되돌리기");
            Console.WriteLine("  GhostUia serve                                    상시 모드: 표준 입출력 JSON 한 줄씩 (Electron main 전용)");
            Console.WriteLine();
            Console.WriteLine("--target 을 적으면 그 대상이 아닐 때 거부합니다: " + string.Join(", ", Targets.TrialIds));
            Console.WriteLine("--expect/--to 글은 PowerShell 기록에 남습니다. 실제 대화 글 대신 시험용 문장을 쓰세요.");
            Console.WriteLine("직접 쓰기가 안 되면 우회하지 않고 '복사만 가능'으로 보고하고 멈춘다.");
            return ExitOk;
        }

        private static int Probe(int delay)
        {
            Target t = Resolve(delay);
            AutomationElement el = t.Element;
            Console.WriteLine("대상 확인됨: " + t.Allowed.Id + (t.Allowed.Verified ? "" : " (확인 전: 읽기와 복사만)"));
            Console.WriteLine("  프로세스        : " + Uia.SafeProcessName(el));
            Console.WriteLine("  웹 문서 주소    : " + (t.Address.Length == 0 ? "(읽히지 않음)" : Uia.HostOf(t.Address) + " (경로는 표시하지 않음)"));
            Console.WriteLine("  입력 요소 유형  : " + Uia.SafeControlType(el));
            Console.WriteLine("  요소 이름(Name) : " + Quote(Uia.SafeName(el)));
            Console.WriteLine("  AutomationId    : " + Quote(Uia.SafeAutomationId(el)));
            Console.WriteLine("  ClassName       : " + Quote(Uia.SafeClassName(el)));
            Console.WriteLine("  HelpText        : " + Quote(Uia.SafeHelpText(el)));
            Console.WriteLine("  암호란 여부     : " + el.Current.IsPassword);
            Console.WriteLine("  TextPattern     : " + el.TryGetCurrentPattern(TextPattern.Pattern, out _));
            bool hasValue = el.TryGetCurrentPattern(ValuePattern.Pattern, out object? vpObj);
            Console.WriteLine("  ValuePattern    : " + hasValue);
            if (hasValue && vpObj is ValuePattern vp)
                Console.WriteLine("  읽기 전용       : " + vp.Current.IsReadOnly);
            Console.WriteLine("  빈 입력창 판정  : " + Uia.DescribeEmpty(Uia.ReadDraft(el)));
            Console.WriteLine();
            Console.WriteLine(Uia.CanWrite(t, out string reason)
                ? "판정: 직접 바꾸기 가능 (canApply=true)"
                : "판정: 직접 바꾸기 불가 — " + reason + " (canApply=false, 복사만)");
            Console.WriteLine("참고: 메시지 입력창과 다른 편집 칸(메시지 수정 칸 등)을 가르는 기준은 아직 확정하지 않았습니다.");
            Console.WriteLine("      각 칸에서 probe 를 실행해 AutomationId/ClassName 이 어떻게 다른지 확인해 주세요.");
            return ExitOk;
        }

        // 조사 전용. 어떤 앱이든 볼 수 있지만 아무것도 바꾸지 않는다(Inspect.cs).
        private static int InspectFocused(int delay)
        {
            Wait(delay, "조사할 앱의 입력창을");
            return Inspect.Run() ? ExitOk : ExitTarget;
        }

        // 조사 전용. 허용한 대상의 대화만 한 번 읽고 수만 보여 준다(Conversation.cs).
        private static int InspectConversation(int delay)
        {
            Wait(delay, "대화를 연 ChatGPT 나 Claude 의 메시지 입력창을");
            return Conversation.Run() ? ExitOk : ExitTarget;
        }

        // 조사 전용. 허용한 대상의 첨부 표시만 세고 파일은 열지 않는다(Attachment.cs).
        private static int InspectAttachment(int delay)
        {
            Wait(delay, "파일을 붙인 ChatGPT 나 Claude 의 메시지 입력창을");
            return Attachment.Run() ? ExitOk : ExitTarget;
        }

        // 허용한 대상에서 사용자가 이미 보낸 /context 결과의 숫자만 읽는다(Usage.cs).
        private static int InspectUsage(int delay)
        {
            Wait(delay, "/context 를 보낸 대화의 메시지 입력창을");
            return Usage.Run() ? ExitOk : ExitTarget;
        }

        private static int Read(int delay)
        {
            Target t = Resolve(delay);
            DraftRead d = Uia.ReadDraft(t.Element);
            if (!d.Ok)
            {
                Console.Error.WriteLine("읽기 실패: 내용을 읽을 수 없습니다(빈 글과 다름).");
                return ExitTarget;
            }
            PrintText("현재 입력창 내용(논리 글)", d.Text, d.How);
            Console.WriteLine("빈 입력창 판정: " + Uia.DescribeEmpty(d));
            return ExitOk;
        }

        private static int Roundtrip(int delay, string? trial, string newText)
        {
            Target t = Resolve(delay, trial);
            DraftRead orig = Uia.ReadDraft(t.Element);
            if (!orig.Ok) { Console.Error.WriteLine("읽기 실패: 내용을 읽을 수 없습니다(빈 글과 다름)."); return ExitTarget; }
            Console.WriteLine("=== 1) 원문 읽기 ===");
            PrintText("원문", orig.Text, orig.How);
            Console.WriteLine("빈 입력창 판정: " + Uia.DescribeEmpty(orig));

            if (!Uia.CanWrite(t, out string reason))
            {
                Console.WriteLine();
                Console.WriteLine("=== 2) 바꾸기 불가 === " + reason);
                Console.WriteLine("우회(가짜 타이핑/클립보드/Enter)는 하지 않습니다. 이 입력창은 '복사만' 대상입니다.");
                return ExitCopyOnly;
            }

            Console.WriteLine();
            Console.WriteLine("=== 2) 바꾸기 ===");
            WriteOutcome w = Uia.GuardedWrite(t, orig.Text, newText);
            if (w.Code != WriteCode.Ok) return Report(w, "바꾸기");
            if (!w.Matched || w.After is null)
            {
                Console.WriteLine("바꾼 뒤 읽은 내용이 기대와 다릅니다. 사용자가 고친 글일 수 있어 자동으로 되돌리지 않습니다.");
                if (w.After is not null) ReportDiff(newText, w.After);
                PrintRecovery(orig.Text);
                return ExitMismatch;
            }
            Console.WriteLine("기대한 새 내용과 읽은 내용 일치(한글·줄바꿈 보존): 예, 코드포인트 " + Uia.CodePoints(w.After));

            Console.WriteLine();
            Console.WriteLine("=== 3) 되돌리기 ===");
            WriteOutcome u = Uia.GuardedWrite(t, newText, orig.Text);
            if (u.Code != WriteCode.Ok)
            {
                int code = Report(u, "되돌리기");
                PrintRecovery(orig.Text);
                return code;
            }
            if (!u.Matched)
            {
                Console.WriteLine("되돌린 뒤 내용이 원문과 다릅니다. 자동으로 다시 쓰지 않습니다.");
                PrintRecovery(orig.Text);
                return ExitMismatch;
            }
            Console.WriteLine("원문 복원 성공: 예");
            Console.WriteLine("결과: 읽기/바꾸기/되돌리기 모두 성공. 실제 화면도 함께 확인하세요.");
            return ExitOk;
        }

        private static int Replace(int delay, string? trial, string expect, string to)
        {
            Target t = Resolve(delay, trial);
            WriteOutcome w = Uia.GuardedWrite(t, expect, to);
            if (w.Code != WriteCode.Ok) return Report(w, "바꾸기");
            if (!w.Matched)
            {
                Console.WriteLine("바꾸기는 실행됐지만 읽은 내용이 기대와 다릅니다. 자동으로 되돌리지 않습니다.");
                if (w.After is not null) ReportDiff(to, w.After);
                return ExitMismatch;
            }
            Console.WriteLine("바꾸기 적용됨. 기대 내용과 일치(한글·줄바꿈 보존): 예");
            return ExitOk;
        }

        private static int Undo(int delay, string expect, string to)
        {
            Target t = Resolve(delay);
            WriteOutcome w = Uia.GuardedWrite(t, expect, to);
            if (w.Code != WriteCode.Ok) return Report(w, "되돌리기");
            if (!w.Matched)
            {
                Console.WriteLine("되돌리기는 실행됐지만 읽은 내용이 원문과 다릅니다. 자동으로 다시 쓰지 않습니다.");
                if (w.After is not null) ReportDiff(to, w.After);
                return ExitMismatch;
            }
            Console.WriteLine("되돌리기 적용됨. 원문과 일치: 예");
            return ExitOk;
        }

        // ---- 보조 ---------------------------------------------------------

        private static Target Resolve(int delaySeconds, string? trial = null)
        {
            Wait(delaySeconds, trial is null ? "ChatGPT 나 Claude 입력창을" : trial + " 입력창을");
            return Uia.ResolveFocused(trial);
        }

        private static void Wait(int delaySeconds, string what)
        {
            if (delaySeconds <= 0) return;
            Console.WriteLine($"{delaySeconds}초 안에 {what} 클릭해 커서를 두세요...");
            for (int s = delaySeconds; s > 0; s--)
            {
                Console.WriteLine($"  대기 {s}초...");
                Thread.Sleep(1000);
            }
        }

        private static int Report(WriteOutcome w, string action)
        {
            Console.Error.WriteLine($"중단({action}): {w.Message}");
            return w.Code switch
            {
                WriteCode.CopyOnly => ExitCopyOnly,
                WriteCode.WriteFailed => ExitWriteFailed,
                WriteCode.ReadFailed => ExitTarget,
                _ => ExitAborted,
            };
        }

        // 되돌리지 못했을 때 사용자가 직접 복구할 수 있게 원문을 화면에만 보여 준다(파일에 쓰지 않음).
        private static void PrintRecovery(string original)
        {
            Console.WriteLine("원문(직접 복구용, 화면에만 표시):");
            PrintText("원문", original, "memory");
        }

        private static void PrintText(string label, string text, string how)
        {
            int lines = text.Replace("\r\n", "\n").Replace("\r", "\n").Split('\n').Length;
            Console.WriteLine($"[{label}] 읽기방식={how}, 코드포인트={Uia.CodePoints(text)}, 줄수={lines}");
            Console.WriteLine("----- 내용(줄바꿈은 ↵ 표시) -----");
            Console.WriteLine(WithMarkers(text));
            Console.WriteLine("--------------------------------");
        }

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
                else if (c == '\n') sb.Append("↵(LF)\n");
                else sb.Append(c);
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
            if (i < n) Console.WriteLine($"  기대 U+{e[i].Value:X4} vs 실제 U+{a[i].Value:X4}");
            else Console.WriteLine("  한쪽 끝부분이 추가/누락됨 (흔히 줄바꿈 처리 차이).");
        }

        private static string Quote(string s) => "\"" + s + "\"";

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
            for (int i = 1; i < args.Length; i++)
            {
                if (!string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase)) continue;
                if (i + 1 >= args.Length) throw new UsageException($"{name} 뒤에 값이 필요합니다.");
                return args[i + 1];
            }
            return null;
        }

        private static string RequireOption(string[] args, string name) =>
            GetOption(args, name) ?? throw new UsageException($"{name} 값이 필요합니다.");
    }
}

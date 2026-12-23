using System;
using System.Collections.Generic;
using System.Linq;

namespace GhostUia
{
    // GHOST 가 읽거나 쓸 수 있는 입력창 목록. 대상을 늘리거나 줄일 때 이 파일만 고친다.
    //
    //  - 브라우저는 주소(https + 호스트)로, 앱은 프로세스 이름 + 유효한 서명자로 확인한다.
    //  - 값이 하나라도 다르거나 확인할 수 없으면 거부한다.
    //  - WriteNames 가 있으면 요소 이름(Name)이 그 안내 문구와 같거나, 구조로 대화 아래의 입력창이 확실할 때만 쓴다(Composer.cs).
    //    수정 칸 표시가 보이면 이름이 같아도 쓰지 않는다. 확인하지 못하면 읽기와 복사만 된다.
    //  - Verified=false 는 읽기와 복사만 된다(canApply=false). 사용자가 실제 앱에서 확인한 뒤에만 true 로 바꾼다.
    internal sealed record AllowedTarget(string Id, string Platform, string Process)
    {
        public string? Host { get; init; }          // 있으면 https 와 이 호스트여야 한다
        public string? HostIfRead { get; init; }    // 주소를 알려 주지 않는 앱. 읽혔다면 이 호스트여야 한다
        public string? Signer { get; init; }        // 실행 파일의 유효한 서명자
        public string? ControlType { get; init; }
        public string? AutomationId { get; init; }
        public string? ClassToken { get; init; }
        public string[]? WriteNames { get; init; }
        public bool Verified { get; init; }
        public bool ReadsAttachments { get; init; } // 첨부 상자의 구조를 확인한 대상만 첨부를 본다. 다른 곳이 같은 이름을 쓴다고 보지 않는다(AttachmentWatch.cs)

        // trial: 사용자가 --target 으로 이 대상을 직접 적었다. 이름 조건은 이때도 지킨다.
        // composer: 입력창 주변 구조를 지금 읽어 판정한다. WriteNames 가 있는 대상에서만 부른다.
        internal bool MayWrite(string elementName, bool trial, Func<(Composer.Verdict verdict, string reason)> composer, out string reason)
        {
            reason = "";
            if (!Verified && !trial) { reason = "아직 직접 적용을 확인하지 않은 앱입니다(복사만 가능)."; return false; }
            if (WriteNames is null) return true;
            (Composer.Verdict verdict, string why) = composer();
            if (verdict == Composer.Verdict.Yes) return true;
            if (verdict == Composer.Verdict.Unknown && WriteNames.Contains(Uia.NormalizeForEmpty(elementName))) return true;
            reason = "메시지 입력창인지 확인할 수 없습니다(복사만 가능): " + why + ".";
            return false;
        }
    }

    internal sealed record Observed(string Process, string? Scheme, string? Host, string ControlType, string AutomationId, string ClassName, string Name);

    internal static class Targets
    {
        private const string Edit = "ControlType.Edit", ProseMirror = "ProseMirror";

        internal static readonly AllowedTarget[] All =
        {
            new("chatgpt-web", "chatgpt", "chrome") { Host = "chatgpt.com", Verified = true },
            new("claude-web", "claude", "chrome") { Host = "claude.ai", ControlType = Edit, AutomationId = "box", ClassToken = ProseMirror, Verified = true },
            new("claude-app", "claude", "claude") { Host = "claude.ai", Signer = "Anthropic, PBC", ControlType = Edit, AutomationId = "box", ClassToken = ProseMirror, Verified = true },
            // 메시지 입력창과 수정 칸을 가르는 AutomationId 가 없어 이름(새 채팅)이나 구조(대화 중)로 구분한다.
            new("chatgpt-app", "chatgpt", "ChatGPT")
            {
                HostIfRead = "chatgpt.com", Signer = "OpenAI OpCo, LLC", ControlType = Edit, ClassToken = ProseMirror,
                WriteNames = new[] { "무엇이든 요청하세요" }, Verified = true, ReadsAttachments = true,
            },
        };

        // roundtrip·replace 의 --target 으로 고를 수 있는 이름. 적으면 그 대상이 아닐 때 거부한다.
        internal static IEnumerable<string> TrialIds => All.Where(t => t.Id != "chatgpt-web").Select(t => t.Id);

        // 빈 입력창에서 접근성 텍스트로 읽힐 수 있는 안내 문구. src/main/session.ts 의 목록과 같아야 한다(테스트로 확인).
        // 끝의 말줄임표는 빼고 적는다. Claude 문구는 후보이며 실제 화면에서 확인해야 한다.
        internal static readonly string[] Placeholders =
        {
            "무엇이든 요청하세요", "무엇이든 물어보세요", "Ask anything", "Message ChatGPT", "ChatGPT에게 메시지 보내기",
            "How can I help you today?", "오늘 어떤 도움을 드릴까요?", "Reply to Claude", "Claude에게 답장하기", "Write a message", "메시지를 입력하세요",
        };

        // 서명 확인은 느리므로 프로세스 이름이 맞을 때만 부른다.
        internal static AllowedTarget? Match(Observed o, Func<SignerInfo> signer, out string reason)
        {
            reason = "허용된 앱이 아닙니다(프로세스: " + o.Process + ").";
            foreach (AllowedTarget t in All)
            {
                if (!Same(t.Process, o.Process)) continue;
                string? why = Reject(t, o, signer);
                if (why is null) { reason = ""; return t; }
                // 호스트까지 맞은 대상의 이유가 있으면 그것을 남긴다.
                if (t.Host is null || Same(t.Host, o.Host) || !reason.StartsWith("입력창", StringComparison.Ordinal)) reason = why;
            }
            return null;
        }

        private static string? Reject(AllowedTarget t, Observed o, Func<SignerInfo> signer)
        {
            if (t.Host is not null)
            {
                if (o.Host is null) return "웹 문서의 주소를 읽을 수 없습니다. 주소창·검색창·브라우저 UI는 허용하지 않습니다.";
                if (o.Scheme != "https" || !Same(o.Host, t.Host)) return "허용 주소가 아닙니다.";
            }
            if (t.HostIfRead is not null && o.Host is not null && (o.Scheme != "https" || !Same(o.Host, t.HostIfRead)))
                return "허용 주소가 아닙니다.";
            if (t.Signer is not null)
            {
                SignerInfo s = signer();
                if (!s.Valid) return "실행 파일의 서명을 확인할 수 없습니다. 이름만 같은 프로그램일 수 있어 거부합니다.";
                if (!string.Equals(s.Name, t.Signer, StringComparison.Ordinal)) return "실행 파일의 서명자가 다릅니다. 이름만 같은 프로그램일 수 있어 거부합니다.";
            }
            if ((t.ControlType is not null && t.ControlType != o.ControlType)
                || (t.AutomationId is not null && t.AutomationId != o.AutomationId)
                || (t.ClassToken is not null && !o.ClassName.Split(' ').Contains(t.ClassToken)))
                return "입력창이 확인된 메시지 입력창과 다릅니다. 메시지 입력창을 클릭하세요.";
            return null;
        }

        private static bool Same(string a, string? b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    }
}

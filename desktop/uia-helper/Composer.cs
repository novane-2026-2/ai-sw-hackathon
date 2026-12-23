using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows.Automation;

namespace GhostUia
{
    // ChatGPT 앱에서 "대화 아래의 메시지 입력창"이 확실한지 구조로 판정한다(읽기 전용).
    //
    //  - 조건을 모두 읽어서 확인했을 때만 Yes. 하나라도 없거나 못 읽으면 Unknown(복사만).
    //  - 취소·저장 버튼이나 조상의 user-message-edit 가 보이면 Edit(수정 칸으로 보고 항상 거부).
    //  - 클래스 뒤의 무작위 글자는 비교하지 않는다. has-[.user-message-edit] 같은 조건식은 실제 클래스가 아니므로 보지 않는다.
    //  - 보낸 메시지 수정 칸의 실제 구조는 확인하지 못했다. 그래서 수정 칸을 찾아 막는 것이 아니라 아래 입력창만 연다.
    internal static class Composer
    {
        internal enum Verdict { Yes, Unknown, Edit }

        // Path: 입력창 자신부터 문서 바로 아래까지. Complete=false 면 문서까지 다 읽지 못했다.
        // Box: ComposerLayoutBody 상자 안의 버튼 이름. Around: 수정 칸 표시를 찾는 더 넓은 범위의 버튼 이름.
        internal sealed record Structure(IReadOnlyList<(string Class, string Id)> Path, bool Complete, IReadOnlyList<string> Box, IReadOnlyList<string> Around);

        private const int MaxPath = 80, NearBody = 8, NearEdit = 3;
        private const string Body = "ComposerLayoutBody", Footer = "footer-", Transcript = "transcriptContent", EditMark = "user-message-edit";

        internal static (Verdict verdict, string reason) Judge(Structure? s)
        {
            if (s is null) return (Verdict.Unknown, "입력창 주변 구조를 읽지 못함");
            if (s.Path.Any(p => Classes(p.Class).Any(c => c.Contains(EditMark, StringComparison.Ordinal)))) return (Verdict.Edit, "보낸 메시지 수정 영역 안에 있음");
            foreach (string name in s.Box.Concat(s.Around))
                if (InputClues.Meaning(name) is "취소" or "저장") return (Verdict.Edit, "취소나 저장 버튼이 있음");
            if (!s.Complete) return (Verdict.Unknown, "문서까지 구조를 다 읽지 못함");
            int body = Find(s.Path, Body);
            if (body < 1 || body > NearBody) return (Verdict.Unknown, "입력창 상자(" + Body + ")를 찾지 못함");
            if (Find(s.Path, Footer) < body) return (Verdict.Unknown, "아래 영역(" + Footer + ") 안에 있지 않음");
            if (s.Path.Any(p => p.Id.Contains(Transcript, StringComparison.OrdinalIgnoreCase) || Classes(p.Class).Any(c => c.Contains(Transcript, StringComparison.OrdinalIgnoreCase))))
                return (Verdict.Unknown, "대화 내용 영역 안에 있음");
            if (!s.Box.Any(b => InputClues.Meaning(b) == "파일 추가")) return (Verdict.Unknown, "같은 상자에 파일 추가 버튼이 없음");
            // 빈 칸이거나 답변 생성 중이면 전송 버튼이 음성·중지로 바뀔 수 있다. 그때는 복사만 된다.
            if (!s.Box.Any(b => InputClues.Meaning(b) == "전송")) return (Verdict.Unknown, "같은 상자에 전송 버튼이 없음(빈 칸이거나 답변 생성 중일 수 있음)");
            return (Verdict.Yes, "");
        }

        // 부르는 때마다 새로 읽는다. 읽다가 실패하면 null(= 확인 못 함).
        internal static Structure? Read(AutomationElement input)
        {
            try
            {
                var request = new CacheRequest { TreeFilter = Automation.RawViewCondition };
                request.Add(AutomationElement.ControlTypeProperty);
                request.Add(AutomationElement.ClassNameProperty);
                request.Add(AutomationElement.AutomationIdProperty);

                var path = new List<(string Class, string Id)>();
                var elements = new List<AutomationElement>();
                bool complete = false;
                AutomationElement? cur = input.GetUpdatedCache(request);
                while (cur is not null && path.Count < MaxPath)
                {
                    if (path.Count > 0 && cur.Cached.ControlType.Id == ControlType.Document.Id) { complete = true; break; }
                    path.Add((cur.Cached.ClassName ?? "", cur.Cached.AutomationId ?? ""));
                    elements.Add(cur);
                    cur = TreeWalker.RawViewWalker.GetParent(cur, request);
                }

                int body = Find(path, Body), footer = Find(path, Footer);
                IReadOnlyList<string> box = body > 0 ? Buttons(elements[body]) : Array.Empty<string>();
                // 넓은 범위는 아래 영역까지만. 그 영역이 없으면 가까운 부모 몇 개만 본다(사이드바 버튼을 피한다).
                int around = footer > 0 ? footer : body > 0 ? body : Math.Min(NearEdit, elements.Count - 1);
                return new Structure(path, complete, box, around == body || around < 1 ? box : Buttons(elements[around]));
            }
            catch (Exception ex) when (ex is ElementNotAvailableException || ex is COMException || ex is InvalidOperationException || ex is TimeoutException)
            { return null; }
        }

        private static List<string> Buttons(AutomationElement from)
        {
            var request = new CacheRequest { TreeFilter = Automation.RawViewCondition, AutomationElementMode = AutomationElementMode.None };
            request.Add(AutomationElement.NameProperty);
            var names = new List<string>();
            using (request.Activate())
                foreach (AutomationElement b in from.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)))
                    names.Add(b.Cached.Name ?? "");
            return names;
        }

        private static int Find(IReadOnlyList<(string Class, string Id)> path, string prefix)
        {
            for (int i = 1; i < path.Count; i++)
                if (Classes(path[i].Class).Any(c => c.StartsWith(prefix, StringComparison.Ordinal))) return i;
            return -1;
        }

        // 요소에 실제로 붙은 클래스만. "has-[...]"·"hover:..." 같은 조건식은 뺀다.
        private static IEnumerable<string> Classes(string all) =>
            all.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Where(c => c.IndexOfAny(new[] { '[', ':' }) < 0);
    }
}

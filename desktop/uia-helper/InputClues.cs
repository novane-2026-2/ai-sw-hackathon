using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Windows.Automation;

namespace GhostUia
{
    // inspect 의 추가 정보: 새 메시지 입력창과 보낸 메시지 수정 칸을 가를 단서(읽기 전용).
    //
    //  - 부모·형제의 종류, AutomationId, ClassName 과 주변 버튼의 뜻(전송·저장·취소 등)만 보여 준다.
    //  - 이름(Name)은 입력창과 버튼만 읽는다. 알려진 문구와 비교만 하고 밖으로 내보내지 않는다.
    //  - 조사 결과일 뿐이다. 쓰기 허용은 Targets.cs 와 Composer.cs 가 정한다. 버튼 뜻(Meaning)은 Composer.cs 도 쓴다.
    internal static class InputClues
    {
        private const int MaxLevels = 14, MaxSiblings = 6, MaxButtons = 60;

        internal sealed record Item(string Type, string Kind, string Id, string Class, string Name);
        // Buttons: 이 부모까지 올라왔을 때 새로 보이는 버튼
        internal sealed record Level(Item Parent, IReadOnlyList<Item> Before, IReadOnlyList<Item> After, IReadOnlyList<Item> Buttons);
        // Edits·Index: 같은 문서의 ProseMirror 편집 칸 수와 이 입력창의 순서(0부터). 이 입력창을 못 찾았으면 -1 이고 수도 믿지 않는다
        internal sealed record Surroundings(string Name, int Edits, int Index, IReadOnlyList<Level> Levels);

        // 문구는 후보이며 실제 화면에서 확인해야 한다. 앞에 있는 것이 먼저다.
        private static readonly (string meaning, Regex words)[] Meanings =
        {
            ("취소", Words(@"^(cancel|discard)\b|^취소")),
            ("저장", Words(@"^(save|update)\b|^저장|^업데이트")),
            ("중지", Words(@"^stop\b|중지")),
            ("음성", Words(@"\b(voice|dictate|dictation)\b|음성|받아쓰기")),
            ("파일 추가", Words(@"^(add|attach|upload)\b.*\b(file|photo)s?\b|파일.*(추가|첨부|업로드)|첨부")),
            ("전송", Words(@"^(send|submit)\b|보내기|전송|제출")),
        };
        private static Regex Words(string pattern) => new(pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        // 첨부 파일 버튼에는 파일 이름이 들어 있어("보내기.pdf 제거") 뜻으로 읽지 않는다.
        private static readonly Regex FileButton = Words(@"\.[a-z0-9]{1,5}\b|\b(remove|delete)\b|제거|삭제");

        internal static string? Meaning(string buttonName)
        {
            if (FileButton.IsMatch(buttonName)) return null;
            foreach ((string meaning, Regex words) in Meanings)
                if (words.IsMatch(buttonName.Trim())) return meaning;
            return null;
        }

        internal static Surroundings Read(AutomationElement input)
        {
            int[] self = input.GetRuntimeId();
            var levels = new List<Level>();
            var seen = new HashSet<string>();
            AutomationElement root = AutomationElement.RootElement, child = input;
            AutomationElement? document = null;
            for (int i = 0; i < MaxLevels; i++)
            {
                AutomationElement? parent = TreeWalker.RawViewWalker.GetParent(child);
                if (parent is null || Automation.Compare(parent, root)) break;
                bool isDocument = parent.Current.ControlType.Id == ControlType.Document.Id;

                var before = new List<Item>();
                var after = new List<Item>();
                int[] path = child.GetRuntimeId();
                bool passed = false;
                foreach (AutomationElement s in Find(parent, TreeScope.Children, Condition.TrueCondition, names: false))
                {
                    if (Id(s).SequenceEqual(path)) passed = true;
                    else (passed ? after : before).Add(ToItem(s, false));
                }

                // 문서 전체에는 지난 대화 목록 같은 버튼이 있으므로 문서 앞에서 멈춘다.
                var buttons = new List<Item>();
                if (!isDocument)
                    foreach (AutomationElement b in Find(parent, TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), names: true))
                        if (seen.Add(string.Join(".", Id(b)))) buttons.Add(ToItem(b, true));

                levels.Add(new Level(new Item(TypeOf(parent.Current.ControlType), parent.Current.LocalizedControlType ?? "", Uia.SafeAutomationId(parent), Uia.SafeClassName(parent), ""), before, after, buttons));
                if (isDocument) { document = parent; break; }
                child = parent;
            }

            // 표시는 MaxLevels 까지만 하지만 문서는 더 위에 있을 수 있다.
            for (int i = 0; i < 80 && document is null; i++)
            {
                AutomationElement? up = TreeWalker.RawViewWalker.GetParent(child);
                if (up is null || Automation.Compare(up, root)) break;
                if (up.Current.ControlType.Id == ControlType.Document.Id) document = up;
                child = up;
            }

            int edits = 0, index = -1;
            if (document is not null)
                foreach (AutomationElement e in Find(document, TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit), names: false))
                {
                    if (!(e.Cached.ClassName ?? "").Split(' ').Contains("ProseMirror")) continue;
                    if (Id(e).SequenceEqual(self)) index = edits;
                    edits++;
                }
            return new Surroundings(Uia.SafeName(input), edits, index, levels);
        }

        // names=false 면 이름을 아예 받아 오지 않는다(형제에는 대화 글이 있을 수 있다).
        private static List<AutomationElement> Find(AutomationElement from, TreeScope scope, Condition condition, bool names)
        {
            var request = new CacheRequest { TreeFilter = Automation.RawViewCondition, AutomationElementMode = AutomationElementMode.None };
            request.Add(AutomationElement.ControlTypeProperty);
            request.Add(AutomationElement.LocalizedControlTypeProperty);
            request.Add(AutomationElement.AutomationIdProperty);
            request.Add(AutomationElement.ClassNameProperty);
            request.Add(AutomationElement.RuntimeIdProperty);
            if (names) request.Add(AutomationElement.NameProperty);
            using (request.Activate()) return from.FindAll(scope, condition).Cast<AutomationElement>().ToList();
        }

        private static int[] Id(AutomationElement e) => e.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty) as int[] ?? Array.Empty<int>();
        private static string TypeOf(ControlType t) => t.ProgrammaticName.Replace("ControlType.", "");
        private static Item ToItem(AutomationElement e, bool named) => new(TypeOf(e.Cached.ControlType), e.Cached.LocalizedControlType ?? "",
            e.Cached.AutomationId ?? "", e.Cached.ClassName ?? "", named ? e.Cached.Name ?? "" : "");

        internal static IEnumerable<string> Describe(Surroundings s)
        {
            yield return "안내 문구: " + Phrase(s.Name);
            yield return "ProseMirror 편집 칸: " + (s.Index < 0 ? "셀 수 없음 (문서에서 지금 입력창을 찾지 못함)" : (s.Index + 1) + "번째 / 전체 " + s.Edits + "개");
            for (int i = 0; i < s.Levels.Count; i++)
            {
                Level l = s.Levels[i];
                yield return "부모 " + (i + 1) + ": " + Show(l.Parent);
                if (l.Before.Count + l.After.Count > 0)
                    yield return "  형제: 앞 " + l.Before.Count + "개, 뒤 " + l.After.Count + "개";
                // 가까운 형제만 보여 준다.
                foreach (Item x in l.Before.Skip(Math.Max(0, l.Before.Count - MaxSiblings / 2))) yield return "    앞 " + Show(x);
                foreach (Item x in l.After.Take(MaxSiblings / 2)) yield return "    뒤 " + Show(x);
                int other = 0;
                foreach (Item b in l.Buttons.Take(MaxButtons))
                {
                    string? meaning = Meaning(b.Name);
                    if (meaning is null && b.Id.Length == 0) other++;
                    else yield return "  버튼: " + (meaning ?? "모르는 버튼") + (b.Id.Length == 0 ? "" : " (AutomationId " + Label(b.Id) + ")");
                }
                other += Math.Max(0, l.Buttons.Count - MaxButtons);
                if (other > 0) yield return "  다른 버튼 " + other + "개";
            }
        }

        private static string Phrase(string name)
        {
            string n = Uia.NormalizeForEmpty(name);
            if (n.Length == 0) return "이름이 비어 있음";
            foreach (AllowedTarget t in Targets.All)
                if (t.WriteNames is not null && t.WriteNames.Contains(n)) return "쓰기를 허용한 문구와 같음";
            return Targets.Placeholders.Contains(n.TrimEnd('.', '…', ' ')) ? "알려진 다른 안내 문구와 같음" : "알려진 안내 문구와 다름";
        }

        private static string Show(Item x) => x.Type + "/" + x.Kind + ", AutomationId " + Label(x.Id) + ", ClassName " + Label(x.Class);

        // 앱이 정한 식별자다. 주소는 숨기고, 대화를 가리킬 수 있는 긴 번호는 # 으로 바꾼다.
        private static readonly Regex LongId = new(@"[0-9a-fA-F]{8}[0-9a-fA-F-]*|\d{6,}", RegexOptions.CultureInvariant);
        private static string Label(string s)
        {
            if (s.Length == 0) return "(없음)";
            if (s.Contains("://", StringComparison.Ordinal)) return "(주소가 들어 있어 숨김)";
            s = LongId.Replace(Regex.Replace(s, @"\s+", " "), "#");
            return "\"" + (s.Length > 160 ? s.Substring(0, 160) + "\" (뒤 생략)" : s + "\"");
        }
    }
}

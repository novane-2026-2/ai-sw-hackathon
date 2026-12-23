using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;

namespace GhostUia
{
    // 대화 읽기 조사(읽기 전용): 허용한 앱·주소의 페이지에서 대화 글이 얼마나 읽히는지 수로만 알려 준다.
    //
    //  - 글자 수 조사는 사람이 명령을 실행했을 때 한 번만 읽고 serve(상시 모드)에는 연결하지 않았다. 펼치기와 메시지 구분은 Usage.cs 도 쓴다.
    //  - 대상은 Uia.ResolveFocused 가 확인한다. 읽은 뒤에도 같은 대상인지 다시 확인하고, 다르면 결과를 버린다.
    //  - 읽은 글은 세는 동안만 메모리에 둔다. 본문·제목·주소는 출력하지 않는다.
    //  - 스크롤하거나 포커스를 옮기지 않는다. 그래서 사이트가 불러오지 않은 앞부분은 읽을 수 없다.
    //  - TextPattern 의 보이는 범위(GetVisibleRanges)는 쓰지 않는다. 합성 페이지에서 도우미가 통째로 종료됐다.
    internal static class Conversation
    {
        private const int Attempts = 6;
        private const int WaitMs = 700;

        internal static bool Run()
        {
            (string target, Reading r, bool stable, long ms) = ReadOnce(Measure, x => x.PageChars > 0);
            Print(target, r, stable, ms);
            return r.PageChars > 0;
        }

        // 사람이 실행한 조사 명령(inspect-conversation·inspect-attachment)이 함께 쓴다.
        // Chromium 은 처음 물어본 뒤에 접근성 정보를 만든다. 두 번 연속 같은 결과가 나올 때까지 다시 읽는다.
        internal static (string target, T result, bool stable, long ms) ReadOnce<T>(Func<IReadOnlyList<Node>, T> measure, Func<T, bool> loaded) where T : class
        {
            Target t = Resolve();
            AutomationElement root = Root(t);
            int[] input = t.Element.GetRuntimeId();
            var clock = new Stopwatch();
            T? r = null;
            bool stable = false;
            for (int i = 0; i < Attempts && !stable; i++)
            {
                if (i > 0) Thread.Sleep(WaitMs);
                clock.Restart();
                T next = measure(Snapshot(root, input));
                clock.Stop();
                stable = loaded(next) && next.Equals(r);
                r = next;
            }

            StillFocused(t);
            return (t.Allowed.Id, r!, stable, clock.ElapsedMilliseconds);
        }

        // 앱(serve 의 usage)이 쓴다. 이미 접근성 정보가 만들어진 앱에서 한 번만 읽는다. 읽은 뒤 대상을 다시 확인하는 것은 같다.
        internal static T ReadNow<T>(Target t, Func<IReadOnlyList<Node>, T> measure)
        {
            T r = measure(SnapshotInPieces(Root(t), t.Element.GetRuntimeId()));
            StillFocused(t);
            return r;
        }

        private static void StillFocused(Target t)
        {
            Target now = Uia.ResolveFocused();
            if (now.Allowed.Id != t.Allowed.Id || !Uia.Same(now.Address, t.Address) || !Automation.Compare(now.Element, t.Element))
                throw new TargetException("읽는 동안 입력창이나 대화가 바뀌었습니다. 결과를 버렸습니다. 다시 실행하세요.");
        }

        private static Target Resolve()
        {
            for (int i = 1; ; i++)
            {
                try { return Uia.ResolveFocused(); }
                catch (TargetException) when (i < 4) { Thread.Sleep(500); }
            }
        }

        // 웹 문서. 주소를 알려 주지 않는 앱은 입력창을 담은 가장 가까운 문서를 쓴다.
        private static AutomationElement Root(Target t)
        {
            if (Uia.FindWebDocument(t.Element) is { } web) return web.doc;
            AutomationElement? cur = t.Element;
            for (int i = 0; i < 60 && cur is not null; i++)
            {
                if (cur.Current.ControlType.Id == ControlType.Document.Id) return cur;
                cur = TreeWalker.ControlViewWalker.GetParent(cur);
            }
            throw new TargetException("대화가 들어 있는 문서를 찾지 못했습니다.");
        }

        // 문서 순서로 펼친 요소. Name 에는 대화 글이 들어 있으므로 밖으로 내보내지 않는다.
        internal sealed record Node(int Depth, string Type, string Kind, string Class, string Name, bool Offscreen, bool IsInput, double? Scroll);

        // 하위 요소를 한 번에 받아 온다(요소마다 묻지 않는다).
        internal static List<Node> Snapshot(AutomationElement root, int[] input)
        {
            var nodes = new List<Node>();
            Append(nodes, root.GetUpdatedCache(Request(TreeScope.Subtree, AutomationElementMode.None)), 0, input);
            return nodes;
        }

        // 앱용: 같은 것을 작은 조각으로 나눠 받는다. 한 번에 받으면 대상 앱이 그동안(합성 창 5,500개 요소에서 약 450ms) 답하지 못해,
        // 다른 프로세스에서 읽어도 입력창 읽기와 적용이 밀린다. 위에서부터 PieceSteps 개는 한 층씩 펼치고 나머지는 작은 묶음으로 받는다.
        private const int PieceSteps = 250;
        private const int PieceMaxMs = 4000;
        internal static List<Node> SnapshotInPieces(AutomationElement root, int[] input)
        {
            CacheRequest layer = Request(TreeScope.Element | TreeScope.Children, AutomationElementMode.Full), rest = Request(TreeScope.Subtree, AutomationElementMode.None);
            var clock = Stopwatch.StartNew();
            var top = new Piece(root);
            var queue = new Queue<Piece>();
            queue.Enqueue(top);
            for (int steps = 0; queue.Count > 0; steps++)
            {
                if (clock.ElapsedMilliseconds > PieceMaxMs) throw new TargetException("화면이 커서 시간 안에 읽지 못했습니다.");
                Piece p = queue.Dequeue();
                try { p.Element = p.Element.GetUpdatedCache(steps < PieceSteps ? layer : rest); }
                catch (ElementNotAvailableException) when (p != top) { p.Gone = true; continue; } // 읽는 사이 사라진 요소
                if (steps >= PieceSteps) continue;
                p.Children = new List<Piece>();
                foreach (AutomationElement child in p.Element.CachedChildren) p.Children.Add(new Piece(child));
                foreach (Piece child in p.Children) queue.Enqueue(child);
            }

            var nodes = new List<Node>();
            var todo = new Stack<(Piece piece, int depth)>();
            todo.Push((top, 0));
            while (todo.Count > 0)
            {
                (Piece p, int depth) = todo.Pop();
                if (p.Gone) continue;
                if (p.Children is null) { Append(nodes, p.Element, depth, input); continue; }
                nodes.Add(NodeOf(p.Element, depth, input));
                for (int i = p.Children.Count - 1; i >= 0; i--) todo.Push((p.Children[i], depth + 1));
            }
            return nodes;
        }

        private sealed class Piece
        {
            public AutomationElement Element;
            public List<Piece>? Children; // null 이면 하위를 한 묶음으로 받았다
            public bool Gone;
            public Piece(AutomationElement element) => Element = element;
        }

        private static CacheRequest Request(TreeScope scope, AutomationElementMode mode)
        {
            var request = new CacheRequest { TreeFilter = Automation.RawViewCondition, TreeScope = scope, AutomationElementMode = mode };
            foreach (AutomationProperty p in new[]
            {
                AutomationElement.ControlTypeProperty, AutomationElement.LocalizedControlTypeProperty,
                AutomationElement.ClassNameProperty, AutomationElement.NameProperty, AutomationElement.IsOffscreenProperty,
                AutomationElement.RuntimeIdProperty, ScrollPattern.VerticallyScrollableProperty, ScrollPattern.VerticalScrollPercentProperty,
            }) request.Add(p);
            return request;
        }

        private static void Append(List<Node> nodes, AutomationElement top, int topDepth, int[] input)
        {
            var todo = new Stack<(AutomationElement el, int depth)>();
            todo.Push((top, topDepth));
            while (todo.Count > 0)
            {
                (AutomationElement el, int depth) = todo.Pop();
                nodes.Add(NodeOf(el, depth, input));
                AutomationElementCollection children = el.CachedChildren;
                for (int i = children.Count - 1; i >= 0; i--) todo.Push((children[i], depth + 1));
            }
        }

        private static Node NodeOf(AutomationElement el, int depth, int[] input)
        {
            AutomationElement.AutomationElementInformation c = el.Cached;
            bool isInput = el.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty) is int[] id && id.SequenceEqual(input);
            double? scroll = el.GetCachedPropertyValue(ScrollPattern.VerticallyScrollableProperty) is true
                && el.GetCachedPropertyValue(ScrollPattern.VerticalScrollPercentProperty) is double d && d >= 0 ? d : null;
            return new Node(depth, c.ControlType.ProgrammaticName.Replace("ControlType.", ""), c.LocalizedControlType ?? "",
                c.ClassName ?? "", c.Name ?? "", c.IsOffscreen, isInput, scroll);
        }

        // 메시지 수는 추정이다. 실제 화면에서 확인하기 전까지 어느 단서가 맞는지 모르므로 단서별 수를 함께 둔다.
        internal sealed record Reading
        {
            public int PageChars { get; init; }        // 메뉴·지난 대화 목록 포함, 입력창과 버튼 제외
            public int MessageChars { get; init; }
            public int Messages { get; init; }
            public int User { get; init; }
            public int Assistant { get; init; }
            public string By { get; init; } = "none";  // heading | article | class | none
            public int Headings { get; init; }
            public int Articles { get; init; }
            public int Classes { get; init; }
            public int HiddenHeadings { get; init; }   // 역할을 모르는 것까지 센 화면 밖 제목
            public int Visible { get; init; }
            public int Above { get; init; }
            public int AboveChars { get; init; }
            public int Below { get; init; }
            public int BelowChars { get; init; }
            public int EmptyMessages { get; init; }    // 틀은 있는데 글이 없는 메시지
            public int EmptyAbove { get; init; }
            public double? Scroll { get; init; }       // 0 이면 맨 위, 100 이면 맨 아래
        }

        // 문구와 클래스는 후보이며 실제 화면에서 확인해야 한다.
        private static readonly Regex UserHeading = new(@"^\s*(나의 말|내 말|내가 말함|You said)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex AssistantHeading = new(@"^\s*(ChatGPT|Claude)\s*(의 말|의 답변|said|responded|replied)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly string[] UserClasses = { "user-message-bubble-color", "font-user-message", "!font-user-message" };
        private static readonly string[] AssistantClasses = { "markdown", "font-claude-response", "font-claude-message" };

        internal sealed record Mark(int Start, int End, char Role); // Role: u, a, ?

        // By·Marks 는 고른 단서, 나머지는 단서별 후보. Hidden 은 역할을 모르는 것까지 센 화면 밖 제목.
        internal sealed record Layout(int[] End, string By, List<Mark> Marks, List<Mark> Headings, List<Mark> Articles, List<Mark> Classes, List<Mark> Hidden);

        internal static Layout Split(IReadOnlyList<Node> nodes)
        {
            int n = nodes.Count;
            var end = new int[n]; // 하위 요소가 끝나는 위치
            var open = new Stack<int>();
            for (int i = 0; i <= n; i++)
            {
                while (open.Count > 0 && (i == n || nodes[open.Peek()].Depth >= nodes[i].Depth)) end[open.Pop()] = i;
                if (i < n) open.Push(i);
            }

            var hidden = new List<Mark>();
            var articles = new List<Mark>();
            var classes = new List<Mark>();
            for (int i = 0; i < n; i++)
            {
                Node x = nodes[i];
                string[] tokens = x.Class.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (tokens.Contains("sr-only") && x.Type == "Text" && end[i] > i + 1)
                    hidden.Add(new Mark(i, end[i], UserHeading.IsMatch(x.Name) ? 'u' : AssistantHeading.IsMatch(x.Name) ? 'a' : '?'));
                // 다른 글 안에 든 article 은 세지 않는다.
                if (x.Type == "Group" && x.Kind is "article" or "문서" or "기사" && (articles.Count == 0 || i >= articles[^1].End))
                    articles.Add(new Mark(i, end[i], '?'));
                char c = tokens.Intersect(UserClasses).Any() ? 'u' : tokens.Intersect(AssistantClasses).Any() ? 'a' : '?';
                // 답변 하나가 여러 덩어리로 나뉠 수 있어 이어진 답변은 하나로 본다.
                if (c != '?' && (classes.Count == 0 || (i >= classes[^1].End && (c == 'u' || classes[^1].Role != c))))
                    classes.Add(new Mark(i, end[i], c));
            }
            List<Mark> headings = hidden.Where(h => h.Role != '?').ToList();
            articles = articles.Select(a => a with { Role = headings.FirstOrDefault(h => h.Start >= a.Start && h.Start < a.End)?.Role ?? '?' }).ToList();
            (string by, List<Mark> marks) = new[] { ("heading", headings), ("article", articles), ("class", classes) }.MaxBy(p => p.Item2.Count);
            return new Layout(end, marks.Count == 0 ? "none" : by, marks, headings, articles, classes, hidden);
        }

        internal static Reading Measure(IReadOnlyList<Node> nodes)
        {
            int n = nodes.Count;
            Layout layout = Split(nodes);
            (int[] end, string by, List<Mark> marks) = (layout.End, layout.By, layout.Marks);

            // 글은 잎에 있는 Text 만 센다. 부모의 Name 은 같은 글의 반복이다. 입력창과 버튼 글은 뺀다.
            var chars = new int[n];
            for (int i = 0; i < n; i++)
            {
                if (nodes[i].IsInput || nodes[i].Type == "Button") { i = end[i] - 1; continue; }
                if (nodes[i].Type == "Text" && end[i] == i + 1) chars[i] = Uia.CodePoints(nodes[i].Name);
            }
            foreach (Mark h in layout.Headings) Array.Clear(chars, h.Start, h.End - h.Start); // 역할 문구는 대화 글이 아니다

            var common = new Reading
            {
                PageChars = chars.Sum(), Headings = layout.Headings.Count, Articles = layout.Articles.Count,
                Classes = layout.Classes.Count, HiddenHeadings = layout.Hidden.Count,
            };
            if (marks.Count == 0) return common;

            // article 은 자기 범위, 나머지는 다음 메시지 전까지. 마지막 메시지는 입력창 전까지다.
            int input = Enumerable.Range(marks[^1].Start, n - marks[^1].Start).Where(i => nodes[i].IsInput).DefaultIfEmpty(n).First();
            var size = new int[marks.Count];
            var visible = new bool[marks.Count];
            for (int m = 0; m < marks.Count; m++)
            {
                int stop = by == "article" ? marks[m].End : m + 1 < marks.Count ? marks[m + 1].Start : input;
                for (int i = marks[m].Start; i < stop; i++)
                {
                    size[m] += chars[i];
                    visible[m] |= chars[i] > 0 && !nodes[i].Offscreen;
                }
            }

            int first = Array.IndexOf(visible, true), last = Array.LastIndexOf(visible, true);
            if (first < 0) { first = 0; last = -1; } // 보이는 메시지를 못 찾으면 위쪽이라고 말하지 않는다
            double? scroll = null;
            for (int i = marks[0].Start, depth = int.MaxValue; i >= 0; i--)
            {
                if (nodes[i].Depth >= depth) continue;
                depth = nodes[i].Depth;
                if (i != marks[0].Start && nodes[i].Scroll is { } s) { scroll = Math.Round(s); break; }
            }
            return common with
            {
                By = by, Messages = marks.Count, User = marks.Count(m => m.Role == 'u'), Assistant = marks.Count(m => m.Role == 'a'),
                MessageChars = size.Sum(), Visible = last < 0 ? 0 : last - first + 1,
                Above = first, AboveChars = size.Take(first).Sum(), Below = last < 0 ? 0 : marks.Count - last - 1, BelowChars = last < 0 ? 0 : size.Skip(last + 1).Sum(),
                EmptyMessages = size.Count(x => x == 0), EmptyAbove = size.Take(first).Count(x => x == 0), Scroll = scroll,
            };
        }

        private static void Print(string target, Reading r, bool stable, long ms)
        {
            Console.WriteLine("대화 읽기 조사 결과 (본문은 표시하지 않음):");
            Line("대상", target);
            Line("글자 수", r.By == "none" ? "메시지를 구분하지 못함, 페이지 전체 " + r.PageChars : "메시지 " + r.MessageChars + ", 페이지 전체 " + r.PageChars + " (메뉴 포함)");
            Line("메시지 수", r.By == "none" ? "알 수 없음" : r.Messages + " (추정, 사용자 " + r.User + ", AI " + r.Assistant + ", 모름 " + (r.Messages - r.User - r.Assistant) + ")");
            Line("구분 단서", "역할 제목 " + r.Headings + ", 숨은 제목 " + r.HiddenHeadings + ", article " + r.Articles + ", 클래스 " + r.Classes);
            Line("읽은 범위", r.By == "none" ? "알 수 없음"
                : r.Visible == 0 ? "화면에 보이는 메시지를 찾지 못함"
                : "화면 위 " + r.Above + "개(" + r.AboveChars + "자), 화면 안 " + r.Visible + "개, 화면 아래 " + r.Below + "개(" + r.BelowChars + "자)");
            Line("글이 빈 메시지", r.By == "none" ? "알 수 없음" : r.EmptyMessages + "개 (화면 위 " + r.EmptyAbove + "개)");
            Line("스크롤 위치", r.Scroll is { } s ? s.ToString("0") + "% (0 맨 위, 100 맨 아래)" : "알 수 없음");
            Line("읽기 시간", ms + "ms" + (stable ? "" : " (읽을 때마다 수가 달라짐, 다시 실행해 보세요)"));
            Line("판정", r.By == "none" ? "대화 범위를 알 수 없음"
                : r.EmptyMessages > 0 || !stable ? "일부만 읽음"
                : "전부 읽었는지 확인할 수 없음 (사이트가 앞부분을 아직 불러오지 않았을 수 있음)");
            Console.WriteLine();
            Console.WriteLine("읽기만 했고 스크롤·포커스·입력창을 바꾸지 않았습니다. 저장하거나 전송하지 않았습니다.");
        }

        private static void Line(string label, string value) => Console.WriteLine("  " + label + ": " + value);
    }
}

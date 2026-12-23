using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Automation;

namespace GhostUia
{
    // 입력창에 붙은 첨부의 종류별 수. 파일 이름과 내용은 이 구조에 담지 않는다.
    internal sealed record AttachmentCount(int Image, int Pdf, int Other);

    // 지금 입력창의 첨부만 센다(읽기 전용). 결과 null 은 "모름"이고 "없음"과 다르다. ChatGPT 앱에서만 쓴다.
    //
    //  - 첫 번째 기준은 입력창(ComposerLayoutBody) 바로 앞 형제로 붙는 첨부 상자(composer-attachment-surface)의 수다.
    //    상자마다 제거 버튼이 정확히 하나 있어야 한다. 수가 다르거나 상자가 다른 자리에 있으면 모름.
    //  - 보낸 메시지에 같은 상자가 있어도 읽지 않는다. 입력창의 형제만 본다.
    //  - 종류는 상자 안의 확장자로만 정한다. 확장자가 없거나 다른 파일이 섞이면 모름.
    //  - 평소에는 상자와 버튼의 번호(RuntimeId)만 비교하고, 달라졌을 때만 표시를 읽는다. 파일 이름은 그때만 메모리에 있다.
    internal sealed class AttachmentWatch
    {
        private const string BodyClass = "ComposerLayoutBody", SurfaceClass = "composer-attachment-surface", Transcript = "transcriptContent";
        private const int MaxPath = 80, RetryMs = 1000;
        private static readonly HashSet<string> ImageExts = new() { "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "heif", "tif", "tiff", "avif" };

        private readonly AutomationElement _input;
        private AutomationElement? _body, _parent;
        private string? _seen;
        private AttachmentCount? _last;
        private long _readAt = long.MinValue / 2;
        internal string Reason { get; private set; } = "";

        internal AttachmentWatch(AutomationElement input) { _input = input; }

        internal AttachmentCount? Read()
        {
            long now = Environment.TickCount64;
            for (int attempt = 0; attempt < 2; attempt++)
            {
                try
                {
                    if (_body is null || _parent is null)
                    {
                        if (attempt == 0 && now - _readAt < RetryMs) return null;
                        _readAt = now;
                        _seen = null;
                        if (!FindBody()) { Reason = "입력창 상자(" + BodyClass + ")를 찾지 못함"; return _last = null; }
                    }
                    (List<AutomationElement> surfaces, bool stray) = Surfaces(_parent!, _body!);
                    string seen = string.Join(" | ", surfaces.Append(_body!).Select(e => string.Join(".", e.GetRuntimeId()) + ": " + Buttons(e))) + stray;
                    if (!NeedsRead(seen == _seen, _last is not null, now - _readAt)) return _last;
                    _readAt = now;
                    int[] input = _input.GetRuntimeId();
                    (_last, Reason) = Count(surfaces.Select(e => Conversation.Snapshot(e, input)).ToList(), Conversation.Snapshot(_body!, input), stray);
                    _seen = seen;
                    return _last;
                }
                catch (Exception ex) when (ex is ElementNotAvailableException || ex is COMException || ex is InvalidOperationException || ex is TimeoutException)
                {
                    _body = null; // 화면이 다시 그려졌을 수 있다. 한 번만 다시 찾는다.
                    Reason = "읽는 중 화면이 바뀜";
                }
            }
            return _last = null;
        }

        // 상자와 버튼이 그대로면 앞의 결과를 쓴다. 모름이면 이름이 늦게 나타날 수 있어 1초에 한 번까지만 다시 본다.
        internal static bool NeedsRead(bool same, bool known, long ageMs) => !same || (!known && ageMs >= RetryMs);

        private static string Buttons(AutomationElement box)
        {
            var request = new CacheRequest { TreeFilter = Automation.RawViewCondition, AutomationElementMode = AutomationElementMode.None };
            request.Add(AutomationElement.RuntimeIdProperty);
            var ids = new List<string>();
            using (request.Activate())
                foreach (AutomationElement b in box.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)))
                    ids.Add(b.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty) is int[] id ? string.Join(".", id) : "?");
            return string.Join(" ", ids);
        }

        private bool FindBody()
        {
            _body = _parent = null;
            CacheRequest request = StructureRequest();
            var path = new List<(string Class, string Id)>();
            var elements = new List<AutomationElement>();
            AutomationElement? cur = TreeWalker.RawViewWalker.GetParent(_input, request);
            while (cur is not null && path.Count < MaxPath)
            {
                bool document = cur.Cached.ControlType.Id == ControlType.Document.Id;
                elements.Add(cur);
                if (document)
                {
                    int i = BodyIndex(path);
                    if (i < 0) return false;
                    (_body, _parent) = (elements[i], elements[i + 1]);
                    return true;
                }
                path.Add((cur.Cached.ClassName ?? "", cur.Cached.AutomationId ?? ""));
                cur = TreeWalker.RawViewWalker.GetParent(cur, request);
            }
            return false; // 문서까지 못 올라가면 대화 내용 안인지 확인할 수 없다
        }

        private static CacheRequest StructureRequest()
        {
            var request = new CacheRequest { TreeFilter = Automation.RawViewCondition };
            request.Add(AutomationElement.ControlTypeProperty);
            request.Add(AutomationElement.ClassNameProperty);
            request.Add(AutomationElement.AutomationIdProperty);
            return request;
        }

        // 형제의 이름은 읽지 않는다(대화 글이 있을 수 있다).
        private static (List<AutomationElement> surfaces, bool stray) Surfaces(AutomationElement parent, AutomationElement body)
        {
            var children = new List<AutomationElement>();
            using (StructureRequest().Activate())
                foreach (AutomationElement c in parent.FindAll(TreeScope.Children, Condition.TrueCondition)) children.Add(c);
            int at = children.FindIndex(c => Automation.Compare(c, body));
            if (at < 0) throw new InvalidOperationException(); // 다시 그려졌다
            (List<int> found, bool stray) = SurfaceIndexes(children.Select(c => (c.Cached.ControlType == ControlType.Group, c.Cached.ClassName ?? "")).ToList(), at);
            return (found.Select(i => children[i]).ToList(), stray);
        }

        // 입력창 바로 앞에 이어진 첨부 상자. 형제 가운데 다른 자리에도 있으면 stray(= 모름).
        internal static (List<int> found, bool stray) SurfaceIndexes(IReadOnlyList<(bool group, string cls)> children, int body)
        {
            var found = new List<int>();
            for (int i = body - 1; i >= 0 && children[i].group && IsSurface(children[i].cls); i--) found.Insert(0, i);
            return (found, children.Count(c => IsSurface(c.cls)) != found.Count);
        }

        private static bool IsSurface(string cls) => Classes(cls).Any(c => c.StartsWith(SurfaceClass, StringComparison.Ordinal));

        // 입력창의 부모들(가까운 것부터)에서 입력창 상자를 찾는다. 대화 내용 안의 편집 칸이면 -1.
        internal static int BodyIndex(IReadOnlyList<(string Class, string Id)> path)
        {
            if (path.Any(p => p.Id.Contains(Transcript, StringComparison.OrdinalIgnoreCase) || Classes(p.Class).Any(c => c.Contains(Transcript, StringComparison.OrdinalIgnoreCase)))) return -1;
            for (int i = 0; i < path.Count; i++)
                if (Classes(path[i].Class).Any(c => c.StartsWith(BodyClass, StringComparison.Ordinal))) return i;
            return -1;
        }

        // 실제로 붙은 클래스만. has-[...]·hover:... 같은 조건식은 뺀다. 뒤의 무작위 글자는 비교하지 않는다.
        private static IEnumerable<string> Classes(string all) =>
            all.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Where(c => c.IndexOfAny(new[] { '[', ':' }) < 0);

        private static readonly Regex AnyFile = new(@"^(?<name>.*[^\s.]\.(?<ext>[a-z][a-z0-9]{0,7}))$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Singleline);

        // surfaces: 첨부 상자마다 안의 요소, body: 입력창 상자 안의 요소. 모두 문서 순서로 펼친 것.
        internal static (AttachmentCount? count, string reason) Count(IReadOnlyList<List<Conversation.Node>> surfaces, IReadOnlyList<Conversation.Node> body, bool stray)
        {
            if (stray || surfaces.Any(s => s.Skip(1).Any(x => IsSurface(x.Class))) || body.Any(x => IsSurface(x.Class))) return (null, "첨부 상자가 입력창 바로 앞이 아닌 곳에도 있음");
            // 입력창 쪽에 첨부 표시가 남아 있으면 상자 수를 믿을 수 없다. 도구 제거 버튼처럼 파일과 무관한 것은 보지 않는다.
            (int bodyRemoves, List<(string name, string ext)> bodyFiles) = Signs(body, fileOnly: true);
            if (bodyRemoves + bodyFiles.Count > 0) return (null, "첨부 상자 밖에 첨부 표시가 있음");

            int image = 0, pdf = 0, other = 0;
            foreach (List<Conversation.Node> surface in surfaces)
            {
                (int removes, List<(string name, string ext)> files) = Signs(surface, fileOnly: false);
                if (removes != 1) return (null, "첨부 상자와 제거 버튼의 수가 다름(상자 " + surfaces.Count + ", 한 상자의 버튼 " + removes + ")");
                if (files.Count == 0) return (null, "첨부의 확장자를 찾지 못함");
                List<string> names = files.Where(f => f.name.Length > 0).Select(f => f.name).ToList();
                if (names.Any(a => names.Any(b => !SameName(a, b)))) return (null, "첨부 상자 하나에 다른 파일이 섞여 있음");
                List<string> kinds = files.Select(f => Kind(f.ext)).Distinct().ToList();
                if (kinds.Count > 1) return (null, "확장자가 서로 다름");
                if (kinds[0] == "image") image++;
                else if (kinds[0] == "pdf") pdf++;
                else other++;
            }
            return (new AttachmentCount(image, pdf, other), "");
        }

        // 제거 버튼 수와, 파일 이름이나 형식 표시에서 읽은 확장자. name 이 "" 이면 형식 표시("PDF")뿐이다.
        private static (int removes, List<(string name, string ext)> files) Signs(IReadOnlyList<Conversation.Node> nodes, bool fileOnly)
        {
            int[] end = Conversation.Split(nodes).End;
            var files = new List<(string name, string ext)>();
            int removes = 0;
            for (int i = 0; i < nodes.Count; i++)
            {
                Conversation.Node x = nodes[i];
                if (x.IsInput) { i = end[i] - 1; continue; } // 초안에 적힌 파일 이름은 첨부가 아니다
                bool leaf = end[i] == i + 1, remove = x.Type == "Button" && Attachment.Remove.IsMatch(x.Name);
                if (!remove && !(x.Type is "Button" or "Group" or "ListItem" or "Custom" or "Image" || (x.Type == "Text" && leaf))) continue;
                Match file = Attachment.FileName.Match(x.Name.Trim());
                if (!file.Success) file = AnyFile.Match(x.Name.Trim());
                if (file.Success) files.Add((file.Groups["name"].Value, file.Groups["ext"].Value.ToLowerInvariant()));
                else if (!remove && leaf && Attachment.IsLabel(x.Name)) files.Add(("", x.Name.ToLowerInvariant()));
                if (!remove) continue;
                if (!fileOnly || file.Success || Attachment.FileWord.IsMatch(x.Name)) removes++;
                i = end[i] - 1;
            }
            return (removes, files);
        }

        private static string Kind(string ext) => ImageExts.Contains(ext) ? "image" : ext == "pdf" ? "pdf" : "other";

        // 같은 파일의 다른 표시: "파일 1 제거: a.png"와 "a.png", 줄여 쓴 "긴 이…름.png"와 "긴 이름이름.png".
        private static bool SameName(string a, string b)
        {
            (string s, string l) = a.Length <= b.Length ? (a, b) : (b, a);
            if (l.EndsWith(s, StringComparison.OrdinalIgnoreCase)) return true;
            foreach ((string cut, string full) in new[] { (a, b), (b, a) })
            {
                string[] parts = cut.Replace("...", "…").Split('…');
                if (parts.Length == 2 && parts[0].Length > 0 && full.Contains(parts[0], StringComparison.OrdinalIgnoreCase)
                    && full.EndsWith(parts[1].TrimStart(), StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }
    }
}

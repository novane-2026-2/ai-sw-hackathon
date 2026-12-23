using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace GhostUia
{
    // 첨부 조사(읽기 전용): 입력창에 붙은 파일의 개수·확장자·표시 종류가 읽히는지 수로만 알려 준다.
    //
    //  - 사람이 명령을 실행했을 때 한 번만 읽는다. serve(상시 모드)에는 연결하지 않았다. 대상 확인은 Conversation.ReadOnce 와 같다.
    //  - 화면에 있는 표시만 본다. 파일을 열거나 내려받지 않고 버튼도 누르지 않는다.
    //  - 파일 이름은 비교하는 동안만 메모리에 둔다. 밖으로는 아래 목록에 있는 확장자만 내보낸다.
    //  - 지금 입력창의 것인지 이전 메시지의 것인지 가를 수 없으면 추측하지 않고 null(알 수 없음)로 둔다.
    internal static class Attachment
    {
        private static readonly string[] Known =
        {
            "pdf", "doc", "docx", "hwp", "hwpx", "rtf", "odt", "txt", "md", "ppt", "pptx", "key", "xls", "xlsx", "csv", "tsv",
            "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "tif", "tiff", "mp3", "wav", "m4a", "mp4", "mov", "webm",
            "zip", "7z", "rar", "tar", "gz", "json", "xml", "yaml", "yml", "html", "css", "js", "ts", "jsx", "tsx", "py", "ipynb",
            "java", "c", "h", "cpp", "cs", "go", "rs", "rb", "php", "sh", "ps1", "sql", "log", "epub",
        };
        private const RegexOptions Options = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
        internal static readonly Regex FileName = new(@"^(?<name>.*[^\s.]\s*\.(?<ext>" + string.Join("|", Known) + @"))(?![\w.])", Options | RegexOptions.Singleline);
        // 문구는 후보이며 실제 화면에서 확인해야 한다.
        internal static readonly Regex Remove = new(@"\b(remove|delete)\b|제거|삭제", Options);
        internal static readonly Regex FileWord = new(@"\b(file|attachment|image|photo)s?\b|파일|첨부|이미지|사진", Options);
        internal static readonly Regex ImageWord = new(@"\b(uploaded|attached)\b.*\bimage|업로드.*이미지|첨부.*이미지|\b(open|view|expand)\b.*\bimage|이미지.*(열기|보기|확대)", Options);

        internal sealed record Found
        {
            public int? Composer { get; init; }           // 지금 입력창의 첨부. null 이면 알 수 없음
            public string ComposerExts { get; init; } = ""; // "pdf 2, png 1" (목록에 있는 확장자만)
            public string Reason { get; init; } = "";       // Composer 가 null 인 이유
            public int Cards { get; init; }                 // 입력창 쪽 표시 종류별 수
            public int Texts { get; init; }
            public int Images { get; init; }
            public int Removes { get; init; }
            public int OtherRemoves { get; init; }          // 무엇을 지우는지 모르는 제거 버튼
            public int? Sent { get; init; }                 // 이전에 보낸 사용자 메시지의 첨부
            public string SentExts { get; init; } = "";
            public int InAnswers { get; init; }             // AI 답변 쪽 파일·이미지 표시. 첨부로 세지 않는다
            public int Unplaced { get; init; }              // 어느 쪽인지 가를 수 없는 표시
            public int Messages { get; init; }
            public int Nodes { get; init; }
        }

        // card: 파일 이름이 붙은 버튼·묶음, text: 파일 이름이나 형식만 적힌 글, image: 이미지, plain: 설명 없는 이미지
        private sealed record Sign(int At, string Shape, string Name, string? Ext)
        {
            public bool Labeled { get; init; }
        }

        internal static bool Run()
        {
            (string target, Found f, bool stable, long ms) = Conversation.ReadOnce(Measure, x => x.Nodes > 1);
            Print(target, f, stable, ms);
            PrintApp();
            return true;
        }

        internal static Found Measure(IReadOnlyList<Conversation.Node> nodes)
        {
            int n = nodes.Count;
            Conversation.Layout layout = Conversation.Split(nodes);
            (int[] end, List<Conversation.Mark> marks) = (layout.End, layout.Marks);
            var common = new Found { Messages = marks.Count, Nodes = n };
            int input = Enumerable.Range(0, n).Where(i => nodes[i].IsInput).DefaultIfEmpty(-1).First();
            if (input < 0) return common with { Reason = "입력창 위치를 찾지 못함" };

            // 메시지 사이에 있는 입력창은 이전 메시지를 고치는 칸일 수 있다.
            bool amid = marks.Any(m => m.Start > input || (layout.By != "heading" && m.Start <= input && input < m.End));

            // 메시지와 겹치지 않는 가장 큰 묶음이 입력 영역이다. 메시지를 하나도 못 찾으면 겹치지 않는지 알 수 없다.
            List<int> borders = layout.Hidden.Concat(layout.Articles).Concat(layout.Classes).Select(m => m.Start).ToList();
            int area = -1;
            for (int i = input, depth = nodes[input].Depth; i >= 0 && marks.Count > 0 && !amid; i--)
            {
                if (nodes[i].Depth >= depth) continue;
                depth = nodes[i].Depth;
                if (nodes[i].Type == "Document" || IsMain(nodes[i]) || borders.Any(b => b >= i && b < end[i])) break;
                area = i;
            }
            bool InArea(int i) => area >= 0 && i >= area && i < end[area];

            // 메뉴와 본문 영역 밖(지난 대화 목록 등)은 보지 않는다.
            var skip = new bool[n];
            int main = Enumerable.Range(0, n).Where(i => IsMain(nodes[i]) && i <= input && input < end[i]).DefaultIfEmpty(-1).First();
            for (int i = 0; i < n; i++)
            {
                if (main >= 0 && !InArea(i) && (i < main || i >= end[main])) skip[i] = true;
                if (nodes[i].IsInput || nodes[i].Kind is "navigation" or "탐색") { Array.Fill(skip, true, i, end[i] - i); i = end[i] - 1; }
            }

            // 0 입력 영역, u/a/? 메시지, x 가를 수 없음
            char Place(int i)
            {
                if (InArea(i)) return '0';
                if (layout.By == "article") return marks.FirstOrDefault(m => i >= m.Start && i < m.End)?.Role ?? 'x';
                int m = marks.FindLastIndex(k => k.Start <= i);
                if (m < 0) return 'x';
                return m + 1 < marks.Count || (area >= 0 && i < area) ? marks[m].Role : 'x';
            }

            bool IsLabel(int i) => nodes[i].Type == "Text" && end[i] == i + 1 && Attachment.IsLabel(nodes[i].Name);

            var signs = new Dictionary<char, List<Sign>>();
            List<Sign> At(char place) => signs.TryGetValue(place, out List<Sign>? l) ? l : signs[place] = new List<Sign>();
            int removes = 0, others = 0, covered = 0;
            for (int i = 0; i < n; i++)
            {
                if (skip[i]) continue;
                Conversation.Node x = nodes[i];
                char place = Place(i);
                bool near = place == (area >= 0 ? '0' : 'x'); // 입력창 것일 수 있는 자리
                Match file = FileName.Match(x.Name);
                if (x.Type == "Button" && Remove.IsMatch(x.Name))
                {
                    if (near) { if (file.Success || FileWord.IsMatch(x.Name)) removes++; else others++; }
                    Array.Fill(skip, true, i, end[i] - i);
                    continue;
                }
                bool label = IsLabel(i);
                if (i < covered && !label) continue; // 이미 센 카드의 안쪽

                List<Sign> list = At(place);
                if (label)
                {
                    // 이름 바로 뒤의 형식 표시("PDF")는 같은 파일이다.
                    if (list.Count > 0 && !list[^1].Labeled && list[^1].Shape is "card" or "text") list[^1] = list[^1] with { Labeled = true, Ext = list[^1].Ext ?? x.Name.ToLowerInvariant() };
                    else if (near && i >= covered) list.Add(new Sign(i, "text", "", x.Name.ToLowerInvariant()) { Labeled = true });
                    continue;
                }
                string? ext = file.Success ? file.Groups["ext"].Value.ToLowerInvariant() : null;
                string name = file.Success ? file.Groups["name"].Value.Trim() : "";
                // 이름에 확장자가 없는 카드는 안쪽의 형식 표시를 본다.
                if (ext is null && x.Type == "Button" && Enumerable.Range(i, end[i] - i).Where(IsLabel).ToList() is { Count: 1 } inner)
                    ext = nodes[inner[0]].Name.ToLowerInvariant();
                Sign? sign = null;
                if (x.Type is "Button" or "Group" or "ListItem" or "Custom" or "Image" && ext is not null) sign = new Sign(i, x.Type == "Image" ? "image" : "card", name, ext);
                else if (x.Type is "Button" or "Image" && ImageWord.IsMatch(x.Name)) sign = new Sign(i, "image", "", null);
                else if (x.Type == "Image") sign = new Sign(i, "plain", "", null);
                else if (x.Type == "Text" && end[i] == i + 1 && ext is not null && name.Length == x.Name.Trim().Length) sign = new Sign(i, "text", name, ext);
                if (sign is null) continue;
                covered = end[i];
                // 같은 이름이 카드와 글로 이어서 나오면 하나다. 카드 두 개면 이름이 같아도 둘이다.
                if (list.Count > 0 && sign.Ext is not null && (sign.Shape == "text" || list[^1].Shape == "text") && SameFile(list[^1], sign))
                    list[^1] = (sign.Shape == "text" ? list[^1] : sign) with { Labeled = list[^1].Labeled };
                else list.Add(sign);
            }

            // 보낸 메시지에서는 카드와 이미지만 센다. 글에 적힌 파일 이름은 첨부인지 말인지 모른다.
            List<Sign> sent = At('u').Where(s => s.Shape is "card" or "image").ToList();
            int unplaced = At('u').Count - sent.Count + At('?').Count;
            common = common with
            {
                Sent = marks.Any(m => m.Role == 'u') ? sent.Count : null, SentExts = Exts(sent), InAnswers = At('a').Count(s => s.Shape is "card" or "image"),
            };

            // 입력 영역이 따로 없으면 가를 수 없는 자리의 표시뿐이다. 지울 수 있는 첨부만 있을 때만 입력창 것으로 본다.
            List<Sign> mine = At(area >= 0 ? '0' : 'x');
            if (area >= 0) unplaced += At('x').Count;
            int files = mine.Count(s => s.Shape != "plain");
            common = common with
            {
                Cards = mine.Count(s => s.Shape == "card"), Texts = mine.Count(s => s.Shape == "text"),
                Images = mine.Count(s => s.Shape is "image" or "plain"), Removes = removes, OtherRemoves = others, Unplaced = unplaced,
            };
            string why = amid ? "입력창이 이전 메시지 사이에 있음(수정 칸일 수 있음)"
                : files < mine.Count && removes < mine.Count ? "설명 없는 이미지가 첨부인지 알 수 없음"
                : others > Math.Max(0, files - removes) ? "무엇을 지우는지 모르는 제거 버튼이 있음"
                : area < 0 && mine.Count > removes ? "이전 메시지의 첨부와 구분할 수 없음"
                : "";
            // 가를 수 없는 표시가 남으면 이전 메시지 쪽 수도 확실하지 않다.
            if (why.Length > 0 && area < 0 && mine.Count > 0) return common with { Reason = why, Unplaced = unplaced + mine.Count, Sent = null, SentExts = "" };
            if (why.Length > 0) return common with { Reason = why };
            return common with { Composer = Math.Max(files, removes), ComposerExts = Exts(mine) };
        }

        // "PDF"처럼 형식만 적힌 글.
        internal static bool IsLabel(string s) => s.Length > 1 && s == s.ToUpperInvariant() && Known.Contains(s.ToLowerInvariant());

        private static bool IsMain(Conversation.Node x) => x.Type == "Group" && x.Kind is "main" or "기본";

        // 줄여 쓴 이름("보고…pdf")은 앞부분과 확장자로 비교한다.
        private static bool SameFile(Sign a, Sign b)
        {
            if (a.Ext != b.Ext) return false;
            if (string.Equals(a.Name, b.Name, StringComparison.OrdinalIgnoreCase)) return true;
            (string shorter, string longer) = a.Name.Contains('…') || a.Name.Contains("...") ? (a.Name, b.Name) : (b.Name, a.Name);
            int cut = shorter.IndexOf('…') is var c && c >= 0 ? c : shorter.IndexOf("...", StringComparison.Ordinal);
            return cut > 0 && longer.StartsWith(shorter.Substring(0, cut), StringComparison.OrdinalIgnoreCase);
        }

        private static string Exts(IEnumerable<Sign> signs) => string.Join(", ", signs.Where(s => s.Ext is not null)
            .GroupBy(s => s.Ext!).OrderBy(g => g.Key, StringComparer.Ordinal).Select(g => g.Key + " " + g.Count()));

        private static void Print(string target, Found f, bool stable, long ms)
        {
            static string Or(string s) => s.Length == 0 ? "읽히지 않음" : s;
            Console.WriteLine("첨부 조사 결과 (파일 이름과 본문은 표시하지 않음):");
            Line("대상", target);
            Line("입력창 첨부", f.Composer is not { } c ? "알 수 없음 (" + f.Reason + ")" : c == 0 ? "첨부 표시를 찾지 못함 (없거나 읽히지 않음)" : c + "개 (추정)");
            Line("확장자", f.Composer is null ? "알 수 없음" : f.Composer == 0 ? "없음" : Or(f.ComposerExts));
            Line("첨부 표시 종류", "파일 카드 " + f.Cards + ", 파일 이름 글 " + f.Texts + ", 이미지 " + f.Images + ", 첨부 제거 버튼 " + f.Removes + ", 다른 제거 버튼 " + f.OtherRemoves);
            Line("이전 메시지 첨부", f.Sent is not { } s ? "알 수 없음 (보낸 메시지를 찾지 못했거나 입력창 첨부와 구분할 수 없음)" : s + "개 (추정" + (s > 0 ? ", 확장자 " + Or(f.SentExts) : "") + ")");
            Line("AI 답변 쪽 표시", f.InAnswers + "개 (첨부로 세지 않음)");
            Line("구분할 수 없는 표시", f.Unplaced + "개");
            Line("찾은 메시지", f.Messages + "개 (추정)");
            Line("읽기 시간", ms + "ms" + (stable ? "" : " (읽을 때마다 결과가 달라짐, 다시 실행해 보세요)"));
            Console.WriteLine();
            Console.WriteLine("화면의 표시만 읽었습니다. 파일을 열거나 내려받지 않았고 입력창·포커스를 바꾸지 않았습니다. 저장하거나 전송하지 않았습니다.");
        }

        // 앱이 250ms 마다 쓰는 판정과 걸린 시간. ChatGPT 앱에서만 쓴다.
        private static void PrintApp()
        {
            Target t = Uia.ResolveFocused();
            if (!t.Allowed.ReadsAttachments) { Line("앱 판정", "모름 (이 대상에서는 첨부를 보지 않음)"); return; }
            var watch = new AttachmentWatch(t.Element);
            double Ms(out AttachmentCount? count)
            {
                var clock = System.Diagnostics.Stopwatch.StartNew();
                count = watch.Read();
                return clock.Elapsed.TotalMilliseconds;
            }
            double first = Ms(out AttachmentCount? c), again = Ms(out _);
            Line("앱 판정", c is null ? "모름 (" + watch.Reason + ")" : "이미지 " + c.Image + ", PDF " + c.Pdf + ", 기타 " + c.Other);
            Line("앱 판정 시간", "처음 " + first.ToString("0") + "ms, 바뀌지 않았을 때 " + again.ToString("0") + "ms");
        }

        private static void Line(string label, string value) => Console.WriteLine("  " + label + ": " + value);
    }
}

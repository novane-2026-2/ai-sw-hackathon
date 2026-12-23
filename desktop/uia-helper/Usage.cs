using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace GhostUia
{
    // 토큰 사용량 읽기(읽기 전용): 사용자가 직접 보낸 /context 의 결과가 화면에 있으면 숫자만 읽는다.
    //
    //  - 사람이 inspect-usage 를 실행했을 때, 또는 앱이 새 초안에서 한 번 물었을 때(serve 의 usage, Claude 앱만) 읽는다.
    //    /context 를 대신 보내지 않는다.
    //  - 대화 글은 찾는 동안만 메모리에 둔다. 밖으로는 숫자와 정해 둔 판정 문구만 내보낸다.
    //  - 결과 모양으로 찾는다. "Tokens: 사용 / 최대 (비율%)" 줄과 Messages 줄이 같은 결과에 모두 있고 비율도 맞아야 한다.
    //    메시지를 구분하지 못해도 된다. 긴 대화에서는 화면 근처만 읽혀 /context 를 보낸 글이 안 보일 수 있다.
    //  - 사용자 글에 적힌 숫자, 코드 블록, 다른 질문에 답한 예시는 쓰지 않는다. 확실하지 않으면 모름이다.
    //  - 결과가 읽히지 않으면 "찾지 못함"으로 따로 알린다(화면 밖으로 밀렸으면 다시 보내야 한다).
    //  - 읽은 글자 수로 토큰을 추정하지 않는다.
    //  - ChatGPT 의 /status 는 실제 모양을 모른다. 확인하기 전에는 화면을 읽지 않고 모름으로 둔다.
    internal static class Usage
    {
        internal sealed record Found
        {
            public string Status { get; init; } = "notfound"; // found | unknown(있지만 확실하지 않음) | notfound(읽히는 결과가 없음)
            public string Reason { get; init; } = "";
            public long? Used { get; init; }           // 화면의 반올림된 값(591.5k)에서 계산했다
            public long? Max { get; init; }
            public decimal? Percent { get; init; }
            public long? Messages { get; init; }
            public decimal? MessagesPercent { get; init; }
            public string Age { get; init; } = "";     // latest | earlier(결과 뒤에 대화가 이어짐) | unknown
            public int Texts { get; init; }
        }

        private const string Command = "/context";
        private const string Number = @"((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([kKmM]?)";
        private static readonly Regex TokensLine = new(@"^Tokens:\s*" + Number + @"\s*/\s*" + Number + @"\s*\((\d{1,3}(?:\.\d+)?)%\)$", RegexOptions.CultureInvariant);
        private static readonly Regex Amount = new("^" + Number + "$", RegexOptions.CultureInvariant);
        private static readonly Regex Share = new(@"^(\d{1,3}(?:\.\d+)?)%$", RegexOptions.CultureInvariant);
        private static readonly Regex MessagesRow = new(@"^\|?\s*Messages\s*\|\s*" + Number + @"\s*\|\s*(\d{1,3}(?:\.\d+)?)%\s*\|?$", RegexOptions.CultureInvariant);

        // 한 줄의 글. Block 은 글을 담은 부모, Table 은 표 안인지.
        private sealed record Line(int At, int Block, string Text, bool Code, bool Table);

        internal static bool Run()
        {
            Target t = Uia.ResolveFocused();
            if (t.Allowed.Platform != "claude")
            {
                Print(t.Allowed.Id, new Found { Status = "unknown", Reason = "ChatGPT 의 /status 형식을 아직 확인하지 않아 화면을 읽지 않았음" }, 0);
                return true;
            }
            (string target, Found f, bool stable, long ms) = Conversation.ReadOnce(Read, x => x.Texts > 0);
            if (!stable) f = new Found { Status = "unknown", Reason = "읽을 때마다 결과가 달라짐, 화면이 멈춘 뒤 다시 실행", Texts = f.Texts };
            Print(target, f, ms);
            return true;
        }

        // 앱이 부른다. 실제로 확인한 Claude 앱이 아니면 화면을 읽지 않는다. 대화는 주소 대신 번호로 가른다.
        internal static (Found found, long conversation)? ReadApp(string salt)
        {
            Target t = Uia.ResolveFocused();
            if (t.Allowed.Id != "claude-app") return null;
            Found f = Conversation.ReadNow(t, Read);
            if (f.Texts == 0) f = f with { Status = "unknown", Reason = "화면의 글이 아직 읽히지 않음" };
            return (f, NumberOf(t.Address, salt));
        }

        // salt 는 앱이 실행마다 새로 만든 무작위 값이다. 그래서 번호로 주소를 알아낼 수 없고, 도우미를 다시 띄워도 같은 대화는 같은 번호다.
        internal static long NumberOf(string address, string salt)
        {
            string page = Uri.TryCreate(address, UriKind.Absolute, out Uri? u) ? u.GetLeftPart(UriPartial.Path) : address;
            byte[] hash = HMACSHA256.HashData(Encoding.UTF8.GetBytes(salt), Encoding.UTF8.GetBytes(page));
            return BitConverter.ToInt64(hash, 0) & 0xFFFF_FFFF_FFFFL; // JS 가 정확히 다루는 정수 범위
        }

        internal static Found Read(IReadOnlyList<Conversation.Node> nodes)
        {
            Conversation.Layout layout = Conversation.Split(nodes);
            List<Conversation.Mark> marks = layout.Marks;
            int input = Enumerable.Range(0, nodes.Count).Where(i => nodes[i].IsInput).DefaultIfEmpty(nodes.Count).First();
            List<Line> lines = Lines(nodes, layout);
            var none = new Found { Texts = lines.Count };
            Found Unknown(string reason) => none with { Status = "unknown", Reason = reason };

            // 아래에서 위로 본다. 결과가 아닌 것이 분명하면 넘어가고, 애매하면 더 위의 옛 결과로 대신하지 않고 모름으로 둔다.
            for (int i = lines.Count - 1; i >= 0; i--)
            {
                if (lines[i].Code) continue;
                int m = MessageAt(layout, lines[i].At);
                bool user = m >= 0 && marks[m].Role == 'u';
                if (lines[i].Text == Command && (m < 0 || (user && Said(lines, layout, m)[0] == lines[i])))
                    return none with { Reason = "가장 아래 /context 의 결과가 읽히지 않음" };
                if (!lines[i].Text.StartsWith("Tokens:", StringComparison.Ordinal)) continue;

                // 같은 결과의 범위: 다음 메시지나 다음 /context 전까지.
                int stop = i + 1;
                while (stop < lines.Count && MessageAt(layout, lines[stop].At) == m && lines[stop].Text != Command) stop++;
                List<Line> rest = lines.GetRange(i, stop - i);
                bool table = rest.Any(l => l.Table);
                // 사용자 글에는 표가 그려지지 않는다. 명령 결과가 사용자 메시지에 이어 붙은 화면이면 첫 줄이 /context 다.
                if (user && !(table && Said(lines, layout, m)[0].Text == Command)) continue;
                // 바로 앞 질문이 읽혔는데 /context 가 아니면 답변 속 예시다.
                if (m > 0 && marks[m].Role == 'a' && marks[m - 1].Role == 'u' && !(Said(lines, layout, m - 1) is { Count: 1 } said && said[0].Text == Command)) continue;

                Line first = lines.First(l => l.Block == lines[i].Block);
                if (first != lines[i] && !first.Text.StartsWith("Model:", StringComparison.Ordinal)) return Unknown("Tokens 줄이 문장 안에 있음");
                (Match? tokens, int after) = TokensAt(rest);
                if (tokens is null) return Unknown("Tokens 줄의 형식이 알려진 것과 다름");
                long used = Tokens(tokens.Groups[1].Value, tokens.Groups[2].Value), max = Tokens(tokens.Groups[3].Value, tokens.Groups[4].Value);
                decimal percent = Decimal(tokens.Groups[5].Value);
                if (!Agrees(used, max, percent)) return Unknown("사용량과 비율이 서로 맞지 않음");

                List<(long tokens, decimal percent, int end)> rows = MessagesRows(rest, after, table);
                if (rows.Count != 1) return Unknown(rows.Count == 0 ? "같은 결과 안에 Messages 줄이 없음" : "Messages 줄이 여러 개임");
                if (!Agrees(rows[0].tokens, max, rows[0].percent) || rows[0].tokens > used) return Unknown("Messages 숫자가 전체와 맞지 않음");
                // 표도 없고 누가 쓴 글인지도 모르면 사용자가 붙여 넣은 글일 수 있다.
                if (!table && !(m >= 0 && marks[m].Role == 'a')) return Unknown("사용자가 적은 글인지 결과인지 구분할 수 없음");
                return none with
                {
                    Status = "found", Used = used, Max = max, Percent = percent, Messages = rows[0].tokens, MessagesPercent = rows[0].percent,
                    Age = Age(layout, m, rest[rows[0].end].At, lines, input),
                };
            }
            return none with { Reason = "읽히는 /context 결과가 없음" };
        }

        // 요소가 들어 있는 메시지의 순서. 모르면 -1.
        private static int MessageAt(Conversation.Layout layout, int at) => layout.By == "article"
            ? layout.Marks.FindIndex(m => at >= m.Start && at < m.End) : layout.Marks.FindLastIndex(m => m.Start <= at);

        private static List<Line> Said(List<Line> lines, Conversation.Layout layout, int m) => lines.Where(l => MessageAt(layout, l.At) == m).ToList();

        // 뒤에 대화가 이어졌는지. 메시지를 구분하지 못하면 결과 뒤에 다른 글이 하나도 없을 때만 마지막이라고 한다.
        private static string Age(Conversation.Layout layout, int m, int end, List<Line> lines, int input)
        {
            if (m >= 0 && m + 1 < layout.Marks.Count) return "earlier";
            bool more = layout.Hidden.Any(h => h.Start > end) || layout.Articles.Any(a => a.Start > end)
                || (m < 0 && lines.Any(l => l.At > end && l.At < input && !l.Table));
            return more ? "unknown" : "latest";
        }

        // 첫 줄부터 같은 문단의 글을 이어 "Tokens: ..." 를 읽는다. 뒤에 다른 글이 붙어 있으면 설명 문장일 수 있어 읽지 않는다.
        private static (Match? match, int after) TokensAt(List<Line> rest)
        {
            string joined = "";
            for (int j = 0; j < rest.Count && j < 10 && rest[j].Block == rest[0].Block; j++)
            {
                joined = (joined + " " + rest[j].Text).Trim();
                Match m = TokensLine.Match(joined);
                if (!m.Success) continue;
                bool alone = j + 1 >= rest.Count || rest[j + 1].Block != rest[0].Block || MessagesRow.IsMatch(rest[j + 1].Text);
                return alone ? (m, j + 1) : (null, 0);
            }
            return (null, 0);
        }

        private static List<(long tokens, decimal percent, int end)> MessagesRows(List<Line> rest, int from, bool table)
        {
            var rows = new List<(long, decimal, int)>();
            for (int i = from; i < rest.Count; i++)
            {
                if (rest[i].Code || (table && !rest[i].Table)) continue;
                Match row = MessagesRow.Match(rest[i].Text);
                if (row.Success) { rows.Add((Tokens(row.Groups[1].Value, row.Groups[2].Value), Decimal(row.Groups[3].Value), i)); continue; }
                if (rest[i].Text != "Messages" || i + 2 >= rest.Count) continue;
                Match a = Amount.Match(rest[i + 1].Text), s = Share.Match(rest[i + 2].Text);
                if (a.Success && s.Success) rows.Add((Tokens(a.Groups[1].Value, a.Groups[2].Value), Decimal(s.Groups[1].Value), i + 2));
            }
            return rows;
        }

        // 화면의 값은 반올림돼 있어 1%포인트까지는 같다고 본다.
        private static bool Agrees(long part, long max, decimal percent) => max > 0 && Math.Abs((decimal)part * 100 / max - percent) <= 1m;

        private static long Tokens(string number, string unit) =>
            (long)Math.Round(Decimal(number) * (unit.ToLowerInvariant() switch { "k" => 1_000m, "m" => 1_000_000m, _ => 1m }));

        private static decimal Decimal(string s) => decimal.TryParse(s, NumberStyles.AllowDecimalPoint | NumberStyles.AllowThousands, CultureInfo.InvariantCulture, out decimal d) && d < 1_000_000_000_000m ? d : 0;

        // 잎에 있는 글만 줄 단위로 나눈다. 입력창·버튼·메뉴와 화면 밖 역할 제목은 뺀다.
        private static List<Line> Lines(IReadOnlyList<Conversation.Node> nodes, Conversation.Layout layout)
        {
            int n = nodes.Count;
            int[] end = layout.End;
            var skip = new bool[n];
            var code = new bool[n];
            var table = new bool[n];
            var block = new int[n];
            foreach (Conversation.Mark h in layout.Hidden) Array.Fill(skip, true, h.Start, h.End - h.Start);
            var lines = new List<Line>();
            var parents = new Stack<int>();
            for (int i = 0; i < n; i++)
            {
                Conversation.Node x = nodes[i];
                while (parents.Count > 0 && end[parents.Peek()] <= i) parents.Pop();
                if (x.IsInput || x.Type == "Button" || x.Kind is "navigation" or "탐색") Array.Fill(skip, true, i, end[i] - i);
                if (x.Type == "Edit" || x.Kind is "code" or "코드" || x.Class.Split(' ').Any(c => c.StartsWith("language-", StringComparison.Ordinal) || c.StartsWith("code-block", StringComparison.Ordinal)))
                    Array.Fill(code, true, i, end[i] - i);
                if (x.Type is "Table" or "DataGrid") Array.Fill(table, true, i, end[i] - i);
                // 굵은 글씨처럼 글 안에 든 묶음은 문단이 아니다.
                if (end[i] > i + 1) { if (x.Type != "Text" || x.Kind is "heading" or "제목") parents.Push(i); continue; }
                if (skip[i] || x.Type != "Text") continue;
                foreach (string part in x.Name.Split('\n'))
                    if (Uia.NormalizeForEmpty(part) is { Length: > 0 } text)
                        lines.Add(new Line(i, parents.Count > 0 ? parents.Peek() : -1, text, code[i], table[i]));
            }
            return lines;
        }

        private static void Print(string target, Found f, long ms)
        {
            static string N(long? v) => v?.ToString("N0", CultureInfo.InvariantCulture) ?? "모름";
            static string P(decimal? v) => v is null ? "모름" : v.Value.ToString("0.##", CultureInfo.InvariantCulture) + "%";
            Console.WriteLine("토큰 사용량 (대화 글은 표시하지 않음):");
            Show("대상", target);
            Show("결과", f.Status == "found" ? "읽음" : f.Status == "unknown" ? "모름 (" + f.Reason + ")" : "찾지 못함 (" + f.Reason + ")");
            Show("전체 사용량", N(f.Used));
            Show("최대", N(f.Max));
            Show("비율", P(f.Percent));
            Show("Messages", f.Messages is null ? "모름" : N(f.Messages) + " (" + P(f.MessagesPercent) + ")");
            Show("측정 시점", f.Age == "latest" ? "마지막 측정값" : f.Age == "earlier" ? "이전 측정값 (결과 뒤에 대화가 이어짐)" : f.Used is null ? "모름" : "모름 (결과 뒤에 대화가 이어졌는지 확인할 수 없음)");
            Show("읽기 시간", ms + "ms");
            Console.WriteLine();
            if (f.Status == "notfound") Console.WriteLine("결과가 화면 밖으로 밀렸을 수 있습니다. /context 를 직접 다시 보낸 뒤 실행하세요.");
            Console.WriteLine("화면의 숫자는 반올림된 값입니다. 읽기만 했고 /context 나 /status 를 보내지 않았습니다. 저장하거나 전송하지 않았습니다.");
        }

        private static void Show(string label, string value) => Console.WriteLine("  " + label + ": " + value);
    }
}

using System;
using System.Linq;
using System.Text;
using System.Text.Json;

namespace GhostUia
{
    // 자동 시험용(npm test): 허용 판단과 빈 입력창 판단에 가짜 값을 넣어 본다.
    // 화면이나 입력창에 접근하지 않고, 여기서 나온 결과로는 아무 데도 쓸 수 없다.
    //   {"kind":"target","process":"claude","url":"https://claude.ai/x","file":"C:\\...\\a.exe","controlType":..,"automationId":..,"className":..}
    //     file 이 있으면 그 파일의 실제 서명을 본다. 없으면 "signer"(유효한 서명자로 가정)를 쓴다.
    //   {"kind":"conversation","nodes":[{"d":0,"t":"Group","k":"article","c":"클래스","n":"글","off":true,"input":false,"scroll":50}]}
    //   {"kind":"attachment","nodes":[위와 같음]}
    //   {"kind":"empty","text":"..","name":"..","help":".."}
    internal static class Classify
    {
        internal static int Run()
        {
            Console.InputEncoding = new UTF8Encoding(false);
            string? line;
            while ((line = Console.In.ReadLine()) != null)
            {
                using JsonDocument doc = JsonDocument.Parse(line);
                JsonElement r = doc.RootElement;
                string? S(string name) => r.TryGetProperty(name, out JsonElement e) ? e.GetString() : null;
                object reply;
                if (S("kind") == "empty")
                {
                    DraftRead d = Uia.Judge(S("text") ?? "", "test", S("name") ?? "", S("help") ?? "");
                    reply = new { empty = d.Empty, placeholder = d.PlaceholderSource != null };
                }
                else if (S("kind") == "conversation")
                {
                    reply = Conversation.Measure(r.GetProperty("nodes").EnumerateArray().Select(Node).ToList());
                }
                else if (S("kind") == "attachment")
                {
                    reply = Attachment.Measure(r.GetProperty("nodes").EnumerateArray().Select(Node).ToList());
                }
                else
                {
                    Uri? u = S("url") is { } url ? new Uri(url) : null;
                    var o = new Observed(S("process") ?? "", u?.Scheme, u?.Host, S("controlType") ?? "", S("automationId") ?? "", S("className") ?? "", S("name") ?? "");
                    SignerInfo Signer() => S("file") is { } file ? Signature.OfFile(file)
                        : S("signer") is { } name ? new SignerInfo(name, true, "") : SignerInfo.None("없음");
                    AllowedTarget? t = Targets.Match(o, Signer, out string reason);
                    reply = new { target = t?.Id, platform = t?.Platform, mayWrite = t?.MayWrite(o.Name, false, out _) ?? false, reason };
                }
                Console.WriteLine(JsonSerializer.Serialize(reply));
            }
            return 0;
        }

        private static Conversation.Node Node(JsonElement e)
        {
            string S(string name) => e.TryGetProperty(name, out JsonElement v) ? v.GetString() ?? "" : "";
            bool B(string name) => e.TryGetProperty(name, out JsonElement v) && v.GetBoolean();
            return new Conversation.Node(e.GetProperty("d").GetInt32(), S("t"), S("k"), S("c"), S("n"), B("off"), B("input"),
                e.TryGetProperty("scroll", out JsonElement s) ? s.GetDouble() : null);
        }
    }
}

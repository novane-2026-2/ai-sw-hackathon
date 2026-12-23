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
    //   {"kind":"clues","name":"..","edits":1,"index":0,"levels":[{"e":{요소},"before":[요소],"after":[요소],"buttons":[요소]}]}  요소: {"t":"Group","k":"main","i":"id","c":"클래스","n":"이름"}
    //     "path":[{"c":"클래스","i":"id"}], "box":["버튼 이름"], "around":[..], "complete":true 로 입력창 주변 구조를 준다. 없으면 못 읽은 것이다.
    //   {"kind":"composer", 위와 같은 구조} → 판정과 이유
    //   {"kind":"reuse","sameName":true,"sameEmpty":true,"allowed":true,"age":0} → 앞서 읽은 판정을 다시 쓰는지
    //   {"kind":"attachment","nodes":[위와 같음]}
    //   {"kind":"attached","surfaces":[[첨부 상자 안의 요소]],"body":[입력창 상자 안의 요소],"stray":false} · {"kind":"siblings","children":["형제 클래스"],"body":1} · {"kind":"box","path":["부모 클래스"]} · {"kind":"reread","same":true,"known":true,"age":0}
    //   {"kind":"usage","nodes":[위와 같음]}
    //   {"kind":"conversationNumber","salt":"..","urls":["https://.."]} → 대화 번호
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
                else if (S("kind") == "composer")
                {
                    (Composer.Verdict verdict, string why) = Composer.Judge(Around(r));
                    reply = new { verdict = verdict.ToString(), reason = why };
                }
                else if (S("kind") == "reuse")
                {
                    reply = new { reuse = Target.CanReuse(r.GetProperty("sameName").GetBoolean(), r.GetProperty("sameEmpty").GetBoolean(), r.GetProperty("allowed").GetBoolean(), r.GetProperty("age").GetInt64()) };
                }
                else if (S("kind") == "clues")
                {
                    InputClues.Item[] Items(JsonElement e, string key) => e.TryGetProperty(key, out JsonElement v) ? v.EnumerateArray().Select(Item).ToArray() : Array.Empty<InputClues.Item>();
                    InputClues.Level[] levels = r.GetProperty("levels").EnumerateArray()
                        .Select(l => new InputClues.Level(Item(l.GetProperty("e")), Items(l, "before"), Items(l, "after"), Items(l, "buttons"))).ToArray();
                    reply = InputClues.Describe(new InputClues.Surroundings(S("name") ?? "", r.GetProperty("edits").GetInt32(), r.GetProperty("index").GetInt32(), levels)).ToList();
                }
                else if (S("kind") == "conversation")
                {
                    reply = Conversation.Measure(r.GetProperty("nodes").EnumerateArray().Select(Node).ToList());
                }
                else if (S("kind") == "usage")
                {
                    reply = Usage.Read(r.GetProperty("nodes").EnumerateArray().Select(Node).ToList());
                }
                else if (S("kind") == "conversationNumber")
                {
                    reply = r.GetProperty("urls").EnumerateArray().Select(x => Usage.NumberOf(x.GetString() ?? "", S("salt") ?? "")).ToList();
                }
                else if (S("kind") == "attached")
                {
                    (AttachmentCount? count, string why) = AttachmentWatch.Count(
                        r.GetProperty("surfaces").EnumerateArray().Select(x => x.EnumerateArray().Select(Node).ToList()).ToList(),
                        r.GetProperty("body").EnumerateArray().Select(Node).ToList(), r.TryGetProperty("stray", out JsonElement st) && st.GetBoolean());
                    reply = new { count, reason = why };
                }
                else if (S("kind") == "box")
                {
                    reply = new { index = AttachmentWatch.BodyIndex(r.GetProperty("path").EnumerateArray().Select(c => (c.GetString() ?? "", "")).ToList()) };
                }
                else if (S("kind") == "siblings")
                {
                    (System.Collections.Generic.List<int> found, bool stray) = AttachmentWatch.SurfaceIndexes(r.GetProperty("children").EnumerateArray().Select(c => (true, c.GetString() ?? "")).ToList(), r.GetProperty("body").GetInt32());
                    reply = new { found, stray };
                }
                else if (S("kind") == "reread")
                {
                    reply = new { read = AttachmentWatch.NeedsRead(r.GetProperty("same").GetBoolean(), r.GetProperty("known").GetBoolean(), r.GetProperty("age").GetInt64()) };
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
                    reply = new { target = t?.Id, platform = t?.Platform, mayWrite = t?.MayWrite(o.Name, false, () => Composer.Judge(Around(r)), out _) ?? false, reason };
                }
                Console.WriteLine(JsonSerializer.Serialize(reply));
            }
            return 0;
        }

        private static Composer.Structure? Around(JsonElement r)
        {
            if (!r.TryGetProperty("path", out JsonElement path)) return null;
            string[] Names(string key) => r.TryGetProperty(key, out JsonElement v) ? v.EnumerateArray().Select(x => x.GetString() ?? "").ToArray() : Array.Empty<string>();
            return new Composer.Structure(path.EnumerateArray().Select(Item).Select(x => (x.Class, x.Id)).ToList(), r.GetProperty("complete").GetBoolean(), Names("box"), Names("around"));
        }

        private static InputClues.Item Item(JsonElement e)
        {
            string S(string name) => e.TryGetProperty(name, out JsonElement v) ? v.GetString() ?? "" : "";
            return new InputClues.Item(S("t"), S("k"), S("i"), S("c"), S("n"));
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

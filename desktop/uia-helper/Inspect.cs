using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Windows.Automation;

namespace GhostUia
{
    // 조사 전용: 지금 포커스된 요소가 무엇이고 읽기·쓰기를 지원하는지 보여 준다. 어떤 앱이든 볼 수 있다.
    //
    //  - 아무것도 바꾸지 않는다. 이 파일은 쓰기·포커스 이동·키 입력을 부르지 않는다(테스트로 확인).
    //  - 적용 허용 대상과 무관하다. 허용은 Uia.ResolveFocused(크롬의 https://chatgpt.com)만 정한다.
    //  - 입력창 글, 요소 이름(Name: 글이나 제목이 들어 있을 수 있음), 전체 주소, 파일 경로는 표시하지 않는다.
    internal static class Inspect
    {
        private const int Attempts = 4;

        internal static bool Run()
        {
            AutomationElement? el = FocusedInput();
            if (el is null)
            {
                Console.Error.WriteLine("포커스된 요소를 찾지 못했습니다. 입력창을 클릭했는지 확인하세요. 관리자 권한으로 실행한 앱은 볼 수 없습니다.");
                return false;
            }

            Console.WriteLine("포커스된 요소 조사 결과 (글과 전체 주소는 표시하지 않음):");
            Line("프로세스", Uia.SafeProcessName(el));
            Line("서명자", Signer(el));
            Line("웹 호스트", WebHost(el));
            Line("요소 종류", Uia.SafeControlType(el));
            Line("AutomationId", Label(Uia.SafeAutomationId(el)));
            Line("ClassName", Label(Uia.SafeClassName(el)));
            Line("읽기", Readable(el));
            Line("쓰기", Writable(el));
            Console.WriteLine();
            Console.WriteLine("확인만 했고 아무것도 바꾸지 않았습니다. GHOST 가 실제로 적용하는 대상은 크롬의 chatgpt.com 뿐입니다.");
            return true;
        }

        private static void Line(string label, string value) => Console.WriteLine("  " + label + ": " + value);

        // Chromium 계열 앱은 처음 물어본 뒤에야 접근성 정보를 만든다. 입력 요소가 안 보이면 잠깐 뒤 다시 본다.
        private static AutomationElement? FocusedInput()
        {
            AutomationElement? el = null;
            for (int i = 0; i < Attempts; i++)
            {
                if (i > 0) Thread.Sleep(500);
                try
                {
                    el = AutomationElement.FocusedElement;
                    if (el is null) continue;
                    if (el.Current.ControlType.Id != ControlType.Document.Id
                        && (el.TryGetCurrentPattern(TextPattern.Pattern, out _) || el.TryGetCurrentPattern(ValuePattern.Pattern, out _)))
                        return el;
                }
                catch (Exception ex) when (IsUiaError(ex)) { el = null; }
            }
            return el;
        }

        private static string WebHost(AutomationElement el)
        {
            try
            {
                (AutomationElement doc, string url)? web = Uia.FindWebDocument(el);
                return web is not null && Uri.TryCreate(web.Value.url, UriKind.Absolute, out Uri? u) && u.Host.Length > 0
                    ? u.Host : "(웹 주소가 읽히지 않음)";
            }
            catch (Exception ex) when (IsUiaError(ex)) { return "(웹 주소가 읽히지 않음)"; }
        }

        // 읽히는지만 본다. 읽은 값은 있는지 없는지만 확인하고 버린다. 암호란은 읽지 않는다.
        private static string Readable(AutomationElement el)
        {
            try
            {
                if (el.Current.IsPassword) return "확인 안 함 (암호 입력란)";
                if (el.TryGetCurrentPattern(TextPattern.Pattern, out object? t) && t is TextPattern tp)
                    return Yes("TextPattern", tp.DocumentRange.GetText(1).Length > 0);
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out object? v) && v is ValuePattern vp)
                    return Yes("ValuePattern", !string.IsNullOrEmpty(vp.Current.Value));
                return "불가 (TextPattern·ValuePattern 없음)";
            }
            catch (Exception ex) when (IsUiaError(ex)) { return "불가 (읽는 중 오류)"; }

            static string Yes(string how, bool any) => "가능 (" + how + ", 읽힌 글 " + (any ? "있음" : "없음") + ")";
        }

        // 앱이 알려 주는 상태만 본다. 실제로 써 보지 않으므로 써지는지는 장담하지 못한다.
        private static string Writable(AutomationElement el)
        {
            try
            {
                if (el.Current.IsPassword) return "확인 안 함 (암호 입력란)";
                if (!el.Current.IsEnabled) return "불가 (비활성 요소)";
                return Uia.CanWrite(el, out string reason) ? "가능하다고 표시됨 (ValuePattern, 실제로 써 보지는 않음)" : "불가 (" + reason + ")";
            }
            catch (Exception ex) when (IsUiaError(ex)) { return "확인 실패"; }
        }

        // 앱이 정한 식별자다. 한 줄로 만들고 길이를 제한하며, 주소가 들어 있으면 숨긴다.
        private static string Label(string s)
        {
            if (s.Length == 0) return "(없음)";
            if (s.Contains("://", StringComparison.Ordinal)) return "(주소가 들어 있어 숨김)";
            var sb = new StringBuilder();
            foreach (char c in s.Length > 200 ? s.Substring(0, 200) : s) sb.Append(char.IsControl(c) ? ' ' : c);
            return "\"" + sb + "\"" + (s.Length > 200 ? " (뒤 생략)" : "");
        }

        private static bool IsUiaError(Exception ex) =>
            ex is ElementNotAvailableException || ex is COMException || ex is InvalidOperationException
            || ex is UnauthorizedAccessException || ex is TimeoutException;

        // ---- 실행 파일 서명 --------------------------------------------------

        private static string Signer(AutomationElement el)
        {
            string? path;
            try { path = ExecutablePath(el.Current.ProcessId); }
            catch (Exception ex) when (IsUiaError(ex)) { path = null; }
            if (path is null) return "(실행 파일을 확인할 수 없음)";

            string name;
            try
            {
#pragma warning disable SYSLIB0057 // 서명된 파일에서 인증서를 꺼내는 대체 API 가 없다. 유효성은 아래 WinVerifyTrust 로 본다.
                using var signed = X509Certificate.CreateFromSignedFile(path);
#pragma warning restore SYSLIB0057
                using var cert = new X509Certificate2(signed);
                name = cert.GetNameInfo(X509NameType.SimpleName, false);
            }
            catch (CryptographicException) { return "(파일에 내장된 서명 없음. 윈도우 기본 앱·스토어 앱은 다른 방식으로 서명됐을 수 있음)"; }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException) { return "(서명을 읽을 수 없음)"; }

            int hr = VerifySignature(path);
            return Label(name) + (hr == 0 ? " (서명 유효)" : " (서명 확인 실패 0x" + hr.ToString("X8") + ", 이름을 믿지 마세요)");
        }

        private static string? ExecutablePath(int pid)
        {
            IntPtr h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
            if (h == IntPtr.Zero) return null;
            try
            {
                var sb = new StringBuilder(32768);
                int size = sb.Capacity;
                return QueryFullProcessImageName(h, 0, sb, ref size) ? sb.ToString() : null;
            }
            finally { CloseHandle(h); }
        }

        // 0 이면 유효. 창을 띄우거나 네트워크로 폐기 여부를 조회하지 않는다.
        private static int VerifySignature(string path)
        {
            var file = new WINTRUST_FILE_INFO { cbStruct = Marshal.SizeOf<WINTRUST_FILE_INFO>(), pcwszFilePath = path };
            IntPtr pFile = Marshal.AllocHGlobal(file.cbStruct);
            try
            {
                Marshal.StructureToPtr(file, pFile, false);
                var data = new WINTRUST_DATA
                {
                    cbStruct = Marshal.SizeOf<WINTRUST_DATA>(),
                    dwUIChoice = 2,          // WTD_UI_NONE
                    dwUnionChoice = 1,       // WTD_CHOICE_FILE
                    pFile = pFile,
                    dwStateAction = 1,       // WTD_STATEACTION_VERIFY
                    dwProvFlags = 0x1010,    // CACHE_ONLY_URL_RETRIEVAL | REVOCATION_CHECK_NONE
                };
                var action = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE"); // WINTRUST_ACTION_GENERIC_VERIFY_V2
                int hr = WinVerifyTrust(new IntPtr(-1), ref action, ref data);
                data.dwStateAction = 2;      // WTD_STATEACTION_CLOSE
                WinVerifyTrust(new IntPtr(-1), ref action, ref data);
                return hr;
            }
            finally
            {
                Marshal.DestroyStructure<WINTRUST_FILE_INFO>(pFile);
                Marshal.FreeHGlobal(pFile);
            }
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct WINTRUST_FILE_INFO
        {
            public int cbStruct;
            [MarshalAs(UnmanagedType.LPWStr)] public string pcwszFilePath;
            public IntPtr hFile, pgKnownSubject;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct WINTRUST_DATA
        {
            public int cbStruct;
            public IntPtr pPolicyCallbackData, pSIPClientData;
            public int dwUIChoice, fdwRevocationChecks, dwUnionChoice;
            public IntPtr pFile;
            public int dwStateAction;
            public IntPtr hWVTStateData, pwszURLReference;
            public int dwProvFlags, dwUIContext;
            public IntPtr pSignatureSettings;
        }

        [DllImport("wintrust.dll")]
        private static extern int WinVerifyTrust(IntPtr hwnd, ref Guid action, ref WINTRUST_DATA data);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(int access, bool inherit, int pid);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder path, ref int size);
        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);
    }
}

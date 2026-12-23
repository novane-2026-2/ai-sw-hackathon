using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;

namespace GhostUia
{
    // Name 은 인증서에 적힌 이름이다. Valid=false 면 믿으면 안 된다.
    internal sealed record SignerInfo(string? Name, bool Valid, string Problem)
    {
        internal static SignerInfo None(string problem) => new(null, false, problem);
    }

    // 실행 파일에 내장된 서명의 이름과 유효성. 파일을 읽기만 한다.
    internal static class Signature
    {
        // 실행 중인 파일은 바뀌지 않으므로 같은 프로세스(PID + 시작 시각)는 한 번만 확인한다.
        private static (int pid, long started, SignerInfo info)? _last;

        internal static SignerInfo OfProcess(int pid)
        {
            (string path, long started)? image = Image(pid);
            if (image is null) return SignerInfo.None("실행 파일을 확인할 수 없음");
            if (_last is { } c && c.pid == pid && c.started == image.Value.started) return c.info;
            SignerInfo info = OfFile(image.Value.path);
            _last = (pid, image.Value.started, info);
            return info;
        }

        internal static SignerInfo OfFile(string path)
        {
            string name;
            try
            {
#pragma warning disable SYSLIB0057 // 서명된 파일에서 인증서를 꺼내는 대체 API 가 없다. 유효성은 아래 WinVerifyTrust 로 본다.
                using var signed = X509Certificate.CreateFromSignedFile(path);
#pragma warning restore SYSLIB0057
                using var cert = new X509Certificate2(signed);
                name = cert.GetNameInfo(X509NameType.SimpleName, false);
            }
            catch (CryptographicException) { return SignerInfo.None("파일에 내장된 서명 없음. 윈도우 기본 앱·스토어 앱은 다른 방식으로 서명됐을 수 있음"); }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException) { return SignerInfo.None("서명을 읽을 수 없음"); }

            int hr = VerifySignature(path);
            return new SignerInfo(name, hr == 0, hr == 0 ? "" : "서명 확인 실패 0x" + hr.ToString("X8"));
        }

        private static (string path, long started)? Image(int pid)
        {
            IntPtr h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
            if (h == IntPtr.Zero) return null;
            try
            {
                if (!GetProcessTimes(h, out long started, out _, out _, out _)) return null;
                var sb = new StringBuilder(32768);
                int size = sb.Capacity;
                return QueryFullProcessImageName(h, 0, sb, ref size) ? (sb.ToString(), started) : null;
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
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetProcessTimes(IntPtr process, out long creation, out long exit, out long kernel, out long user);
        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);
    }
}

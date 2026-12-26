param(
  [Parameter(Mandatory=$true, Position=0)]
  [ValidateSet('list', 'capture')]
  [string]$Mode,

  [Parameter(Mandatory=$false, Position=1)]
  [string]$TargetHwnd = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -ReferencedAssemblies 'System.Drawing' -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class AdenWin32Capture {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public class WindowInfo {
        public string id { get; set; }
        public string name { get; set; }
        public int width { get; set; }
        public int height { get; set; }
    }

    public class CaptureResult {
        public bool ok { get; set; }
        public string error { get; set; }
        public string dataUrl { get; set; }
        public int width { get; set; }
        public int height { get; set; }
        public bool mostlyBlack { get; set; }
        public string usedFlag { get; set; }
        public string windowName { get; set; }
    }

    private static string GetTitle(IntPtr hWnd) {
        int len = GetWindowTextLength(hWnd);
        if (len <= 0) return "";
        StringBuilder sb = new StringBuilder(len + 1);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString().Trim();
    }

    private static bool TryGetSize(IntPtr hWnd, out int width, out int height) {
        width = 0;
        height = 0;
        RECT r;
        if (!GetWindowRect(hWnd, out r)) return false;
        width = r.Right - r.Left;
        height = r.Bottom - r.Top;
        return width >= 100 && height >= 100;
    }

    public static List<WindowInfo> ListWindows() {
        try { SetProcessDPIAware(); } catch { }
        List<WindowInfo> list = new List<WindowInfo>();
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd)) return true;
            string title = GetTitle(hWnd);
            if (string.IsNullOrEmpty(title)) return true;
            if (title == "Program Manager" || title == "MSCTFIME UI" || title == "Default IME") return true;
            if (title.StartsWith("\u0425\u0440\u043e\u043d\u043e\u043c\u0435\u0442\u0440 \u0410\u0434\u0435\u043d\u0430")) return true;

            int w, h;
            if (IsIconic(hWnd)) {
                w = 0;
                h = 0;
            } else if (!TryGetSize(hWnd, out w, out h)) {
                return true;
            }

            list.Add(new WindowInfo {
                id = "win32:" + hWnd.ToInt64().ToString(),
                name = title.Length > 120 ? title.Substring(0, 120) : title,
                width = w,
                height = h
            });
            return true;
        }, IntPtr.Zero);
        return list;
    }

    private static bool IsMostlyBlack(Bitmap bmp) {
        int stepX = Math.Max(1, bmp.Width / 24);
        int stepY = Math.Max(1, bmp.Height / 24);
        int total = 0;
        int dark = 0;
        for (int y = 0; y < bmp.Height; y += stepY) {
            for (int x = 0; x < bmp.Width; x += stepX) {
                Color c = bmp.GetPixel(x, y);
                total++;
                if (c.R <= 5 && c.G <= 5 && c.B <= 5) {
                    dark++;
                }
            }
        }
        return total > 0 && ((double)dark / (double)total) >= 0.985;
    }

    private static Bitmap RenderWithFlag(IntPtr hWnd, int width, int height, uint flag) {
        Bitmap bmp = new Bitmap(width, height, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(bmp)) {
            g.Clear(Color.Black);
            IntPtr hdc = g.GetHdc();
            try {
                PrintWindow(hWnd, hdc, flag);
            } finally {
                g.ReleaseHdc(hdc);
            }
        }
        return bmp;
    }

    public static CaptureResult Capture(long hwndLong) {
        try { SetProcessDPIAware(); } catch { }
        IntPtr hWnd = new IntPtr(hwndLong);

        if (!IsWindow(hWnd)) {
            return new CaptureResult {
                ok = false,
                error = "\u0412\u044b\u0431\u0440\u0430\u043d\u043d\u043e\u0435 \u043e\u043a\u043d\u043e \u0431\u043e\u043b\u044c\u0448\u0435 \u043d\u0435 \u0441\u0443\u0449\u0435\u0441\u0442\u0432\u0443\u0435\u0442. \u041d\u0430\u0436\u043c\u0438\u0442\u0435 \u00ab\u041e\u0431\u043d\u043e\u0432\u0438\u0442\u044c \u043e\u043a\u043d\u0430\u00bb \u0438 \u0432\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u0437\u0430\u043d\u043e\u0432\u043e."
            };
        }
        if (IsIconic(hWnd)) {
            return new CaptureResult {
                ok = false,
                error = "\u041e\u043a\u043d\u043e \u0438\u0433\u0440\u044b \u0441\u0432\u0451\u0440\u043d\u0443\u0442\u043e \u0432 \u043f\u0430\u043d\u0435\u043b\u044c \u0437\u0430\u0434\u0430\u0447. \u0420\u0430\u0437\u0432\u0435\u0440\u043d\u0438\u0442\u0435 \u0435\u0433\u043e (\u043c\u043e\u0436\u043d\u043e \u043e\u0441\u0442\u0430\u0432\u0438\u0442\u044c \u043d\u0430 \u0437\u0430\u0434\u043d\u0435\u043c \u043f\u043b\u0430\u043d\u0435 \u043f\u043e\u0434 \u0434\u0440\u0443\u0433\u0438\u043c\u0438 \u043e\u043a\u043d\u0430\u043c\u0438)."
            };
        }

        int width, height;
        if (!TryGetSize(hWnd, out width, out height)) {
            return new CaptureResult {
                ok = false,
                error = "\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043f\u043e\u043b\u0443\u0447\u0438\u0442\u044c \u0440\u0430\u0437\u043c\u0435\u0440\u044b \u043e\u043a\u043d\u0430 \u0438\u0433\u0440\u044b."
            };
        }

        string title = GetTitle(hWnd);

        // Try PW_RENDERFULLCONTENT (2) first for hardware-accelerated / DWM windows
        Bitmap bmp = null;
        string usedFlag = "PW_RENDERFULLCONTENT";
        bool black = true;

        try {
            bmp = RenderWithFlag(hWnd, width, height, 2);
            black = IsMostlyBlack(bmp);

            if (black) {
                Bitmap fallback = RenderWithFlag(hWnd, width, height, 0);
                bool fallbackBlack = IsMostlyBlack(fallback);
                if (!fallbackBlack) {
                    bmp.Dispose();
                    bmp = fallback;
                    black = false;
                    usedFlag = "PW_DEFAULT";
                } else {
                    fallback.Dispose();
                }
            }

            using (MemoryStream ms = new MemoryStream()) {
                bmp.Save(ms, ImageFormat.Png);
                string base64 = Convert.ToBase64String(ms.ToArray());
                return new CaptureResult {
                    ok = true,
                    dataUrl = "data:image/png;base64," + base64,
                    width = width,
                    height = height,
                    mostlyBlack = black,
                    usedFlag = usedFlag,
                    windowName = title
                };
            }
        } finally {
            if (bmp != null) bmp.Dispose();
        }
    }
}
'@

if ($Mode -eq 'list') {
  $windows = [AdenWin32Capture]::ListWindows()
  $json = ConvertTo-Json -InputObject @($windows) -Compress -Depth 3
  [Console]::Write($json)
  exit 0
}

if ($Mode -eq 'capture') {
  if ($TargetHwnd -notmatch '^\d{1,20}$') {
    $err = @{ ok = $false; error = 'Invalid HWND' } | ConvertTo-Json -Compress
    [Console]::Write($err)
    exit 0
  }
  $hwndLong = [long]$TargetHwnd
  $result = [AdenWin32Capture]::Capture($hwndLong)
  $json = ConvertTo-Json -InputObject $result -Compress -Depth 3
  [Console]::Write($json)
  exit 0
}

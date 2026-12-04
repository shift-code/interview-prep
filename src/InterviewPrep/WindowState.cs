using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Win32;

namespace InterviewPrep;

/// <summary>
/// Window placement and last theme, persisted as JSON next to the other app data
/// (%LOCALAPPDATA%\InterviewPrep\window.json). Coordinates are the Win32 "normal" (restored) rectangle
/// in physical pixels, as returned by GetWindowPlacement, so they survive DPI and multi-monitor setups.
/// </summary>
public sealed class WindowSettings
{
    public int Left { get; set; }
    public int Top { get; set; }
    public int Right { get; set; }
    public int Bottom { get; set; }
    public bool HasPlacement { get; set; }
    public bool Maximized { get; set; }
    public bool? Dark { get; set; }

    private static string FilePath(string dir) => Path.Combine(dir, "window.json");

    public static WindowSettings Load(string dir)
    {
        try
        {
            var path = FilePath(dir);
            if (File.Exists(path))
                return JsonSerializer.Deserialize<WindowSettings>(File.ReadAllText(path)) ?? new();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException)
        {
            // corrupt or unreadable: start with defaults
        }
        return new();
    }

    public void Save(string dir)
    {
        try
        {
            Directory.CreateDirectory(dir);
            var path = FilePath(dir);
            var tmp = path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(this));
            File.Move(tmp, path, overwrite: true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // losing the window position is not worth bothering the user about
        }
    }

    /// <summary>Captures the restored rectangle and maximized state of a window.</summary>
    public void Capture(IntPtr hwnd)
    {
        var wp = Native.WINDOWPLACEMENT.Create();
        if (hwnd == IntPtr.Zero || !Native.GetWindowPlacement(hwnd, ref wp)) return;
        var r = wp.rcNormalPosition;
        if (r.Right - r.Left < 100 || r.Bottom - r.Top < 100) return;
        (Left, Top, Right, Bottom) = (r.Left, r.Top, r.Right, r.Bottom);
        HasPlacement = true;
        Maximized = wp.showCmd == Native.SW_SHOWMAXIMIZED
                    || (wp.showCmd == Native.SW_SHOWMINIMIZED && (wp.flags & Native.WPF_RESTORETOMAXIMIZED) != 0);
    }

    /// <summary>True when the saved rectangle is still mostly on a connected monitor.</summary>
    public bool IsPlacementUsable()
    {
        if (!HasPlacement || Right - Left < 100 || Bottom - Top < 100) return false;
        // The title bar area must land on some monitor, otherwise the window cannot be dragged back.
        var title = new Native.RECT { Left = Left + 40, Top = Top, Right = Right - 40, Bottom = Top + 30 };
        return Native.MonitorFromRect(ref title, Native.MONITOR_DEFAULTTONULL) != IntPtr.Zero;
    }

    /// <summary>
    /// Applies the saved normal rectangle to a created but not yet shown window. The window stays hidden;
    /// WPF then shows it according to its WindowState (set Maximized separately).
    /// </summary>
    public void ApplyTo(IntPtr hwnd)
    {
        var wp = Native.WINDOWPLACEMENT.Create();
        if (!Native.GetWindowPlacement(hwnd, ref wp)) return;
        wp.flags = 0;
        wp.showCmd = Native.SW_HIDE;
        wp.rcNormalPosition = new Native.RECT { Left = Left, Top = Top, Right = Right, Bottom = Bottom };
        Native.SetWindowPlacement(hwnd, ref wp);
    }

    /// <summary>Windows "app mode" (Settings → Personalization → Colors). Defaults to dark if unknown.</summary>
    public static bool SystemPrefersDark()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            return key?.GetValue("AppsUseLightTheme") is not int v || v == 0;
        }
        catch
        {
            return true;
        }
    }
}

internal static class Native
{
    public const int SW_HIDE = 0, SW_SHOWMINIMIZED = 2, SW_SHOWMAXIMIZED = 3, SW_RESTORE = 9;
    public const int WPF_RESTORETOMAXIMIZED = 2;
    public const int MONITOR_DEFAULTTONULL = 0;
    public const int ASFW_ANY = -1;

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct WINDOWPLACEMENT
    {
        public int length, flags, showCmd;
        public POINT ptMinPosition, ptMaxPosition;
        public RECT rcNormalPosition;
        public static WINDOWPLACEMENT Create() => new() { length = Marshal.SizeOf<WINDOWPLACEMENT>() };
    }

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetWindowPlacement(IntPtr hwnd, ref WINDOWPLACEMENT wp);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool SetWindowPlacement(IntPtr hwnd, ref WINDOWPLACEMENT wp);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromRect(ref RECT rect, int flags);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool ShowWindow(IntPtr hwnd, int cmd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool IsIconic(IntPtr hwnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool SetForegroundWindow(IntPtr hwnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool AllowSetForegroundWindow(int processId);

    [DllImport("dwmapi.dll")]
    public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
}

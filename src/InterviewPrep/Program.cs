using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace InterviewPrep;

public static class Program
{
    private const string MutexName = @"Local\InterviewPrep.SingleInstance";
    private const string ActivateEventName = @"Local\InterviewPrep.Activate";

    public static readonly string DataDir =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "InterviewPrep");

    [STAThread]
    public static void Main()
    {
        // Single instance: a second launch just brings the running window to the front. Two instances would
        // also fight over the same WebView2 profile (and the progress stored in its localStorage).
        using var activate = new EventWaitHandle(false, EventResetMode.AutoReset, ActivateEventName);
        using var mutex = new Mutex(true, MutexName, out var isFirst);
        if (!isFirst)
        {
            Native.AllowSetForegroundWindow(Native.ASFW_ANY); // we are the foreground process: pass that on
            activate.Set();
            return;
        }

        var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
        app.DispatcherUnhandledException += (_, e) =>
        {
            Log.Error(e.Exception);
            e.Handled = true;
            MessageBox.Show("Произошла непредвиденная ошибка:\n\n" + e.Exception.Message +
                            "\n\nПодробности записаны в " + Log.FilePath,
                "Interview Prep", MessageBoxButton.OK, MessageBoxImage.Error);
        };
        TaskScheduler.UnobservedTaskException += (_, e) => { Log.Error(e.Exception); e.SetObserved(); };

        var window = new MainWindow();
        var wait = ThreadPool.RegisterWaitForSingleObject(activate,
            (_, _) => window.Dispatcher.BeginInvoke(new Action(window.BringToFront)), null, Timeout.Infinite, executeOnlyOnce: false);
        try
        {
            app.Run(window);
        }
        finally
        {
            wait.Unregister(null);
            mutex.ReleaseMutex();
        }
    }
}

/// <summary>Append-only error log in the app data folder. Never receives the API key.</summary>
internal static class Log
{
    public static readonly string FilePath = Path.Combine(Program.DataDir, "error.log");

    public static void Error(Exception ex)
    {
        try
        {
            Directory.CreateDirectory(Program.DataDir);
            var info = new FileInfo(FilePath);
            if (info.Exists && info.Length > 512 * 1024) info.Delete();
            File.AppendAllText(FilePath, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {ex}\n\n");
        }
        catch
        {
            // logging must never take the app down
        }
    }
}

/// <summary>
/// Native shell: hosts the HTML/JS interface (embedded in the exe) in WebView2 and serves
/// requests from it that need the OS or the network: Claude grading and encrypted key storage.
/// </summary>
public sealed class MainWindow : Window
{
    private const string Host = "app.local";
    private const string Origin = "https://" + Host + "/";
    private const string Csp = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    // Theme backgrounds; keep in sync with --bg in web/css/app.css. Painted before the page loads (no white flash).
    private static readonly Color DarkBg = Color.FromRgb(0x0d, 0x0e, 0x11);
    private static readonly Color LightBg = Color.FromRgb(0xf3, 0xf3, 0xf5);

    private readonly string _dataDir = Program.DataDir;
    private readonly AiGrader _ai;
    private readonly WindowSettings _settings;
    private readonly CancellationTokenSource _lifetime = new();
    private readonly Queue<DateTime> _crashes = new();
    private CoreWebView2Environment? _env;
    private WebView2 _web;
    private bool _dark;
    private bool _recovering;

    public MainWindow()
    {
        _ai = new AiGrader(new SecretStore(_dataDir));
        _settings = WindowSettings.Load(_dataDir);
        _dark = _settings.Dark ?? WindowSettings.SystemPrefersDark();

        Title = "Interview Prep";
        var work = SystemParameters.WorkArea;
        MinWidth = Math.Min(880, work.Width);
        MinHeight = Math.Min(600, work.Height);
        if (_settings.IsPlacementUsable())
        {
            WindowStartupLocation = WindowStartupLocation.Manual;
            if (_settings.Maximized) WindowState = WindowState.Maximized;
        }
        else
        {
            Width = Math.Max(MinWidth, Math.Min(1320, work.Width * 0.92));
            Height = Math.Max(MinHeight, Math.Min(860, work.Height * 0.92));
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
        }
        Background = new SolidColorBrush(_dark ? DarkBg : LightBg);
        try { Icon = BitmapFrame.Create(new Uri("pack://application:,,,/app.ico")); } catch { /* icon is cosmetic */ }

        _web = CreateWebView();
        Content = _web;

        SourceInitialized += (_, _) =>
        {
            if (_settings.IsPlacementUsable()) _settings.ApplyTo(Hwnd);
            ApplyTitleBar();
        };
        Loaded += async (_, _) => await InitWebViewAsync();
        Closing += (_, _) =>
        {
            _settings.Capture(Hwnd);
            _settings.Dark = _dark;
            _settings.Save(_dataDir);
        };
        Closed += (_, _) =>
        {
            _lifetime.Cancel();
            _web.Dispose();
        };
    }

    private IntPtr Hwnd => new WindowInteropHelper(this).Handle;

    /// <summary>Restores and activates the window (called when the user launches a second instance).</summary>
    public void BringToFront()
    {
        var hwnd = Hwnd;
        if (hwnd == IntPtr.Zero) return;
        if (Native.IsIconic(hwnd)) Native.ShowWindow(hwnd, Native.SW_RESTORE); // back to normal or maximized
        Activate();
        Native.SetForegroundWindow(hwnd);
    }

    // ---------- WebView2 lifecycle ----------

    private WebView2 CreateWebView() => new()
    {
        DefaultBackgroundColor = ToDrawing(_dark ? DarkBg : LightBg),
    };

    private async Task InitWebViewAsync()
    {
        try
        {
            _env ??= await CoreWebView2Environment.CreateAsync(null, _dataDir,
                new CoreWebView2EnvironmentOptions { Language = "ru-RU" });
            await _web.EnsureCoreWebView2Async(_env);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            var r = MessageBox.Show(this,
                "Для работы приложения нужен компонент Microsoft Edge WebView2 Runtime. " +
                "Обычно он уже есть в Windows 10/11, но на этом компьютере его не нашлось.\n\n" +
                "Открыть страницу загрузки? После установки запусти Interview Prep снова.",
                "Interview Prep", MessageBoxButton.YesNo, MessageBoxImage.Warning);
            if (r == MessageBoxResult.Yes) OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
            Close();
            return;
        }
        catch (Exception ex) when (!_lifetime.IsCancellationRequested)
        {
            Log.Error(ex);
            MessageBox.Show(this,
                "Не удалось запустить встроенный браузер (WebView2):\n\n" + ex.Message +
                "\n\nПопробуй перезапустить приложение. Если ошибка повторяется — переустанови WebView2 Runtime " +
                "или проверь доступ к папке\n" + _dataDir,
                "Interview Prep", MessageBoxButton.OK, MessageBoxImage.Error);
            Close();
            return;
        }
        catch (Exception)
        {
            return; // window closed while starting
        }

        var core = _web.CoreWebView2;
        var s = core.Settings;
        s.IsStatusBarEnabled = false;
        s.IsGeneralAutofillEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        s.IsZoomControlEnabled = false;       // Ctrl+wheel / Ctrl+± would zoom the whole app
        s.IsPinchZoomEnabled = false;
        s.IsSwipeNavigationEnabled = false;   // touchpad swipe would navigate "back" out of the app
        s.AreHostObjectsAllowed = false;
        s.IsReputationCheckingRequired = false; // only our own embedded content is ever loaded
        s.AreDefaultContextMenusEnabled = true; // filtered in OnContextMenu
#if DEBUG
        s.AreBrowserAcceleratorKeysEnabled = true;  // F5, F12, Ctrl+Shift+I for development
        s.AreDevToolsEnabled = true;
#else
        // Disables reload (F5/Ctrl+R), print (Ctrl+P), find, zoom keys, Alt+Left "back", devtools etc.
        // Editing shortcuts (Ctrl+C/V/X/Z/A) keep working.
        s.AreBrowserAcceleratorKeysEnabled = false;
        s.AreDevToolsEnabled = false;
#endif

        core.AddWebResourceRequestedFilter(Origin + "*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += OnResourceRequested;
        core.WebMessageReceived += OnWebMessage;
        core.NavigationStarting += OnNavigationStarting;
        core.FrameNavigationStarting += OnFrameNavigationStarting;
        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            OpenExternal(e.Uri);
        };
        core.ContextMenuRequested += OnContextMenu;
        core.ProcessFailed += OnProcessFailed;
        core.DocumentTitleChanged += (_, _) =>
        {
            var t = core.DocumentTitle;
            Title = string.IsNullOrWhiteSpace(t) || t.StartsWith("https://", StringComparison.Ordinal) ? "Interview Prep" : t;
        };

        core.Navigate(Origin + "index.html");
        _web.Focus();
    }

    private void OnProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        var kind = e.ProcessFailedKind;
        if (kind is not (CoreWebView2ProcessFailedKind.BrowserProcessExited
                      or CoreWebView2ProcessFailedKind.RenderProcessExited
                      or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive))
            return; // GPU/utility/frame processes are restarted by WebView2 itself

        // Leave the event handler before showing UI or tearing the control down.
        _ = Dispatcher.InvokeAsync(async () =>
        {
            if (_recovering || _lifetime.IsCancellationRequested) return;
            _recovering = true;
            try { await RecoverAsync(kind); }
            finally { _recovering = false; }
        });
    }

    private async Task RecoverAsync(CoreWebView2ProcessFailedKind kind)
    {
        if (kind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
        {
            var r = MessageBox.Show(this, "Страница не отвечает. Перезагрузить её?\n\nПрогресс сохранён, " +
                                          "может потеряться только текст ответа, который ты сейчас пишешь.",
                "Interview Prep", MessageBoxButton.YesNo, MessageBoxImage.Warning);
            if (r != MessageBoxResult.Yes) return;
        }
        else
        {
            var now = DateTime.UtcNow;
            _crashes.Enqueue(now);
            while (_crashes.Count > 0 && now - _crashes.Peek() > TimeSpan.FromMinutes(2)) _crashes.Dequeue();
            if (_crashes.Count > 3)
            {
                MessageBox.Show(this, "Встроенный браузер постоянно падает. Перезапусти приложение; " +
                                      "если не поможет — переустанови Microsoft Edge WebView2 Runtime.",
                    "Interview Prep", MessageBoxButton.OK, MessageBoxImage.Error);
                return;
            }
            MessageBox.Show(this, "Встроенный браузер неожиданно завершился. Страница будет перезагружена, " +
                                  "прогресс сохранён.",
                "Interview Prep", MessageBoxButton.OK, MessageBoxImage.Information);
        }

        if (kind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
        {
            // The whole browser is gone: the control cannot be reused, build a fresh one (and environment).
            var old = _web;
            _web = CreateWebView();
            Content = _web;
            old.Dispose();
            _env = null;
            await InitWebViewAsync();
        }
        else
        {
            try { _web.CoreWebView2?.Reload(); }
            catch (Exception ex) when (ex is InvalidOperationException or COMException) { Log.Error(ex); }
        }
    }

    // ---------- navigation & context menu ----------

    private static bool IsAppUri(string uri) =>
        Uri.TryCreate(uri, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps &&
        u.Host.Equals(Host, StringComparison.OrdinalIgnoreCase);

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (IsAppUri(e.Uri)) return;
        // blob: URLs of our own origin are used for "Export" downloads.
        if (e.Uri.StartsWith("blob:" + Origin, StringComparison.OrdinalIgnoreCase)) return;
        e.Cancel = true;
        OpenExternal(e.Uri);
    }

    private static void OnFrameNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (!IsAppUri(e.Uri) && !e.Uri.StartsWith("about:", StringComparison.OrdinalIgnoreCase)) e.Cancel = true;
    }

    /// <summary>Opens http(s) links in the user's default browser; anything else is ignored.</summary>
    private static void OpenExternal(string? uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u) || u.Scheme is not ("https" or "http")) return;
        if (u.Host.Equals(Host, StringComparison.OrdinalIgnoreCase)) return;
        try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException) { Log.Error(ex); }
    }

    private static readonly HashSet<string> EditMenuItems = new(StringComparer.OrdinalIgnoreCase)
    {
        "undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "selectAll",
    };

    /// <summary>
    /// No browser menu (Back/Reload/Save as/Print/Inspect) on the page; in text fields and on selected
    /// text only the editing commands. DEBUG builds keep the full menu for "Inspect".
    /// </summary>
    private static void OnContextMenu(object? sender, CoreWebView2ContextMenuRequestedEventArgs e)
    {
#if DEBUG
        return;
#else
        var target = e.ContextMenuTarget;
        if (!target.IsEditable && !target.HasSelection)
        {
            e.Handled = true;
            return;
        }
        var items = e.MenuItems;
        for (var i = items.Count - 1; i >= 0; i--)
            if (items[i].Kind == CoreWebView2ContextMenuItemKind.Separator || !EditMenuItems.Contains(items[i].Name))
                items.RemoveAt(i);
        if (items.Count == 0) e.Handled = true;
#endif
    }

    // ---------- bridge: { type, reqId, payload } -> { reqId, ok, data | error } ----------

    private async void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (sender is not CoreWebView2 core || !e.Source.StartsWith(Origin, StringComparison.Ordinal)) return;

        JsonElement msg;
        try { msg = JsonDocument.Parse(e.WebMessageAsJson).RootElement; }
        catch (JsonException) { return; }
        if (msg.ValueKind != JsonValueKind.Object) return;

        var type = msg.TryGetProperty("type", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
        var payload = msg.TryGetProperty("payload", out var p) && p.ValueKind == JsonValueKind.Object ? p : default;
        int? reqId = msg.TryGetProperty("reqId", out var r) && r.TryGetInt32(out var id) ? id : null;
        var ct = _lifetime.Token;

        try
        {
            object? data = type switch
            {
                "theme" => SetTheme(payload),
                "ai.status" => AiStatus(),
                "ai.setKey" => await SetKey(payload, ct),
                "ai.test" => await Ok(_ai.TestAsync(ct)),
                "ai.grade" => await _ai.GradeAsync(ParseGrade(payload), ct),
                _ => throw new UserFacingException($"Неизвестная команда: {type}"),
            };
            Reply(core, reqId, true, data, null);
        }
        catch (UserFacingException ex)
        {
            Reply(core, reqId, false, null, ex.Message);
        }
        catch (Exception ex)
        {
            Log.Error(ex);
            Reply(core, reqId, false, null, "Внутренняя ошибка приложения: " + ex.Message);
        }
    }

    private static GradeRequest ParseGrade(JsonElement payload)
    {
        if (payload.ValueKind != JsonValueKind.Object) throw new UserFacingException("Пустой запрос");
        try
        {
            return payload.Deserialize<GradeRequest>(Json) ?? throw new UserFacingException("Пустой запрос");
        }
        catch (JsonException)
        {
            throw new UserFacingException("Некорректный запрос на оценку");
        }
    }

    private void Reply(CoreWebView2 core, int? reqId, bool ok, object? data, string? error)
    {
        if (reqId is null || _lifetime.IsCancellationRequested) return;
        try
        {
            core.PostWebMessageAsJson(JsonSerializer.Serialize(new { reqId, ok, data, error }, Json));
        }
        catch (Exception ex) when (ex is InvalidOperationException or COMException or ObjectDisposedException)
        {
            // the page or the whole WebView was replaced while the request was running
        }
    }

    private object? SetTheme(JsonElement payload)
    {
        var dark = payload.ValueKind == JsonValueKind.Object &&
                   payload.TryGetProperty("dark", out var d) && d.ValueKind == JsonValueKind.True;
        if (dark != _dark)
        {
            _dark = dark;
            var bg = dark ? DarkBg : LightBg;
            Background = new SolidColorBrush(bg);
            _web.DefaultBackgroundColor = ToDrawing(bg);
        }
        ApplyTitleBar();
        return null;
    }

    private object AiStatus()
    {
        var (key, source) = _ai.ResolveKey();
        return new { configured = key is not null, source, model = AiGrader.Model };
    }

    private async Task<object> SetKey(JsonElement payload, CancellationToken ct)
    {
        var key = payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty("key", out var k) &&
                  k.ValueKind == JsonValueKind.String ? k.GetString() : null;
        await _ai.SetKeyAsync(key, ct);
        return AiStatus();
    }

    private static async Task<object?> Ok(Task task) { await task; return null; }

    // ---------- embedded web assets ----------

    private static readonly Assembly Asm = typeof(MainWindow).Assembly;

    /// <summary>URL path ("js/views/x.js") → manifest resource name. RecursiveDir may contain '\'.</summary>
    private static readonly Dictionary<string, string> AssetIndex = Asm.GetManifestResourceNames()
        .Where(n => n.StartsWith("web/", StringComparison.Ordinal))
        .ToDictionary(n => n[4..].Replace('\\', '/'), n => n, StringComparer.OrdinalIgnoreCase);

    private static readonly ConcurrentDictionary<string, byte[]> ResourceCache = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Assets are immutable within one build, so the module version id is a valid ETag for all of them.</summary>
    private static readonly string ETag = "\"" + Asm.ManifestModule.ModuleVersionId.ToString("N") + "\"";

    private void OnResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        if (sender is not CoreWebView2 core) return;
        var env = core.Environment;
        var req = e.Request;

        if (req.Method is not ("GET" or "HEAD"))
        {
            e.Response = env.CreateWebResourceResponse(null, 405, "Method Not Allowed", "Allow: GET, HEAD");
            return;
        }

        string path;
        try { path = Uri.UnescapeDataString(new Uri(req.Uri).AbsolutePath).TrimStart('/'); }
        catch (UriFormatException) { path = ""; }
        if (path.Length == 0 || path.EndsWith('/')) path += "index.html";

        if (!AssetIndex.TryGetValue(path, out var name))
        {
            e.Response = env.CreateWebResourceResponse(new MemoryStream("Not Found"u8.ToArray()), 404, "Not Found",
                "Content-Type: text/plain; charset=utf-8\nCache-Control: no-store");
            return;
        }

        // no-cache = revalidate every time; the ETag turns repeat loads into cheap 304s and a new build
        // (new ETag) is always picked up.
        var headers = $"Content-Type: {Mime(path)}\nCache-Control: no-cache\nETag: {ETag}\n" +
                      $"X-Content-Type-Options: nosniff\nContent-Security-Policy: {Csp}";
        if (req.Headers.Contains("If-None-Match") && req.Headers.GetHeader("If-None-Match") == ETag)
        {
            e.Response = env.CreateWebResourceResponse(null, 304, "Not Modified", headers);
            return;
        }

        var bytes = ResourceCache.GetOrAdd(name, static n =>
        {
            using var s = Asm.GetManifestResourceStream(n)!;
            using var ms = new MemoryStream();
            s.CopyTo(ms);
            return ms.ToArray();
        });
        var body = req.Method == "HEAD" ? null : new MemoryStream(bytes, writable: false);
        e.Response = env.CreateWebResourceResponse(body, 200, "OK", headers);
    }

    private static string Mime(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".html" or ".htm" => "text/html; charset=utf-8",
        ".js" or ".mjs" => "text/javascript; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".json" or ".map" => "application/json; charset=utf-8",
        ".webmanifest" => "application/manifest+json; charset=utf-8",
        ".txt" or ".md" => "text/plain; charset=utf-8",
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".avif" => "image/avif",
        ".ico" => "image/x-icon",
        ".woff2" => "font/woff2",
        ".woff" => "font/woff",
        ".ttf" => "font/ttf",
        ".otf" => "font/otf",
        ".wasm" => "application/wasm",
        _ => "application/octet-stream",
    };

    // ---------- title bar ----------

    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE_OLD = 19; // Windows 10 before 20H1
    private const int DWMWA_CAPTION_COLOR = 35;               // Windows 11

    /// <summary>Dark/light native title bar matching the page theme; on Windows 11 also the page background color.</summary>
    private void ApplyTitleBar()
    {
        var hwnd = Hwnd;
        if (hwnd == IntPtr.Zero) return;
        int v = _dark ? 1 : 0;
        if (Native.DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref v, sizeof(int)) != 0)
            Native.DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE_OLD, ref v, sizeof(int));
        var bg = _dark ? DarkBg : LightBg;
        int colorRef = bg.R | (bg.G << 8) | (bg.B << 16);
        Native.DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, ref colorRef, sizeof(int)); // fails harmlessly on Win10
    }

    private static System.Drawing.Color ToDrawing(Color c) => System.Drawing.Color.FromArgb(c.A, c.R, c.G, c.B);
}

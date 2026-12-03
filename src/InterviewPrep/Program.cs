using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace InterviewPrep;

public static class Program
{
    [STAThread]
    public static void Main()
    {
        var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
        app.Run(new MainWindow());
    }
}

/// <summary>
/// Native shell: hosts the HTML/JS interface (embedded in the exe) in WebView2 and serves
/// requests from it that need the OS or the network: Claude grading and encrypted key storage.
/// </summary>
public sealed class MainWindow : Window
{
    private const string Origin = "https://app.local/";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly WebView2 _web = new() { DefaultBackgroundColor = System.Drawing.Color.FromArgb(13, 14, 17) };
    private readonly Assembly _asm = typeof(MainWindow).Assembly;
    private readonly string _dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "InterviewPrep");
    private readonly AiGrader _ai;

    public MainWindow()
    {
        _ai = new AiGrader(new SecretStore(_dataDir));
        Title = "Interview Prep";
        Width = 1320; Height = 860; MinWidth = 880; MinHeight = 600;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        Background = new SolidColorBrush(Color.FromRgb(13, 14, 17));
        try { Icon = BitmapFrame.Create(new Uri("pack://application:,,,/app.ico")); } catch { /* icon is cosmetic */ }
        Content = _web;
        SourceInitialized += (_, _) => SetDarkTitleBar(true);
        Loaded += async (_, _) => await InitAsync();
    }

    private async Task InitAsync()
    {
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, _dataDir);
            await _web.EnsureCoreWebView2Async(env);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            var r = MessageBox.Show(
                "Для работы приложения нужен Microsoft Edge WebView2 Runtime.\n\nОткрыть страницу загрузки?",
                "Interview Prep", MessageBoxButton.YesNo, MessageBoxImage.Warning);
            if (r == MessageBoxResult.Yes)
                Process.Start(new ProcessStartInfo("https://go.microsoft.com/fwlink/p/?LinkId=2124703") { UseShellExecute = true });
            Close();
            return;
        }

        var core = _web.CoreWebView2;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
#if !DEBUG
        core.Settings.AreDevToolsEnabled = false;
#endif
        core.AddWebResourceRequestedFilter(Origin + "*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += OnResourceRequested;
        core.WebMessageReceived += OnWebMessage;
        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps)
                Process.Start(new ProcessStartInfo(u.ToString()) { UseShellExecute = true });
        };
        core.Navigate(Origin + "index.html");
    }

    // ---------- bridge: { type, reqId, payload } -> { reqId, ok, data | error } ----------

    private async void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(Origin, StringComparison.Ordinal)) return;

        JsonElement msg;
        try { msg = JsonDocument.Parse(e.WebMessageAsJson).RootElement; }
        catch (JsonException) { return; }

        var type = msg.TryGetProperty("type", out var t) ? t.GetString() : null;
        var payload = msg.TryGetProperty("payload", out var p) ? p : default;
        int? reqId = msg.TryGetProperty("reqId", out var r) && r.ValueKind == JsonValueKind.Number ? r.GetInt32() : null;

        try
        {
            object? data = type switch
            {
                "theme" => SetTheme(payload),
                "ai.status" => AiStatus(),
                "ai.setKey" => await SetKey(payload),
                "ai.test" => await Ok(_ai.TestAsync()),
                "ai.grade" => await _ai.GradeAsync(payload.Deserialize<GradeRequest>(Json)
                                                   ?? throw new InvalidOperationException("Пустой запрос")),
                _ => throw new InvalidOperationException($"Неизвестная команда: {type}"),
            };
            Reply(reqId, true, data, null);
        }
        catch (Exception ex)
        {
            Reply(reqId, false, null, ex.Message);
        }
    }

    private void Reply(int? reqId, bool ok, object? data, string? error)
    {
        if (reqId is null || _web.CoreWebView2 is null) return;
        _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { reqId, ok, data, error }, Json));
    }

    private object? SetTheme(JsonElement payload)
    {
        SetDarkTitleBar(payload.TryGetProperty("dark", out var d) && d.GetBoolean());
        return null;
    }

    private object AiStatus()
    {
        var (key, source) = _ai.ResolveKey();
        return new { configured = key is not null, source, model = AiGrader.Model };
    }

    private async Task<object> SetKey(JsonElement payload)
    {
        await _ai.SetKeyAsync(payload.TryGetProperty("key", out var k) ? k.GetString() : null);
        return AiStatus();
    }

    private static async Task<object?> Ok(Task task) { await task; return null; }

    // ---------- embedded web assets ----------

    private void OnResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var env = _web.CoreWebView2.Environment;
        var path = Uri.UnescapeDataString(new Uri(e.Request.Uri).AbsolutePath.TrimStart('/'));
        if (path.Length == 0) path = "index.html";

        using var res = _asm.GetManifestResourceStream("web/" + path)
                     ?? _asm.GetManifestResourceStream("web/" + path.Replace('/', '\\'));
        if (res is null)
        {
            e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
            return;
        }
        var ms = new MemoryStream();
        res.CopyTo(ms);
        ms.Position = 0;
        e.Response = env.CreateWebResourceResponse(ms, 200, "OK",
            $"Content-Type: {Mime(path)}\nCache-Control: no-cache\n" +
            "Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:");
    }

    private static string Mime(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".html" => "text/html; charset=utf-8",
        ".js" => "text/javascript; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".json" => "application/json; charset=utf-8",
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".ico" => "image/x-icon",
        _ => "application/octet-stream",
    };

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    private void SetDarkTitleBar(bool dark)
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd == IntPtr.Zero) return;
        int v = dark ? 1 : 0;
        DwmSetWindowAttribute(hwnd, 20, ref v, sizeof(int)); // DWMWA_USE_IMMERSIVE_DARK_MODE
    }
}

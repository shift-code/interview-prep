using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Photino.NET;

namespace InterviewPrep;

/// <summary>
/// Cross-platform host (Linux, macOS): a Photino window showing the same web UI as the Windows host.
/// The UI is served from embedded resources by a tiny loopback HTTP server (so ES modules, fetch and the
/// CSP behave like on a normal web page); requests from the page arrive as Photino web messages.
/// </summary>
internal static class Program
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.Never,
    };

    private static readonly CancellationTokenSource Lifetime = new();
    private static PhotinoWindow _window = null!;
    private static AiGrader _ai = null!;
    private static StateStore _state = null!;
    private static string _dataDir = "";
    private static bool _smoke;

    [STAThread]
    private static int Main(string[] args)
    {
        _smoke = args.Contains("--smoke");
        _dataDir = DataDirectory();
        Directory.CreateDirectory(_dataDir);
        _ai = new AiGrader(new FileSecretStore(_dataDir));
        _state = new StateStore(_dataDir);

        using var server = new WebServer();
        server.Start();

        var prefs = WindowPrefs.Load(_dataDir);
        _window = new PhotinoWindow()
            .SetTitle("Interview Prep")
            .SetUseOsDefaultSize(false)
            .SetUseOsDefaultLocation(prefs.Left is null)
            .SetSize(prefs.Width, prefs.Height)
            .SetMinSize(880, 600)
            .SetDevToolsEnabled(_smoke || Environment.GetEnvironmentVariable("INTERVIEWPREP_DEVTOOLS") == "1")
            .SetContextMenuEnabled(false)
            .SetGrantBrowserPermissions(false)
            .SetResizable(true)
            .RegisterWebMessageReceivedHandler(OnWebMessage)
            .RegisterWindowClosingHandler((_, _) =>
            {
                Lifetime.Cancel();
                try { WindowPrefs.Save(_dataDir, _window); } catch { /* best effort */ }
                return false;
            });
        if (prefs.Left is int l && prefs.Top is int t) _window.SetLocation(new System.Drawing.Point(l, t));
        else _window.Center();
        if (prefs.Maximized) _window.SetMaximized(true);
        TrySetIcon(_window);

        _window.Load(server.Url);

        if (_smoke) _ = Task.Run(SmokeWatchdog);
        _window.WaitForClose();
        return _smokeResult;
    }

    // ---------- bridge: { type, reqId, payload } -> { reqId, ok, data | error, code, args } ----------

    private static void OnWebMessage(object? sender, string message)
    {
        if (string.IsNullOrEmpty(message)) return;
        JsonNode? msg;
        try { msg = JsonNode.Parse(message); } catch (JsonException) { return; }
        if (msg is not JsonObject obj) return;
        var type = obj["type"]?.GetValue<string>();
        var payload = obj["payload"] as JsonObject;
        int? reqId = obj["reqId"] is JsonValue v && v.TryGetValue<int>(out var id) ? id : null;
        _ = Task.Run(() => HandleAsync(type, payload, reqId));
    }

    private static async Task HandleAsync(string? type, JsonObject? payload, int? reqId)
    {
        var ct = Lifetime.Token;
        try
        {
            object? data = type switch
            {
                "theme" => null,
                "ready" => OnReady(payload),
                "state.load" => new { items = _state.Load() },
                "state.save" => SaveState(payload),
                "ai.status" => AiStatus(),
                "ai.setKey" => await SetKey(payload, ct),
                "ai.test" => await Ok(_ai.TestAsync(ct)),
                "ai.grade" => await _ai.GradeAsync(ParseGrade(payload), ct),
                _ => throw new UserFacingException("unknownCommand", $"Unknown command: {type}", new { type }),
            };
            Reply(reqId, true, data, null, null, null);
        }
        catch (UserFacingException ex)
        {
            Reply(reqId, false, null, ex.Message, ex.Code, ex.Args);
        }
        catch (Exception ex)
        {
            Log(ex.ToString());
            Reply(reqId, false, null, "Internal error: " + ex.Message, "internal", new { detail = ex.Message });
        }
    }

    private static GradeRequest ParseGrade(JsonObject? payload)
    {
        if (payload is null) throw new UserFacingException("invalidRequest", "Empty request");
        try { return payload.Deserialize<GradeRequest>(Json) ?? throw new UserFacingException("invalidRequest", "Empty request"); }
        catch (JsonException) { throw new UserFacingException("invalidRequest", "Malformed grade request"); }
    }

    private static void Reply(int? reqId, bool ok, object? data, string? error, string? code, object? args)
    {
        if (reqId is null || Lifetime.IsCancellationRequested) return;
        try { _window.SendWebMessage(JsonSerializer.Serialize(new { reqId, ok, data, error, code, args }, Json)); }
        catch (Exception ex) when (ex is InvalidOperationException or ObjectDisposedException) { /* window is closing */ }
    }

    private static object AiStatus()
    {
        var (key, source) = _ai.ResolveKey();
        return new { configured = key is not null, source, model = AiGrader.Model, storage = "file", dataDir = _dataDir };
    }

    private static async Task<object> SetKey(JsonObject? payload, CancellationToken ct)
    {
        var key = payload?["key"] is JsonValue k && k.TryGetValue<string>(out var s) ? s : null;
        await _ai.SetKeyAsync(key, ct);
        return AiStatus();
    }

    private static async Task<object?> Ok(Task task) { await task; return null; }

    private static object? SaveState(JsonObject? payload)
    {
        if (payload?["items"] is JsonObject items) _state.Save(items);
        return null;
    }

    // ---------- smoke test (CI): the page reports «ready» once the UI has rendered ----------

    private static int _smokeResult = 1;

    private static object? OnReady(JsonObject? payload)
    {
        if (!_smoke) return null;
        var title = payload?["title"]?.ToString();
        var nav = payload?["nav"]?.ToString();
        Console.WriteLine($"SMOKE OK: title=\"{title}\" nav={nav} data={_dataDir}");
        _smokeResult = 0;
        Lifetime.Cancel();
        _window.Close();
        return null;
    }

    private static async Task SmokeWatchdog()
    {
        await Task.Delay(TimeSpan.FromSeconds(60));
        Console.Error.WriteLine("SMOKE FAILED: the page did not report ready within 60 s");
        Environment.Exit(1);
    }

    // ---------- misc ----------

    private static string DataDirectory()
    {
        var over = Environment.GetEnvironmentVariable("INTERVIEWPREP_DATA");
        if (!string.IsNullOrWhiteSpace(over)) return over;
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (OperatingSystem.IsMacOS()) return Path.Combine(home, "Library", "Application Support", "InterviewPrep");
        if (OperatingSystem.IsWindows()) return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "InterviewPrep");
        var xdg = Environment.GetEnvironmentVariable("XDG_DATA_HOME");
        return Path.Combine(string.IsNullOrWhiteSpace(xdg) ? Path.Combine(home, ".local", "share") : xdg, "InterviewPrep");
    }

    private static void TrySetIcon(PhotinoWindow window)
    {
        // Linux window icon (macOS uses the .app bundle icon). Extracted from the embedded resources next to the data.
        if (!OperatingSystem.IsLinux()) return;
        try
        {
            using var s = typeof(Program).Assembly.GetManifestResourceStream("web/icon.png");
            if (s is null) return;
            var path = Path.Combine(_dataDir, "icon.png");
            using (var f = File.Create(path)) s.CopyTo(f);
            window.SetIconFile(path);
        }
        catch { /* cosmetic */ }
    }

    internal static void Log(string text)
    {
        try
        {
            var path = Path.Combine(_dataDir, "error.log");
            if (File.Exists(path) && new FileInfo(path).Length > 512 * 1024) File.Delete(path);
            File.AppendAllText(path, $"[{DateTime.Now:s}] {text}{Environment.NewLine}");
        }
        catch { /* nothing else to do */ }
    }
}

/// <summary>Serves the embedded web UI on 127.0.0.1 with the same security headers as the Windows host.</summary>
internal sealed class WebServer : IDisposable
{
    private const string Csp = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'";
    private static readonly Dictionary<string, string> Mime = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8", [".js"] = "text/javascript; charset=utf-8", [".mjs"] = "text/javascript; charset=utf-8",
        [".css"] = "text/css; charset=utf-8", [".json"] = "application/json; charset=utf-8", [".svg"] = "image/svg+xml",
        [".png"] = "image/png", [".ico"] = "image/x-icon", [".woff2"] = "font/woff2", [".woff"] = "font/woff",
        [".webp"] = "image/webp", [".txt"] = "text/plain; charset=utf-8",
    };

    private readonly HttpListener _listener = new();
    private readonly Dictionary<string, string> _resources = new(StringComparer.Ordinal);
    private readonly Assembly _asm = typeof(WebServer).Assembly;
    private readonly string _etag = $"\"{typeof(WebServer).Assembly.GetName().Version}-{typeof(WebServer).Assembly.ManifestModule.ModuleVersionId:N}\"";
    private int _port;

    public string Url => $"http://127.0.0.1:{_port}/index.html";

    public void Start()
    {
        foreach (var name in _asm.GetManifestResourceNames())
            if (name.StartsWith("web/", StringComparison.Ordinal))
                _resources[name[4..].Replace('\\', '/')] = name;

        // A free loopback port; the prefix is only reachable from this machine.
        var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        _port = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();
        _listener.Prefixes.Add($"http://127.0.0.1:{_port}/");
        _listener.Start();
        _ = Task.Run(Loop);
    }

    private async Task Loop()
    {
        while (_listener.IsListening)
        {
            HttpListenerContext ctx;
            try { ctx = await _listener.GetContextAsync(); }
            catch { return; }
            _ = Task.Run(() => Serve(ctx));
        }
    }

    private void Serve(HttpListenerContext ctx)
    {
        try
        {
            var res = ctx.Response;
            // DNS-rebinding guard: only answer requests addressed to the loopback name we listen on.
            if (ctx.Request.Url?.Host != "127.0.0.1") { res.StatusCode = 421; return; }
            if (ctx.Request.HttpMethod is not ("GET" or "HEAD")) { res.StatusCode = 405; return; }

            var path = Uri.UnescapeDataString(ctx.Request.Url.AbsolutePath).TrimStart('/');
            if (path.Length == 0) path = "index.html";
            if (path.Contains("..") || !_resources.TryGetValue(path, out var resource)) { res.StatusCode = 404; return; }

            res.Headers["Content-Security-Policy"] = Csp;
            res.Headers["X-Content-Type-Options"] = "nosniff";
            res.Headers["Cache-Control"] = "no-cache";
            res.Headers["ETag"] = _etag;
            if (ctx.Request.Headers["If-None-Match"] == _etag) { res.StatusCode = 304; return; }

            using var stream = _asm.GetManifestResourceStream(resource)!;
            res.ContentType = Mime.GetValueOrDefault(Path.GetExtension(path), "application/octet-stream");
            res.ContentLength64 = stream.Length;
            if (ctx.Request.HttpMethod == "GET") stream.CopyTo(res.OutputStream);
        }
        catch { /* client went away */ }
        finally { try { ctx.Response.Close(); } catch { } }
    }

    public void Dispose() { try { _listener.Close(); } catch { } }
}

/// <summary>
/// API key in a file that only the current user can read (mode 0600). Unlike the Windows host (DPAPI) it is not
/// encrypted: Linux and macOS have no OS API without extra dependencies, and the UI says so.
/// </summary>
internal sealed class FileSecretStore(string directory) : ISecretStore
{
    private readonly string _path = Path.Combine(directory, "apikey.txt");

    public string? Read()
    {
        try { return File.Exists(_path) ? File.ReadAllText(_path).Trim() is { Length: > 0 } k ? k : null : null; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
    }

    public void Write(string? key)
    {
        if (string.IsNullOrWhiteSpace(key)) { if (File.Exists(_path)) File.Delete(_path); return; }
        Directory.CreateDirectory(directory);
        var tmp = _path + ".tmp";
        var options = new FileStreamOptions { Mode = FileMode.Create, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows()) options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        using (var f = new StreamWriter(tmp, System.Text.Encoding.UTF8, options)) f.Write(key.Trim());
        File.Move(tmp, _path, overwrite: true);
    }
}

/// <summary>Copy of the page's «interviewprep.*» localStorage entries (see web/js/persist.js).</summary>
internal sealed class StateStore(string directory)
{
    private readonly string _path = Path.Combine(directory, "state.json");
    private readonly object _gate = new();

    public Dictionary<string, string> Load()
    {
        lock (_gate)
        {
            try
            {
                if (!File.Exists(_path)) return [];
                return JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(_path)) ?? [];
            }
            catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { return []; }
        }
    }

    public void Save(JsonObject items)
    {
        var map = new Dictionary<string, string>();
        foreach (var (k, v) in items)
            if (k.StartsWith("interviewprep.", StringComparison.Ordinal) && v is JsonValue jv && jv.TryGetValue<string>(out var s))
                map[k] = s;
        lock (_gate)
        {
            var tmp = _path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(map));
            File.Move(tmp, _path, overwrite: true);
        }
    }
}

/// <summary>Window size/position, remembered between launches.</summary>
internal sealed record WindowPrefs(int Width, int Height, int? Left, int? Top, bool Maximized)
{
    public static WindowPrefs Load(string dir)
    {
        try
        {
            var p = JsonSerializer.Deserialize<WindowPrefs>(File.ReadAllText(Path.Combine(dir, "window.json")));
            if (p is { Width: >= 600 and <= 10000, Height: >= 400 and <= 10000 }) return p;
        }
        catch { /* first launch or unreadable */ }
        return new WindowPrefs(1280, 820, null, null, false);
    }

    public static void Save(string dir, PhotinoWindow w)
    {
        var maximized = w.Maximized;
        var prev = Load(dir);
        // While maximized keep the restored size, not the screen size.
        var size = maximized ? new System.Drawing.Size(prev.Width, prev.Height) : w.Size;
        var loc = maximized && prev.Left is int pl && prev.Top is int pt ? new System.Drawing.Point(pl, pt) : w.Location;
        File.WriteAllText(Path.Combine(dir, "window.json"),
            JsonSerializer.Serialize(new WindowPrefs(size.Width, size.Height, loc.X, loc.Y, maximized)));
    }
}

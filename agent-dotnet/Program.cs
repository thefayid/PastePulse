using System.Diagnostics;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using LibreHardwareMonitor.Hardware;

namespace PastePulseAgent;

internal sealed class UpdateVisitor : IVisitor
{
    public void VisitComputer(IComputer computer) => computer.Traverse(this);
    public void VisitHardware(IHardware hardware)
    {
        hardware.Update();
        foreach (var sub in hardware.SubHardware)
            sub.Accept(this);
    }
    public void VisitSensor(ISensor sensor) { }
    public void VisitParameter(IParameter parameter) { }
}

internal sealed class ProcessSample
{
    public int Pid { get; set; }
    public string Name { get; set; } = "";
    public double CpuPct { get; set; }
    public double MemMb { get; set; }
}

internal sealed class StressController : IDisposable
{
    private readonly object _lock = new();
    private CancellationTokenSource? _cts;
    private Task[] _tasks = [];
    private DateTimeOffset _startedAt;
    private int _durationSec;
    private int _threads;

    public const int MaxDurationSec = 180;

    public object GetStatus()
    {
        lock (_lock)
        {
            if (_cts == null || _cts.IsCancellationRequested)
                return new { active = false, threads = 0, elapsedSec = 0.0, durationSec = 0 };

            var elapsed = (DateTimeOffset.UtcNow - _startedAt).TotalSeconds;
            if (elapsed >= _durationSec)
            {
                StopUnsafe();
                return new { active = false, threads = 0, elapsedSec = 0.0, durationSec = 0 };
            }

            return new
            {
                active = true,
                threads = _threads,
                elapsedSec = Math.Round(elapsed, 1),
                durationSec = _durationSec
            };
        }
    }

    public object Start(int durationSec, int? requestedThreads)
    {
        lock (_lock)
        {
            StopUnsafe();
            var safeDuration = Math.Clamp(durationSec, 5, MaxDurationSec);
            var maxThreads = Math.Max(1, Environment.ProcessorCount);
            var count = Math.Clamp(requestedThreads ?? maxThreads, 1, maxThreads);

            var cts = new CancellationTokenSource(TimeSpan.FromSeconds(safeDuration));
            _cts = cts;
            _startedAt = DateTimeOffset.UtcNow;
            _durationSec = safeDuration;
            _threads = count;

            var token = cts.Token;
            _tasks = Enumerable.Range(0, count).Select(_ => Task.Run(() =>
            {
                double x = 1.000123;
                while (!token.IsCancellationRequested)
                {
                    for (int i = 1; i <= 25000; i++)
                    {
                        x = Math.Sin(x + i * 0.0001) * Math.Cos(x - i * 0.00007) + Math.Sqrt(Math.Abs(x) + 1.0001);
                        if (x > 1e6) x = 1.000123;
                    }
                }
            })).ToArray();

            return GetStatus();
        }
    }

    public object Stop()
    {
        lock (_lock)
        {
            StopUnsafe();
            return new { active = false, threads = 0, elapsedSec = 0.0, durationSec = 0 };
        }
    }

    private void StopUnsafe()
    {
        if (_cts != null)
        {
            try { _cts.Cancel(); } catch { }
            try { _cts.Dispose(); } catch { }
            _cts = null;
        }
        _tasks = [];
        _threads = 0;
        _durationSec = 0;
    }

    public void Dispose() => Stop();
}

internal sealed class ProcessTracker
{
    private readonly Dictionary<int, TimeSpan> _prevCpu = new();
    private DateTimeOffset _prevTime = DateTimeOffset.UtcNow;

    public List<ProcessSample> SampleTop(int limit = 5)
    {
        var now = DateTimeOffset.UtcNow;
        var dtMs = Math.Max(100, (now - _prevTime).TotalMilliseconds);
        var cores = Math.Max(1, Environment.ProcessorCount);
        var nextPrev = new Dictionary<int, TimeSpan>();
        var list = new List<ProcessSample>();

        foreach (var p in Process.GetProcesses())
        {
            using (p)
            {
                try
                {
                    if (p.Id == 0 || string.Equals(p.ProcessName, "Idle", StringComparison.OrdinalIgnoreCase))
                        continue;

                    var cpu = p.TotalProcessorTime;
                    nextPrev[p.Id] = cpu;

                    double pct = 0;
                    if (_prevCpu.TryGetValue(p.Id, out var oldCpu))
                    {
                        var deltaMs = (cpu - oldCpu).TotalMilliseconds;
                        if (deltaMs > 0)
                            pct = Math.Clamp((deltaMs / (dtMs * cores)) * 100.0, 0, 100);
                    }

                    var memMb = p.WorkingSet64 / (1024.0 * 1024.0);
                    list.Add(new ProcessSample
                    {
                        Pid = p.Id,
                        Name = p.ProcessName,
                        CpuPct = Math.Round(pct, 1),
                        MemMb = Math.Round(memMb, 1)
                    });
                }
                catch
                {
                    // Access denied or process exited during enumeration
                }
            }
        }

        _prevCpu.Clear();
        foreach (var kv in nextPrev) _prevCpu[kv.Key] = kv.Value;
        _prevTime = now;

        return list.OrderByDescending(x => x.CpuPct).ThenByDescending(x => x.MemMb).Take(limit).ToList();
    }
}

internal static class Program
{
    private const string Host = "127.0.0.1";
    private const int Port = 47321;
    private const string Version = "2.1.0";
    private static readonly string[] AllowedOrigins = ["localhost", "127.0.0.1", "github.io"];

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never
    };

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private sealed class MemoryStatusEx
    {
        public uint dwLength = (uint)Marshal.SizeOf(typeof(MemoryStatusEx));
        public uint dwMemoryLoad;
        public ulong ullTotalPhys;
        public ulong ullAvailPhys;
        public ulong ullTotalPageFile;
        public ulong ullAvailPageFile;
        public ulong ullTotalVirtual;
        public ulong ullAvailVirtual;
        public ulong ullAvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx([In, Out] MemoryStatusEx lpBuffer);

    private static double GetRamUsedPct()
    {
        var mem = new MemoryStatusEx();
        return GlobalMemoryStatusEx(mem) ? Math.Round((double)mem.dwMemoryLoad, 1) : 0;
    }

    private static bool IsAdministrator()
    {
        try
        {
            using var identity = WindowsIdentity.GetCurrent();
            var principal = new WindowsPrincipal(identity);
            return principal.IsInRole(WindowsBuiltInRole.Administrator);
        }
        catch
        {
            return false;
        }
    }

    private static bool IsOriginAllowed(string? origin)
    {
        if (string.IsNullOrWhiteSpace(origin)) return true;
        var lower = origin.ToLowerInvariant();
        return AllowedOrigins.Any(tok => lower.Contains(tok, StringComparison.Ordinal));
    }

    private static object CollectTelemetry(
        Computer computer,
        UpdateVisitor visitor,
        ProcessTracker procTracker,
        StressController stress,
        bool isAdmin)
    {
        computer.Accept(visitor);

        double? cpuTempC = null;
        double? cpuPowerW = null;
        double? cpuUsagePct = null;
        double? cpuClockMHz = null;
        var coreTemps = new Dictionary<string, double>();
        var coreClocks = new List<double>();

        double? gpuCoreTempC = null;
        double? gpuHotspotTempC = null;
        double? gpuPowerW = null;
        double? gpuUsagePct = null;
        double? gpuClockMHz = null;
        double? gpuFanPct = null;

        double? fanRpm = null;

        void InspectHardware(IHardware hw)
        {
            foreach (var s in hw.Sensors)
            {
                if (!s.Value.HasValue || float.IsNaN(s.Value.Value)) continue;
                var val = (double)s.Value.Value;
                var name = s.Name ?? "";
                var nl = name.ToLowerInvariant();

                if (hw.HardwareType == HardwareType.Cpu)
                {
                    if (s.SensorType == SensorType.Temperature && val > 0 && val < 130)
                    {
                        if (nl.Contains("cpu package") || nl.Contains("tctl/tdie") || nl.Contains("core (tctl"))
                            cpuTempC = Math.Round(val, 1);
                        else if ((nl.Contains("core #") || nl.Contains("p-core #") || nl.Contains("e-core #")) && !nl.Contains("distance"))
                            coreTemps[name] = Math.Round(val, 1);
                    }
                    else if (s.SensorType == SensorType.Power && val > 0)
                    {
                        if (nl.Contains("cpu package") || nl == "package" || nl.Contains("cpu ppt"))
                            cpuPowerW = Math.Round(val, 1);
                    }
                    else if (s.SensorType == SensorType.Load && nl.Contains("cpu total"))
                    {
                        cpuUsagePct = Math.Round(val, 1);
                    }
                    else if (s.SensorType == SensorType.Clock && nl.Contains("core") && val > 100)
                    {
                        coreClocks.Add(val);
                    }
                }
                else if (hw.HardwareType is HardwareType.GpuNvidia or HardwareType.GpuAmd or HardwareType.GpuIntel)
                {
                    var isDiscrete = hw.HardwareType is HardwareType.GpuNvidia or HardwareType.GpuAmd;
                    if (s.SensorType == SensorType.Temperature && val > 0 && val < 130)
                    {
                        if (nl.Contains("hot spot") || nl.Contains("hotspot"))
                        {
                            if (isDiscrete || gpuHotspotTempC == null)
                                gpuHotspotTempC = Math.Round(val, 1);
                        }
                        else if (nl.Contains("gpu core") || nl == "gpu")
                        {
                            if (isDiscrete || gpuCoreTempC == null)
                                gpuCoreTempC = Math.Round(val, 1);
                        }
                    }
                    else if (s.SensorType == SensorType.Power && val >= 0 && (isDiscrete || gpuPowerW == null))
                    {
                        if (nl.Contains("gpu package") || nl.Contains("gpu power") || nl.Contains("total"))
                            gpuPowerW = Math.Round(val, 1);
                    }
                    else if (s.SensorType == SensorType.Load && nl.Contains("gpu core") && (isDiscrete || gpuUsagePct == null))
                    {
                        gpuUsagePct = Math.Round(val, 1);
                    }
                    else if (s.SensorType == SensorType.Clock && nl.Contains("gpu core") && (isDiscrete || gpuClockMHz == null))
                    {
                        gpuClockMHz = Math.Round(val);
                    }
                    else if (s.SensorType == SensorType.Control && nl.Contains("fan") && val >= 0 && (isDiscrete || gpuFanPct == null))
                    {
                        gpuFanPct = Math.Round(val);
                    }
                    else if (s.SensorType == SensorType.Fan && val > 0)
                    {
                        if (fanRpm == null || val > fanRpm) fanRpm = Math.Round(val);
                    }
                }
                else
                {
                    if (s.SensorType == SensorType.Fan && val > 0)
                    {
                        if (fanRpm == null || val > fanRpm) fanRpm = Math.Round(val);
                    }
                }
            }

            foreach (var sub in hw.SubHardware)
                InspectHardware(sub);
        }

        foreach (var hw in computer.Hardware)
            InspectHardware(hw);

        if (cpuTempC == null && coreTemps.Count > 0)
            cpuTempC = coreTemps.Values.Max();

        if (coreClocks.Count > 0)
            cpuClockMHz = Math.Round(coreClocks.Average());

        double? coreDeltaC = coreTemps.Count >= 2
            ? Math.Round(coreTemps.Values.Max() - coreTemps.Values.Min(), 1)
            : null;

        double? gpuHotspotDeltaC = (gpuHotspotTempC.HasValue && gpuCoreTempC.HasValue && gpuHotspotTempC.Value >= gpuCoreTempC.Value)
            ? Math.Round(gpuHotspotTempC.Value - gpuCoreTempC.Value, 1)
            : null;

        var notes = new List<string>();
        if (cpuTempC == null)
        {
            notes.Add(isAdmin
                ? "Install the PawnIO driver (winget install namazso.PawnIO) and restart PastePulseAgent.exe to unlock CPU die temp, per-core deltas, clocks, and watts."
                : "Run PastePulseAgent.exe as Administrator (with PawnIO installed) to unlock CPU die temp, core deltas, watts, and fan RPM.");
        }
        else if (fanRpm == null)
        {
            notes.Add("Fan RPM is not exposed by this system's Embedded Controller/BIOS.");
        }

        return new
        {
            type = "telemetry",
            ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 1000.0,
            cpuUsagePct = cpuUsagePct ?? 0.0,
            cpuClockMHz,
            cpuTempC,
            coreTemps,
            coreDeltaC,
            cpuPowerW,
            fanRpm,
            gpuCoreTempC,
            gpuHotspotTempC,
            gpuHotspotDeltaC,
            gpuPowerW,
            gpuUsagePct,
            gpuClockMHz,
            gpuFanPct,
            ramUsedPct = GetRamUsedPct(),
            topProcesses = procTracker.SampleTop(5),
            stress = stress.GetStatus(),
            sources = new
            {
                cpuTemp = cpuTempC.HasValue ? "LibreHardwareMonitor" : null,
                gpu = gpuCoreTempC.HasValue ? "LibreHardwareMonitor" : null,
                processes = "System.Diagnostics"
            },
            notes
        };
    }

    private static async Task SendJsonAsync(WebSocket ws, object payload, CancellationToken ct)
    {
        if (ws.State != WebSocketState.Open) return;
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload, JsonOpts));
        await ws.SendAsync(bytes, WebSocketMessageType.Text, true, ct);
    }

    public static async Task Main(string[] args)
    {
        Console.Title = $"PastePulse Live Agent v{Version}";

        var isAdmin = IsAdministrator();
        var computer = new Computer
        {
            IsCpuEnabled = true,
            IsGpuEnabled = true,
            IsMotherboardEnabled = true,
            IsControllerEnabled = true,
            IsMemoryEnabled = false,
            IsNetworkEnabled = false,
            IsStorageEnabled = false
        };

        var visitor = new UpdateVisitor();
        computer.Open();
        computer.Accept(visitor);

        var cpuName = computer.Hardware.FirstOrDefault(h => h.HardwareType == HardwareType.Cpu)?.Name ?? "Unknown CPU";
        var gpuHw = computer.Hardware.FirstOrDefault(h => h.HardwareType is HardwareType.GpuNvidia or HardwareType.GpuAmd)
                    ?? computer.Hardware.FirstOrDefault(h => h.HardwareType == HardwareType.GpuIntel);
        var gpuName = gpuHw?.Name ?? "No dedicated GPU detected";

        var builder = WebApplication.CreateBuilder(args);
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls($"http://{Host}:{Port}");

        await using var app = builder.Build();
        app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(20) });

        app.Map("/", async context =>
        {
            if (!context.WebSockets.IsWebSocketRequest)
            {
                context.Response.ContentType = "application/json";
                await context.Response.WriteAsync(JsonSerializer.Serialize(new
                {
                    agent = "PastePulse Live Agent",
                    version = Version,
                    engine = "LibreHardwareMonitorLib",
                    status = "ok"
                }, JsonOpts));
                return;
            }

            var origin = context.Request.Headers.Origin.ToString();
            if (!IsOriginAllowed(origin))
            {
                context.Response.StatusCode = 403;
                return;
            }

            using var ws = await context.WebSockets.AcceptWebSocketAsync();
            using var stress = new StressController();
            using var sessionCts = new CancellationTokenSource();
            var procTracker = new ProcessTracker();
            procTracker.SampleTop(5); // Prime CPU delta baseline

            var handshake = new
            {
                type = "handshake",
                agent = "PastePulse Live Agent",
                version = Version,
                os = RuntimeInformation.OSDescription,
                cpuName,
                cpuCoresLogical = Environment.ProcessorCount,
                gpuName,
                isAdmin,
                intervalMs = 1000,
                capabilities = new
                {
                    nativeCpuStress = true,
                    maxStressSec = StressController.MaxDurationSec,
                    embeddedLibreHardwareMonitor = true
                }
            };

            await SendJsonAsync(ws, handshake, sessionCts.Token);

            var sendLoop = Task.Run(async () =>
            {
                while (!sessionCts.IsCancellationRequested && ws.State == WebSocketState.Open)
                {
                    var sw = Stopwatch.StartNew();
                    try
                    {
                        var sample = CollectTelemetry(computer, visitor, procTracker, stress, isAdmin);
                        await SendJsonAsync(ws, sample, sessionCts.Token);
                    }
                    catch
                    {
                        break;
                    }
                    var waitMs = Math.Max(50, 1000 - (int)sw.ElapsedMilliseconds);
                    try { await Task.Delay(waitMs, sessionCts.Token); } catch { break; }
                }
            });

            var recvLoop = Task.Run(async () =>
            {
                var buffer = new byte[4096];
                while (!sessionCts.IsCancellationRequested && ws.State == WebSocketState.Open)
                {
                    WebSocketReceiveResult result;
                    try
                    {
                        result = await ws.ReceiveAsync(buffer, sessionCts.Token);
                    }
                    catch
                    {
                        break;
                    }

                    if (result.MessageType == WebSocketMessageType.Close)
                        break;

                    var text = Encoding.UTF8.GetString(buffer, 0, result.Count);
                    try
                    {
                        using var doc = JsonDocument.Parse(text);
                        var cmd = doc.RootElement.TryGetProperty("cmd", out var cmdEl) ? cmdEl.GetString() : null;
                        if (cmd == "start_stress")
                        {
                            var dur = doc.RootElement.TryGetProperty("durationSec", out var dEl) ? dEl.GetInt32() : 45;
                            int? threads = doc.RootElement.TryGetProperty("threads", out var tEl) && tEl.ValueKind == JsonValueKind.Number
                                ? tEl.GetInt32()
                                : null;
                            var st = stress.Start(dur, threads);
                            await SendJsonAsync(ws, new { type = "stress_ack", stress = st }, sessionCts.Token);
                        }
                        else if (cmd == "stop_stress")
                        {
                            var st = stress.Stop();
                            await SendJsonAsync(ws, new { type = "stress_ack", stress = st }, sessionCts.Token);
                        }
                    }
                    catch
                    {
                        // Ignore malformed commands cleanly
                    }
                }
            });

            await Task.WhenAny(sendLoop, recvLoop);
            await sessionCts.CancelAsync();
            stress.Stop();
            try { await Task.WhenAll(sendLoop, recvLoop); } catch { }
        });

        Console.WriteLine("============================================================");
        Console.WriteLine($"  PastePulse Live Agent v{Version} (LibreHardwareMonitorLib)");
        Console.WriteLine("============================================================");
        Console.WriteLine($"  Endpoint : ws://{Host}:{Port}");
        Console.WriteLine($"  CPU      : {cpuName}");
        Console.WriteLine($"  GPU      : {gpuName}");
        Console.WriteLine($"  Admin    : {(isAdmin ? "Yes (full hardware sensors active)" : "No")}");
        Console.WriteLine("  Privacy  : Localhost ONLY — zero external network calls.");
        Console.WriteLine("  Tip      : If CPU °C shows blank, run: winget install namazso.PawnIO");
        Console.WriteLine("  Open     : https://thefayid.github.io/PastePulse/");
        Console.WriteLine("  Keep this window open while scanning. Press Ctrl+C to stop.");
        Console.WriteLine("============================================================");

        try
        {
            await app.RunAsync();
        }
        catch (IOException ex) when (ex.InnerException is SocketException se && se.SocketErrorCode == SocketError.AddressAlreadyInUse)
        {
            Console.WriteLine();
            Console.WriteLine($"[!] PastePulse Agent is already running on ws://{Host}:{Port}.");
            Console.WriteLine("    Close the other agent window first.");
            Environment.ExitCode = 1;
        }
        finally
        {
            computer.Close();
        }
    }
}

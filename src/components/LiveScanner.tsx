import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Fan,
  Flame,
  Gauge,
  Play,
  RefreshCw,
  Settings2,
  Square,
  Terminal,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { SCAN_PRESETS, type AgentHandshake, type ChartPoint, type ScanPresetKey, type TelemetryTick } from '../types/live';

interface LiveScannerProps {
  connState: 'connecting' | 'connected' | 'offline';
  handshake: AgentHandshake | null;
  latest: TelemetryTick | null;
  chartData: ChartPoint[];
  stage: 'ready' | 'idle' | 'load' | 'cooldown';
  elapsedSec: number;
  preset: ScanPresetKey;
  ambientC: number;
  manualLoadOn: boolean;
  onPresetChange: (preset: ScanPresetKey) => void;
  onAmbientChange: (ambient: number) => void;
  onConnect: () => void;
  onStartScan: () => void;
  onStopScan: () => void;
  onToggleManualLoad: () => void;
  onOpenSetup: () => void;
}

const RUN_CMD_WIN = 'python agent/pastepulse_agent.py';
const RUN_CMD_LINUX = 'python3 agent/pastepulse_agent.py';
const AGENT_WIN_URL = 'https://github.com/thefayid/PastePulse/releases/latest/download/PastePulseAgent.exe';
const AGENT_LINUX_URL = 'https://github.com/thefayid/PastePulse/releases/latest/download/PastePulseAgent-linux-x64';
const RELEASES_URL = 'https://github.com/thefayid/PastePulse/releases';

export function LiveScanner({
  connState,
  handshake,
  latest,
  chartData,
  stage,
  elapsedSec,
  preset,
  ambientC,
  manualLoadOn,
  onPresetChange,
  onAmbientChange,
  onConnect,
  onStartScan,
  onStopScan,
  onToggleManualLoad,
  onOpenSetup,
}: LiveScannerProps) {
  const [copied, setCopied] = useState(false);
  const detectedBrowserLinux = typeof navigator !== 'undefined' && /linux/i.test(navigator.userAgent);
  const [selectedOs, setSelectedOs] = useState<'windows' | 'linux'>(detectedBrowserLinux ? 'linux' : 'windows');
  const isSelectedLinux = selectedOs === 'linux';
  const isAgentLinux = handshake?.os ? /linux/i.test(handshake.os) : isSelectedLinux;
  const runCmd = isSelectedLinux ? RUN_CMD_LINUX : RUN_CMD_WIN;
  const downloadUrl = isSelectedLinux ? AGENT_LINUX_URL : AGENT_WIN_URL;
  const downloadLabel = isSelectedLinux ? 'Download Linux Agent (x64)' : 'Download Windows Agent (.exe)';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(runCmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const activePreset = SCAN_PRESETS[preset];
  const scanning = stage !== 'ready';
  const waitingFirstTick = connState === 'connected' && latest === null;

  return (
    <div className="space-y-6 pb-12">
      {connState !== 'connected' ? (
        <div className="surface-card mx-auto mt-8 max-w-xl p-8 text-center sm:p-10">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#e8f0fe] text-[#1a73e8]">
            <Activity className="h-6 w-6" />
          </div>

          <h1 className="mt-5 text-2xl font-semibold tracking-tight text-[#202124]">
            Connect Local Telemetry Agent
          </h1>

          {/* Clean OS Selector so every visitor can see Windows & Linux */}
          <div className="mt-4 inline-flex overflow-hidden rounded-lg border border-[#dadce0] bg-white">
            <button
              type="button"
              onClick={() => setSelectedOs('windows')}
              className={`px-4 py-1.5 text-xs font-medium transition ${
                !isSelectedLinux
                  ? 'bg-[#e8f0fe] text-[#1967d2]'
                  : 'bg-white text-[#5f6368] hover:bg-[#f8f9fa] hover:text-[#202124]'
              }`}
            >
              Windows
            </button>
            <button
              type="button"
              onClick={() => setSelectedOs('linux')}
              className={`border-l border-[#dadce0] px-4 py-1.5 text-xs font-medium transition ${
                isSelectedLinux
                  ? 'bg-[#e8f0fe] text-[#1967d2]'
                  : 'bg-white text-[#5f6368] hover:bg-[#f8f9fa] hover:text-[#202124]'
              }`}
            >
              Linux
            </button>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-[#5f6368]">
            {isSelectedLinux ? (
              <>
                Download and run the open-source companion agent on Linux (
                <code className="rounded bg-[#f1f3f4] px-1 py-0.5 font-mono text-xs text-[#202124]">
                  chmod +x PastePulseAgent-linux-x64 &amp;&amp; ./PastePulseAgent-linux-x64
                </code>
                ) to read real hardware sensors locally in your browser.
              </>
            ) : (
              'Download and run the open-source companion agent on your Windows PC (as Administrator for full CPU °C) to read real hardware sensors locally in your browser.'
            )}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <a
              href={downloadUrl}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1a73e8] px-6 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#1557b0]"
            >
              <Download className="h-4 w-4" />
              {downloadLabel}
            </a>
            <button
              type="button"
              onClick={onConnect}
              disabled={connState === 'connecting'}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#dadce0] bg-white px-5 py-2.5 text-sm font-medium text-[#3c4043] transition hover:bg-[#f1f3f4] disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${connState === 'connecting' ? 'animate-spin' : ''}`} />
              {connState === 'connecting' ? 'Connecting…' : 'Connect agent'}
            </button>
          </div>

          <p className="mt-3 text-xs text-[#5f6368]">
            Click <strong>Allow</strong> when your browser prompts for local network access ·{' '}
            <a
              href={RELEASES_URL}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-[#1a73e8] hover:underline"
            >
              View releases
            </a>
          </p>

          <div className="mt-6 rounded-lg border border-[#dadce0] bg-[#f8f9fa] p-4 text-left">
            <div className="mb-2 flex items-center justify-between text-xs font-medium text-[#5f6368]">
              <span className="inline-flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5 text-[#5f6368]" />
                Or run from source (Python)
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded-md border border-[#dadce0] bg-white px-2.5 py-1 text-xs font-medium text-[#3c4043] hover:bg-[#f1f3f4]"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-[#137333]" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <code className="block overflow-x-auto font-mono text-xs text-[#202124]">{runCmd}</code>
          </div>

          <div className="mt-4">
            <button
              type="button"
              onClick={onOpenSetup}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5f6368] hover:text-[#1a73e8]"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Sensor setup &amp; privacy guide
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Page Header & Controls */}
          <div className="surface-card p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <h1 className="text-xl font-semibold tracking-tight text-[#202124] sm:text-2xl">
                  {scanning ? 'Thermal scan in progress' : 'Thermal Health Scanner'}
                </h1>
                <p className="mt-1 truncate text-sm text-[#5f6368]">
                  {handshake?.cpuName}
                  {handshake?.gpuName &&
                  !handshake.gpuName.includes('No NVIDIA') &&
                  !handshake.gpuName.includes('No dedicated')
                    ? ` · ${handshake.gpuName}`
                    : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {!scanning ? (
                  <>
                    <button
                      type="button"
                      onClick={onToggleManualLoad}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-medium transition ${
                        manualLoadOn
                          ? 'border-[#f6aea9] bg-[#fce8e6] text-[#c5221f]'
                          : 'border-[#dadce0] bg-white text-[#3c4043] hover:bg-[#f1f3f4]'
                      }`}
                    >
                      <Flame className={`h-4 w-4 ${manualLoadOn ? 'text-[#c5221f]' : 'text-[#e37400]'}`} />
                      {manualLoadOn ? 'Stop load' : 'Test load'}
                    </button>
                    <button
                      type="button"
                      onClick={onStartScan}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1a73e8] px-5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-[#1557b0]"
                    >
                      <Play className="h-4 w-4 fill-current" />
                      Start {activePreset.total}s scan
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={onStopScan}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#f6aea9] bg-[#fce8e6] px-4 py-2 text-sm font-medium text-[#c5221f] hover:bg-[#fad2cf]"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Stop ({elapsedSec}s / {activePreset.total}s)
                  </button>
                )}
              </div>
            </div>

            {/* Segmented Duration Control + Ambient Temp */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#e8eaed] pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex overflow-hidden rounded-lg border border-[#dadce0] bg-white">
                  {(Object.keys(SCAN_PRESETS) as ScanPresetKey[]).map((key, idx) => {
                    const p = SCAN_PRESETS[key];
                    const active = preset === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={scanning}
                        onClick={() => onPresetChange(key)}
                        className={`px-3.5 py-1.5 text-xs font-medium transition ${
                          idx > 0 ? 'border-l border-[#dadce0]' : ''
                        } ${
                          active
                            ? 'bg-[#e8f0fe] text-[#1967d2]'
                            : 'bg-white text-[#5f6368] hover:bg-[#f8f9fa] hover:text-[#202124]'
                        } disabled:opacity-50`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
                <span className="hidden text-xs text-[#5f6368] md:inline">
                  {activePreset.idle}s idle · {activePreset.load}s load · {activePreset.cool}s cool-down
                </span>
              </div>

              <label className="inline-flex items-center gap-2 rounded-lg border border-[#dadce0] bg-[#f8f9fa] px-3 py-1.5 text-xs font-medium text-[#5f6368]">
                Room temperature
                <input
                  type="number"
                  min={10}
                  max={45}
                  disabled={scanning}
                  value={ambientC}
                  onChange={(e) => onAmbientChange(Number(e.target.value))}
                  className="w-11 rounded border border-[#dadce0] bg-white px-1.5 py-0.5 text-right font-mono text-xs font-medium text-[#202124] outline-none focus:border-[#1a73e8]"
                />
                <span>°C</span>
              </label>
            </div>

            {/* Active Scan Progress */}
            {scanning && (
              <div className="mt-4 space-y-2 rounded-lg border border-[#d2e3fc] bg-[#e8f0fe]/50 p-3.5">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-[#1967d2]">
                    {stage === 'idle'
                      ? 'Stage 1 of 3 — Recording idle baseline'
                      : stage === 'load'
                        ? 'Stage 2 of 3 — Applying CPU and GPU thermal load'
                        : 'Stage 3 of 3 — Measuring cool-down recovery'}
                  </span>
                  <span className="font-mono text-[#5f6368] tabular-nums">
                    {elapsedSec}s / {activePreset.total}s
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#d2e3fc]">
                  <div
                    className={`h-full rounded-full transition-all duration-700 ${
                      stage === 'load' ? 'bg-[#d93025]' : stage === 'cooldown' ? 'bg-[#1e8e3e]' : 'bg-[#1a73e8]'
                    }`}
                    style={{ width: `${Math.min(100, (elapsedSec / activePreset.total) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {/* Sensor Availability Bar */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-[#e6f4ea] px-2.5 py-0.5 font-medium text-[#137333]">
                  <CheckCircle2 className="h-3.5 w-3.5" /> CPU load &amp; processes
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium ${
                    latest?.gpuCoreTempC != null
                      ? 'bg-[#e6f4ea] text-[#137333]'
                      : 'bg-[#f1f3f4] text-[#5f6368]'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> GPU {latest?.sources.gpu ?? 'pending'}
                </span>
                {latest && latest.cpuTempC === null && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#fef7e0] px-2.5 py-0.5 font-medium text-[#b06000]">
                    <AlertTriangle className="h-3.5 w-3.5" />{' '}
                    {isAgentLinux ? 'CPU °C requires hwmon (coretemp/k10temp)' : 'CPU °C requires PawnIO driver'}
                  </span>
                )}
              </div>

              {latest && latest.cpuTempC === null && (
                <button
                  type="button"
                  onClick={onOpenSetup}
                  className="inline-flex items-center gap-1 font-medium text-[#1a73e8] hover:underline"
                >
                  Configure sensors <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* 6 KPI Metric Cards */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {[
              {
                label: 'CPU temp',
                icon: Cpu,
                iconColor: 'text-[#1a73e8]',
                val: waitingFirstTick ? '…' : latest?.cpuTempC != null ? `${latest.cpuTempC.toFixed(0)}°C` : '—',
                sub: waitingFirstTick ? 'Reading' : latest?.sources.cpuTemp ?? 'Admin / LHM',
              },
              {
                label: 'Core delta',
                icon: Gauge,
                iconColor: 'text-[#d93025]',
                val: waitingFirstTick ? '…' : latest?.coreDeltaC != null ? `${latest.coreDeltaC.toFixed(1)}°C` : '—',
                sub: 'Pump-out check',
              },
              {
                label: 'GPU temp',
                icon: Flame,
                iconColor: 'text-[#d93025]',
                val: waitingFirstTick ? '…' : latest?.gpuCoreTempC != null ? `${latest.gpuCoreTempC.toFixed(0)}°C` : '—',
                sub: waitingFirstTick
                  ? 'Reading'
                  : latest?.gpuHotspotTempC != null && latest.gpuCoreTempC != null
                    ? `Hotspot ${latest.gpuHotspotTempC.toFixed(1)}°C (Δ ${(latest.gpuHotspotTempC - latest.gpuCoreTempC).toFixed(1)}°C)`
                    : `Load ${latest?.gpuUsagePct?.toFixed(0) ?? '—'}%`,
              },
              {
                label: 'GPU power',
                icon: Zap,
                iconColor: 'text-[#e37400]',
                val: waitingFirstTick ? '…' : latest?.gpuPowerW != null ? `${latest.gpuPowerW.toFixed(1)} W` : '—',
                sub: latest?.cpuPowerW != null ? `CPU ${latest.cpuPowerW.toFixed(1)} W` : 'Board draw',
              },
              {
                label: 'CPU load',
                icon: Activity,
                iconColor: 'text-[#1a73e8]',
                val: waitingFirstTick ? '…' : latest ? `${latest.cpuUsagePct.toFixed(0)}%` : '—',
                sub: latest?.cpuClockMHz ? `${(latest.cpuClockMHz / 1000).toFixed(2)} GHz` : '—',
              },
              {
                label: 'Fan speed',
                icon: Fan,
                iconColor: 'text-[#137333]',
                val: waitingFirstTick ? '…' : latest?.fanRpm != null ? `${Math.round(latest.fanRpm)}` : '—',
                sub: latest?.fanRpm != null ? 'RPM' : 'EC / LHM',
              },
            ].map((tile) => {
              const Icon = tile.icon;
              return (
                <div key={tile.label} className="surface-card p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#5f6368]">{tile.label}</span>
                    <Icon className={`h-4 w-4 ${tile.iconColor}`} />
                  </div>
                  <div className="mt-2 font-mono text-2xl font-semibold text-[#202124] tabular-nums">
                    {tile.val}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[#80868b]">{tile.sub}</div>
                </div>
              );
            })}
          </div>

          {/* Live Chart + Top Processes */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="surface-card p-5 lg:col-span-2">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-[#202124]">Live Telemetry Timeline</h2>
                  <p className="text-xs text-[#5f6368]">Updated once per second directly from local hardware</p>
                </div>
                {waitingFirstTick && <span className="text-xs text-[#1a73e8]">Initializing sensors…</span>}
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e8eaed" />
                    <XAxis dataKey="timeLabel" stroke="#80868b" tick={{ fontSize: 11, fill: '#5f6368' }} />
                    <YAxis stroke="#80868b" tick={{ fontSize: 11, fill: '#5f6368' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#ffffff',
                        borderColor: '#dadce0',
                        borderRadius: '8px',
                        boxShadow: '0 2px 6px rgba(60,64,67,0.12)',
                        fontSize: '12px',
                        color: '#202124',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px', color: '#5f6368' }} />
                    <Area
                      type="monotone"
                      dataKey="gpuCoreTempC"
                      name="GPU °C"
                      stroke="#d93025"
                      fill="#d93025"
                      fillOpacity={0.08}
                      strokeWidth={2}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="cpuTempC"
                      name="CPU °C"
                      stroke="#1a73e8"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="cpuUsagePct"
                      name="CPU %"
                      stroke="#681da8"
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="gpuPowerW"
                      name="GPU W"
                      stroke="#e37400"
                      strokeWidth={1.5}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="surface-card p-5">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-[#202124]">Top Running Processes</h2>
                <p className="text-xs text-[#5f6368]">Verifies whether heat matches active CPU work</p>
              </div>

              {waitingFirstTick || !latest?.topProcesses.length ? (
                <div className="py-8 text-center text-xs text-[#80868b]">Reading process usage…</div>
              ) : (
                <div className="divide-y divide-[#f1f3f4]">
                  {latest.topProcesses.slice(0, 5).map((p) => (
                    <div key={`${p.pid}-${p.name}`} className="py-2.5 first:pt-0 last:pb-0">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-[#202124]">{p.name}</span>
                        <span
                          className={`shrink-0 font-mono font-semibold tabular-nums ${
                            p.cpuPct >= 10 ? 'text-[#b06000]' : 'text-[#1a73e8]'
                          }`}
                        >
                          {p.cpuPct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e8eaed]">
                          <div
                            className={`h-full rounded-full ${p.cpuPct >= 10 ? 'bg-[#e37400]' : 'bg-[#1a73e8]'}`}
                            style={{ width: `${Math.min(100, Math.max(2, p.cpuPct * 3))}%` }}
                          />
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-[#80868b] tabular-nums">
                          {p.memMb.toFixed(0)} MB
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

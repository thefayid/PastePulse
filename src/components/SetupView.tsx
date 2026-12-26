import { Check, CheckCircle2, Copy, ShieldCheck, Terminal, XCircle } from 'lucide-react';
import { useState } from 'react';

interface SensorStatusSummary {
  connected: boolean;
  isAdmin: boolean;
  os?: string | null;
  hasCpuTemp: boolean;
  hasCoreTemps: boolean;
  hasGpuTemp: boolean;
  hasFanRpm: boolean;
  hasCpuPower: boolean;
  cpuTempSource: string | null;
  gpuSource: string | null;
}

interface SetupViewProps {
  sensorStatus: SensorStatusSummary;
  onReconnect: () => void;
}

const PAWNIO_CMD = 'winget install namazso.PawnIO';
const LINUX_SENSORS_CMD = 'sudo apt install lm-sensors && sudo sensors-detect --auto';
const ADMIN_CMD_WIN = 'python agent/pastepulse_agent.py';
const ADMIN_CMD_LINUX = 'python3 agent/pastepulse_agent.py';

export function SetupView({ sensorStatus, onReconnect }: SetupViewProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const autoIsLinux = sensorStatus.os
    ? /linux/i.test(sensorStatus.os)
    : typeof navigator !== 'undefined' && /linux/i.test(navigator.userAgent);
  const [manualOs, setManualOs] = useState<'windows' | 'linux' | null>(null);
  const isLinux = manualOs ? manualOs === 'linux' : autoIsLinux;
  const primaryCmd = isLinux ? LINUX_SENSORS_CMD : PAWNIO_CMD;
  const pythonCmd = isLinux ? ADMIN_CMD_LINUX : ADMIN_CMD_WIN;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore
    }
  };

  const rows = [
    {
      label: 'CPU Load, Clocks & Running Apps',
      ok: sensorStatus.connected,
      detail: sensorStatus.connected ? 'Live via psutil' : 'Agent offline',
    },
    {
      label: 'NVIDIA / AMD GPU Temp, Power & Load',
      ok: sensorStatus.hasGpuTemp,
      detail: sensorStatus.gpuSource ? `Live via ${sensorStatus.gpuSource}` : 'Unavailable / integrated GPU',
    },
    {
      label: 'CPU Package / Die Temp (°C)',
      ok: sensorStatus.hasCpuTemp,
      detail: sensorStatus.cpuTempSource
        ? `Live via ${sensorStatus.cpuTempSource}`
        : isLinux
          ? 'Requires coretemp / k10temp in /sys/class/hwmon'
          : 'Requires PawnIO driver & Administrator privileges',
    },
    {
      label: 'Per-Core Temps (Pump-Out Delta)',
      ok: sensorStatus.hasCoreTemps,
      detail: sensorStatus.hasCoreTemps
        ? 'Live via LHM / hwmon'
        : isLinux
          ? 'Not exposed by CPU hwmon driver'
          : 'Open LibreHardwareMonitor with WMI enabled',
    },
    {
      label: 'CPU Package Power (Watts)',
      ok: sensorStatus.hasCpuPower,
      detail: sensorStatus.hasCpuPower
        ? isLinux
          ? 'Live via Intel RAPL'
          : 'Live via LHM'
        : isLinux
          ? 'Run agent with sudo for Intel RAPL energy_uj'
          : 'Open LibreHardwareMonitor with WMI enabled',
    },
    {
      label: 'Fan / AIO Pump RPM',
      ok: sensorStatus.hasFanRpm,
      detail: sensorStatus.hasFanRpm
        ? 'Live via EC / LHM / hwmon'
        : isLinux
          ? 'No fan*_input exposed in /sys/class/hwmon'
          : 'Open LibreHardwareMonitor with WMI enabled',
    },
  ];

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#202124] sm:text-2xl">
            Sensor Setup &amp; Permissions
          </h1>
          <p className="mt-1 text-sm text-[#5f6368]">
            Verify which hardware sensors are active and unlock full CPU die diagnostics.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-lg border border-[#dadce0] bg-white">
            <button
              type="button"
              onClick={() => setManualOs('windows')}
              className={`px-3 py-1.5 text-xs font-medium transition ${
                !isLinux
                  ? 'bg-[#e8f0fe] text-[#1967d2]'
                  : 'bg-white text-[#5f6368] hover:bg-[#f8f9fa]'
              }`}
            >
              Windows
            </button>
            <button
              type="button"
              onClick={() => setManualOs('linux')}
              className={`border-l border-[#dadce0] px-3 py-1.5 text-xs font-medium transition ${
                isLinux
                  ? 'bg-[#e8f0fe] text-[#1967d2]'
                  : 'bg-white text-[#5f6368] hover:bg-[#f8f9fa]'
              }`}
            >
              Linux
            </button>
          </div>
          <button
            type="button"
            onClick={onReconnect}
            className="rounded-lg bg-[#1a73e8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1557b0]"
          >
            Reconnect agent
          </button>
        </div>
      </div>

      {/* Checklist */}
      <div className="surface-card p-6">
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#202124]">Active Sensor Checklist</h2>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
              sensorStatus.isAdmin
                ? 'border-[#ceead6] bg-[#e6f4ea] text-[#137333]'
                : 'border-[#fde293] bg-[#fef7e0] text-[#b06000]'
            }`}
          >
            {sensorStatus.connected
              ? sensorStatus.isAdmin
                ? isLinux
                  ? 'Root (sudo) mode'
                  : 'Administrator mode'
                : 'Standard user mode'
              : 'Disconnected'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {rows.map((r) => (
            <div
              key={r.label}
              className={`flex items-start gap-3 rounded-lg border p-3.5 ${
                r.ok ? 'border-[#ceead6] bg-[#f6fbf7]' : 'border-[#dadce0] bg-[#f8f9fa]'
              }`}
            >
              {r.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#1e8e3e]" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#80868b]" />
              )}
              <div>
                <div className="text-xs font-semibold text-[#202124]">{r.label}</div>
                <div className="mt-0.5 text-[11px] text-[#5f6368]">{r.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Instructions */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="surface-card p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#202124]">
              <Terminal className="h-4 w-4 text-[#1a73e8]" />
              {isLinux ? 'Enable Linux Hardware Sensors (Optional)' : 'Install PawnIO Driver (Required for CPU °C)'}
            </div>
            <button
              type="button"
              onClick={() => copyText('primary', primaryCmd)}
              className="inline-flex items-center gap-1 rounded-md border border-[#dadce0] bg-white px-2.5 py-1 text-xs font-medium text-[#3c4043] hover:bg-[#f1f3f4]"
            >
              {copiedKey === 'primary' ? <Check className="h-3.5 w-3.5 text-[#137333]" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey === 'primary' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-lg border border-[#dadce0] bg-[#f8f9fa] p-3 font-mono text-[11px] text-[#202124]">
            {primaryCmd}
          </pre>
          {isLinux ? (
            <p className="mt-2.5 text-xs leading-relaxed text-[#5f6368]">
              Most Linux kernels expose <code className="font-mono text-[11px]">coretemp</code> /{' '}
              <code className="font-mono text-[11px]">k10temp</code> in{' '}
              <code className="font-mono text-[11px]">/sys/class/hwmon</code> automatically without root. Run with{' '}
              <code className="font-mono text-[11px]">sudo</code> only if you also want Intel RAPL CPU package wattage.
            </p>
          ) : (
            <p className="mt-2.5 text-xs leading-relaxed text-[#5f6368]">
              Modern <strong className="text-[#202124]">LibreHardwareMonitorLib</strong> uses the Defender-safe PawnIO
              driver to read CPU die temps, per-core deltas, clocks, and wattage. Run once in Administrator PowerShell,
              then restart <code className="font-mono text-[11px]">PastePulseAgent.exe</code>.
            </p>
          )}
        </div>

        <div className="surface-card p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#202124]">
              <Terminal className="h-4 w-4 text-[#1a73e8]" />
              Or Run Python Source Agent
            </div>
            <button
              type="button"
              onClick={() => copyText('admin', pythonCmd)}
              className="inline-flex items-center gap-1 rounded-md border border-[#dadce0] bg-white px-2.5 py-1 text-xs font-medium text-[#3c4043] hover:bg-[#f1f3f4]"
            >
              {copiedKey === 'admin' ? <Check className="h-3.5 w-3.5 text-[#137333]" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey === 'admin' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-lg border border-[#dadce0] bg-[#f8f9fa] p-3 font-mono text-[11px] text-[#202124]">
            {pythonCmd}
          </pre>
          <p className="mt-2.5 text-xs leading-relaxed text-[#5f6368]">
            {isLinux ? (
              <>
                Run from source on Linux (<code className="font-mono text-[11px]">/sys/class/hwmon</code> + optional{' '}
                <code className="font-mono text-[11px]">sudo</code> for Intel RAPL). Requires{' '}
                <code className="font-mono text-[11px]">pip install -r agent/requirements.txt</code>.
              </>
            ) : (
              <>
                Alternative for developers running from source on Windows. Requires{' '}
                <code className="font-mono text-[11px]">pip install -r agent/requirements.txt</code>.
              </>
            )}
          </p>
        </div>
      </div>

      {/* Privacy & Architecture */}
      <div className="surface-card p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#202124]">
          <ShieldCheck className="h-4 w-4 text-[#1e8e3e]" />
          Security &amp; Data Integrity
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 text-xs text-[#5f6368] sm:grid-cols-3">
          <div className="rounded-lg border border-[#e8eaed] bg-[#f8f9fa] p-3.5">
            <div className="font-semibold text-[#202124]">Localhost only</div>
            <p className="mt-1">
              Binds strictly to <code className="rounded bg-[#e8eaed] px-1 py-0.5 font-mono text-[11px] text-[#202124]">127.0.0.1:47321</code>. Never reachable from local networks or the web.
            </p>
          </div>
          <div className="rounded-lg border border-[#e8eaed] bg-[#f8f9fa] p-3.5">
            <div className="font-semibold text-[#202124]">Zero fabricated values</div>
            <p className="mt-1">
              Unavailable sensors display <code className="rounded bg-[#e8eaed] px-1 py-0.5 font-mono text-[11px] text-[#202124]">—</code>, and incomplete scans never report a false healthy score.
            </p>
          </div>
          <div className="rounded-lg border border-[#e8eaed] bg-[#f8f9fa] p-3.5">
            <div className="font-semibold text-[#202124]">HTTPS ready</div>
            <p className="mt-1">
              Built for HTTPS hosting (such as <code className="rounded bg-[#e8eaed] px-1 py-0.5 font-mono text-[11px] text-[#202124]">github.io</code>). Click <strong>Allow</strong> when prompted for local network access.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { HistoryView } from './components/HistoryView';
import { LiveScanner } from './components/LiveScanner';
import { Navbar, type MainTab } from './components/Navbar';
import { ReportView } from './components/ReportView';
import { SetupView } from './components/SetupView';
import { buildSensorLog } from './engine/csvParser';
import { diagnoseSensorLog } from './engine/diagnosticEngine';
import {
  clearReportHistory,
  deleteReportFromHistory,
  loadReportHistory,
  saveReportToHistory,
  type SavedReportEntry,
} from './engine/reportHistory';
import type { DiagnosticReport } from './types/diagnostics';
import {
  SCAN_PRESETS,
  type AgentHandshake,
  type ChartPoint,
  type ScanPresetKey,
  type TelemetryTick,
} from './types/live';
import { detectHardwareContext } from './utils/hardwareDetect';

const WS_URL = 'ws://127.0.0.1:47321';

function createWebGLGpuStress(canvas: HTMLCanvasElement): (() => void) | null {
  const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
  if (!gl) return null;
  const ctx = gl as WebGLRenderingContext;
  const vsSrc = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';
  const fsSrc = `
    precision highp float;
    uniform float t;
    void main() {
      vec2 uv = gl_FragCoord.xy / 512.0;
      float acc = 0.0;
      for (int i = 1; i <= 140; i++) {
        float fi = float(i);
        acc += sin(uv.x * fi + t * 0.7) * cos(uv.y * fi - t * 0.5);
        acc = sqrt(abs(acc) + 0.001);
      }
      gl_FragColor = vec4(fract(acc * 0.3), fract(acc * 0.6), 0.7, 1.0);
    }
  `;
  const compile = (type: number, src: string) => {
    const s = ctx.createShader(type);
    if (!s) return null;
    ctx.shaderSource(s, src);
    ctx.compileShader(s);
    return ctx.getShaderParameter(s, ctx.COMPILE_STATUS) ? s : null;
  };
  const vs = compile(ctx.VERTEX_SHADER, vsSrc);
  const fs = compile(ctx.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = ctx.createProgram();
  if (!prog) return null;
  ctx.attachShader(prog, vs);
  ctx.attachShader(prog, fs);
  ctx.linkProgram(prog);
  if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) return null;
  ctx.useProgram(prog);
  const buf = ctx.createBuffer();
  ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
  ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), ctx.STATIC_DRAW);
  const loc = ctx.getAttribLocation(prog, 'p');
  ctx.enableVertexAttribArray(loc);
  ctx.vertexAttribPointer(loc, 2, ctx.FLOAT, false, 0, 0);
  const uTime = ctx.getUniformLocation(prog, 't');

  let active = true;
  let rafId = 0;
  const start = performance.now();
  const render = () => {
    if (!active) return;
    ctx.viewport(0, 0, canvas.width, canvas.height);
    ctx.uniform1f(uTime, (performance.now() - start) * 0.001);
    ctx.drawArrays(ctx.TRIANGLE_STRIP, 0, 4);
    rafId = requestAnimationFrame(render);
  };
  rafId = requestAnimationFrame(render);
  return () => {
    active = false;
    cancelAnimationFrame(rafId);
  };
}

export function App() {
  const [activeTab, setActiveTab] = useState<MainTab>('scanner');
  const [connState, setConnState] = useState<'connecting' | 'connected' | 'offline'>('connecting');
  const [handshake, setHandshake] = useState<AgentHandshake | null>(null);
  const [latest, setLatest] = useState<TelemetryTick | null>(null);
  const [chartData, setChartData] = useState<ChartPoint[]>([]);
  const [preset, setPreset] = useState<ScanPresetKey>('standard');
  const [ambientC, setAmbientC] = useState(24);
  const [stage, setStage] = useState<'ready' | 'idle' | 'load' | 'cooldown'>('ready');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [manualLoadOn, setManualLoadOn] = useState(false);
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [history, setHistory] = useState<SavedReportEntry[]>(() => loadReportHistory());

  const wsRef = useRef<WebSocket | null>(null);
  const startTsRef = useRef(0);
  const recordingRef = useRef(false);
  const recordedRef = useRef<TelemetryTick[]>([]);
  const scanTimerRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stopGpuRef = useRef<(() => void) | null>(null);

  const stopGpu = useCallback(() => {
    if (stopGpuRef.current) {
      stopGpuRef.current();
      stopGpuRef.current = null;
    }
  }, []);

  const startGpu = useCallback(() => {
    stopGpu();
    if (!canvasRef.current) return;
    stopGpuRef.current = createWebGLGpuStress(canvasRef.current);
  }, [stopGpu]);

  const sendCmd = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const stopScan = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    stopGpu();
    sendCmd({ cmd: 'stop_stress' });
    recordingRef.current = false;
    setManualLoadOn(false);
    setStage('ready');
    setElapsedSec(0);
  }, [sendCmd, stopGpu]);

  const connect = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setConnState('connecting');
    startTsRef.current = 0;
    setChartData([]);

    try {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => setConnState('connected');

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'handshake') {
            setHandshake(msg as AgentHandshake);
          } else if (msg.type === 'telemetry') {
            const tick = msg as TelemetryTick;
            setLatest(tick);
            if (!startTsRef.current) startTsRef.current = tick.ts;
            const sec = Math.max(0, Math.round(tick.ts - startTsRef.current));
            const timeLabel = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
            setChartData((prev) => [
              ...prev.slice(-89),
              {
                timeLabel,
                cpuTempC: tick.cpuTempC,
                gpuCoreTempC: tick.gpuCoreTempC,
                cpuUsagePct: tick.cpuUsagePct,
                gpuPowerW: tick.gpuPowerW,
              },
            ]);
            if (recordingRef.current) {
              recordedRef.current.push(tick);
            }
          }
        } catch {
          // ignore
        }
      };

      ws.onerror = () => setConnState('offline');
      ws.onclose = () => {
        stopScan();
        setConnState('offline');
      };
    } catch {
      setConnState('offline');
    }
  }, [stopScan]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      connect();
    }, 0);
    return () => {
      window.clearTimeout(id);
      stopScan();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect, stopScan]);

  const finishScan = useCallback(() => {
    const ticks = [...recordedRef.current];
    stopScan();
    if (ticks.length < 4) return;

    const t0 = ticks[0].ts;
    const coreNamesSet = new Set<string>();
    for (const tick of ticks) {
      Object.keys(tick.coreTemps || {}).forEach((k) => coreNamesSet.add(k));
    }
    const coreNames = Array.from(coreNamesSet);

    const headers = [
      'Time',
      'CPU Package [°C]',
      ...coreNames.map((n) => `${n} [°C]`),
      'CPU Package Power [W]',
      'Total CPU Usage [%]',
      'CPU Clock [MHz]',
      'CPU Fan [RPM]',
      'GPU Temperature [°C]',
      'GPU Hot Spot Temperature [°C]',
      'GPU Core Load [%]',
    ];

    const rawRows: Record<string, string>[] = ticks.map((tick) => {
      const e = Math.max(0, Math.round(tick.ts - t0));
      const row: Record<string, string> = {
        Time: `00:${String(Math.floor(e / 60)).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`,
        'CPU Package [°C]': tick.cpuTempC !== null ? String(tick.cpuTempC) : '',
        'CPU Package Power [W]': tick.cpuPowerW !== null ? String(tick.cpuPowerW) : '',
        'Total CPU Usage [%]': String(tick.cpuUsagePct),
        'CPU Clock [MHz]': tick.cpuClockMHz !== null ? String(tick.cpuClockMHz) : '',
        'CPU Fan [RPM]': tick.fanRpm !== null ? String(tick.fanRpm) : '',
        'GPU Temperature [°C]': tick.gpuCoreTempC !== null ? String(tick.gpuCoreTempC) : '',
        'GPU Hot Spot Temperature [°C]': tick.gpuHotspotTempC !== null ? String(tick.gpuHotspotTempC) : '',
        'GPU Core Load [%]': tick.gpuUsagePct !== null ? String(tick.gpuUsagePct) : '',
      };
      for (const cn of coreNames) {
        row[`${cn} [°C]`] = tick.coreTemps?.[cn] !== undefined ? String(tick.coreTemps[cn]) : '';
      }
      return row;
    });

    const detectedCtx = {
      ...detectHardwareContext(handshake?.cpuName || '', handshake?.gpuName || ''),
      ambientTempC: ambientC,
      os: handshake?.os,
    };

    const log = buildSensorLog(
      rawRows,
      headers,
      `LiveScan_${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}`,
      ambientC,
      { encoding: 'utf-8', delimiter: ',' },
    );

    const nextReport = diagnoseSensorLog(detectedCtx, log);
    setReport(nextReport);
    setHistory(saveReportToHistory(nextReport));
    setActiveTab('report');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [ambientC, handshake, stopScan]);

  const startScan = () => {
    const p = SCAN_PRESETS[preset];
    stopScan();
    recordedRef.current = [];
    recordingRef.current = true;
    setStage('idle');
    setElapsedSec(0);

    let sec = 0;
    scanTimerRef.current = window.setInterval(() => {
      sec += 1;
      setElapsedSec(sec);
      if (sec === p.idle) {
        setStage('load');
        sendCmd({ cmd: 'start_stress', durationSec: p.load + 2 });
        startGpu();
      } else if (sec === p.idle + p.load) {
        setStage('cooldown');
        stopGpu();
        sendCmd({ cmd: 'stop_stress' });
      } else if (sec >= p.total) {
        finishScan();
      }
    }, 1000);
  };

  const toggleManualLoad = () => {
    if (manualLoadOn) {
      stopGpu();
      sendCmd({ cmd: 'stop_stress' });
      setManualLoadOn(false);
    } else {
      sendCmd({ cmd: 'start_stress', durationSec: 90 });
      startGpu();
      setManualLoadOn(true);
    }
  };

  return (
    <div className="min-h-screen bg-[#f8f9fa] text-[#202124]">
      <canvas ref={canvasRef} width={512} height={512} className="pointer-events-none fixed bottom-2 right-2 h-6 w-6 opacity-0" />

      <Navbar
        activeTab={activeTab}
        onSelectTab={(t) => {
          setActiveTab(t);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        connected={connState === 'connected'}
        connecting={connState === 'connecting'}
        hasReport={report !== null}
        historyCount={history.length}
      />

      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6">
        {typeof window !== 'undefined' &&
          window.location.protocol === 'http:' &&
          window.location.hostname !== 'localhost' &&
          window.location.hostname !== '127.0.0.1' && (
            <div className="mb-5 rounded-lg border border-[#fde293] bg-[#fef7e0] px-4 py-3 text-xs font-medium text-[#b06000]">
              Insecure HTTP detected. Please open PastePulse over <strong>HTTPS</strong> for secure operation.
            </div>
          )}
        {activeTab === 'scanner' && (
          <LiveScanner
            connState={connState}
            handshake={handshake}
            latest={latest}
            chartData={chartData}
            stage={stage}
            elapsedSec={elapsedSec}
            preset={preset}
            ambientC={ambientC}
            manualLoadOn={manualLoadOn}
            onPresetChange={setPreset}
            onAmbientChange={setAmbientC}
            onConnect={connect}
            onStartScan={startScan}
            onStopScan={stopScan}
            onToggleManualLoad={toggleManualLoad}
            onOpenSetup={() => setActiveTab('setup')}
          />
        )}

        {activeTab === 'history' && (
          <HistoryView
            entries={history}
            onOpenReport={(r) => {
              setReport(r);
              setActiveTab('report');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onDelete={(id) => setHistory(deleteReportFromHistory(id))}
            onClearAll={() => {
              clearReportHistory();
              setHistory([]);
            }}
            onGoScan={() => setActiveTab('scanner')}
          />
        )}

        {activeTab === 'setup' && (
          <SetupView
            sensorStatus={{
              connected: connState === 'connected',
              isAdmin: Boolean(handshake?.isAdmin),
              os: handshake?.os ?? null,
              hasCpuTemp: latest?.cpuTempC != null,
              hasCoreTemps: Boolean(latest && Object.keys(latest.coreTemps || {}).length >= 2),
              hasGpuTemp: latest?.gpuCoreTempC != null,
              hasFanRpm: latest?.fanRpm != null,
              hasCpuPower: latest?.cpuPowerW != null,
              cpuTempSource: latest?.sources.cpuTemp ?? null,
              gpuSource: latest?.sources.gpu ?? null,
            }}
            onReconnect={connect}
          />
        )}

        {activeTab === 'report' && report && (
          <ReportView report={report} onBack={() => setActiveTab('scanner')} />
        )}
      </main>

      <footer className="no-print border-t border-[#e8eaed] bg-white py-5">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 text-xs text-[#5f6368] sm:px-6">
          <span>PastePulse · Hardware Thermal Diagnostics</span>
          <span>All telemetry processed locally on your device · Zero external uploads</span>
        </div>
      </footer>
    </div>
  );
}

export default App;

export type DeviceFormFactor =
  | 'desktop_tower'
  | 'desktop_sff'
  | 'gaming_laptop'
  | 'ultrabook'
  | 'mini_pc';

export type CpuArchitectureId =
  | 'amd_ryzen_7000_9000'
  | 'amd_ryzen_3000_5000'
  | 'intel_12_to_ultra'
  | 'intel_8_to_11'
  | 'apple_or_other_mobile'
  | 'generic';

export type CoolingType = 'air_stock' | 'air_tower' | 'aio_liquid' | 'laptop_fans';

export type PasteAge = 'under_1y' | '1_to_2y' | '2_to_4y' | 'over_4y' | 'unknown';

export type DustLevel = 'clean' | 'light' | 'heavy' | 'unknown';

export type FanBehavior = 'quiet_normal' | 'loud_constantly' | 'revving_spikes' | 'rattling_or_dead';

export type PowerProfile = 'balanced' | 'performance' | 'silent';

export interface ContextQuiz {
  deviceType: DeviceFormFactor;
  cpuArchitecture: CpuArchitectureId;
  coolingType: CoolingType;
  pasteAge: PasteAge;
  ambientTempC: number;
  dustLevel: DustLevel;
  fanBehavior: FanBehavior;
  powerProfile: PowerProfile;
  experiencesStutter: boolean;
  hotAtIdle: boolean;
  manualIdleTempC?: number | null;
  manualLoadTempC?: number | null;
  deviceLabel?: string;
  os?: string;
}

export interface StressSample {
  elapsedSec: number;
  opsPerSec: number;
  normalizedPct: number;
  phase: 'warmup' | 'measure';
}

export type RunDataQuality = 'High' | 'Moderate' | 'Low (Noisy)' | 'Invalid (Tab Hidden)';

export interface StressTestResult {
  threadsUsed: number;
  warmupSec: number;
  durationSec: number;
  peakOpsPerSec: number;
  earlyMedianOpsPerSec: number;
  lateMedianOpsPerSec: number;
  earlyAvgOpsPerSec: number;
  lateAvgOpsPerSec: number;
  minOpsPerSec: number;
  dropPercent: number; // Median-based drop (immune to single-tick OS spikes)
  rawAvgDropPercent: number; // Mean-based drop shown for transparency
  jitterPct: number; // Coefficient of variation (%) across detrended measured samples
  stabilityScore: number; // 0-100, PURE measurement (NEVER affected by quiz!)
  dataQuality: RunDataQuality;
  tabHiddenDetected: boolean;
  samples: StressSample[];
  completedAt: string;
}

export interface SavedStressRun {
  id: string;
  completedAt: string;
  threadsUsed: number;
  durationSec: number;
  earlyMedianOpsPerSec: number;
  lateMedianOpsPerSec: number;
  dropPercent: number;
  jitterPct: number;
  stabilityScore: number;
  dataQuality: RunDataQuality;
}

export interface ScoreAttribution {
  measuredPenalty: number; // Risk points added strictly by measured CPU/sensor telemetry
  contextPenalty: number; // Risk points added strictly by user-reported context/symptoms
  hardwareNotes: string; // e.g., TjMax / architecture note
}

export interface SensorSample {
  timestampSec: number;
  timeLabel: string;
  cpuTempC?: number;
  coreTempsC?: number[];
  coreDeltaC?: number;
  cpuPowerW?: number;
  cpuUsagePct?: number;
  cpuClockMHz?: number;
  fanRpm?: number;
  gpuCoreTempC?: number;
  gpuHotspotTempC?: number;
  gpuHotspotDeltaC?: number;
  gpuUsagePct?: number;
  throttling?: boolean;
}

export interface DetectedColumns {
  cpuTemp?: string;
  coreTemps: string[];
  cpuPower?: string;
  cpuUsage?: string;
  cpuClock?: string;
  fanRpm?: string;
  gpuCoreTemp?: string;
  gpuHotspotTemp?: string;
  gpuUsage?: string;
  throttling?: string;
  time?: string;
}

export interface CsvParseMetadata {
  encoding: 'utf-8' | 'windows-1252';
  delimiter: ',' | ';' | '\t';
  strippedRows: number;
  idleSampleCount: number;
  loadSampleCount: number;
  classificationMethod: 'cpu_usage' | 'cpu_power' | 'cpu_temp_quartile' | 'insufficient';
  decimalCommaDetected: boolean;
  rawPreviewRows: Record<string, string>[];
}

export interface ParsedSensorLog {
  sourceName: string;
  sourceType: 'hwinfo' | 'librehardwaremonitor' | 'generic_csv';
  rowCount: number;
  durationSec: number;
  detectedColumns: DetectedColumns;
  allColumns: string[];
  samples: SensorSample[];
  metadata: CsvParseMetadata;
  summary: {
    idleTempAvgC?: number;
    loadTempAvgC?: number;
    maxTempC?: number;
    minTempC?: number;
    idlePowerAvgW?: number;
    loadPowerAvgW?: number;
    idleUsageAvgPct?: number;
    loadUsageAvgPct?: number;
    maxCoreDeltaC?: number;
    avgLoadCoreDeltaC?: number;
    maxGpuHotspotDeltaC?: number;
    avgLoadGpuHotspotDeltaC?: number;
    maxSpikeRateCPerSec?: number;
    cooldownRateCPerSec?: number;
    throttleEventsPct?: number;
    maxFanRpm?: number;
    avgLoadFanRpm?: number;
    minHighTempFanRpm?: number;
    thermalResistanceCPerW?: number;
    coreNames: string[];
    coreMaxTemps: number[];
    coreAvgLoadTemps: number[];
  };
}

export type VerdictCategory =
  | 'healthy'
  | 'monitor'
  | 'paste_likely'
  | 'dust_airflow'
  | 'background_load'
  | 'fan_pump_issue'
  | 'normal_boost'
  | 'inconclusive';

export type SignalSeverity = 'good' | 'info' | 'warn' | 'critical';

export interface DiagnosticSignal {
  id: string;
  title: string;
  severity: SignalSeverity;
  value: string;
  threshold: string;
  explanation: string;
  provenance?: 'Direct Sensor' | 'Browser Test' | 'User Context' | 'Calculated';
}

export interface CauseLikelihood {
  id: 'paste' | 'dust' | 'background' | 'fan_pump' | 'ambient_boost';
  label: string;
  score: number;
  color: string;
  note: string;
}

export interface ActionItem {
  title: string;
  detail: string;
  priority: 'high' | 'medium' | 'low';
}

export interface DiagnosticReport {
  mode: 'browser_quick' | 'sensor_log';
  healthScore: number; // Combined assessment (0-100)
  measuredStabilityScore?: number; // Pure Web Worker measurement (0-100), Mode 1 only
  scoreAttribution?: ScoreAttribution;
  confidence: 'Inconclusive (Re-test)' | 'Low-Medium (Indirect)' | 'Medium' | 'High (Direct Sensors)';
  verdict: VerdictCategory;
  verdictTitle: string;
  verdictSummary: string;
  createdAt: string;
  deviceSummary: string;
  cpuArchLabel: string;
  tjMaxC: number;
  signals: DiagnosticSignal[];
  causes: CauseLikelihood[];
  actions: ActionItem[];
  context: ContextQuiz;
  stressResult?: StressTestResult;
  sensorLog?: ParsedSensorLog;
}

export interface ComparisonMetricRow {
  id: string;
  label: string;
  unit: string;
  before?: number;
  after?: number;
  delta?: number;
  lowerIsBetter: boolean;
  note: string;
}

export interface ComparisonReport {
  beforeLog: ParsedSensorLog;
  afterLog: ParsedSensorLog;
  beforeAmbientC: number;
  afterAmbientC: number;
  ambientDeltaC: number;
  metrics: ComparisonMetricRow[];
  summaryTitle: string;
  summaryText: string;
  outcome: 'improved' | 'mixed' | 'regressed' | 'unchanged';
  createdAt: string;
}

export type AppView = 'overview' | 'quick_check' | 'log_analyzer' | 'compare' | 'live_agent' | 'report';

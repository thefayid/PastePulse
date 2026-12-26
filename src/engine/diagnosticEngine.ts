import { CPU_ARCHITECTURES, FORM_FACTOR_BASELINES, PASTE_AGE_LABELS } from '../data/baselines';
import type {
  ActionItem,
  CauseLikelihood,
  ComparisonMetricRow,
  ComparisonReport,
  ContextQuiz,
  DiagnosticReport,
  DiagnosticSignal,
  ParsedSensorLog,
  StressTestResult,
  VerdictCategory,
} from '../types/diagnostics';

function clamp(v: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function isLinuxContext(context: ContextQuiz): boolean {
  if (context.os) return /linux/i.test(context.os);
  return typeof navigator !== 'undefined' && /linux/i.test(navigator.userAgent);
}

function buildActions(verdict: VerdictCategory, context: ContextQuiz): ActionItem[] {
  const actions: ActionItem[] = [];

  if (verdict === 'inconclusive') {
    actions.push({
      title: 'Re-run the test with this tab visible & idle background',
      detail: 'Close games, browsers tabs, downloads, and video calls. Keep the PastePulse tab visible for the full test so browser tab-throttling or OS jitter cannot corrupt the measurement.',
      priority: 'high',
    });
    actions.push({
      title: 'Use a real HWInfo64 CSV log for definitive results',
      detail: 'Do NOT replace thermal paste based on an inconclusive browser run. Upload a 2-minute real sensor log in Log Analyzer to inspect exact °C, wattage, and core deltas.',
      priority: 'medium',
    });
    return actions;
  }

  if (verdict === 'fan_pump_issue') {
    actions.push({
      title: 'Inspect CPU fan / AIO pump immediately',
      detail: 'Verify fans spin freely without obstruction and the pump header reads steady RPM in BIOS. Avoid sustained heavy gaming/rendering until resolved.',
      priority: 'high',
    });
    actions.push({
      title: 'Check fan header & curve in BIOS',
      detail: 'Ensure the cooler is plugged into CPU_FAN / AIO_PUMP and not stuck in a zero-RPM or disabled profile.',
      priority: 'high',
    });
  }

  if (verdict === 'background_load') {
    const isLinux = isLinuxContext(context);
    actions.push({
      title: isLinux ? 'Check System Monitor / htop at idle' : 'Check Task Manager / Activity Monitor at idle',
      detail: isLinux
        ? 'Sort by CPU usage while no apps are open. Common culprits: system updates, file indexing, cloud sync, browser tabs, or background services.'
        : 'Sort by CPU usage while no apps are open. Common culprits: Windows Update, antivirus scans, cloud sync, RGB bloatware, browser tabs, or unauthorized mining processes.',
      priority: 'high',
    });
    actions.push({
      title: 'Re-test after closing background tasks',
      detail: 'Once idle CPU usage settles under 5%, capture another 2-minute sensor log to measure true thermal paste efficiency.',
      priority: 'medium',
    });
  }

  if (verdict === 'paste_likely') {
    actions.push({
      title: 'Confirm with a real sensor log before opening your PC',
      detail: 'If this verdict came from Mode 1 (browser stress test), capture a 2-minute HWInfo64 CSV first so you verify core-to-core delta and exact °C before buying paste.',
      priority: 'high',
    });
    actions.push({
      title: 'Replace thermal paste (clean both surfaces first)',
      detail: 'Remove old dried paste with 90%+ isopropyl alcohol and a lint-free cloth. Apply an even spread or pea-sized dot of a reliable compound (e.g., Honeywell PTM7950 phase-change pad for laptops, or Noctua NT-H2 / Arctic MX-6 for desktops).',
      priority: 'high',
    });
    actions.push({
      title: 'Validate your repair using Before / After Compare',
      detail: 'Save your current CSV log, repaste, record a matching 2-minute log afterward, and drop both into the Compare tab to verify the exact °C and °C/W improvement.',
      priority: 'medium',
    });
  }

  if (verdict === 'dust_airflow') {
    actions.push({
      title: 'Clean dust filters, fans, and radiator fins',
      detail: 'Restricted airflow causes gradual heat build-up and slow cool-downs. Use compressed air on intakes/exhausts while holding fan blades so they do not over-spin.',
      priority: 'high',
    });
    actions.push({
      title: 'Improve intake airflow / laptop elevation',
      detail:
        context.deviceType === 'gaming_laptop' || context.deviceType === 'ultrabook'
          ? 'Elevate the back of the laptop by 2–3 cm (or use a stand) and avoid soft surfaces like beds or couches.'
          : 'Confirm intake fans pull cool room air in and exhaust fans push hot air out with clear space behind the tower.',
      priority: 'medium',
    });
    if (context.pasteAge === '2_to_4y' || context.pasteAge === 'over_4y') {
      actions.push({
        title: 'Compare logs after dusting before repasting',
        detail: `Your paste is reported as "${PASTE_AGE_LABELS[context.pasteAge]}". Run a follow-up CSV in Compare mode after dusting; if deltas stay high, repaste next.`,
        priority: 'medium',
      });
    }
  }

  if (verdict === 'normal_boost') {
    const cpuSpec = CPU_ARCHITECTURES[context.cpuArchitecture];
    actions.push({
      title: `No repaste needed — ${cpuSpec.shortLabel} boosts to ${cpuSpec.tjMaxC}°C by design`,
      detail: cpuSpec.specNote,
      priority: 'low',
    });
    actions.push({
      title: 'Optional: enable eco mode or slight undervolt',
      detail: 'If fan noise bothers you, use a balanced power plan or mild negative offset/undervolt to drop temps 5–10°C with minimal performance loss.',
      priority: 'low',
    });
  }

  if (verdict === 'monitor') {
    actions.push({
      title: 'Do a quick visual dust check first',
      detail: 'Before buying thermal paste, inspect vents and dust filters — cleaning dust is free and fast.',
      priority: 'medium',
    });
    actions.push({
      title: 'Verify with a 3-minute HWInfo64 CSV log',
      detail: 'For exact core-to-core deltas, wattage, and fan RPM confirmation, capture a short Idle → Load → Cool-down CSV and drop it into the Log Analyzer.',
      priority: 'medium',
    });
  }

  if (verdict === 'healthy') {
    actions.push({
      title: 'No thermal maintenance needed right now',
      detail: 'Your thermal performance looks healthy. Check dust filters every 3–6 months and keep a baseline CSV log so you can track aging over time in Compare mode.',
      priority: 'low',
    });
  }

  return actions;
}

function finalizeVerdict(
  causes: CauseLikelihood[],
  mode: 'browser_quick' | 'sensor_log',
  highTempNormalBoost: boolean,
  pasteAge?: ContextQuiz['pasteAge'],
  depthMetricsCount = 3,
  evidenceTags: string[] = [],
  isLinux = false,
): { verdict: VerdictCategory; title: string; summary: string; healthScore: number } {
  const paste = causes.find((c) => c.id === 'paste')!.score;
  const dust = causes.find((c) => c.id === 'dust')!.score;
  const bg = causes.find((c) => c.id === 'background')!.score;
  const fan = causes.find((c) => c.id === 'fan_pump')!.score;

  if (fan >= 68) {
    return {
      verdict: 'fan_pump_issue',
      title: 'Likely Fan or Pump Issue',
      summary: 'Cooling airflow/RPM appears abnormally low for the temperature or symptoms reported. Check fans and pump headers before replacing paste.',
      healthScore: clamp(100 - fan * 0.85, 8, 42),
    };
  }

  if (bg >= 65 && paste < 58) {
    return {
      verdict: 'background_load',
      title: 'Background Load Detected — Heat Looks Justified',
      summary: 'Your system is drawing noticeable idle power/CPU activity. High "idle" temps are likely caused by background apps, updates, or indexing — not dead paste.',
      healthScore: clamp(82 - bg * 0.3, 48, 82),
    };
  }

  if (paste >= 62 && paste >= dust - 4) {
    const dynamicReasons =
      evidenceTags.length > 0
        ? evidenceTags.join(', ')
        : 'measured temperature patterns';
    return {
      verdict: 'paste_likely',
      title:
        mode === 'sensor_log'
          ? 'Likely Dried or Pumped-Out Thermal Paste'
          : 'Possible Thermal Paste Wear (Confirm with Sensor Log)',
      summary:
        mode === 'sensor_log'
          ? `Observed signals (${dynamicReasons}) strongly match degraded thermal paste, dust buildup, or uneven cooler mounting pressure.`
          : 'Measured throttling drop combined with your reported context points to possible thermal paste wear. Always verify with real °C/core-delta data before opening your PC.',
      healthScore: clamp(100 - paste * 0.78, 12, 48),
    };
  }

  if (dust >= 58 && dust > paste) {
    return {
      verdict: 'dust_airflow',
      title: 'Likely Dust or Airflow Restriction',
      summary: 'Heat builds up gradually and holds high longer than expected — classic signs of clogged vents, dusty fins, or choked intake airflow rather than pure paste failure.',
      healthScore: clamp(100 - dust * 0.68, 28, 62),
    };
  }

  if (highTempNormalBoost && paste < 45 && dust < 45) {
    return {
      verdict: 'normal_boost',
      title: 'Warm Under Load — Normal Boost Behavior',
      summary: "Temperatures approach this CPU architecture's normal boost target, while thermal efficiency, core deltas, and stability remain solid. No repaste needed.",
      healthScore: clamp(84 - Math.max(paste, dust) * 0.2, 72, 92),
    };
  }

  // IMPORTANT SAFETY RULE:
  // A pure browser test NEVER reads real CPU/GPU °C, core deltas, or GPU load.
  // Never falsely certify thermal paste as "Healthy" — especially on unserviced 2+ year laptops!
  if (mode === 'browser_quick') {
    const overdueService = pasteAge === '2_to_4y' || pasteAge === 'over_4y';
    if (overdueService) {
      return {
        verdict: 'monitor',
        title: 'No Browser Throttling — Yet Service Recommended (Unverified °C)',
        summary: `Compute speed stayed steady in this CPU-only browser test, which does NOT load your GPU or read real °C/core deltas. Because your paste is "${PASTE_AGE_LABELS[pasteAge]}", dried paste or dust can still hide under gaming/heavy load. Upload a real HWInfo64 CSV log to verify.`,
        healthScore: clamp(78 - Math.max(paste, dust) * 0.35, 52, 74),
      };
    }

    if (Math.max(paste, dust, bg) >= 28) {
      return {
        verdict: 'monitor',
        title: 'Mild Warning Signs — Temperatures Unverified',
        summary: 'A few risk indicators were reported, though this browser test cannot read exact °C or core deltas. Clean dust filters and verify with a real HWInfo64 CSV log.',
        healthScore: clamp(88 - Math.max(paste, dust) * 0.5, 55, 78),
      };
    }

    return {
      verdict: 'monitor',
      title: 'No Browser Throttling Detected (Temps Unverified)',
      summary: 'Your CPU held steady compute speed under this browser-only workload. However, browsers cannot read CPU/GPU °C, fan RPM, or core deltas — upload a real HWInfo64 CSV log to confirm actual thermal paste health.',
      healthScore: clamp(90 - Math.max(paste, dust, bg) * 0.3, 72, 90),
    };
  }

  if (Math.max(paste, dust, bg) >= 38) {
    return {
      verdict: 'monitor',
      title: 'Warning Signs Detected — Maintenance Recommended',
      summary: 'Elevated idle temperatures, spikes, or thermal indicators were detected. Clean dust/vents first and inspect thermal paste if temperatures remain high.',
      healthScore: clamp(90 - Math.max(paste, dust) * 0.55, 48, 72),
    };
  }

  // Never declare "Sensor Verified Healthy" on partial sensors (e.g., ACPI-only without core Δ / W / RPM)
  if (mode === 'sensor_log' && depthMetricsCount < 2) {
    if (paste >= 18) {
      return {
        verdict: 'monitor',
        title: 'Thermal Spikes / Warm Readings — Partial Sensors',
        summary: isLinux
          ? 'Limited sensors detected warm idle temperatures or rapid heat spikes. Run the agent with sudo for Intel RAPL wattage or check lm-sensors (/sys/class/hwmon) before deciding on a repaste.'
          : 'Limited sensors detected warm idle temperatures or rapid heat spikes. Install/open LibreHardwareMonitor for per-core deltas, wattage, and fan RPM before deciding on a repaste.',
        healthScore: clamp(82 - paste * 0.65, 52, 74),
      };
    }
    return {
      verdict: 'monitor',
      title: 'Basic Temp Check Normal (Partial Sensors)',
      summary: 'Available CPU temperature readings look reasonable, but per-core deltas, wattage, and fan RPM were unavailable for full paste verification.',
      healthScore: clamp(88 - Math.max(paste, dust, bg) * 0.35, 72, 86),
    };
  }

  return {
    verdict: 'healthy',
    title: 'Healthy Thermal Performance (Sensor Verified)',
    summary: 'Direct sensor telemetry shows no major signs of dried paste, severe throttling, or blocked airflow. Your cooling system is transferring heat effectively.',
    healthScore: clamp(98 - Math.max(paste, dust, bg) * 0.35, 80, 98),
  };
}

export function diagnoseBrowserQuick(
  context: ContextQuiz,
  stress: StressTestResult,
): DiagnosticReport {
  const baseline = FORM_FACTOR_BASELINES[context.deviceType];
  const cpuSpec = CPU_ARCHITECTURES[context.cpuArchitecture];
  const signals: DiagnosticSignal[] = [];

  // Track penalties strictly separated between Measured Test vs User Context Quiz!
  let measuredPenalty = 0;
  let contextPenalty = 0;

  let pasteScore = 0;
  let dustScore = 0;
  let bgScore = 0;
  let fanScore = 0;
  let ambientBoostScore = 0;

  const isInvalidOrNoisy =
    stress.dataQuality === 'Invalid (Tab Hidden)' || stress.dataQuality === 'Low (Noisy)';

  // Signal 1: Data Quality & Repeatability Gate
  signals.push({
    id: 'run_quality',
    title: 'Measurement Quality & Jitter',
    severity:
      stress.dataQuality === 'Invalid (Tab Hidden)'
        ? 'critical'
        : stress.dataQuality === 'Low (Noisy)'
          ? 'warn'
          : stress.dataQuality === 'Moderate'
            ? 'info'
            : 'good',
    value: `${stress.dataQuality} (${stress.jitterPct.toFixed(1)}% jitter)`,
    threshold: '<6% jitter, tab visible',
    explanation: stress.tabHiddenDetected
      ? 'This browser tab lost focus during the scan. Chromium/Firefox throttle hidden tab timers, producing fake slowdowns — this run cannot be used for thermal diagnosis.'
      : `Post-warmup samples: n=${stress.durationSec} (excluded ${stress.warmupSec}s JIT warmup). Lower jitter indicates less background OS interference.`,
    provenance: 'Browser Test',
  });

  // If the test was invalid or severely noisy, refuse to issue a fake repaste warning!
  if (isInvalidOrNoisy) {
    return {
      mode: 'browser_quick',
      healthScore: 0,
      measuredStabilityScore: stress.stabilityScore,
      scoreAttribution: {
        measuredPenalty: 0,
        contextPenalty: 0,
        hardwareNotes: `${cpuSpec.shortLabel} (${cpuSpec.tjMaxC}°C TjMax) — diagnosis withheld due to invalid/noisy scan.`,
      },
      confidence: 'Inconclusive (Re-test)',
      verdict: 'inconclusive',
      verdictTitle:
        stress.dataQuality === 'Invalid (Tab Hidden)'
          ? 'Scan Invalid — Browser Tab Was Hidden'
          : 'Scan Inconclusive — Too Much Background Noise',
      verdictSummary: stress.tabHiddenDetected
        ? 'To prevent false overheating warnings, PastePulse rejects any scan where the browser tab lost focus. Re-run with this tab visible.'
        : `Second-to-second throughput jitter was ${stress.jitterPct.toFixed(1)}% (above 12% limit) or too short (${stress.durationSec}s). Close background apps and re-run a clean scan.`,
      createdAt: new Date().toISOString(),
      deviceSummary: context.deviceLabel?.trim() || `${baseline.label} · ${cpuSpec.shortLabel}`,
      cpuArchLabel: cpuSpec.label,
      tjMaxC: cpuSpec.tjMaxC,
      signals,
      causes: [
        { id: 'paste', label: 'Dried / Pumped-Out Paste', score: 0, color: '#f43f5e', note: 'Withheld — re-run clean scan.' },
        { id: 'dust', label: 'Dust / Blocked Airflow', score: 0, color: '#f59e0b', note: 'Withheld — re-run clean scan.' },
        { id: 'background', label: 'Background Load / Apps', score: stress.jitterPct >= 12 ? 75 : 0, color: '#818cf8', note: 'High jitter strongly suggests OS background activity.' },
        { id: 'fan_pump', label: 'Fan / AIO Pump Issue', score: 0, color: '#fb7185', note: 'Not measurable in browser.' },
        { id: 'ambient_boost', label: 'Hot Room / Normal Boost', score: 0, color: '#22d3ee', note: 'Withheld — re-run clean scan.' },
      ],
      actions: buildActions('inconclusive', context),
      context,
      stressResult: stress,
    };
  }

  // Signal 2: Measured median throughput drop (PURE measurement)
  if (stress.dropPercent >= baseline.warningThrottleDropPct) {
    pasteScore += 32;
    dustScore += 26;
    measuredPenalty += 32;
    signals.push({
      id: 'throttle_drop',
      title: 'Median Sustained Drop',
      severity: 'critical',
      value: `-${stress.dropPercent.toFixed(1)}%`,
      threshold: `>${baseline.warningThrottleDropPct}% warning`,
      explanation: `Early median ${stress.earlyMedianOpsPerSec.toFixed(1)} ops/s → late median ${stress.lateMedianOpsPerSec.toFixed(1)} ops/s (raw avg drop: -${stress.rawAvgDropPercent.toFixed(1)}%). Sharp sustained slowdown suggests thermal or power-limit throttling.`,
      provenance: 'Browser Test',
    });
  } else if (stress.dropPercent >= baseline.normalThrottleDropPct) {
    pasteScore += 15;
    dustScore += 13;
    measuredPenalty += 15;
    signals.push({
      id: 'throttle_drop',
      title: 'Median Sustained Drop',
      severity: 'warn',
      value: `-${stress.dropPercent.toFixed(1)}%`,
      threshold: `≤${baseline.normalThrottleDropPct}% ideal`,
      explanation: `Early median ${stress.earlyMedianOpsPerSec.toFixed(1)} ops/s → late median ${stress.lateMedianOpsPerSec.toFixed(1)} ops/s (raw avg drop: -${stress.rawAvgDropPercent.toFixed(1)}%). Moderate slowdown is common when laptops transition from PL2 turbo to sustained PL1 power.`,
      provenance: 'Browser Test',
    });
  } else {
    signals.push({
      id: 'throttle_drop',
      title: 'Median Sustained Drop',
      severity: 'good',
      value: `-${Math.max(0, stress.dropPercent).toFixed(1)}%`,
      threshold: `≤${baseline.normalThrottleDropPct}% ideal`,
      explanation: `Early median ${stress.earlyMedianOpsPerSec.toFixed(1)} ops/s → late median ${stress.lateMedianOpsPerSec.toFixed(1)} ops/s. Throughput stayed steady across ${stress.durationSec}s.`,
      provenance: 'Browser Test',
    });
  }

  // Context Quiz factors (explicitly counted into contextPenalty ONLY!)
  const ageWeights = { under_1y: 0, '1_to_2y': 6, '2_to_4y': 18, over_4y: 30, unknown: 0 };
  const ageAdd = ageWeights[context.pasteAge];
  pasteScore += ageAdd;
  contextPenalty += ageAdd;
  signals.push({
    id: 'paste_age',
    title: 'Thermal Paste Age',
    severity: context.pasteAge === 'over_4y' ? 'warn' : context.pasteAge === '2_to_4y' ? 'info' : 'good',
    value: PASTE_AGE_LABELS[context.pasteAge],
    threshold: '2–3 yrs typical lifespan',
    explanation:
      context.pasteAge === 'unknown'
        ? 'Not provided — adds 0 penalty points so unknown values never skew your score.'
        : context.pasteAge === 'over_4y'
          ? 'Standard OEM paste commonly dries out or pumps out after 3–4 years of thermal cycling.'
          : context.pasteAge === '2_to_4y'
            ? 'Approaching typical replacement interval on high-heat systems.'
            : 'Relatively fresh paste is unlikely to be dried out.',
    provenance: 'User Context',
  });

  if (context.ambientTempC >= 30) {
    ambientBoostScore += 35;
    signals.push({
      id: 'ambient',
      title: 'Ambient Room Temperature',
      severity: 'info',
      value: `${context.ambientTempC}°C`,
      threshold: '20–25°C baseline',
      explanation: `Every +1°C warmer room raises CPU temps by ~1°C. Expect readings ~${context.ambientTempC - 22}°C hotter than standard room reviews.`,
      provenance: 'User Context',
    });
  }

  if (context.dustLevel === 'heavy') {
    dustScore += 34;
    contextPenalty += 22;
    signals.push({
      id: 'dust',
      title: 'Dust / Vent Condition',
      severity: 'warn',
      value: 'Heavy buildup',
      threshold: 'Clean vents',
      explanation: 'Heavy dust restricts heat dissipation and mimics dried thermal paste symptoms.',
      provenance: 'User Context',
    });
  } else if (context.dustLevel === 'light') {
    dustScore += 12;
    contextPenalty += 8;
  }

  if (context.fanBehavior === 'rattling_or_dead') {
    fanScore += 72;
    contextPenalty += 50;
    signals.push({
      id: 'fan',
      title: 'Fan / Pump Behavior',
      severity: 'critical',
      value: 'Rattling / stopped',
      threshold: 'Smooth ramp-up',
      explanation: 'Abnormal grinding or a stopped fan/pump is an urgent hardware issue.',
      provenance: 'User Context',
    });
  } else if (context.fanBehavior === 'loud_constantly') {
    dustScore += 14;
    pasteScore += 12;
    contextPenalty += 10;
    signals.push({
      id: 'fan',
      title: 'Fan / Pump Behavior',
      severity: 'warn',
      value: 'Loud constantly',
      threshold: 'Quiet at idle',
      explanation: 'Fans pinned near max RPM suggest the cooler is working hard to dump heat.',
      provenance: 'User Context',
    });
  } else if (context.fanBehavior === 'revving_spikes') {
    pasteScore += 15;
    bgScore += 14;
    contextPenalty += 8;
    signals.push({
      id: 'fan',
      title: 'Fan / Pump Behavior',
      severity: 'info',
      value: 'Sudden revving spikes',
      threshold: 'Smooth ramp-up',
      explanation: 'Abrupt fan bursts during light tasks often indicate instant temperature spikes or short background surges.',
      provenance: 'User Context',
    });
  }

  if (context.hotAtIdle) {
    pasteScore += 12;
    bgScore += 22;
    dustScore += 10;
    contextPenalty += 10;
  }
  if (context.experiencesStutter) {
    pasteScore += 12;
    dustScore += 10;
    contextPenalty += 8;
  }

  let highTempNormalBoost = false;
  if (context.manualIdleTempC && context.manualIdleTempC > 0) {
    const idleAdjusted = context.manualIdleTempC - (context.ambientTempC - 22);
    const maxNormalIdle = baseline.expectedIdleTempC[1];
    if (idleAdjusted >= maxNormalIdle + 14) {
      pasteScore += 20;
      bgScore += 16;
      contextPenalty += 14;
      signals.push({
        id: 'manual_idle',
        title: 'Reported Idle Temp (Adjusted)',
        severity: 'critical',
        value: `${context.manualIdleTempC}°C`,
        threshold: `${baseline.expectedIdleTempC[0]}–${maxNormalIdle}°C typical`,
        explanation: isLinuxContext(context)
          ? 'Very warm at idle even after room-temp adjustment. Verify htop / System Monitor CPU usage is under 5%.'
          : 'Very warm at idle even after room-temp adjustment. Verify Task Manager CPU usage is under 5%.',
        provenance: 'User Context',
      });
    } else if (idleAdjusted >= maxNormalIdle + 6) {
      pasteScore += 10;
      bgScore += 10;
      contextPenalty += 6;
      signals.push({
        id: 'manual_idle',
        title: 'Reported Idle Temp',
        severity: 'warn',
        value: `${context.manualIdleTempC}°C`,
        threshold: `${baseline.expectedIdleTempC[0]}–${maxNormalIdle}°C typical`,
        explanation: 'Slightly elevated idle temperature for this form factor.',
        provenance: 'User Context',
      });
    } else {
      signals.push({
        id: 'manual_idle',
        title: 'Reported Idle Temp',
        severity: 'good',
        value: `${context.manualIdleTempC}°C`,
        threshold: `${baseline.expectedIdleTempC[0]}–${maxNormalIdle}°C typical`,
        explanation: 'Idle temperature sits right within expected healthy limits.',
        provenance: 'User Context',
      });
    }
  }

  if (context.manualLoadTempC && context.manualLoadTempC > 0) {
    const loadAdjusted = context.manualLoadTempC - (context.ambientTempC - 22);
    if (loadAdjusted >= cpuSpec.tjMaxC - 1) {
      if (cpuSpec.boostsToTjMaxByDesign && stress.dropPercent < baseline.normalThrottleDropPct) {
        highTempNormalBoost = true;
        ambientBoostScore += 28;
        signals.push({
          id: 'manual_load',
          title: 'Reported Load Temp vs TjMax',
          severity: 'info',
          value: `${context.manualLoadTempC}°C`,
          threshold: `${cpuSpec.tjMaxC}°C TjMax`,
          explanation: `${cpuSpec.shortLabel} targets ${cpuSpec.tjMaxC}°C by design, and compute stability stayed solid.`,
          provenance: 'User Context',
        });
      } else {
        pasteScore += 20;
        dustScore += 14;
        contextPenalty += 14;
        signals.push({
          id: 'manual_load',
          title: 'Reported Load Temp vs TjMax',
          severity: 'critical',
          value: `${context.manualLoadTempC}°C`,
          threshold: `${cpuSpec.tjMaxC}°C TjMax`,
          explanation: 'At or near official TjMax throttle limit. Upload an HWInfo64 CSV log to confirm paste vs. dust.',
          provenance: 'User Context',
        });
      }
    } else if (loadAdjusted >= baseline.warningLoadTempC && stress.dropPercent < baseline.normalThrottleDropPct) {
      highTempNormalBoost = true;
      ambientBoostScore += 24;
      signals.push({
        id: 'manual_load',
        title: 'Reported Load Temp',
        severity: 'info',
        value: `${context.manualLoadTempC}°C`,
        threshold: `<${cpuSpec.tjMaxC}°C TjMax`,
        explanation: 'Warm peak temperature, but compute throughput stayed stable.',
        provenance: 'User Context',
      });
    } else {
      signals.push({
        id: 'manual_load',
        title: 'Reported Load Temp',
        severity: 'good',
        value: `${context.manualLoadTempC}°C`,
        threshold: `<${cpuSpec.tjMaxC}°C TjMax`,
        explanation: 'Load temperature has comfortable headroom below official TjMax.',
        provenance: 'User Context',
      });
    }
  }

  signals.push({
    id: 'sandbox_note',
    title: 'Direct Hardware Sensor Access',
    severity: 'info',
    value: 'Unavailable in Browser',
    threshold: 'Use Mode 2 CSV',
    explanation: 'No website can read CPU °C, wattage, or RPM directly inside the browser sandbox. Always confirm with a real HWInfo64/LHM CSV log before repasting.',
    provenance: 'Browser Test',
  });

  const causes: CauseLikelihood[] = [
    { id: 'paste', label: 'Dried / Pumped-Out Paste', score: clamp(pasteScore), color: '#f43f5e', note: 'Inferred from measured drop + reported context.' },
    { id: 'dust', label: 'Dust / Blocked Airflow', score: clamp(dustScore), color: '#f59e0b', note: 'Inferred from sustained slowdown + airflow context.' },
    {
      id: 'background',
      label: 'Background Load / Apps',
      score: clamp(bgScore),
      color: '#818cf8',
      note: isLinuxContext(context)
        ? 'Verify htop / System Monitor CPU usage is <5% at idle.'
        : 'Verify Task Manager CPU usage is <5% at idle.',
    },
    { id: 'fan_pump', label: 'Fan / AIO Pump Issue', score: clamp(fanScore), color: '#fb7185', note: 'Elevated only if abnormal noise/stopped fan reported.' },
    { id: 'ambient_boost', label: 'Hot Room / Normal Boost', score: clamp(ambientBoostScore), color: '#22d3ee', note: `${cpuSpec.shortLabel} (${cpuSpec.tjMaxC}°C TjMax) & ${context.ambientTempC}°C ambient.` },
  ];

  const { verdict, title, summary, healthScore } = finalizeVerdict(causes, 'browser_quick', highTempNormalBoost, context.pasteAge);

  return {
    mode: 'browser_quick',
    healthScore,
    measuredStabilityScore: stress.stabilityScore,
    scoreAttribution: {
      measuredPenalty,
      contextPenalty,
      hardwareNotes: `${cpuSpec.shortLabel} (${cpuSpec.tjMaxC}°C TjMax) · ${baseline.shortLabel} baseline`,
    },
    confidence: context.manualIdleTempC || context.manualLoadTempC ? 'Medium' : 'Low-Medium (Indirect)',
    verdict,
    verdictTitle: title,
    verdictSummary: summary,
    createdAt: new Date().toISOString(),
    deviceSummary: context.deviceLabel?.trim() || `${baseline.label} · ${cpuSpec.shortLabel}`,
    cpuArchLabel: cpuSpec.label,
    tjMaxC: cpuSpec.tjMaxC,
    signals,
    causes,
    actions: buildActions(verdict, context),
    context,
    stressResult: stress,
  };
}

export function diagnoseSensorLog(
  context: ContextQuiz,
  log: ParsedSensorLog,
): DiagnosticReport {
  const baseline = FORM_FACTOR_BASELINES[context.deviceType];
  const cpuSpec = CPU_ARCHITECTURES[context.cpuArchitecture];
  const s = log.summary;
  const signals: DiagnosticSignal[] = [];

  const idealCoreDelta = baseline.normalCoreDeltaC + cpuSpec.normalCoreDeltaBonusC;
  const warningCoreDelta = baseline.warningCoreDeltaC + cpuSpec.normalCoreDeltaBonusC;

  let pasteScore = 0;
  let dustScore = 0;
  let bgScore = 0;
  let fanScore = 0;
  let ambientBoostScore = 0;
  let highTempNormalBoost = false;

  let measuredPenalty = 0;
  let contextPenalty = 0;

  // STRICT SENSOR COMPLETENESS GATE ("Absence of evidence != evidence of health")
  // Never declare a PC "Healthy (Sensor Verified)" when CPU temperature sensors are missing!
  const hasCpuTemp = s.maxTempC !== undefined;
  const hasCoreDelta = s.avgLoadCoreDeltaC !== undefined;
  const hasPowerEfficiency = s.thermalResistanceCPerW !== undefined;
  const hasFan = s.maxFanRpm !== undefined;
  const hasGpuHotspot = s.avgLoadGpuHotspotDeltaC !== undefined;
  const hasThrottleFlags = s.throttleEventsPct !== undefined;
  const depthMetricsCount = [hasCoreDelta, hasPowerEfficiency, hasFan, hasGpuHotspot, hasThrottleFlags].filter(Boolean).length;

  const missingSensors: string[] = [];
  if (!hasCpuTemp) missingSensors.push('CPU Package / Die Temp (°C)');
  if (!hasCoreDelta) missingSensors.push('Per-Core Temps (pump-out Δ)');
  if (!hasPowerEfficiency) missingSensors.push('CPU Package Power (W)');
  if (!hasFan) missingSensors.push('Fan / AIO Pump RPM');

  const isLinux = isLinuxContext(context);
  const isLiveScan = Boolean(log.sourceName?.startsWith('LiveScan_'));

  if (!hasCpuTemp) {
    const gpuTemps = log.samples.map((p) => p.gpuCoreTempC).filter((v): v is number => v !== undefined);
    const gpuPeak = gpuTemps.length > 0 ? Math.max(...gpuTemps) : undefined;
    const gpuMin = gpuTemps.length > 0 ? Math.min(...gpuTemps) : undefined;

    signals.push({
      id: 'missing_cpu_temp',
      title: 'CPU Temperature Sensor Missing',
      severity: 'critical',
      value: 'Unavailable',
      threshold: 'Required for verdict',
      explanation: isLinux
        ? `This log contains 0 CPU temperature readings. Missing: ${missingSensors.join(', ')}. To unlock CPU °C, core deltas & wattage on Linux, ensure coretemp/k10temp (lm-sensors) is loaded in /sys/class/hwmon and run the agent with sudo for Intel RAPL power.`
        : `This log contains 0 CPU temperature readings. Missing: ${missingSensors.join(', ')}. To unlock real CPU °C, core deltas & fan RPM on Windows, run PastePulse Agent as Administrator or open LibreHardwareMonitor (WMI enabled).`,
      provenance: 'Direct Sensor',
    });

    if (gpuPeak !== undefined && gpuMin !== undefined) {
      signals.push({
        id: 'gpu_observed',
        title: 'Live GPU Core Temp (Observed)',
        severity: gpuPeak >= 86 ? 'warn' : 'info',
        value: `${gpuMin.toFixed(0)}°C → ${gpuPeak.toFixed(0)}°C`,
        threshold: '<83°C sustained typical',
        explanation: `Real GPU sensor readings were recorded (${gpuTemps.length} samples). However, GPU core temp alone cannot diagnose CPU thermal paste health.`,
        provenance: 'Direct Sensor',
      });
    }

    if (s.idleUsageAvgPct !== undefined) {
      signals.push({
        id: 'cpu_usage_observed',
        title: 'CPU Usage Range (Observed)',
        severity: s.idleUsageAvgPct >= 22 ? 'warn' : 'info',
        value: `${s.idleUsageAvgPct.toFixed(1)}% idle / ${(s.loadUsageAvgPct ?? 0).toFixed(1)}% load`,
        threshold: '<10% true idle',
        explanation: `Real CPU utilization was captured across ${log.rowCount} samples (n=${log.metadata.idleSampleCount} idle / n=${log.metadata.loadSampleCount} load).`,
        provenance: 'Direct Sensor',
      });
    }

    return {
      mode: 'sensor_log',
      healthScore: 0,
      scoreAttribution: {
        measuredPenalty: 0,
        contextPenalty: 0,
        hardwareNotes: `${cpuSpec.shortLabel} (${cpuSpec.tjMaxC}°C TjMax) — verdict withheld because CPU temperature sensors were unavailable.`,
      },
      confidence: 'Inconclusive (Re-test)',
      verdict: 'inconclusive',
      verdictTitle: 'Insufficient Sensors — CPU °C Unavailable',
      verdictSummary: `Cannot verify thermal paste health because this scan captured zero CPU temperature, core-delta, wattage, or fan RPM readings. Missing: ${missingSensors.join(', ')}. Real GPU/CPU-load telemetry is still shown below.`,
      createdAt: new Date().toISOString(),
      deviceSummary: context.deviceLabel?.trim() || `${baseline.label} · ${cpuSpec.shortLabel}`,
      cpuArchLabel: cpuSpec.label,
      tjMaxC: cpuSpec.tjMaxC,
      signals,
      causes: [
        { id: 'paste', label: 'Dried / Pumped-Out Paste', score: 0, color: '#f43f5e', note: 'Cannot measure without CPU/core °C sensors.' },
        { id: 'dust', label: 'Dust / Blocked Airflow', score: 0, color: '#f59e0b', note: 'Cannot measure without CPU °C cool-down curve.' },
        { id: 'background', label: 'Background Load / Apps', score: (s.idleUsageAvgPct ?? 0) >= 22 ? 70 : 0, color: '#818cf8', note: s.idleUsageAvgPct !== undefined ? `Idle CPU avg: ${s.idleUsageAvgPct.toFixed(1)}%.` : 'Not available.' },
        { id: 'fan_pump', label: 'Fan / AIO Pump Issue', score: 0, color: '#fb7185', note: 'Fan RPM sensor not exposed.' },
        { id: 'ambient_boost', label: 'Hot Room / Normal Boost', score: 0, color: '#22d3ee', note: 'Cannot evaluate without CPU °C vs TjMax.' },
      ],
      actions: isLinux
        ? [
            {
              title: 'Enable CPU die °C, core deltas & RAPL wattage',
              detail: 'On Linux, verify /sys/class/hwmon exposes coretemp/k10temp (sudo apt install lm-sensors && sudo sensors-detect --auto) and run "sudo python3 agent/pastepulse_agent.py" for Intel RAPL CPU power.',
              priority: 'high',
            },
            {
              title: 'Or inspect exposed sensors in terminal',
              detail: 'Run "sensors" in a terminal to verify which hwmon/EC chips your kernel exposes.',
              priority: 'medium',
            },
          ]
        : [
            {
              title: 'Enable CPU die °C, core deltas & fan RPM',
              detail: 'On Windows, close the standard agent terminal and run "python agent/pastepulse_agent.py" in an Administrator terminal — or install/open LibreHardwareMonitor (Options → Remote Web/WMI enabled). PastePulse reads all CPU sensors automatically.',
              priority: 'high',
            },
            {
              title: 'Or upload a real HWInfo64 Sensors CSV log',
              detail: 'If you already have HWInfo64, record a 2-minute Idle → Load → Cool-down CSV and drop it into the Log Analyzer tab for full core-delta, hotspot, and °C/W scoring.',
              priority: 'medium',
            },
          ],
      context,
      sensorLog: log,
    };
  }

  // Flag missing secondary sensors honestly
  if (depthMetricsCount < 2) {
    signals.push({
      id: 'partial_sensors',
      title: 'Limited Sensor Coverage',
      severity: 'warn',
      value: `${depthMetricsCount + 1} / 6 metrics`,
      threshold: '≥3 thermal metrics',
      explanation: `Missing: ${missingSensors.join(', ')}. Results reflect only available sensors — do not rely on this alone for a repaste decision.`,
      provenance: 'Direct Sensor',
    });
  }

  if (s.idleUsageAvgPct !== undefined && s.idleUsageAvgPct >= 22) {
    bgScore += 68;
    measuredPenalty += 22;
    signals.push({
      id: 'bg_load',
      title: 'Idle CPU Usage Check',
      severity: 'warn',
      value: `${s.idleUsageAvgPct.toFixed(1)}% avg`,
      threshold: '<10% true idle',
      explanation: `Lowest-load segments (n=${log.metadata.idleSampleCount}) still averaged ${s.idleUsageAvgPct.toFixed(1)}% CPU usage${s.idlePowerAvgW ? ` (${s.idlePowerAvgW.toFixed(1)}W)` : ''}. Elevated "idle" temps may be caused by active background software.`,
      provenance: 'Direct Sensor',
    });
  } else if (s.idlePowerAvgW !== undefined && s.idlePowerAvgW >= 24 && context.deviceType !== 'desktop_tower') {
    bgScore += 52;
    measuredPenalty += 16;
    signals.push({
      id: 'bg_power',
      title: 'Idle Power Draw',
      severity: 'warn',
      value: `${s.idlePowerAvgW.toFixed(1)}W`,
      threshold: '<15W idle',
      explanation: `High idle package power (n=${log.metadata.idleSampleCount}) means the CPU isn't resting in deep C-states. Check background tasks first.`,
      provenance: 'Direct Sensor',
    });
  } else if (s.idleUsageAvgPct !== undefined) {
    signals.push({
      id: 'bg_load',
      title: 'Idle CPU Usage Check',
      severity: 'good',
      value: `${s.idleUsageAvgPct.toFixed(1)}% avg`,
      threshold: '<10% true idle',
      explanation: `Clean idle baseline across ${log.metadata.idleSampleCount} samples — background apps are not skewing this log.`,
      provenance: 'Direct Sensor',
    });
  }

  // Idle CPU Temperature Check (crucial when wattage/core-delta sensors aren't exposed!)
  if (s.idleTempAvgC !== undefined && (s.idleUsageAvgPct === undefined || s.idleUsageAvgPct < 22)) {
    const ambientOffset = context.ambientTempC - 22;
    const idleAdjusted = s.idleTempAvgC - ambientOffset;
    const [minExp, maxExp] = baseline.expectedIdleTempC;
    const deltaAboveAmbient = s.idleTempAvgC - context.ambientTempC;

    if (idleAdjusted >= maxExp + 12) {
      pasteScore += 42;
      dustScore += 28;
      measuredPenalty += 30;
      signals.push({
        id: 'idle_temp',
        title: 'Elevated Idle CPU Temp',
        severity: 'critical',
        value: `${s.idleTempAvgC.toFixed(1)}°C (+${deltaAboveAmbient.toFixed(0)}°C ΔT)`,
        threshold: `${minExp}–${maxExp}°C at idle`,
        explanation: `Running very hot at idle despite low CPU usage (${s.idleUsageAvgPct?.toFixed(1) ?? '?'}% avg) — +${deltaAboveAmbient.toFixed(0)}°C above your ${context.ambientTempC}°C room. Strong indicator of dried thermal paste, dust-choked vents, or weak cooling airflow.`,
        provenance: 'Direct Sensor',
      });
    } else if (idleAdjusted >= maxExp + 5) {
      pasteScore += 20;
      dustScore += 18;
      measuredPenalty += 14;
      signals.push({
        id: 'idle_temp',
        title: 'Warm Idle CPU Temp',
        severity: 'warn',
        value: `${s.idleTempAvgC.toFixed(1)}°C (+${deltaAboveAmbient.toFixed(0)}°C ΔT)`,
        threshold: `${minExp}–${maxExp}°C at idle`,
        explanation: `Idle CPU temperature is elevated above typical ${baseline.shortLabel} baselines for low CPU usage. Worth checking dust and paste age.`,
        provenance: 'Direct Sensor',
      });
    } else {
      signals.push({
        id: 'idle_temp',
        title: 'Idle CPU Temp',
        severity: 'good',
        value: `${s.idleTempAvgC.toFixed(1)}°C`,
        threshold: `${minExp}–${maxExp}°C at idle`,
        explanation: `Healthy idle temperature relative to your ${context.ambientTempC}°C room.`,
        provenance: 'Direct Sensor',
      });
    }
  }

  // Peak / Load Temperature Check when wattage/core-delta aren't available
  if (s.maxTempC !== undefined && !hasPowerEfficiency) {
    if (s.maxTempC >= cpuSpec.tjMaxC - 3) {
      pasteScore += 24;
      dustScore += 22;
      measuredPenalty += 18;
      signals.push({
        id: 'peak_temp_tjmax',
        title: 'Peak Temp Near TjMax',
        severity: 'critical',
        value: `${s.maxTempC.toFixed(1)}°C`,
        threshold: `<${cpuSpec.tjMaxC - 5}°C target (${cpuSpec.tjMaxC}°C TjMax)`,
        explanation: isLinux
          ? 'CPU reached within 3°C of its thermal throttle ceiling. Without power/core-delta readings, confirm cooling efficiency with CPU wattage (sudo RAPL) or service vents/paste.'
          : 'CPU reached within 3°C of its thermal throttle ceiling. Without power/core-delta readings, confirm cooling efficiency with LibreHardwareMonitor or service vents/paste.',
        provenance: 'Direct Sensor',
      });
    } else if (s.maxTempC >= baseline.warningLoadTempC) {
      pasteScore += 10;
      dustScore += 10;
      measuredPenalty += 8;
      signals.push({
        id: 'peak_temp_warm',
        title: 'Peak CPU Temp (Warm)',
        severity: 'warn',
        value: `${s.maxTempC.toFixed(1)}°C`,
        threshold: `<${baseline.warningLoadTempC}°C typical`,
        explanation: `Warm peak reading recorded on ${baseline.shortLabel}.`,
        provenance: 'Direct Sensor',
      });
    }
  }

  if (s.minHighTempFanRpm !== undefined && s.minHighTempFanRpm < 450) {
    fanScore += 78;
    measuredPenalty += 60;
    signals.push({
      id: 'fan_rpm',
      title: 'Fan / Pump RPM at High Temp',
      severity: 'critical',
      value: `${Math.round(s.minHighTempFanRpm)} RPM`,
      threshold: '>1200 RPM at ≥82°C',
      explanation: 'CPU exceeded 82°C while fan/pump RPM dropped dangerously low. Inspect fan headers, curves, and pump health immediately.',
      provenance: 'Direct Sensor',
    });
  } else if (s.maxFanRpm !== undefined) {
    signals.push({
      id: 'fan_rpm',
      title: 'Peak Fan / Pump Speed',
      severity: 'good',
      value: `${Math.round(s.maxFanRpm)} RPM`,
      threshold: 'Active ramp under load',
      explanation: 'Fans actively ramped up under load, ruling out a dead fan/pump.',
      provenance: 'Direct Sensor',
    });
  }

  if (s.avgLoadCoreDeltaC !== undefined) {
    if (s.avgLoadCoreDeltaC >= warningCoreDelta) {
      pasteScore += 44;
      measuredPenalty += 34;
      signals.push({
        id: 'core_delta',
        title: 'Core-to-Core Temp Delta (Load)',
        severity: 'critical',
        value: `${s.avgLoadCoreDeltaC.toFixed(1)}°C avg (max ${s.maxCoreDeltaC?.toFixed(1)}°C)`,
        threshold: `≤${idealCoreDelta}°C ideal (${cpuSpec.shortLabel})`,
        explanation: 'Wide spread across cores under equal load (max − min per sample) is the #1 software signature of dried/pumped-out thermal paste or uneven mounting pressure.',
        provenance: 'Calculated',
      });
    } else if (s.avgLoadCoreDeltaC >= idealCoreDelta + 1.5) {
      pasteScore += 20;
      measuredPenalty += 14;
      signals.push({
        id: 'core_delta',
        title: 'Core-to-Core Temp Delta (Load)',
        severity: 'warn',
        value: `${s.avgLoadCoreDeltaC.toFixed(1)}°C avg (max ${s.maxCoreDeltaC?.toFixed(1)}°C)`,
        threshold: `≤${idealCoreDelta}°C ideal (${cpuSpec.shortLabel})`,
        explanation: 'Mildly elevated spread between hottest and coolest cores. Worth tracking over time.',
        provenance: 'Calculated',
      });
    } else {
      signals.push({
        id: 'core_delta',
        title: 'Core-to-Core Temp Delta (Load)',
        severity: 'good',
        value: `${s.avgLoadCoreDeltaC.toFixed(1)}°C avg`,
        threshold: `≤${idealCoreDelta}°C ideal (${cpuSpec.shortLabel})`,
        explanation: 'Even heat distribution across cores confirms solid paste coverage and mounting pressure.',
        provenance: 'Calculated',
      });
    }
  } else {
    signals.push({
      id: 'core_delta_missing',
      title: 'Core-to-Core Temp Delta',
      severity: 'info',
      value: isLiveScan ? 'Unavailable' : 'Not in CSV',
      threshold: 'Per-core temp columns',
      explanation: isLiveScan
        ? 'Per-core temperature sensors were not exposed by the active hardware driver.'
        : 'No individual core temperature columns were mapped. Map per-core columns manually in Log Analyzer for pump-out detection.',
      provenance: 'Direct Sensor',
    });
  }

  if (s.avgLoadGpuHotspotDeltaC !== undefined) {
    if (s.avgLoadGpuHotspotDeltaC >= 19) {
      pasteScore += 32;
      measuredPenalty += 22;
      signals.push({
        id: 'gpu_hotspot',
        title: 'GPU Core vs. Hotspot Delta',
        severity: 'critical',
        value: `${s.avgLoadGpuHotspotDeltaC.toFixed(1)}°C (max ${s.maxGpuHotspotDeltaC?.toFixed(1)}°C)`,
        threshold: '≤14°C healthy',
        explanation: 'A >18–20°C gap between GPU core and hotspot strongly suggests GPU paste pump-out leaving bare die spots.',
        provenance: 'Calculated',
      });
    } else if (s.avgLoadGpuHotspotDeltaC >= 15) {
      pasteScore += 14;
      measuredPenalty += 10;
      signals.push({
        id: 'gpu_hotspot',
        title: 'GPU Core vs. Hotspot Delta',
        severity: 'warn',
        value: `${s.avgLoadGpuHotspotDeltaC.toFixed(1)}°C`,
        threshold: '≤14°C healthy',
        explanation: 'Slightly widened GPU hotspot delta; worth watching during long gaming sessions.',
        provenance: 'Calculated',
      });
    } else {
      signals.push({
        id: 'gpu_hotspot',
        title: 'GPU Core vs. Hotspot Delta',
        severity: 'good',
        value: `${s.avgLoadGpuHotspotDeltaC.toFixed(1)}°C`,
        threshold: '≤14°C healthy',
        explanation: 'Tight GPU hotspot spread indicates healthy GPU die contact.',
        provenance: 'Calculated',
      });
    }
  }

  if (s.thermalResistanceCPerW !== undefined) {
    const ratio = s.thermalResistanceCPerW / baseline.normalCPerW;
    const calcDetail = `(${s.loadTempAvgC?.toFixed(1)}°C − ${context.ambientTempC}°C) ÷ ${s.loadPowerAvgW?.toFixed(1)}W = ${s.thermalResistanceCPerW.toFixed(3)} °C/W`;
    if (ratio >= 1.45) {
      pasteScore += 28;
      dustScore += 24;
      measuredPenalty += 22;
      signals.push({
        id: 'c_per_w',
        title: 'Thermal Resistance (°C / Watt)',
        severity: 'critical',
        value: `${s.thermalResistanceCPerW.toFixed(3)} °C/W`,
        threshold: `~${baseline.normalCPerW.toFixed(2)} °C/W typical`,
        explanation: `${calcDetail}. Runs ${Math.round((ratio - 1) * 100)}% hotter per Watt above ambient than healthy ${baseline.shortLabel} baselines.`,
        provenance: 'Calculated',
      });
    } else if (ratio >= 1.2) {
      pasteScore += 12;
      dustScore += 14;
      measuredPenalty += 10;
      signals.push({
        id: 'c_per_w',
        title: 'Thermal Resistance (°C / Watt)',
        severity: 'warn',
        value: `${s.thermalResistanceCPerW.toFixed(3)} °C/W`,
        threshold: `~${baseline.normalCPerW.toFixed(2)} °C/W typical`,
        explanation: `${calcDetail}. Slightly reduced heat transfer efficiency per Watt.`,
        provenance: 'Calculated',
      });
    } else {
      signals.push({
        id: 'c_per_w',
        title: 'Thermal Resistance (°C / Watt)',
        severity: 'good',
        value: `${s.thermalResistanceCPerW.toFixed(3)} °C/W`,
        threshold: `~${baseline.normalCPerW.toFixed(2)} °C/W typical`,
        explanation: `${calcDetail}. Efficient heat transfer for this form factor.`,
        provenance: 'Calculated',
      });
    }
  } else {
    signals.push({
      id: 'c_per_w_missing',
      title: 'Thermal Resistance (°C / Watt)',
      severity: 'info',
      value: isLiveScan ? 'Unavailable' : 'Not in CSV',
      threshold: 'CPU Package Power [W]',
      explanation: isLiveScan
        ? isLinux
          ? 'Run the agent with sudo so Intel RAPL (/sys/class/powercap/intel-rapl:0/energy_uj) can measure CPU Package Power [W].'
          : 'Run the agent as Administrator with PawnIO / LibreHardwareMonitor to measure CPU Package Power [W].'
        : 'Map a CPU Package Power [W] column to calculate exact ambient-adjusted cooling efficiency.',
      provenance: 'Calculated',
    });
  }

  if (s.maxSpikeRateCPerSec !== undefined) {
    if (s.maxSpikeRateCPerSec >= 8) {
      pasteScore += 24;
      measuredPenalty += 16;
      signals.push({
        id: 'spike_rate',
        title: 'Peak Heating Spike Rate',
        severity: 'critical',
        value: `+${s.maxSpikeRateCPerSec.toFixed(1)} °C/s`,
        threshold: '<6 °C/s smooth',
        explanation: 'Very sharp instant spikes indicate poor heat transfer across the die-to-coldplate interface.',
        provenance: 'Calculated',
      });
    } else if (s.maxSpikeRateCPerSec >= 5.5) {
      pasteScore += 10;
      measuredPenalty += 6;
      signals.push({
        id: 'spike_rate',
        title: 'Peak Heating Spike Rate',
        severity: 'warn',
        value: `+${s.maxSpikeRateCPerSec.toFixed(1)} °C/s`,
        threshold: '<6 °C/s smooth',
        explanation: 'Moderately fast initial heat jump when load engaged.',
        provenance: 'Calculated',
      });
    }
  }

  if (s.cooldownRateCPerSec !== undefined) {
    if (s.cooldownRateCPerSec < 0.7 && (s.loadTempAvgC ?? 0) >= Math.min(baseline.warningLoadTempC, cpuSpec.tjMaxC) - 8) {
      dustScore += 34;
      measuredPenalty += 22;
      signals.push({
        id: 'cooldown',
        title: 'Cool-Down Recovery Speed',
        severity: 'warn',
        value: `-${s.cooldownRateCPerSec.toFixed(2)} °C/s`,
        threshold: '>1.0 °C/s healthy',
        explanation: 'After load ended, temperatures dropped sluggishly — classic signature of dust-clogged fins or restricted airflow.',
        provenance: 'Calculated',
      });
    } else if (s.cooldownRateCPerSec >= 1.2) {
      signals.push({
        id: 'cooldown',
        title: 'Cool-Down Recovery Speed',
        severity: 'good',
        value: `-${s.cooldownRateCPerSec.toFixed(2)} °C/s`,
        threshold: '>1.0 °C/s healthy',
        explanation: 'Fast cool-down recovery confirms clear airflow through heatsink fins.',
        provenance: 'Calculated',
      });
    }
  }

  if (s.throttleEventsPct !== undefined) {
    if (s.throttleEventsPct >= 15) {
      pasteScore += 20;
      dustScore += 18;
      measuredPenalty += 16;
      signals.push({
        id: 'throttle_flags',
        title: 'Thermal Throttling Events',
        severity: 'critical',
        value: `${s.throttleEventsPct.toFixed(1)}% of samples`,
        threshold: '0% ideal',
        explanation: 'CPU actively reduced clocks to protect itself from overheating during a significant portion of the log.',
        provenance: 'Direct Sensor',
      });
    } else if (s.throttleEventsPct > 0) {
      pasteScore += 8;
      dustScore += 8;
      measuredPenalty += 6;
      signals.push({
        id: 'throttle_flags',
        title: 'Thermal Throttling Events',
        severity: 'warn',
        value: `${s.throttleEventsPct.toFixed(1)}% of samples`,
        threshold: '0% ideal',
        explanation: 'Brief thermal throttling triggered during peak spikes.',
        provenance: 'Direct Sensor',
      });
    } else {
      signals.push({
        id: 'throttle_flags',
        title: 'Thermal Throttling Events',
        severity: 'good',
        value: '0% detected',
        threshold: '0% ideal',
        explanation: 'No PROCHOT / thermal throttling flags fired in the recorded session.',
        provenance: 'Direct Sensor',
      });
    }
  }

  if (
    s.maxTempC !== undefined &&
    s.maxTempC >= cpuSpec.tjMaxC - 8 &&
    (s.avgLoadCoreDeltaC === undefined || s.avgLoadCoreDeltaC <= idealCoreDelta + 1.5) &&
    (s.throttleEventsPct === undefined || s.throttleEventsPct < 5)
  ) {
    highTempNormalBoost = true;
    ambientBoostScore += cpuSpec.boostsToTjMaxByDesign ? 42 : 24;
    if (cpuSpec.boostsToTjMaxByDesign) {
      signals.push({
        id: 'arch_boost',
        title: `${cpuSpec.shortLabel} Boost Profile`,
        severity: 'info',
        value: `Peak ${s.maxTempC.toFixed(1)}°C / ${cpuSpec.tjMaxC}°C TjMax`,
        threshold: cpuSpec.sourceLabel,
        explanation: cpuSpec.specNote,
        provenance: 'Calculated',
      });
    }
  }

  if (context.ambientTempC >= 30) ambientBoostScore += 25;
  if (context.dustLevel === 'heavy') {
    dustScore += 16;
    contextPenalty += 10;
  }
  if (context.pasteAge === 'over_4y') {
    pasteScore += 10;
    contextPenalty += 6;
  }

  const causes: CauseLikelihood[] = [
    { id: 'paste', label: 'Dried / Pumped-Out Paste', score: clamp(pasteScore), color: '#f43f5e', note: 'Core delta, GPU hotspot gap, spike rate, and °C/W.' },
    { id: 'dust', label: 'Dust / Blocked Airflow', score: clamp(dustScore), color: '#f59e0b', note: 'Slow cool-down recovery, sustained heat, and airflow context.' },
    { id: 'background', label: 'Background Load / Apps', score: clamp(bgScore), color: '#818cf8', note: 'Measured idle CPU % and idle wattage draw.' },
    { id: 'fan_pump', label: 'Fan / AIO Pump Issue', score: clamp(fanScore), color: '#fb7185', note: 'Fan/pump RPM measured when CPU ≥ 82°C.' },
    { id: 'ambient_boost', label: 'Hot Room / Normal Boost', score: clamp(ambientBoostScore), color: '#22d3ee', note: `${cpuSpec.shortLabel} (${cpuSpec.tjMaxC}°C TjMax) & ${context.ambientTempC}°C ambient.` },
  ];

  const evidenceTags = signals
    .filter((sig) => (sig.severity === 'critical' || sig.severity === 'warn') && sig.id !== 'partial_sensors')
    .map((sig) => `${sig.title.toLowerCase()} (${sig.value})`);

  const { verdict, title, summary, healthScore } = finalizeVerdict(
    causes,
    'sensor_log',
    highTempNormalBoost,
    context.pasteAge,
    depthMetricsCount,
    evidenceTags,
    isLinux,
  );

  return {
    mode: 'sensor_log',
    healthScore,
    scoreAttribution: {
      measuredPenalty,
      contextPenalty,
      hardwareNotes: `${cpuSpec.shortLabel} (${cpuSpec.tjMaxC}°C TjMax) · ${baseline.shortLabel} baseline`,
    },
    confidence:
      hasCoreDelta && hasPowerEfficiency
        ? 'High (Direct Sensors)'
        : depthMetricsCount >= 2
          ? 'Medium'
          : 'Low-Medium (Indirect)',
    verdict,
    verdictTitle: title,
    verdictSummary: summary,
    createdAt: new Date().toISOString(),
    deviceSummary: context.deviceLabel?.trim() || `${baseline.label} · ${cpuSpec.shortLabel}`,
    cpuArchLabel: cpuSpec.label,
    tjMaxC: cpuSpec.tjMaxC,
    signals,
    causes,
    actions: buildActions(verdict, context),
    context,
    sensorLog: log,
  };
}

export function compareSensorLogs(
  beforeLog: ParsedSensorLog,
  afterLog: ParsedSensorLog,
  beforeAmbientC: number,
  afterAmbientC: number,
): ComparisonReport {
  const b = beforeLog.summary;
  const a = afterLog.summary;
  const ambientDeltaC = afterAmbientC - beforeAmbientC;

  const makeRow = (
    id: string,
    label: string,
    unit: string,
    before: number | undefined,
    after: number | undefined,
    lowerIsBetter: boolean,
    note: string,
  ): ComparisonMetricRow => ({
    id,
    label,
    unit,
    before,
    after,
    delta: before !== undefined && after !== undefined ? after - before : undefined,
    lowerIsBetter,
    note,
  });

  const metrics: ComparisonMetricRow[] = [
    makeRow('idle_temp', 'Idle CPU Temp (Avg)', '°C', b.idleTempAvgC, a.idleTempAvgC, true, `Ambient shift: ${ambientDeltaC >= 0 ? '+' : ''}${ambientDeltaC}°C`),
    makeRow('load_temp', 'Load CPU Temp (Avg)', '°C', b.loadTempAvgC, a.loadTempAvgC, true, 'Lower sustained load temperature means better cooling headroom.'),
    makeRow('max_temp', 'Peak CPU Temp', '°C', b.maxTempC, a.maxTempC, true, 'Maximum recorded die/package temperature across the log.'),
    makeRow('core_delta', 'Core-to-Core Delta (Load)', '°C', b.avgLoadCoreDeltaC, a.avgLoadCoreDeltaC, true, 'Best indicator of improved paste coverage / mounting evenness.'),
    makeRow('gpu_hotspot', 'GPU Hotspot Delta (Avg)', '°C', b.avgLoadGpuHotspotDeltaC, a.avgLoadGpuHotspotDeltaC, true, 'Drop here confirms resolved GPU die pump-out.'),
    makeRow('c_per_w', 'Thermal Resistance', '°C/W', b.thermalResistanceCPerW, a.thermalResistanceCPerW, true, 'Already normalized for room temp AND CPU wattage — the gold-standard metric.'),
    makeRow('spike_rate', 'Peak Spike Rate', '°C/s', b.maxSpikeRateCPerSec, a.maxSpikeRateCPerSec, true, 'Lower spike rate means faster die-to-coldplate heat transfer.'),
    makeRow('cooldown', 'Cool-Down Recovery Speed', '°C/s', b.cooldownRateCPerSec, a.cooldownRateCPerSec, false, 'Faster cool-down (higher °C/s) confirms clearer airflow.'),
    makeRow('throttle_pct', 'Thermal Throttling Share', '%', b.throttleEventsPct, a.throttleEventsPct, true, 'Percentage of recorded samples hitting thermal throttle flags.'),
    makeRow('load_power', 'Load Package Power (Avg)', 'W', b.loadPowerAvgW, a.loadPowerAvgW, false, 'Higher sustained Watts at the same or lower °C is a huge win!'),
  ];

  let improvedCount = 0;
  let regressedCount = 0;
  for (const m of metrics) {
    if (m.delta === undefined || m.id === 'load_power') continue;
    const minSig = m.unit === '°C/W' ? 0.03 : m.unit === '°C/s' ? 0.15 : 1.0;
    if (Math.abs(m.delta) < minSig) continue;
    const isGood = m.lowerIsBetter ? m.delta < 0 : m.delta > 0;
    if (isGood) improvedCount += 1;
    else regressedCount += 1;
  }

  let outcome: ComparisonReport['outcome'] = 'unchanged';
  let summaryTitle = 'No Meaningful Thermal Change Measured';
  let summaryText = 'The two logs show nearly identical thermal behavior within normal measurement variance.';

  if (improvedCount > 0 && regressedCount === 0) {
    outcome = 'improved';
    summaryTitle = `Measurable Thermal Improvement (${improvedCount} metrics improved)`;
    summaryText = 'Your cleaning or repaste measurably improved heat transfer across the recorded sensor logs.';
  } else if (improvedCount > regressedCount && improvedCount > 0) {
    outcome = 'mixed';
    summaryTitle = `Mostly Improved (${improvedCount} better, ${regressedCount} worse)`;
    summaryText = 'Key metrics improved, though check ambient temperature and sustained wattage differences before judging.';
  } else if (regressedCount > improvedCount) {
    outcome = 'regressed';
    summaryTitle = `Temperatures Regressed (${regressedCount} metrics worse)`;
    summaryText = 'The "After" log ran warmer on several metrics. Double-check cooler mounting pressure, screw tightness, fan curve, and ambient temperature.';
  }

  return {
    beforeLog,
    afterLog,
    beforeAmbientC,
    afterAmbientC,
    ambientDeltaC,
    metrics,
    summaryTitle,
    summaryText,
    outcome,
    createdAt: new Date().toISOString(),
  };
}

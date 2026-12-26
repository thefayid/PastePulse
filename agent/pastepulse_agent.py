#!/usr/bin/env python3
"""
PastePulse Live Companion Agent (Open Source, Localhost-Only)
=============================================================
Streams 100% REAL hardware telemetry and top running OS processes over
ws://127.0.0.1:47321 to the PastePulse web dashboard (local or github.io).

Also supports safe, browser-triggered native multi-core CPU stress loads
(`start_stress` / `stop_stress`) with automatic timeout & cleanup on disconnect.

Privacy guarantees:
- Binds ONLY to 127.0.0.1 (never reachable from LAN or internet).
- Zero cloud uploads, zero telemetry stored on disk.
- Every sensor field is either a direct hardware reading or null (never faked).
"""

import asyncio
import ctypes
import glob
import json
import math
import multiprocessing
import os
import platform
import shutil
import subprocess
import sys
import time
from typing import Any, Optional

import psutil
import websockets

HOST = "127.0.0.1"
PORT = int(os.environ.get("PASTEPULSE_PORT", "47321"))
VERSION = "1.1.0"
MAX_STRESS_SEC = 180

ALLOWED_ORIGIN_SUBSTRINGS = ("localhost", "127.0.0.1", "github.io")


def _cpu_burn_worker(stop_event: Any) -> None:
    """Native CPU-bound math worker for realistic sustained all-core load."""
    x = 1.000123
    while not stop_event.is_set():
        # Tight FP + transcendental loop across ~15k iterations per check
        for i in range(1, 15000):
            x = math.sin(x + i * 0.0001) * math.cos(x - i * 0.00007) + math.sqrt(abs(x) + 1.0001)
            if x > 1e6:
                x = 1.000123


class StressController:
    """Manages native multi-core stress processes safely with auto-expiry and cleanup."""

    def __init__(self) -> None:
        self._stop_event: Optional[Any] = None
        self._procs: list[multiprocessing.Process] = []
        self._started_at: float = 0.0
        self._duration_sec: int = 0

    def is_active(self) -> bool:
        if not self._procs:
            return False
        if time.time() - self._started_at >= self._duration_sec:
            self.stop()
            return False
        return any(p.is_alive() for p in self._procs)

    def start(self, duration_sec: int = 45, threads: Optional[int] = None) -> dict[str, Any]:
        self.stop()
        safe_duration = max(5, min(MAX_STRESS_SEC, int(duration_sec)))
        max_threads = psutil.cpu_count(logical=True) or 2
        worker_count = max(1, min(max_threads, int(threads) if threads else max_threads))

        self._stop_event = multiprocessing.Event()
        self._started_at = time.time()
        self._duration_sec = safe_duration
        self._procs = []

        for _ in range(worker_count):
            p = multiprocessing.Process(target=_cpu_burn_worker, args=(self._stop_event,), daemon=True)
            p.start()
            self._procs.append(p)

        return self.status()

    def stop(self) -> dict[str, Any]:
        if self._stop_event is not None:
            self._stop_event.set()
        for p in self._procs:
            try:
                p.join(timeout=0.5)
                if p.is_alive():
                    p.terminate()
            except Exception:
                pass
        self._procs = []
        self._stop_event = None
        self._started_at = 0.0
        self._duration_sec = 0
        return self.status()

    def status(self) -> dict[str, Any]:
        active = False
        elapsed = 0.0
        if self._procs and self._started_at > 0:
            elapsed = time.time() - self._started_at
            if elapsed >= self._duration_sec:
                self.stop()
                elapsed = 0.0
            else:
                active = any(p.is_alive() for p in self._procs)
        return {
            "active": active,
            "threads": len(self._procs) if active else 0,
            "elapsedSec": round(elapsed, 1) if active else 0.0,
            "durationSec": self._duration_sec if active else 0,
        }


def is_admin() -> bool:
    if platform.system() == "Windows":
        try:
            return bool(ctypes.windll.shell32.IsUserAnAdmin())
        except Exception:
            return False
    return os.geteuid() == 0 if hasattr(os, "geteuid") else False


def get_cpu_name() -> str:
    if platform.system() == "Windows":
        try:
            import wmi  # type: ignore

            c = wmi.WMI()
            procs = c.Win32_Processor()
            if procs:
                return str(procs[0].Name).strip()
        except Exception:
            pass
    elif platform.system() == "Linux":
        try:
            fallback_name: Optional[str] = None
            with open("/proc/cpuinfo", "r", encoding="utf-8") as f:
                for line in f:
                    if ":" not in line:
                        continue
                    key, val = line.split(":", 1)
                    k = key.strip().lower()
                    v = val.strip()
                    if not v:
                        continue
                    if k in ("model name", "cpu model"):
                        return v
                    if k in ("hardware", "model") and not v.isdigit() and fallback_name is None:
                        fallback_name = v
            if fallback_name:
                return fallback_name
        except Exception:
            pass
    return platform.processor() or "Unknown CPU"


def read_nvidia_gpu() -> dict[str, Any]:
    if not shutil.which("nvidia-smi"):
        return {}
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,temperature.gpu,power.draw,utilization.gpu,clocks.gr,fan.speed",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
            timeout=2.5,
            text=True,
        ).strip()
        if not out:
            return {}
        line = out.splitlines()[0]
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 6:
            return {}

        def parse_opt(val: str) -> Optional[float]:
            if not val or val.upper() in ("N/A", "[N/A]", "[NOT SUPPORTED]"):
                return None
            try:
                return float(val)
            except ValueError:
                return None

        return {
            "gpuName": parts[0],
            "gpuCoreTempC": parse_opt(parts[1]),
            "gpuPowerW": parse_opt(parts[2]),
            "gpuUsagePct": parse_opt(parts[3]),
            "gpuClockMHz": parse_opt(parts[4]),
            "gpuFanPct": parse_opt(parts[5]),
            "gpuSource": "nvidia-smi",
        }
    except Exception:
        return {}


def read_lhm_wmi() -> dict[str, Any]:
    if platform.system() != "Windows":
        return {}
    try:
        import pythoncom  # type: ignore
        import wmi  # type: ignore

        pythoncom.CoInitialize()
        for ns in ("root\\LibreHardwareMonitor", "root\\OpenHardwareMonitor"):
            try:
                c = wmi.WMI(namespace=ns)
                sensors = c.Sensor()
                if not sensors:
                    continue
                cpu_temp: Optional[float] = None
                core_temps: dict[str, float] = {}
                cpu_power: Optional[float] = None
                fan_rpm: Optional[float] = None
                gpu_hotspot: Optional[float] = None
                gpu_core: Optional[float] = None

                for s in sensors:
                    stype = str(s.SensorType)
                    name = str(s.Name)
                    val = float(s.Value) if s.Value is not None else None
                    if val is None or val <= 0:
                        continue
                    nl = name.lower()
                    if stype == "Temperature":
                        if "cpu package" in nl or "tctl/tdie" in nl or "core (tctl" in nl:
                            cpu_temp = val
                        elif ("cpu core #" in nl or "p-core #" in nl or "e-core #" in nl) and "distance" not in nl:
                            core_temps[name] = round(val, 1)
                        elif "gpu hot spot" in nl or "hotspot" in nl:
                            gpu_hotspot = val
                        elif nl == "gpu core":
                            gpu_core = val
                    elif stype == "Power":
                        if "cpu package" in nl or "package" == nl or "cpu ppt" in nl:
                            cpu_power = val
                    elif stype == "Fan":
                        if fan_rpm is None or val > fan_rpm:
                            fan_rpm = val

                if cpu_temp is None and core_temps:
                    cpu_temp = max(core_temps.values())

                return {
                    "cpuTempC": round(cpu_temp, 1) if cpu_temp is not None else None,
                    "coreTemps": core_temps,
                    "cpuPowerW": round(cpu_power, 1) if cpu_power is not None else None,
                    "fanRpm": round(fan_rpm) if fan_rpm is not None else None,
                    "gpuHotspotTempC": round(gpu_hotspot, 1) if gpu_hotspot is not None else None,
                    "gpuCoreTempC_lhm": round(gpu_core, 1) if gpu_core is not None else None,
                    "cpuSource": ns.split("\\")[-1],
                }
            except Exception:
                continue
    except Exception:
        pass
    return {}


def read_windows_acpi_temp() -> Optional[float]:
    if platform.system() != "Windows":
        return None
    try:
        import pythoncom  # type: ignore
        import wmi  # type: ignore

        pythoncom.CoInitialize()
        c = wmi.WMI(namespace="root\\wmi")
        zones = c.MSAcpi_ThermalZoneTemperature()
        temps = []
        for z in zones:
            raw = getattr(z, "CurrentTemperature", None)
            if raw:
                celsius = (float(raw) / 10.0) - 273.15
                if 10.0 <= celsius <= 125.0:
                    temps.append(celsius)
        if temps:
            return round(max(temps), 1)
    except Exception:
        return None
    return None


def _read_sysfs_str(path: str) -> Optional[str]:
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        return None


def _read_sysfs_float(path: str) -> Optional[float]:
    raw = _read_sysfs_str(path)
    if raw is None:
        return None
    try:
        return float(raw)
    except ValueError:
        return None


def read_linux_amd_gpu() -> dict[str, Any]:
    """Read AMD GPU telemetry from Linux sysfs hwmon/drm (amdgpu driver)."""
    if platform.system() != "Linux":
        return {}
    for hwdir in sorted(glob.glob("/sys/class/hwmon/hwmon*")):
        chip = (_read_sysfs_str(os.path.join(hwdir, "name")) or "").lower()
        if chip != "amdgpu":
            continue
        gpu_core: Optional[float] = None
        gpu_hotspot: Optional[float] = None
        for tpath in sorted(glob.glob(os.path.join(hwdir, "temp*_input"))):
            val = _read_sysfs_float(tpath)
            if val is None:
                continue
            cval = val / 1000.0
            if not (5.0 <= cval <= 135.0):
                continue
            lbl = (_read_sysfs_str(tpath.replace("_input", "_label")) or "").lower()
            if "junction" in lbl or "hotspot" in lbl:
                gpu_hotspot = round(cval, 1)
            elif "edge" in lbl or gpu_core is None:
                gpu_core = round(cval, 1)

        # amdgpu power1_average or power1_input is in microwatts
        power_uw = _read_sysfs_float(os.path.join(hwdir, "power1_average"))
        if power_uw is None:
            power_uw = _read_sysfs_float(os.path.join(hwdir, "power1_input"))
        gpu_power_w = round(power_uw / 1_000_000.0, 1) if power_uw is not None and power_uw >= 0 else None

        gpu_fan_pct: Optional[float] = None
        pwm = _read_sysfs_float(os.path.join(hwdir, "pwm1"))
        pwm_max = _read_sysfs_float(os.path.join(hwdir, "pwm1_max")) or 255.0
        if pwm is not None and pwm_max > 0:
            gpu_fan_pct = round(max(0.0, min(100.0, (pwm / pwm_max) * 100.0)), 1)

        gpu_usage_pct: Optional[float] = None
        dev_dir = os.path.realpath(os.path.join(hwdir, "device"))
        busy = _read_sysfs_float(os.path.join(dev_dir, "gpu_busy_percent"))
        if busy is not None:
            gpu_usage_pct = round(busy, 1)

        gpu_name = "AMD Radeon GPU"
        uevent = _read_sysfs_str(os.path.join(dev_dir, "uevent"))
        if uevent:
            for line in uevent.splitlines():
                if line.startswith("PCI_SLOT_NAME="):
                    slot = line.split("=", 1)[1].strip()
                    if shutil.which("lspci"):
                        try:
                            out = subprocess.check_output(
                                ["lspci", "-s", slot], stderr=subprocess.DEVNULL, timeout=1.5, text=True
                            ).strip()
                            if ": " in out:
                                gpu_name = out.split(": ", 1)[1].strip()
                        except Exception:
                            pass
                    break

        return {
            "gpuName": gpu_name,
            "gpuCoreTempC": gpu_core,
            "gpuHotspotTempC": gpu_hotspot,
            "gpuPowerW": gpu_power_w,
            "gpuUsagePct": gpu_usage_pct,
            "gpuFanPct": gpu_fan_pct,
            "gpuSource": "amdgpu-hwmon",
        }
    return {}


class LinuxRaplReader:
    """Computes CPU package wattage from /sys/class/powercap/intel-rapl:0/energy_uj."""

    def __init__(self) -> None:
        self._last_uj: Optional[float] = None
        self._last_ts: Optional[float] = None
        self._path: Optional[str] = None
        if platform.system() == "Linux":
            for candidate in (
                "/sys/class/powercap/intel-rapl:0/energy_uj",
                "/sys/class/powercap/intel-rapl-mmio:0/energy_uj",
            ):
                if os.path.exists(candidate):
                    self._path = candidate
                    break

    def read_watts(self) -> Optional[float]:
        if not self._path:
            return None
        uj = _read_sysfs_float(self._path)
        now = time.monotonic()
        if uj is None:
            return None
        watts: Optional[float] = None
        if self._last_uj is not None and self._last_ts is not None:
            dt = now - self._last_ts
            duj = uj - self._last_uj
            if dt > 0.05 and duj >= 0:
                watts = round((duj / 1_000_000.0) / dt, 1)
        self._last_uj = uj
        self._last_ts = now
        return watts


_RAPL_READER = LinuxRaplReader()


def read_linux_hwmon() -> dict[str, Any]:
    if platform.system() != "Linux":
        return {}
    cpu_temp: Optional[float] = None
    fan_rpm: Optional[float] = None
    core_temps: dict[str, float] = {}
    for hwdir in sorted(glob.glob("/sys/class/hwmon/hwmon*")):
        chip = (_read_sysfs_str(os.path.join(hwdir, "name")) or "").lower()
        if not chip:
            continue
        if any(k in chip for k in ("coretemp", "k10temp", "zenpower", "cpu_thermal", "cpu")):
            for tpath in sorted(glob.glob(os.path.join(hwdir, "temp*_input"))):
                raw_val = _read_sysfs_float(tpath)
                if raw_val is None:
                    continue
                cval = raw_val / 1000.0
                lbl = _read_sysfs_str(tpath.replace("_input", "_label")) or os.path.basename(tpath)
                if 5.0 <= cval <= 125.0:
                    ll = lbl.lower()
                    if "package" in ll or "tctl" in ll or "tdie" in ll:
                        cpu_temp = round(cval, 1)
                    elif "core" in ll or "tccd" in ll:
                        core_temps[lbl] = round(cval, 1)
                    elif cpu_temp is None:
                        cpu_temp = round(cval, 1)
        for fpath in glob.glob(os.path.join(hwdir, "fan*_input")):
            rpm = _read_sysfs_float(fpath)
            if rpm is not None and rpm > 0 and (fan_rpm is None or rpm > fan_rpm):
                fan_rpm = round(rpm)

    if cpu_temp is None and core_temps:
        cpu_temp = max(core_temps.values())

    # Fallback to /sys/class/thermal/thermal_zone* if no hwmon CPU sensor matched
    if cpu_temp is None:
        for zdir in sorted(glob.glob("/sys/class/thermal/thermal_zone*")):
            ztype = (_read_sysfs_str(os.path.join(zdir, "type")) or "").lower()
            if any(k in ztype for k in ("x86_pkg_temp", "cpu", "acpitz", "soc")):
                raw_val = _read_sysfs_float(os.path.join(zdir, "temp"))
                if raw_val is not None:
                    cval = raw_val / 1000.0
                    if 5.0 <= cval <= 125.0:
                        cpu_temp = round(cval, 1)
                        break

    cpu_power_w = _RAPL_READER.read_watts()

    if cpu_temp is not None or fan_rpm is not None or cpu_power_w is not None:
        return {
            "cpuTempC": cpu_temp,
            "coreTemps": core_temps,
            "cpuPowerW": cpu_power_w,
            "fanRpm": fan_rpm,
            "cpuSource": "linux-hwmon",
        }
    return {}


def get_top_processes(limit: int = 5) -> list[dict[str, Any]]:
    procs = []
    num_cpus = psutil.cpu_count(logical=True) or 1
    for p in psutil.process_iter(["pid", "name", "cpu_percent", "memory_info"]):
        try:
            info = p.info
            name = info.get("name") or ""
            if not name or name.lower() in ("system idle process", "idle"):
                continue
            cpu_pct = (info.get("cpu_percent") or 0.0) / num_cpus
            mem_mb = (info["memory_info"].rss / (1024 * 1024)) if info.get("memory_info") else 0.0
            procs.append(
                {
                    "pid": info["pid"],
                    "name": name,
                    "cpuPct": round(cpu_pct, 1),
                    "memMb": round(mem_mb, 1),
                }
            )
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    procs.sort(key=lambda x: x["cpuPct"], reverse=True)
    return procs[:limit]


def collect_sample_fast(
    admin_flag: bool,
    stress: StressController,
    check_lhm: bool,
    check_acpi: bool,
    lhm_probe_state: dict[str, Any],
    acpi_probe_state: dict[str, Any],
) -> dict[str, Any]:
    cpu_usage = round(psutil.cpu_percent(interval=None), 1)
    freq = psutil.cpu_freq()
    cpu_clock_mhz = round(freq.current) if freq and freq.current else None
    mem = psutil.virtual_memory()

    lhm: dict[str, Any] = {}
    if check_lhm:
        lhm_probe_state["last_check"] = time.monotonic()
        lhm = read_lhm_wmi()
        lhm_probe_state["available"] = bool(lhm)

    linux_hw = read_linux_hwmon() if not lhm else {}
    gpu = read_nvidia_gpu()
    if not gpu and platform.system() == "Linux":
        gpu = read_linux_amd_gpu()

    cpu_temp = lhm.get("cpuTempC") if lhm else linux_hw.get("cpuTempC")
    cpu_source = lhm.get("cpuSource") if lhm else linux_hw.get("cpuSource")
    core_temps: dict[str, float] = (lhm.get("coreTemps") if lhm else linux_hw.get("coreTemps")) or {}

    if cpu_temp is None and platform.system() == "Windows" and check_acpi:
        acpi_probe_state["last_check"] = time.monotonic()
        acpi = read_windows_acpi_temp()
        acpi_probe_state["available"] = acpi is not None
        if acpi is not None:
            cpu_temp = acpi
            cpu_source = "windows-acpi"

    gpu_core = gpu.get("gpuCoreTempC") or lhm.get("gpuCoreTempC_lhm")
    gpu_hotspot = lhm.get("gpuHotspotTempC") or gpu.get("gpuHotspotTempC")
    core_vals = list(core_temps.values())
    core_delta = round(max(core_vals) - min(core_vals), 1) if len(core_vals) >= 2 else None
    gpu_hotspot_delta = (
        round(gpu_hotspot - gpu_core, 1)
        if gpu_hotspot is not None and gpu_core is not None and gpu_hotspot >= gpu_core
        else None
    )

    notes = []
    if cpu_temp is None:
        if platform.system() == "Linux":
            notes.append(
                "CPU die °C sensor not exposed in /sys/class/hwmon. Ensure coretemp/k10temp (lm-sensors) is loaded."
            )
        elif not admin_flag and platform.system() == "Windows":
            notes.append(
                "CPU die °C requires Administrator rights or LibreHardwareMonitor running with WMI. GPU °C, wattage & processes are live."
            )
        else:
            notes.append(
                "CPU die °C sensor not exposed by OS. Open LibreHardwareMonitor (WMI enabled) for per-core CPU temps, watts & fan RPM."
            )

    return {
        "type": "telemetry",
        "ts": time.time(),
        "cpuUsagePct": cpu_usage,
        "cpuClockMHz": cpu_clock_mhz,
        "cpuTempC": cpu_temp,
        "coreTemps": core_temps,
        "coreDeltaC": core_delta,
        "cpuPowerW": lhm.get("cpuPowerW") if lhm else linux_hw.get("cpuPowerW"),
        "fanRpm": lhm.get("fanRpm") or linux_hw.get("fanRpm"),
        "gpuCoreTempC": gpu_core,
        "gpuHotspotTempC": gpu_hotspot,
        "gpuHotspotDeltaC": gpu_hotspot_delta,
        "gpuPowerW": gpu.get("gpuPowerW"),
        "gpuUsagePct": gpu.get("gpuUsagePct"),
        "gpuClockMHz": gpu.get("gpuClockMHz"),
        "gpuFanPct": gpu.get("gpuFanPct"),
        "ramUsedPct": round(mem.percent, 1),
        "topProcesses": get_top_processes(5),
        "stress": stress.status(),
        "sources": {
            "cpuTemp": cpu_source,
            "gpu": gpu.get("gpuSource") or (lhm.get("cpuSource") if lhm.get("gpuCoreTempC_lhm") else None),
            "processes": "psutil",
        },
        "notes": notes,
    }


def collect_sample(admin_flag: bool, stress: StressController) -> dict[str, Any]:
    return collect_sample_fast(
        admin_flag=admin_flag,
        stress=stress,
        check_lhm=True,
        check_acpi=True,
        lhm_probe_state={"last_check": 0.0, "available": None},
        acpi_probe_state={"last_check": 0.0, "available": None},
    )


def origin_allowed(origin: Optional[str]) -> bool:
    if not origin:
        return True
    ol = origin.lower()
    return any(tok in ol for tok in ALLOWED_ORIGIN_SUBSTRINGS)


async def handle_client(websocket: Any, cpu_name: str, gpu_name: str, admin_flag: bool) -> None:
    origin = None
    try:
        req = getattr(websocket, "request", None)
        if req and hasattr(req, "headers"):
            origin = req.headers.get("Origin")
        elif hasattr(websocket, "request_headers"):
            origin = websocket.request_headers.get("Origin")
    except Exception:
        origin = None

    if not origin_allowed(origin):
        await websocket.close(code=1008, reason="Origin not allowed")
        return

    stress = StressController()

    handshake = {
        "type": "handshake",
        "agent": "PastePulse Live Agent",
        "version": VERSION,
        "os": f"{platform.system()} {platform.release()}",
        "cpuName": cpu_name,
        "cpuCoresPhysical": psutil.cpu_count(logical=False),
        "cpuCoresLogical": psutil.cpu_count(logical=True),
        "gpuName": gpu_name,
        "isAdmin": admin_flag,
        "intervalMs": 1000,
        "capabilities": {
            "nativeCpuStress": True,
            "maxStressSec": MAX_STRESS_SEC,
        },
    }
    await websocket.send(json.dumps(handshake))

    # Prime psutil per-process CPU% delta counters
    psutil.cpu_percent(interval=None)
    for p in psutil.process_iter(["pid"]):
        try:
            p.cpu_percent(interval=None)
        except Exception:
            pass

    lhm_probe_state = {"last_check": 0.0, "available": None}
    acpi_probe_state = {"last_check": 0.0, "available": None}

    async def send_loop() -> None:
        while True:
            t_start = time.monotonic()
            now = t_start
            # Cache negative WMI probes for 15s so ticks keep a crisp 1 Hz cadence!
            check_lhm = lhm_probe_state["available"] is True or (now - lhm_probe_state["last_check"] >= 15.0)
            check_acpi = acpi_probe_state["available"] is True or (now - acpi_probe_state["last_check"] >= 15.0)
            sample = await asyncio.to_thread(
                collect_sample_fast, admin_flag, stress, check_lhm, check_acpi, lhm_probe_state, acpi_probe_state
            )
            await websocket.send(json.dumps(sample))
            elapsed = time.monotonic() - t_start
            await asyncio.sleep(max(0.05, 1.0 - elapsed))

    async def recv_loop() -> None:
        async for raw in websocket:
            try:
                msg = json.loads(raw)
                cmd = msg.get("cmd")
                if cmd == "start_stress":
                    dur = int(msg.get("durationSec", 45))
                    threads = msg.get("threads")
                    st = stress.start(duration_sec=dur, threads=threads)
                    await websocket.send(json.dumps({"type": "stress_ack", "stress": st}))
                elif cmd == "stop_stress":
                    st = stress.stop()
                    await websocket.send(json.dumps({"type": "stress_ack", "stress": st}))
            except Exception as exc:
                await websocket.send(json.dumps({"type": "error", "message": str(exc)}))

    send_task = asyncio.create_task(send_loop())
    recv_task = asyncio.create_task(recv_loop())
    try:
        done, pending = await asyncio.wait([send_task, recv_task], return_when=asyncio.FIRST_COMPLETED)
        for task in pending:
            task.cancel()
        for task in done:
            try:
                task.result()
            except Exception:
                pass
    finally:
        # Guarantee native CPU stress workers always stop cleanly on disconnect!
        stress.stop()


async def main() -> None:
    admin_flag = is_admin()
    cpu_name = get_cpu_name()
    gpu_info = read_nvidia_gpu()
    if not gpu_info and platform.system() == "Linux":
        gpu_info = read_linux_amd_gpu()
    gpu_name = gpu_info.get("gpuName") or "No dedicated NVIDIA/AMD GPU detected"

    if platform.system() == "Linux":
        admin_label = "Yes (root — hwmon + RAPL power)" if admin_flag else "No (hwmon CPU °C live; run with sudo for Intel RAPL wattage)"
    else:
        admin_label = "Yes" if admin_flag else "No (GPU & processes live; elevate for ACPI/LHM CPU °C)"

    print("=" * 60)
    print(f"  PastePulse Live Companion Agent v{VERSION}")
    print("=" * 60)
    print(f"  Endpoint : ws://{HOST}:{PORT}")
    print(f"  CPU      : {cpu_name}")
    print(f"  GPU      : {gpu_name}")
    print(f"  Admin    : {admin_label}")
    print("  Stress   : Native multi-core CPU stress ready (max 180s)")
    print("  Privacy  : Localhost ONLY — zero external network calls.")
    print("  Press Ctrl+C to stop.")
    print("=" * 60)

    async def handler(ws: Any) -> None:
        await handle_client(ws, cpu_name, gpu_name, admin_flag)

    try:
        async with websockets.serve(handler, HOST, PORT, ping_interval=20, ping_timeout=20):
            await asyncio.Future()
    except OSError as exc:
        if exc.errno in (10048, 98, 48):
            print(f"\n[!] PastePulse Agent is already running on ws://{HOST}:{PORT}.")
            print("    Close the other agent window first (especially if switching to Administrator mode).")
            sys.exit(1)
        raise


if __name__ == "__main__":
    multiprocessing.freeze_support()
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nPastePulse Agent stopped.")
        sys.exit(0)

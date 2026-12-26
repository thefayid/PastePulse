# PastePulse Live Companion Agent

Lightweight, 100% open-source local sensor bridge that streams **real** hardware telemetry and running OS processes directly to the PastePulse web dashboard over `ws://127.0.0.1:47321`.

- **No HWInfo needed.**
- **No CSV files needed.**
- **Zero cloud uploads** — binds strictly to `127.0.0.1`.
- **Zero fake data** — unavailable sensors report `null` with exact reason.

## Quick Start

```bash
pip install -r requirements.txt
python pastepulse_agent.py
```

Then open PastePulse (`http://localhost:5173/` or your GitHub Pages site) and click **Live Agent → Connect Live Agent**.

## Sensor Sources (in priority order)

| Sensor | Source | Admin Needed? |
| :--- | :--- | :---: |
| GPU Core °C, Watts, Load %, Clock | `nvidia-smi` (NVIDIA GPUs) | No |
| AMD GPU Core & Hotspot °C, Watts, Load %, Fan % (Linux) | `amdgpu` (`/sys/class/hwmon` & `drm`) | No |
| CPU Load %, Clock MHz, Top 5 Processes | `psutil` | No |
| CPU Package °C, Per-Core Δ, Watts, Fan RPM, GPU Hotspot °C (Windows) | LibreHardwareMonitor / OpenHardwareMonitor WMI | Run LHM |
| Fallback CPU Zone °C (Windows) | `MSAcpi_ThermalZoneTemperature` | Yes (Admin) |
| CPU °C, Per-Core Δ & Fan RPM (Linux) | `/sys/class/hwmon` (`coretemp`, `k10temp`, `zenpower`) & `thermal_zone` | No |
| CPU Package Power (Watts, Linux) | `/sys/class/powercap/intel-rapl` | Usually (`sudo`) |

## Notes for Production Releases
To package a zero-install standalone `.exe` for end users:
- Use **PyInstaller** (`pyinstaller --onefile pastepulse_agent.py`), **or**
- Build a native C#/.NET single-file agent bundling `LibreHardwareMonitorLib` and sign it with a code-signing certificate to avoid Windows SmartScreen warnings.

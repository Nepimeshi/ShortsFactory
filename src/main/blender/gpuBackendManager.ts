import { execFileSync } from "node:child_process";
import { isLinuxPlatform, resolveNvidiaSmiPath } from "../system/platform.js";
import type {
  BlenderComputeDevicePref,
  BlenderComputeInfo,
  BlenderGpuHealthState,
  DetectedGpuDevice,
  GpuBackendHealthStatus,
  GpuBackendId,
  GpuBackendReport
} from "../../shared/domainTypes.js";

export interface RawBlenderBackendProbeEntry {
  backend: "OPTIX" | "CUDA" | "HIP";
  initOk: boolean;
  error?: string | null;
  devices: Array<{
    id: string;
    name: string;
    type: string;
    use?: boolean;
  }>;
}

export interface SystemGpuTelemetry {
  nvidiaGpus: Array<{
    name: string;
    vramMb: number | null;
    driverVersion: string | null;
  }>;
  nvidiaDriverVersion: string | null;
  nvidiaDriverMissing: boolean;
  amdRocmPresent: boolean;
}

export interface StoredBackendHealth {
  status: GpuBackendHealthStatus;
  lastCheckedAt: string | null;
  lastFailureReason: string | null;
  deviceNames?: string[];
}

export const MULTI_GPU_ERROR_PATTERNS: RegExp[] = [
  // AMD HIP / HSA / KFD
  /HSA_STATUS_ERROR\w*/i,
  /Memory access fault/i,
  /Queue preemption failed/i,
  /Failed to quiesce KFD/i,
  /Failed to evict process queues/i,
  /\[gfxhub\] page fault/i,
  /hipError\w*/i,
  // NVIDIA CUDA & OptiX
  /CUDA_ERROR_\w+/i,
  /OPTIX_ERROR_\w+/i,
  /Illegal address in CUDA queue/i,
  /Out of memory in CUDA/i,
  /Failed to create OptiX context/i,
  /Failed to load OptiX/i,
  /cuCtxCreate|cuInit|cuModuleLoad|optixDeviceContextCreate/i,
  /CUDA binary kernel.*failed/i,
  /System is out of GPU memory/i,
  /GPU hang/i,
  /SIGABRT|SIGSEGV|SIGBUS/i
];

export function extractMultiGpuErrorFromText(text: string): string | null {
  if (!text) return null;
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  for (const line of lines) {
    if (!line) continue;
    for (const pattern of MULTI_GPU_ERROR_PATTERNS) {
      if (pattern.test(line)) {
        return line.slice(0, 420);
      }
    }
  }
  return null;
}

export function classifyManufacturer(name: string, type: string): DetectedGpuDevice["manufacturer"] {
  const hay = `${name} ${type}`.toLowerCase();
  if (type === "CPU" || hay.includes("processor") || hay.includes("ryzen") && !hay.includes("radeon")) {
    return "CPU";
  }
  if (hay.includes("nvidia") || hay.includes("geforce") || hay.includes("rtx") || hay.includes("gtx") || hay.includes("quadro") || hay.includes("tesla") || type === "CUDA" || type === "OPTIX") {
    return "NVIDIA";
  }
  if (hay.includes("amd") || hay.includes("radeon") || type === "HIP") {
    return "AMD";
  }
  if (hay.includes("intel") || hay.includes("arc") || type === "ONEAPI") {
    return "Intel";
  }
  return "Unknown";
}

export function isIntegratedApuOrCpuDevice(name: string, type: string): boolean {
  if (type === "CPU") return true;
  const lower = name.toLowerCase();
  return (
    lower.includes("processor") ||
    lower.includes("ryzen") ||
    lower.includes("apu") ||
    lower.includes("radeon(tm) graphics") ||
    lower.includes("uhd graphics")
  );
}

export function isNvidiaRtxGpu(name: string): boolean {
  return /\b(rtx|a[1-9]000|l40|l4|h100|h200|ada)\b/i.test(name);
}

/**
 * Best-effort read-only telemetry via `nvidia-smi` for VRAM & driver version enrichment.
 * Never fails if `nvidia-smi` is absent (e.g. AMD-only or CPU-only Linux hosts).
 */
export function probeSystemGpuTelemetry(): SystemGpuTelemetry {
  const telemetry: SystemGpuTelemetry = {
    nvidiaGpus: [],
    nvidiaDriverVersion: null,
    nvidiaDriverMissing: false,
    amdRocmPresent: false
  };

  try {
    const nvidiaSmiBin = resolveNvidiaSmiPath();
    const out = execFileSync(
      nvidiaSmiBin,
      ["--query-gpu=name,memory.total,driver_version", "--format=csv,noheader,nounits"],
      { encoding: "utf8", timeout: 3000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }
    );
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(",").map((p) => p.trim());
      if (parts.length >= 3) {
        const vram = Number(parts[1]);
        const driver = parts[2] || null;
        telemetry.nvidiaGpus.push({
          name: parts[0] || "NVIDIA GPU",
          vramMb: Number.isFinite(vram) && vram > 0 ? Math.round(vram) : null,
          driverVersion: driver
        });
        if (!telemetry.nvidiaDriverVersion && driver) {
          telemetry.nvidiaDriverVersion = driver;
        }
      }
    }
  } catch {
    // nvidia-smi not installed or driver not loaded; keep empty
  }

  if (isLinuxPlatform()) {
    try {
      const lspciOut = execFileSync("lspci", [], {
        encoding: "utf8",
        timeout: 2500,
        stdio: ["ignore", "pipe", "pipe"]
      });
      if (/nvidia/i.test(lspciOut) && telemetry.nvidiaGpus.length === 0) {
        telemetry.nvidiaDriverMissing = true;
      }
      if (/amd\/ati|radeon/i.test(lspciOut)) {
        telemetry.amdRocmPresent = true;
      }
    } catch {
      // lspci optional on Linux
    }
  }

  return telemetry;
}

function matchNvidiaVram(
  deviceName: string,
  telemetry: SystemGpuTelemetry
): { vramMb: number | null; driverVersion: string | null } {
  const lower = deviceName.toLowerCase();
  for (const g of telemetry.nvidiaGpus) {
    if (
      g.name.toLowerCase().includes(lower) ||
      lower.includes(g.name.toLowerCase()) ||
      telemetry.nvidiaGpus.length === 1
    ) {
      return { vramMb: g.vramMb, driverVersion: g.driverVersion };
    }
  }
  return { vramMb: null, driverVersion: telemetry.nvidiaDriverVersion };
}

export function buildMultiBackendComputeInfo(params: {
  blenderProbes: RawBlenderBackendProbeEntry[];
  telemetry: SystemGpuTelemetry;
  storedHealthByBackend?: Partial<Record<GpuBackendId, StoredBackendHealth>>;
  disableGpuHip?: boolean;
  hipRtEnabled?: boolean;
  isolatedRocrVisibleDevices?: string | null;
  legacyGpuHealth?: BlenderGpuHealthState;
}): BlenderComputeInfo {
  const now = new Date().toISOString();
  const byBackend = new Map(params.blenderProbes.map((p) => [p.backend, p]));
  const stored = params.storedHealthByBackend ?? {};

  const buildReport = (
    backend: "OPTIX" | "CUDA" | "HIP",
    label: string,
    manufacturer: "NVIDIA" | "AMD"
  ): GpuBackendReport => {
    const probe = byBackend.get(backend);
    const saved = stored[backend];

    if (backend === "HIP" && params.disableGpuHip) {
      return {
        backend: "HIP",
        label,
        manufacturer,
        status: "disabled",
        available: false,
        devices: [],
        driverVersion: null,
        blenderCompatible: true,
        requiresPreflight: true,
        lastCheckedAt: saved?.lastCheckedAt ?? now,
        lastFailureReason: "AMD HIP is disabled globally in Settings.",
        guidance: "Enable AMD HIP in Settings only after verifying system stability."
      };
    }

    if (!probe) {
      return {
        backend,
        label,
        manufacturer,
        status: "not_detected",
        available: false,
        devices: [],
        driverVersion: manufacturer === "NVIDIA" ? params.telemetry.nvidiaDriverVersion : null,
        blenderCompatible: false,
        requiresPreflight: true,
        lastCheckedAt: saved?.lastCheckedAt ?? now,
        lastFailureReason: null,
        guidance: null
      };
    }

    if (!probe.initOk) {
      return {
        backend,
        label,
        manufacturer,
        status: "initialization_failed",
        available: false,
        devices: [],
        driverVersion: manufacturer === "NVIDIA" ? params.telemetry.nvidiaDriverVersion : null,
        blenderCompatible: false,
        requiresPreflight: true,
        lastCheckedAt: now,
        lastFailureReason: probe.error ?? `${label} initialization failed in Blender Cycles.`,
        guidance:
          backend === "OPTIX"
            ? "OptiX failed to initialize. Try selecting NVIDIA CUDA or update your NVIDIA proprietary driver."
            : backend === "CUDA"
              ? "Install or update the proprietary NVIDIA Linux driver (CUDA runtime is bundled by Blender)."
              : "Verify AMD ROCm/HIP runtime packages or use CPU rendering."
      };
    }

    const nonCpu = probe.devices.filter((d) => d.type !== "CPU");
    const discrete = nonCpu.filter((d) => !isIntegratedApuOrCpuDevice(d.name, d.type));
    const usableRaw = discrete.length > 0 ? discrete : nonCpu;

    const mappedDevices: DetectedGpuDevice[] = usableRaw.map((d) => {
      const nvMeta =
        manufacturer === "NVIDIA"
          ? matchNvidiaVram(d.name, params.telemetry)
          : { vramMb: null, driverVersion: null };
      const rtxCompat = backend === "OPTIX" ? isNvidiaRtxGpu(d.name) || d.type === "OPTIX" : true;
      return {
        id: d.id,
        name: d.name,
        type: d.type,
        backend,
        manufacturer: classifyManufacturer(d.name, d.type),
        vramMb: nvMeta.vramMb,
        driverVersion: nvMeta.driverVersion,
        use: d.use ?? rtxCompat,
        compatible: rtxCompat,
        notes:
          backend === "OPTIX" && !rtxCompat
            ? "Non-RTX NVIDIA GPU; use NVIDIA CUDA instead."
            : null
      };
    });

    if (mappedDevices.length === 0) {
      if (manufacturer === "NVIDIA" && params.telemetry.nvidiaDriverMissing) {
        return {
          backend,
          label,
          manufacturer,
          status: "driver_unavailable",
          available: false,
          devices: [],
          driverVersion: null,
          blenderCompatible: false,
          requiresPreflight: true,
          lastCheckedAt: now,
          lastFailureReason: "NVIDIA GPU detected on PCI bus, but proprietary NVIDIA driver is not loaded.",
          guidance:
            "Install the official NVIDIA proprietary driver for your Linux distribution (e.g. nvidia-utils / nvidia-open) and reboot. No separate CUDA Toolkit installation is required for Blender Cycles."
        };
      }
      if (manufacturer === "NVIDIA" && params.telemetry.nvidiaGpus.length > 0 && backend === "OPTIX") {
        return {
          backend,
          label,
          manufacturer,
          status: "unsupported",
          available: false,
          devices: [],
          driverVersion: params.telemetry.nvidiaDriverVersion,
          blenderCompatible: false,
          requiresPreflight: true,
          lastCheckedAt: now,
          lastFailureReason: "Detected NVIDIA GPU does not support OptiX in this Blender runtime.",
          guidance: "Select NVIDIA CUDA for non-RTX NVIDIA GPUs, or use CPU rendering."
        };
      }
      return {
        backend,
        label,
        manufacturer,
        status: "not_detected",
        available: false,
        devices: [],
        driverVersion: manufacturer === "NVIDIA" ? params.telemetry.nvidiaDriverVersion : null,
        blenderCompatible: false,
        requiresPreflight: true,
        lastCheckedAt: now,
        lastFailureReason: null,
        guidance: null
      };
    }

    let status: GpuBackendHealthStatus = "not_tested";
    let requiresPreflight = true;
    let lastFailureReason: string | null = null;
    if (saved?.status === "healthy") {
      status = "healthy";
      requiresPreflight = false;
    } else if (saved?.status === "interrupted" || saved?.status === "initialization_failed") {
      status = saved.status;
      requiresPreflight = true;
      lastFailureReason = saved.lastFailureReason;
    }

    return {
      backend,
      label,
      manufacturer,
      status,
      available: true,
      devices: mappedDevices,
      driverVersion: manufacturer === "NVIDIA" ? params.telemetry.nvidiaDriverVersion : null,
      blenderCompatible: true,
      requiresPreflight,
      lastCheckedAt: saved?.lastCheckedAt ?? now,
      lastFailureReason,
      guidance: null
    };
  };

  const optixReport = buildReport("OPTIX", "NVIDIA OptiX", "NVIDIA");
  const cudaReport = buildReport("CUDA", "NVIDIA CUDA", "NVIDIA");
  const hipReport = buildReport("HIP", "AMD HIP", "AMD");
  const cpuReport: GpuBackendReport = {
    backend: "CPU",
    label: "CPU",
    manufacturer: "CPU",
    status: "available",
    available: true,
    devices: [
      {
        id: "CPU",
        name: "CPU",
        type: "CPU",
        backend: "CPU",
        manufacturer: "CPU",
        vramMb: null,
        driverVersion: null,
        use: true,
        compatible: true
      }
    ],
    driverVersion: null,
    blenderCompatible: true,
    requiresPreflight: false,
    lastCheckedAt: now,
    lastFailureReason: null,
    guidance: null
  };

  // NVIDIA preferred backend rule: RTX OptiX > CUDA > null
  let preferredNvidiaBackend: "OPTIX" | "CUDA" | null = null;
  if (optixReport.available && optixReport.status !== "initialization_failed") {
    preferredNvidiaBackend = "OPTIX";
  } else if (cudaReport.available && cudaReport.status !== "initialization_failed") {
    preferredNvidiaBackend = "CUDA";
  }

  // Primary active summary backend (for legacy consumers): prefer NVIDIA OptiX -> CUDA -> AMD HIP -> CPU
  const activeGpuReport =
    (preferredNvidiaBackend === "OPTIX" && optixReport.available ? optixReport : null) ??
    (preferredNvidiaBackend === "CUDA" && cudaReport.available ? cudaReport : null) ??
    (hipReport.available ? hipReport : null);

  return {
    backend: activeGpuReport ? activeGpuReport.backend : "CPU",
    deviceName: activeGpuReport
      ? activeGpuReport.devices.map((d) => d.name).join(" + ")
      : params.disableGpuHip
        ? "CPU (HIP disabled globally)"
        : "CPU",
    gpuAvailable: Boolean(activeGpuReport),
    devices: activeGpuReport
      ? activeGpuReport.devices.map((d) => ({
          id: d.id,
          name: d.name,
          type: d.type,
          use: d.use,
          vramMb: d.vramMb
        }))
      : [],
    isolatedRocrVisibleDevices: params.isolatedRocrVisibleDevices ?? null,
    hipRtEnabled: Boolean(params.hipRtEnabled),
    gpuHealth: params.legacyGpuHealth,
    backends: {
      CPU: cpuReport,
      OPTIX: optixReport,
      CUDA: cudaReport,
      HIP: hipReport
    },
    preferredNvidiaBackend,
    driverInfo: {
      nvidiaDriverVersion: params.telemetry.nvidiaDriverVersion,
      amdRocmPresent: params.telemetry.amdRocmPresent
    },
    checkedAt: now
  };
}

/**
 * Validates requested backend & device IDs:
 * - Never selects an unsupported or unavailable backend.
 * - Strictly prevents mixing AMD HIP and NVIDIA CUDA/OptiX devices in the same configuration.
 * - Supports selecting multiple NVIDIA GPUs within the same backend (OPTIX or CUDA).
 */
export function resolveSafeBackendAndDevices(params: {
  requested: BlenderComputeDevicePref;
  selectedDeviceIds?: string[];
  computeInfo: BlenderComputeInfo;
  allowCpuFallback: boolean;
}): {
  backend: GpuBackendId;
  deviceIds: string[];
  fallbackReason: string | null;
} {
  const { requested, selectedDeviceIds, computeInfo, allowCpuFallback } = params;
  if (requested === "CPU") {
    return { backend: "CPU", deviceIds: [], fallbackReason: null };
  }

  const backends = computeInfo.backends;
  if (!backends) {
    if (allowCpuFallback) {
      return {
        backend: "CPU",
        deviceIds: [],
        fallbackReason: "No multi-GPU backend table available; falling back to CPU."
      };
    }
    throw new Error("Compute devices have not been probed yet.");
  }

  let targetBackend: GpuBackendId = "CPU";
  if (requested === "OPTIX" || requested === "CUDA" || requested === "HIP") {
    targetBackend = requested;
  } else {
    // AUTO or generic GPU -> prefer NVIDIA OptiX -> NVIDIA CUDA -> AMD HIP -> CPU
    if (computeInfo.preferredNvidiaBackend) {
      targetBackend = computeInfo.preferredNvidiaBackend;
    } else if (backends.HIP.available && backends.HIP.status === "healthy") {
      targetBackend = "HIP";
    } else if (backends.HIP.available && requested === "GPU") {
      targetBackend = "HIP";
    } else {
      return {
        backend: "CPU",
        deviceIds: [],
        fallbackReason: "No supported GPU backend detected; using CPU rendering."
      };
    }
  }

  const report = backends[targetBackend];
  if (!report || !report.available || report.devices.length === 0) {
    // If OptiX is unavailable/failed and user requested AUTO/GPU, allow graceful CUDA fallback
    if (targetBackend === "OPTIX" && (requested === "AUTO" || requested === "GPU") && backends.CUDA.available) {
      return resolveSafeBackendAndDevices({
        requested: "CUDA",
        selectedDeviceIds,
        computeInfo,
        allowCpuFallback
      });
    }
    if (allowCpuFallback) {
      return {
        backend: "CPU",
        deviceIds: [],
        fallbackReason: `${report?.label ?? targetBackend} is ${report?.status ?? "unavailable"}; falling back to CPU.`
      };
    }
    throw new Error(
      `${report?.label ?? targetBackend} is not available (status: ${report?.status ?? "not_detected"}). ${report?.guidance ?? "Select CPU or another supported backend."}`
    );
  }

  // Prevent mixing AMD HIP and NVIDIA CUDA/OptiX devices in the same configuration
  if (selectedDeviceIds && selectedDeviceIds.length > 0) {
    const validIds = new Set(report.devices.map((d) => d.id));
    const foreignIds = selectedDeviceIds.filter((id) => !validIds.has(id));
    if (foreignIds.length > 0) {
      throw new Error(
        `Cannot mix GPU backends or select invalid devices (${foreignIds.join(", ")}) with ${report.label}. Keep AMD HIP and NVIDIA CUDA/OptiX configurations separate.`
      );
    }
    return {
      backend: targetBackend,
      deviceIds: selectedDeviceIds,
      fallbackReason: null
    };
  }

  return {
    backend: targetBackend,
    deviceIds: report.devices.filter((d) => d.compatible).map((d) => d.id),
    fallbackReason: null
  };
}

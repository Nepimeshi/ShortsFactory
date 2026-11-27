import { execFile, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  BlenderComputeDevicePref,
  BlenderComputeInfo,
  BlenderGpuHealthState,
  BlenderJobState,
  BlenderPreviewItem,
  BlenderProjectStatus,
  BlenderSceneReport,
  GpuBackendId,
  ProductionJobRecord
} from "../../shared/domainTypes.js";
import type { BlenderExecutionOptions } from "../../shared/ipcTypes.js";
import { validateAnimationBlueprint } from "../content/animationDirector.js";
import { validateProductionPackage } from "../content/validators.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import {
  buildMultiBackendComputeInfo,
  extractMultiGpuErrorFromText,
  probeSystemGpuTelemetry,
  type RawBlenderBackendProbeEntry,
  type StoredBackendHealth
} from "./gpuBackendManager.js";

const execFileAsync = promisify(execFile);

const GPU_HEALTH_KEY = "gpuRuntimeHealth";
const GPU_BACKEND_HEALTH_KEY = "gpuBackendHealthMap";
const GPU_ACTIVE_RUN_KEY = "gpuActiveRunMarker";

const GPU_ERROR_PATTERNS: RegExp[] = [
  /HSA_STATUS_ERROR\w*/i,
  /Memory access fault/i,
  /Queue preemption failed/i,
  /Failed to quiesce KFD/i,
  /Failed to evict process queues/i,
  /\[gfxhub\] page fault/i,
  /hipError\w*/i,
  /GPU hang/i,
  /SIGABRT|SIGSEGV|SIGBUS/i
];

interface ActiveGpuRunMarker {
  jobId: string;
  projectId: string | null;
  mode: string;
  device: string;
  startedAt: string;
}

const INITIAL_JOB_STATE: BlenderJobState = {
  jobId: null,
  projectId: null,
  mode: null,
  status: "idle",
  stage: "",
  message: "Idle",
  current: 0,
  total: 0,
  currentFrame: null,
  logTail: [],
  error: null,
  startedAt: null,
  finishedAt: null
};

export function resolveDiscreteKfdIsolation(): {
  rocrVisibleDevices: string | null;
  detectedApuSkipped: boolean;
} {
  const kfdNodesDir = "/sys/class/kfd/kfd/topology/nodes";
  if (process.platform !== "linux" || !fs.existsSync(kfdNodesDir)) {
    return { rocrVisibleDevices: null, detectedApuSkipped: false };
  }

  try {
    const entries = fs
      .readdirSync(kfdNodesDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^\d+$/.test(e.name))
      .sort((a, b) => Number(a.name) - Number(b.name));

    const gpuNodes: Array<{ gpuIndex: number; simdCount: number; gfxTarget: string }> = [];
    let gpuIdx = 0;

    for (const entry of entries) {
      const propsPath = path.join(kfdNodesDir, entry.name, "properties");
      if (!fs.existsSync(propsPath)) continue;
      const content = fs.readFileSync(propsPath, "utf8");
      const simdMatch = content.match(/^simd_count\s+(\d+)/m);
      const simdCount = simdMatch ? Number(simdMatch[1]) : 0;
      if (simdCount <= 0) continue;

      const gfxMatch = content.match(/^gfx_target_version\s+(\d+)/m);
      gpuNodes.push({
        gpuIndex: gpuIdx,
        simdCount,
        gfxTarget: gfxMatch ? gfxMatch[1]! : "0"
      });
      gpuIdx += 1;
    }

    if (gpuNodes.length <= 1) {
      return { rocrVisibleDevices: null, detectedApuSkipped: false };
    }

    const discrete = gpuNodes.filter((n) => n.simdCount >= 16);
    if (discrete.length > 0 && discrete.length < gpuNodes.length) {
      return {
        rocrVisibleDevices: discrete.map((n) => String(n.gpuIndex)).join(","),
        detectedApuSkipped: true
      };
    }
  } catch {
    // Sysfs inspection is best-effort
  }

  return { rocrVisibleDevices: null, detectedApuSkipped: false };
}

export function extractGpuErrorFromText(text: string): string | null {
  return extractMultiGpuErrorFromText(text);
}

export function isPngValid(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (stat.size <= 24) return false;
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(8);
      const bytesRead = fs.readSync(fd, buf, 0, 8, 0);
      if (bytesRead < 8) return false;
      const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      return sig.every((b, idx) => buf[idx] === b);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function buildMissingFrameRanges(
  existingValidFrames: Set<number>,
  startFrame: number,
  endFrame: number
): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  let rangeStart: number | null = null;

  for (let f = startFrame; f <= endFrame; f++) {
    if (!existingValidFrames.has(f)) {
      if (rangeStart === null) rangeStart = f;
    } else if (rangeStart !== null) {
      ranges.push({ start: rangeStart, end: f - 1 });
      rangeStart = null;
    }
  }
  if (rangeStart !== null) {
    ranges.push({ start: rangeStart, end: endFrame });
  }
  return ranges;
}

export class BlenderService {
  private activeChild: ChildProcess | null = null;
  private activeJobUsesGpu = false;
  private cancelRequested = false;
  private gpuLockBusy = false;
  private jobState: BlenderJobState = { ...INITIAL_JOB_STATE };

  constructor(
    private readonly db: ShortsDatabase,
    private readonly projectManager: ProjectManager,
    private readonly logger: AppLogger,
    private readonly workspaceRoot: string,
    private readonly getBlenderPath: () => string,
    private readonly emitProgress: (state: BlenderJobState) => void
  ) {}

  getJobState(): BlenderJobState {
    return { ...this.jobState, logTail: [...this.jobState.logTail] };
  }

  getGpuHealth(): BlenderGpuHealthState {
    const settings = this.db.getSettings();
    const isolation = resolveDiscreteKfdIsolation();
    const stored = this.db.getJsonSetting<Partial<BlenderGpuHealthState>>(GPU_HEALTH_KEY);
    const hipRtEnabled = Boolean(settings.enableHipRt);

    if (settings.disableGpuHip) {
      return {
        status: "disabled",
        deviceName: stored?.deviceName ?? null,
        backend: stored?.backend ?? null,
        isolatedRocrVisibleDevices: isolation.rocrVisibleDevices,
        hipRtEnabled: false,
        requiresPreflight: true,
        lastCheckedAt: stored?.lastCheckedAt ?? null,
        lastFailureAt: stored?.lastFailureAt ?? null,
        lastFailureReason: "GPU/HIP rendering is disabled globally in Settings."
      };
    }

    const rawStatus = stored?.status;
    const status: BlenderGpuHealthState["status"] =
      rawStatus === "healthy" ||
      rawStatus === "failed" ||
      rawStatus === "interrupted" ||
      rawStatus === "untested"
        ? rawStatus
        : "untested";

    return {
      status,
      deviceName: stored?.deviceName ?? null,
      backend: stored?.backend ?? null,
      isolatedRocrVisibleDevices:
        stored?.isolatedRocrVisibleDevices ?? isolation.rocrVisibleDevices,
      hipRtEnabled,
      requiresPreflight: status !== "healthy",
      lastCheckedAt: stored?.lastCheckedAt ?? null,
      lastFailureAt: stored?.lastFailureAt ?? null,
      lastFailureReason: stored?.lastFailureReason ?? null
    };
  }

  recoverInterruptedGpuStateOnStartup(): void {
    const marker = this.db.getJsonSetting<ActiveGpuRunMarker>(GPU_ACTIVE_RUN_KEY);
    const runningJobs = this.db
      .listJobs()
      .filter((j) => j.status === "running" && j.stage.startsWith("blender_"));

    for (const job of runningJobs) {
      const msg =
        marker && marker.jobId === job.id
          ? `Interrupted during GPU render (${marker.device}); application or system restarted before completion.`
          : "Interrupted Blender job recovered after unexpected shutdown.";
      this.db.updateJob(job.id, "failed", msg);
    }

    if (marker) {
      const now = new Date().toISOString();
      const current = this.db.getJsonSetting<Partial<BlenderGpuHealthState>>(GPU_HEALTH_KEY);
      this.db.setJsonSetting(GPU_HEALTH_KEY, {
        ...current,
        status: "interrupted",
        requiresPreflight: true,
        lastFailureAt: now,
        lastFailureReason:
          "Previous GPU job did not exit cleanly (possible GPU reset or PC restart). Reverted to CPU until a fresh preflight check passes."
      });
      // Also mark the specific backend as interrupted in per-backend health map
      const backendKey =
        marker.device === "OPTIX" || marker.device === "CUDA" || marker.device === "HIP"
          ? marker.device
          : current?.backend === "OPTIX" || current?.backend === "CUDA" || current?.backend === "HIP"
            ? current.backend
            : "HIP";
      this.saveBackendHealth(backendKey, {
        status: "interrupted",
        lastCheckedAt: now,
        lastFailureReason:
          "Interrupted during GPU render (possible OS or driver reset). Run a fresh preflight before reusing this backend."
      });
      this.db.setJsonSetting(GPU_ACTIVE_RUN_KEY, null);
      this.logger.warn(
        "blender:gpu",
        "Detected interrupted GPU render session on startup; resetting GPU health to require preflight",
        marker
      );
    }
  }

  private saveGpuHealth(patch: Partial<BlenderGpuHealthState>): BlenderGpuHealthState {
    const prev = this.db.getJsonSetting<Partial<BlenderGpuHealthState>>(GPU_HEALTH_KEY) ?? {};
    const isolation = resolveDiscreteKfdIsolation();
    const settings = this.db.getSettings();
    const next: BlenderGpuHealthState = {
      status: patch.status ?? prev.status ?? "untested",
      deviceName: patch.deviceName !== undefined ? patch.deviceName : prev.deviceName ?? null,
      backend: patch.backend !== undefined ? patch.backend : prev.backend ?? null,
      isolatedRocrVisibleDevices:
        patch.isolatedRocrVisibleDevices !== undefined
          ? patch.isolatedRocrVisibleDevices
          : prev.isolatedRocrVisibleDevices ?? isolation.rocrVisibleDevices,
      hipRtEnabled: Boolean(settings.enableHipRt),
      requiresPreflight:
        patch.requiresPreflight !== undefined
          ? patch.requiresPreflight
          : (patch.status ?? prev.status) !== "healthy",
      lastCheckedAt:
        patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : prev.lastCheckedAt ?? null,
      lastFailureAt:
        patch.lastFailureAt !== undefined ? patch.lastFailureAt : prev.lastFailureAt ?? null,
      lastFailureReason:
        patch.lastFailureReason !== undefined
          ? patch.lastFailureReason
          : prev.lastFailureReason ?? null
    };
    this.db.setJsonSetting(GPU_HEALTH_KEY, next);
    return this.getGpuHealth();
  }

  private getBackendHealthMap(): Partial<Record<GpuBackendId, StoredBackendHealth>> {
    return (
      this.db.getJsonSetting<Partial<Record<GpuBackendId, StoredBackendHealth>>>(
        GPU_BACKEND_HEALTH_KEY
      ) ?? {}
    );
  }

  private saveBackendHealth(backend: GpuBackendId, patch: Partial<StoredBackendHealth>): void {
    const map = this.getBackendHealthMap();
    const prev = map[backend] ?? {
      status: "not_tested",
      lastCheckedAt: null,
      lastFailureReason: null
    };
    map[backend] = {
      status: patch.status ?? prev.status,
      lastCheckedAt: patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : prev.lastCheckedAt,
      lastFailureReason:
        patch.lastFailureReason !== undefined ? patch.lastFailureReason : prev.lastFailureReason,
      deviceNames: patch.deviceNames ?? prev.deviceNames
    };
    this.db.setJsonSetting(GPU_BACKEND_HEALTH_KEY, map);
  }

  private buildBlenderSpawnEnv(
    useGpu: boolean,
    backendHint?: BlenderComputeDevicePref
  ): {
    env: NodeJS.ProcessEnv;
    isolatedRocr: string | null;
    hipRtEnabled: boolean;
  } {
    const settings = this.db.getSettings();
    const isNvidiaBackend = backendHint === "OPTIX" || backendHint === "CUDA";
    const hipRtEnabled =
      useGpu && !isNvidiaBackend && Boolean(settings.enableHipRt) && !settings.disableGpuHip;
    const isolation = isNvidiaBackend
      ? { rocrVisibleDevices: null, detectedApuSkipped: false }
      : resolveDiscreteKfdIsolation();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SF_ENABLE_HIPRT: hipRtEnabled ? "1" : "0"
    };

    // Never inject AMD ROCm/HIP environment variables when running NVIDIA OptiX/CUDA
    if (useGpu && !isNvidiaBackend && !settings.disableGpuHip && isolation.rocrVisibleDevices !== null) {
      if (!env.ROCR_VISIBLE_DEVICES) {
        env.ROCR_VISIBLE_DEVICES = isolation.rocrVisibleDevices;
      }
      if (!env.HIP_VISIBLE_DEVICES) {
        env.HIP_VISIBLE_DEVICES = isolation.rocrVisibleDevices;
      }
    }

    return {
      env,
      isolatedRocr: useGpu && !isNvidiaBackend ? isolation.rocrVisibleDevices : null,
      hipRtEnabled
    };
  }

  private async withGpuLock<T>(operationLabel: string, fn: () => Promise<T>): Promise<T> {
    if (this.gpuLockBusy) {
      throw new Error(
        `GPU lock active: cannot start "${operationLabel}" while another GPU Blender process is running.`
      );
    }
    this.gpuLockBusy = true;
    try {
      return await fn();
    } finally {
      this.gpuLockBusy = false;
    }
  }

  private markGpuRunStarted(jobId: string, projectId: string | null, mode: string, device: string): void {
    const marker: ActiveGpuRunMarker = {
      jobId,
      projectId,
      mode,
      device,
      startedAt: new Date().toISOString()
    };
    this.db.setJsonSetting(GPU_ACTIVE_RUN_KEY, marker);
  }

  private clearGpuRunMarker(): void {
    this.db.setJsonSetting(GPU_ACTIVE_RUN_KEY, null);
  }

  async runGpuPreflight(options?: {
    backend?: "OPTIX" | "CUDA" | "HIP";
    selectedDeviceIds?: string[];
  }): Promise<BlenderGpuHealthState> {
    const settings = this.db.getSettings();
    const requestedBackend = options?.backend;
    if ((requestedBackend === "HIP" || !requestedBackend) && settings.disableGpuHip) {
      return this.getGpuHealth();
    }

    const cliDeviceArg = requestedBackend ?? "GPU";

    return this.withGpuLock(`GPU Preflight Check (${cliDeviceArg})`, async () => {
      const blenderPath = this.getBlenderPath();
      const sceneBuilderPath = path.join(this.workspaceRoot, "blender_engine", "scene_builder.py");
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-gpu-preflight-"));
      const now = new Date().toISOString();
      const { env, isolatedRocr, hipRtEnabled } = this.buildBlenderSpawnEnv(true, cliDeviceArg);
      const markerId = `preflight-${crypto.randomUUID()}`;
      this.markGpuRunStarted(markerId, null, "preflight", cliDeviceArg);

      try {
        const args = [
          "--background",
          "--factory-startup",
          "--python-exit-code",
          "1",
          "--python",
          sceneBuilderPath,
          "--",
          "--mode",
          "preflight",
          "--output-dir",
          tmpDir,
          "--device",
          cliDeviceArg
        ];
        if (options?.selectedDeviceIds && options.selectedDeviceIds.length > 0) {
          args.push("--device-ids", options.selectedDeviceIds.join(","));
        }
        if (hipRtEnabled && cliDeviceArg !== "OPTIX" && cliDeviceArg !== "CUDA") {
          args.push("--hip-rt");
        }

        const { stdout, stderr } = await execFileAsync(blenderPath, args, {
          cwd: this.workspaceRoot,
          timeout: 30000,
          env
        });

        const gpuErr = extractGpuErrorFromText(`${stderr ?? ""}\n${stdout ?? ""}`);
        if (gpuErr) {
          throw new Error(`GPU error detected during preflight: ${gpuErr}`);
        }

        const pngs = fs.readdirSync(tmpDir).filter((f) => f.toLowerCase().endsWith(".png"));
        const hasValidPng = pngs.some((f) => isPngValid(path.join(tmpDir, f)));
        if (!hasValidPng) {
          throw new Error("GPU preflight completed without producing a valid PNG image.");
        }

        let backend: GpuBackendId = requestedBackend ?? "HIP";
        let deviceName = "Verified GPU";
        const preflightLine = (stdout ?? "")
          .split(/\r?\n/)
          .find((l) => l.startsWith("SF_PREFLIGHT:"));
        if (preflightLine) {
          try {
            const parsed = JSON.parse(preflightLine.slice("SF_PREFLIGHT:".length)) as {
              backend?: string;
              deviceName?: string;
            };
            if (
              parsed.backend === "OPTIX" ||
              parsed.backend === "CUDA" ||
              parsed.backend === "HIP"
            ) {
              backend = parsed.backend;
            }
            deviceName = parsed.deviceName ?? deviceName;
          } catch {
            // Keep defaults
          }
        }

        this.saveBackendHealth(backend, {
          status: "healthy",
          lastCheckedAt: now,
          lastFailureReason: null,
          deviceNames: [deviceName]
        });

        const updated = this.saveGpuHealth({
          status: "healthy",
          backend,
          deviceName,
          isolatedRocrVisibleDevices: isolatedRocr,
          requiresPreflight: false,
          lastCheckedAt: now,
          lastFailureReason: null
        });
        this.logger.info("blender:gpu", "GPU preflight check passed", {
          backend,
          deviceName,
          isolatedRocr,
          hipRtEnabled
        });
        return updated;
      } catch (err) {
        const errObj = err as Error & { stderr?: string; stdout?: string };
        const detail = [errObj.stderr, errObj.message].filter(Boolean).join(" ").trim();
        const reason = extractGpuErrorFromText(detail) ?? detail.slice(0, 500);
        if (requestedBackend) {
          this.saveBackendHealth(requestedBackend, {
            status: "initialization_failed",
            lastCheckedAt: now,
            lastFailureReason: reason
          });
        }
        this.saveGpuHealth({
          status: "failed",
          backend: requestedBackend ?? undefined,
          isolatedRocrVisibleDevices: isolatedRocr,
          requiresPreflight: true,
          lastCheckedAt: now,
          lastFailureAt: now,
          lastFailureReason: reason
        });
        this.logger.error("blender:gpu", "GPU preflight check failed", reason);
        throw new Error(`GPU preflight failed (${cliDeviceArg}): ${reason}`);
      } finally {
        this.clearGpuRunMarker();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  }

  private async resolveExecutionDevice(requested: BlenderComputeDevicePref): Promise<BlenderComputeDevicePref> {
    if (requested === "CPU") {
      return "CPU";
    }

    const settings = this.db.getSettings();
    const backendMap = this.getBackendHealthMap();

    // NVIDIA OptiX / CUDA operate independently of AMD HIP settings
    if (requested === "OPTIX" || requested === "CUDA") {
      const bHealth = backendMap[requested];
      if (bHealth?.status === "interrupted" || bHealth?.status === "initialization_failed") {
        throw new Error(
          `NVIDIA ${requested} status is "${bHealth.status}" (${bHealth.lastFailureReason ?? "preflight required"}). Run ${requested} Preflight Check or switch to ${requested === "OPTIX" ? "CUDA / CPU" : "CPU"}.`
        );
      }
      if (!bHealth || bHealth.status !== "healthy") {
        await this.runGpuPreflight({ backend: requested });
      }
      return requested;
    }

    if (requested === "HIP") {
      if (settings.disableGpuHip) {
        throw new Error(
          "AMD HIP rendering is globally disabled in Settings. Enable HIP in Settings or select CPU / NVIDIA."
        );
      }
      const hipHealth = backendMap.HIP;
      if (hipHealth?.status === "interrupted" || hipHealth?.status === "initialization_failed") {
        throw new Error(
          `AMD HIP status is "${hipHealth.status}" (${hipHealth.lastFailureReason ?? "preflight required"}). Run HIP Preflight Check before forcing HIP rendering.`
        );
      }
      if (!hipHealth || hipHealth.status !== "healthy") {
        await this.runGpuPreflight({ backend: "HIP" });
      }
      return "HIP";
    }

    if (backendMap.OPTIX?.status === "healthy") {
      return "OPTIX";
    }
    if (backendMap.CUDA?.status === "healthy") {
      return "CUDA";
    }

    if (settings.disableGpuHip) {
      if (requested === "GPU") {
        throw new Error(
          "GPU (HIP) rendering is globally disabled in Settings and no verified NVIDIA GPU is active. Select CPU or run NVIDIA preflight."
        );
      }
      this.logger.info("blender:gpu", "HIP disabled globally; routing AUTO device request to CPU");
      return "CPU";
    }

    const health = this.getGpuHealth();
    if (health.status === "interrupted" || health.status === "failed") {
      if (requested === "GPU") {
        throw new Error(
          `GPU health status is "${health.status}" (${health.lastFailureReason ?? "preflight required"}). Run GPU Preflight Check before forcing GPU rendering.`
        );
      }
      this.logger.warn(
        "blender:gpu",
        `GPU health is "${health.status}"; routing AUTO render safely to CPU until preflight passes`
      );
      return "CPU";
    }

    if (health.status === "untested" || health.requiresPreflight) {
      try {
        await this.runGpuPreflight();
        return requested;
      } catch (err) {
        if (requested === "AUTO") {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            "blender:gpu",
            "Automatic GPU preflight failed; falling back to CPU for AUTO request",
            msg
          );
          return "CPU";
        }
        throw err;
      }
    }

    return requested;
  }

  async probeComputeDevices(): Promise<BlenderComputeInfo> {
    const settings = this.db.getSettings();
    const health = this.getGpuHealth();
    const storedMap = this.getBackendHealthMap();
    const telemetry = probeSystemGpuTelemetry();

    const blenderPath = this.getBlenderPath();
    const hipRtFlag = settings.enableHipRt ? "True" : "False";
    const skipHipFlag = settings.disableGpuHip ? "True" : "False";

    const expr = [
      "import bpy, json",
      "out = []",
      "prefs = bpy.context.preferences.addons.get('cycles')",
      "if prefs:",
      "    cp = prefs.preferences",
      "    for b in ['OPTIX', 'CUDA', 'HIP']:",
      `        if b == 'HIP' and ${skipHipFlag}: continue`,
      "        entry = {'backend': b, 'initOk': False, 'error': None, 'devices': []}",
      "        try:",
      "            cp.compute_device_type = b",
      `            if b == 'HIP' and hasattr(cp, 'use_hiprt'): cp.use_hiprt = ${hipRtFlag}`,
      "            cp.refresh_devices()",
      "            entry['initOk'] = True",
      "            entry['devices'] = [{'id': str(d.id), 'name': str(d.name), 'type': str(d.type), 'use': bool(d.use)} for d in cp.devices]",
      "        except Exception as exc:",
      "            entry['error'] = str(exc)",
      "        out.append(entry)",
      "print('SF_MULTI_COMPUTE:' + json.dumps(out))"
    ].join("\n");

    const { env, isolatedRocr, hipRtEnabled } = this.buildBlenderSpawnEnv(!settings.disableGpuHip);
    try {
      const { stdout } = await this.withGpuLock("Compute Device Probe", () =>
        execFileAsync(
          blenderPath,
          ["--background", "--factory-startup", "--python-expr", expr],
          { timeout: 12000, env }
        )
      );
      const line = stdout
        .split(/\r?\n/)
        .find((l) => l.startsWith("SF_MULTI_COMPUTE:"));
      if (line) {
        const probes = JSON.parse(
          line.slice("SF_MULTI_COMPUTE:".length)
        ) as RawBlenderBackendProbeEntry[];

        const computed = buildMultiBackendComputeInfo({
          blenderProbes: probes,
          telemetry,
          storedHealthByBackend: storedMap,
          disableGpuHip: Boolean(settings.disableGpuHip),
          hipRtEnabled,
          isolatedRocrVisibleDevices: isolatedRocr,
          legacyGpuHealth: health
        });

        if (computed.gpuAvailable) {
          this.saveGpuHealth({
            backend: computed.backend,
            deviceName: computed.deviceName,
            isolatedRocrVisibleDevices: isolatedRocr
          });
        }
        return {
          ...computed,
          gpuHealth: this.getGpuHealth()
        };
      }
    } catch (err) {
      this.logger.warn("blender:probe", "Multi-GPU compute probe failed; reporting CPU fallback", err);
    }

    return buildMultiBackendComputeInfo({
      blenderProbes: [],
      telemetry,
      storedHealthByBackend: storedMap,
      disableGpuHip: Boolean(settings.disableGpuHip),
      hipRtEnabled: false,
      isolatedRocrVisibleDevices: isolatedRocr,
      legacyGpuHealth: health
    });
  }

  getProjectStatus(projectId: string): BlenderProjectStatus {
    const project = this.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }

    const prodPath = path.join(project.workspacePath, "production.json");
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    const scriptPath = path.join(project.workspacePath, "07_blender", "generate_scene.py");
    const reportPath = path.join(project.workspacePath, "07_blender", "scene_report.json");
    const previewsDir = path.join(project.workspacePath, "10_renders", "previews");
    const previewsManifest = path.join(previewsDir, "previews.json");
    const framesDir = path.join(project.workspacePath, "10_renders", "frames");

    let report: BlenderSceneReport | null = null;
    if (fs.existsSync(reportPath)) {
      try {
        report = JSON.parse(fs.readFileSync(reportPath, "utf8")) as BlenderSceneReport;
      } catch {
        report = null;
      }
    }

    let previews: BlenderPreviewItem[] = [];
    if (fs.existsSync(previewsManifest)) {
      try {
        const rawPreviews = JSON.parse(
          fs.readFileSync(previewsManifest, "utf8")
        ) as Array<Omit<BlenderPreviewItem, "dataUrl">>;
        previews = rawPreviews.map((p) => {
          const resolved = path.resolve(p.path);
          const safeInside = resolved.startsWith(path.resolve(project.workspacePath));
          let dataUrl: string | null = null;
          if (safeInside && fs.existsSync(resolved)) {
            const b64 = fs.readFileSync(resolved).toString("base64");
            dataUrl = `data:image/png;base64,${b64}`;
          }
          return {
            ...p,
            dataUrl
          };
        });
      } catch {
        previews = [];
      }
    }

    let renderedFramesCount = 0;
    if (fs.existsSync(framesDir)) {
      renderedFramesCount = fs
        .readdirSync(framesDir)
        .filter((f) => f.toLowerCase().endsWith(".png")).length;
    }

    return {
      hasProductionJson: fs.existsSync(prodPath),
      hasBlendFile: fs.existsSync(blendPath) && fs.statSync(blendPath).size > 0,
      blendPath: fs.existsSync(blendPath) ? blendPath : null,
      scriptPath: fs.existsSync(scriptPath) ? scriptPath : null,
      report,
      previews,
      renderedFramesCount,
      framesDir
    };
  }

  async generateScenes(options: BlenderExecutionOptions): Promise<BlenderProjectStatus> {
    this.ensureNoActiveJob();
    const project = this.requireProject(options.projectId);
    const prodPath = path.join(project.workspacePath, "production.json");
    if (!fs.existsSync(prodPath)) {
      throw new Error("production.json not found in project. Complete Phase 2 Storyboard first.");
    }
    const pkg = JSON.parse(fs.readFileSync(prodPath, "utf8"));
    validateProductionPackage(pkg);
    if (pkg.animationBlueprint) {
      const bpReport = validateAnimationBlueprint({
        blueprint: pkg.animationBlueprint,
        assetRegistry: pkg.assetRegistry ?? null,
        styleBible: pkg.visualStyleBible ?? null
      });
      if (!bpReport.valid) {
        throw new Error(
          `Animation Blueprint validation failed before Blender scene generation:\n${bpReport.errors
            .map((e) => `- [${e.code}] ${e.message}`)
            .join("\n")}`
        );
      }
    }

    const blenderDir = path.join(project.workspacePath, "07_blender");
    fs.mkdirSync(blenderDir, { recursive: true });
    const blendPath = path.join(blenderDir, "scene.blend");
    const reportPath = path.join(blenderDir, "scene_report.json");
    const entryScriptPath = this.writeProjectEntryScript(blenderDir);

    const requested = options.device ?? "CPU";
    const effectiveDevice =
      requested === "CPU" ? "CPU" : await this.resolveExecutionDevice(requested);
    const useGpu = effectiveDevice !== "CPU";
    const { env, hipRtEnabled } = this.buildBlenderSpawnEnv(useGpu);

    const args = [
      "--background",
      "--factory-startup",
      "--python-exit-code",
      "1",
      "--python",
      entryScriptPath,
      "--",
      "--mode",
      "generate",
      "--production",
      prodPath,
      "--output-blend",
      blendPath,
      "--report",
      reportPath,
      "--device",
      effectiveDevice
    ];
    if (hipRtEnabled) {
      args.push("--hip-rt");
    }

    if (useGpu) {
      await this.withGpuLock("Blender Scene Generation", () =>
        this.runBlenderJob(project.id, "generate", "blender_generate", args, 6, true, env)
      );
    } else {
      await this.runBlenderJob(project.id, "generate", "blender_generate", args, 6, false, env);
    }

    if (!fs.existsSync(blendPath) || fs.statSync(blendPath).size === 0) {
      throw new Error("Blender completed without producing a valid scene.blend file.");
    }
    if (!fs.existsSync(reportPath)) {
      throw new Error("Blender completed without producing scene_report.json.");
    }

    return this.getProjectStatus(project.id);
  }

  async renderPreviews(options: BlenderExecutionOptions): Promise<BlenderProjectStatus> {
    this.ensureNoActiveJob();
    const project = this.requireProject(options.projectId);
    const prodPath = path.join(project.workspacePath, "production.json");
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    const entryScriptPath = path.join(project.workspacePath, "07_blender", "generate_scene.py");

    if (!fs.existsSync(prodPath) || !fs.existsSync(blendPath)) {
      throw new Error("Generate 3D scenes (scene.blend) before rendering previews.");
    }

    const scriptToRun = fs.existsSync(entryScriptPath)
      ? entryScriptPath
      : this.writeProjectEntryScript(path.join(project.workspacePath, "07_blender"));

    const previewsDir = path.join(project.workspacePath, "10_renders", "previews");
    fs.mkdirSync(previewsDir, { recursive: true });
    const manifestPath = path.join(previewsDir, "previews.json");

    const pkg = JSON.parse(fs.readFileSync(prodPath, "utf8")) as {
      animationTimings?: Array<{ sceneNumber: number; startFrame: number; endFrame: number }>;
      sceneDescriptions?: Array<{ sceneNumber: number }>;
    };
    const sceneNumbers = (
      pkg.animationTimings?.map((t) => t.sceneNumber) ??
      pkg.sceneDescriptions?.map((s) => s.sceneNumber) ?? [1]
    ).sort((a, b) => a - b);

    const existingManifestMap = new Map<number, Omit<BlenderPreviewItem, "dataUrl">>();
    if (fs.existsSync(manifestPath)) {
      try {
        const oldItems = JSON.parse(
          fs.readFileSync(manifestPath, "utf8")
        ) as Array<Omit<BlenderPreviewItem, "dataUrl">>;
        for (const item of oldItems) {
          if (item.path && isPngValid(item.path)) {
            existingManifestMap.set(item.sceneNumber, item);
          }
        }
      } catch {
        // ignore corrupt manifest
      }
    }

    const preferredDevice = await this.resolveExecutionDevice(options.device ?? "CPU");
    const usesGpuAtAll = preferredDevice !== "CPU";

    const jobId = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    this.db.createJob({
      id: jobId,
      projectId: project.id,
      stage: "blender_preview",
      status: "running",
      errorMessage: null,
      createdAt: startedAt,
      updatedAt: startedAt
    });

    this.cancelRequested = false;
    this.updateJobState({
      jobId,
      projectId: project.id,
      mode: "preview",
      status: "running",
      stage: "preview",
      message: `Starting isolated per-scene previews (${sceneNumbers.length} scenes, preferred: ${preferredDevice})...`,
      current: 0,
      total: sceneNumbers.length,
      currentFrame: null,
      logTail: [],
      error: null,
      startedAt,
      finishedAt: null
    });

    const executePreviews = async (): Promise<BlenderProjectStatus> => {
      const resultsMap = new Map<number, Omit<BlenderPreviewItem, "dataUrl">>(existingManifestMap);
      const failedScenes: string[] = [];

      for (let i = 0; i < sceneNumbers.length; i++) {
        if (this.cancelRequested) {
          throw new Error("Blender job was cancelled.");
        }
        const snum = sceneNumbers[i]!;
        const resultJsonPath = path.join(
          previewsDir,
          `scene_${String(snum).padStart(2, "0")}_result.json`
        );

        let succeeded = false;
        let attempts = 0;
        let lastGpuError: string | null = null;

        const devicePlan: Array<BlenderComputeDevicePref> =
          preferredDevice === "CPU" ? ["CPU"] : [preferredDevice, preferredDevice, "CPU"];

        for (let stepIdx = 0; stepIdx < devicePlan.length; stepIdx++) {
          if (this.cancelRequested) {
            throw new Error("Blender job was cancelled.");
          }
          const dev = devicePlan[stepIdx]!;
          const isFallback = preferredDevice !== "CPU" && dev === "CPU";
          attempts++;

          this.updateJobState({
            current: i,
            total: sceneNumbers.length,
            message: isFallback
              ? `Scene ${snum}: GPU failed (${lastGpuError?.slice(0, 80) ?? "error"}), falling back to CPU...`
              : `Rendering Scene ${snum} preview (${i + 1}/${sceneNumbers.length}) via ${dev} (attempt ${attempts})...`
          });

          const useGpuSubprocess = dev !== "CPU";
          const { env, hipRtEnabled } = this.buildBlenderSpawnEnv(useGpuSubprocess);
          const args = [
            "--background",
            "--factory-startup",
            "--python-exit-code",
            "1",
            "--python",
            scriptToRun,
            "--",
            "--mode",
            "preview",
            "--production",
            prodPath,
            "--blend",
            blendPath,
            "--output-dir",
            previewsDir,
            "--scene-number",
            String(snum),
            "--device",
            dev,
            "--samples",
            String(options.samples ?? 12),
            "--res-scale",
            String(options.resScale ?? 0.5)
          ];
          if (options.engine) {
            args.push("--engine", options.engine);
          }
          if (hipRtEnabled) {
            args.push("--hip-rt");
          }

          try {
            if (useGpuSubprocess) {
              this.markGpuRunStarted(jobId, project.id, `preview_scene_${snum}`, dev);
            }
            await this.spawnBlenderSubprocess(args, useGpuSubprocess, env);
            if (!isFallback && preferredDevice !== "CPU") {
              await new Promise((r) => setTimeout(r, 150));
            }
            if (!fs.existsSync(resultJsonPath)) {
              throw new Error(`Scene ${snum} completed without writing ${path.basename(resultJsonPath)}.`);
            }
            const resObj = JSON.parse(fs.readFileSync(resultJsonPath, "utf8")) as {
              sceneNumber: number;
              frame: number;
              path: string;
              deviceUsed?: string;
              backend?: string;
              deviceName?: string;
              usedGpu?: boolean;
            };
            if (!resObj.path || !isPngValid(resObj.path)) {
              throw new Error(`Scene ${snum} preview image missing or invalid.`);
            }

            resultsMap.set(snum, {
              sceneNumber: resObj.sceneNumber,
              frame: resObj.frame,
              path: resObj.path,
              deviceUsed: isFallback ? "CPU (fallback)" : resObj.deviceUsed ?? dev,
              backend: resObj.backend,
              deviceName: resObj.deviceName,
              usedGpu: resObj.usedGpu,
              fallbackUsed: isFallback,
              attempts,
              failureReason: lastGpuError
            });

            const ordered = Array.from(resultsMap.values()).sort(
              (a, b) => a.sceneNumber - b.sceneNumber
            );
            fs.writeFileSync(manifestPath, JSON.stringify(ordered, null, 2), "utf8");
            succeeded = true;
            break;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (this.cancelRequested) {
              throw err;
            }
            if (!isFallback) {
              lastGpuError = msg;
              const now = new Date().toISOString();
              this.saveGpuHealth({
                status: "failed",
                requiresPreflight: true,
                lastFailureAt: now,
                lastFailureReason: (extractGpuErrorFromText(msg) ?? msg).slice(0, 500)
              });
              this.logger.warn(
                "blender:preview",
                `Scene ${snum} GPU attempt ${attempts} failed`,
                msg
              );
            } else {
              lastGpuError = `${lastGpuError ?? ""} | CPU fallback failed: ${msg}`;
            }
          } finally {
            if (useGpuSubprocess) {
              this.clearGpuRunMarker();
            }
          }
        }

        if (!succeeded) {
          failedScenes.push(`Scene ${snum}: ${lastGpuError ?? "Unknown error"}`);
        }

        this.updateJobState({
          current: i + 1,
          total: sceneNumbers.length
        });
      }

      if (failedScenes.length > 0) {
        throw new Error(`Failed to render scene preview(s):\n${failedScenes.join("\n")}`);
      }

      this.db.updateJob(jobId, "completed", null);
      this.updateJobState({
        status: "completed",
        current: sceneNumbers.length,
        total: sceneNumbers.length,
        message: `Rendered ${sceneNumbers.length} isolated scene previews.`,
        finishedAt: new Date().toISOString()
      });

      return this.getProjectStatus(project.id);
    };

    try {
      if (usesGpuAtAll) {
        return await this.withGpuLock("Blender Scene Previews", executePreviews);
      }
      return await executePreviews();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const finalStatus = this.cancelRequested ? "cancelled" : "failed";
      this.db.updateJob(jobId, finalStatus, msg.slice(0, 1000));
      this.updateJobState({
        status: finalStatus,
        error: finalStatus === "failed" ? msg : null,
        message:
          finalStatus === "cancelled" ? "Blender job cancelled." : "Blender preview failed.",
        finishedAt: new Date().toISOString()
      });
      throw error;
    }
  }

  async renderAnimation(options: BlenderExecutionOptions): Promise<BlenderProjectStatus> {
    this.ensureNoActiveJob();
    const project = this.requireProject(options.projectId);
    const prodPath = path.join(project.workspacePath, "production.json");
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    const entryScriptPath = path.join(project.workspacePath, "07_blender", "generate_scene.py");

    if (!fs.existsSync(prodPath) || !fs.existsSync(blendPath)) {
      throw new Error("Generate 3D scenes (scene.blend) before rendering animation.");
    }

    const scriptToRun = fs.existsSync(entryScriptPath)
      ? entryScriptPath
      : this.writeProjectEntryScript(path.join(project.workspacePath, "07_blender"));

    const framesDir = path.join(project.workspacePath, "10_renders", "frames");
    fs.mkdirSync(framesDir, { recursive: true });

    const reportPath = path.join(project.workspacePath, "07_blender", "scene_report.json");
    let totalFrames = 1200;
    if (fs.existsSync(reportPath)) {
      try {
        const rep = JSON.parse(fs.readFileSync(reportPath, "utf8")) as BlenderSceneReport;
        totalFrames = rep.frameRange.end - rep.frameRange.start + 1;
      } catch {
        // ignore
      }
    }

    const startF = options.startFrame ?? 1;
    const endF = options.endFrame ?? totalFrames;
    const expectedFrames = Math.max(1, endF - startF + 1);
    const effectiveDevice = await this.resolveExecutionDevice(options.device ?? "CPU");
    const useGpu = effectiveDevice !== "CPU";

    const buildRenderArgs = (deviceArg: BlenderComputeDevicePref, sF: number, eF: number, hipRt: boolean) => {
      const args = [
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        scriptToRun,
        "--",
        "--mode",
        "render",
        "--production",
        prodPath,
        "--blend",
        blendPath,
        "--output-dir",
        framesDir,
        "--device",
        deviceArg,
        "--res-scale",
        String(options.resScale ?? 1.0),
        "--start-frame",
        String(sF),
        "--end-frame",
        String(eF)
      ];
      if (options.engine) {
        args.push("--engine", options.engine);
      }
      if (options.samples) {
        args.push("--samples", String(options.samples));
      }
      if (hipRt) {
        args.push("--hip-rt");
      }
      return args;
    };

    const { env, hipRtEnabled } = this.buildBlenderSpawnEnv(useGpu);
    const primaryArgs = buildRenderArgs(effectiveDevice, startF, endF, hipRtEnabled);

    if (!useGpu) {
      await this.runBlenderJob(project.id, "render", "blender_render", primaryArgs, expectedFrames, false, env);
    } else {
      try {
        await this.withGpuLock("Blender Animation Render", () =>
          this.runBlenderJob(project.id, "render", "blender_render", primaryArgs, expectedFrames, true, env)
        );
      } catch (gpuError) {
        if (this.cancelRequested) {
          throw gpuError;
        }
        const gpuErrMsg = gpuError instanceof Error ? gpuError.message : String(gpuError);
        const now = new Date().toISOString();
        this.saveGpuHealth({
          status: "failed",
          requiresPreflight: true,
          lastFailureAt: now,
          lastFailureReason: (extractGpuErrorFromText(gpuErrMsg) ?? gpuErrMsg).slice(0, 500)
        });

        // Preserve valid rendered PNGs and clean only corrupt partial frames before CPU fallback
        const validSet = new Set<number>();
        const removedCorrupt: string[] = [];
        for (const fname of fs.readdirSync(framesDir)) {
          const match = fname.match(/frame_(\d+)\.png$/i);
          if (!match) continue;
          const fnum = Number(match[1]);
          if (fnum < startF || fnum > endF) continue;
          const full = path.join(framesDir, fname);
          if (isPngValid(full)) {
            validSet.add(fnum);
          } else {
            fs.rmSync(full, { force: true });
            removedCorrupt.push(fname);
          }
        }

        const missingRanges = buildMissingFrameRanges(validSet, startF, endF);
        this.logger.warn("blender:fallback", "GPU animation render failed; falling back to CPU for remaining frames", {
          preservedCount: validSet.size,
          removedCorrupt,
          missingRanges,
          gpuError: gpuErrMsg.slice(0, 300)
        });

        const { env: cpuEnv } = this.buildBlenderSpawnEnv(false);
        for (const range of missingRanges) {
          if (this.cancelRequested) {
            throw new Error("Blender job was cancelled.");
          }
          const rangeTotal = range.end - range.start + 1;
          this.updateJobState({
            message: `GPU failed (${gpuErrMsg.slice(0, 60)}); preserved ${validSet.size} frame(s), rendering ${range.start}..${range.end} on CPU...`
          });
          await this.runBlenderJob(
            project.id,
            "render",
            "blender_render_cpu_fallback",
            buildRenderArgs("CPU", range.start, range.end, false),
            rangeTotal,
            false,
            cpuEnv
          );
        }

        this.updateJobState({
          status: "completed",
          current: expectedFrames,
          total: expectedFrames,
          message: `Completed with automatic CPU fallback (preserved ${validSet.size} GPU frame(s); GPU marked failed until preflight).`
        });
      }
    }

    const pngs = fs
      .readdirSync(framesDir)
      .filter((f) => f.toLowerCase().endsWith(".png"));
    if (pngs.length === 0) {
      throw new Error("Blender animation render completed without writing any PNG frames.");
    }

    return this.getProjectStatus(project.id);
  }

  async cancelActiveJob(): Promise<void> {
    if (!this.activeChild) {
      return;
    }
    this.cancelRequested = true;
    const child = this.activeChild;
    const isGpuJob = this.activeJobUsesGpu;
    const graceMs = isGpuJob ? 8000 : 1500;
    if (isGpuJob) {
      const now = new Date().toISOString();
      this.saveGpuHealth({
        status: "interrupted",
        requiresPreflight: true,
        lastFailureAt: now,
        lastFailureReason:
          "Active GPU job was cancelled mid-execution; GPU preflight is required before reusing HIP."
      });
    }
    this.logger.info("blender", `Cancelling active Blender job (gpu=${isGpuJob}, graceMs=${graceMs})`);
    child.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          if (child.exitCode === null) {
            if (isGpuJob) {
              const now = new Date().toISOString();
              this.saveGpuHealth({
                status: "failed",
                requiresPreflight: true,
                lastFailureAt: now,
                lastFailureReason:
                  "Active GPU Blender job required SIGKILL cancellation; run GPU preflight before reusing HIP."
              });
              this.logger.warn(
                "blender:gpu",
                "GPU job did not exit within grace window; escalating to SIGKILL and locking GPU pending preflight"
              );
            }
            child.kill("SIGKILL");
          }
        } catch {
          // ignore
        }
        resolve();
      }, graceMs);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private writeProjectEntryScript(blenderDir: string): string {
    const entryPath = path.join(blenderDir, "generate_scene.py");
    const engineRoot = path.resolve(this.workspaceRoot).replace(/\\/g, "/");
    const content = `"""Project-local Blender entry script generated by Shorts Factory Phase 3."""
import sys
from pathlib import Path

ENGINE_ROOT = Path("${engineRoot}")
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from blender_engine.scene_builder import main

if __name__ == "__main__":
    main()
`;
    fs.writeFileSync(entryPath, content, "utf8");
    return entryPath;
  }

  private spawnBlenderSubprocess(
    args: string[],
    usesGpu = false,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<void> {
    const blenderPath = this.getBlenderPath();
    return new Promise<void>((resolve, reject) => {
      const child = spawn(blenderPath, args, {
        cwd: this.workspaceRoot,
        env,
        stdio: ["ignore", "pipe", "pipe"]
      });
      this.activeChild = child;
      this.activeJobUsesGpu = usesGpu;

      let lineBuf = "";
      let errBuf = "";
      let outMatchedErr = "";
      const savedPathsSeen = new Set<string>();

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;

        if (GPU_ERROR_PATTERNS.some((rx) => rx.test(trimmed))) {
          outMatchedErr = `${outMatchedErr}\n${trimmed}`.slice(-2000);
        }

        if (trimmed.startsWith("SF_PROGRESS:")) {
          return;
        }
        const fraMatch = trimmed.match(/Fra:(\d+)/);
        if (fraMatch && fraMatch[1]) {
          this.updateJobState({ currentFrame: Number(fraMatch[1]) });
        }
        const nextTail = [...this.jobState.logTail, trimmed].slice(-40);
        this.updateJobState({ logTail: nextTail });
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        lineBuf += chunk.toString("utf8");
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? "";
        for (const l of lines) handleLine(l);
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        errBuf = (errBuf + text).slice(-4000);
        for (const l of text.split(/\r?\n/)) {
          const t = l.trim();
          if (t) {
            this.updateJobState({ logTail: [...this.jobState.logTail, `[stderr] ${t}`].slice(-40) });
          }
        }
      });

      child.on("error", (err) => {
        this.activeChild = null;
        this.activeJobUsesGpu = false;
        reject(err);
      });

      child.on("exit", (code, signal) => {
        if (lineBuf.trim()) handleLine(lineBuf);
        this.activeChild = null;
        this.activeJobUsesGpu = false;
        if (this.cancelRequested) {
          reject(new Error("Blender job was cancelled."));
          return;
        }
        const detectedGpuErr = usesGpu
          ? extractGpuErrorFromText(`${errBuf}\n${outMatchedErr}`)
          : null;
        if (code !== 0 || detectedGpuErr) {
          const errMsg =
            detectedGpuErr ||
            errBuf.trim() ||
            `Blender exited with code ${code ?? "null"} (signal ${signal ?? "null"})`;
          reject(new Error(`${errMsg} [exit=${code ?? "null"}, signal=${signal ?? "null"}]`));
          return;
        }
        resolve();
      });
    });
  }

  private runBlenderJob(
    projectId: string,
    mode: "generate" | "preview" | "render",
    dbStage: string,
    args: string[],
    initialTotal: number,
    usesGpu = false,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<void> {
    const blenderPath = this.getBlenderPath();
    const jobId = crypto.randomUUID();
    const now = new Date().toISOString();

    const jobRow: ProductionJobRecord = {
      id: jobId,
      projectId,
      stage: dbStage,
      status: "running",
      errorMessage: null,
      createdAt: now,
      updatedAt: now
    };
    this.db.createJob(jobRow);

    if (usesGpu) {
      this.markGpuRunStarted(jobId, projectId, mode, "GPU");
    }

    this.cancelRequested = false;
    this.updateJobState({
      jobId,
      projectId,
      mode,
      status: "running",
      stage: mode,
      message: `Starting Blender (${mode})...`,
      current: 0,
      total: initialTotal,
      currentFrame: null,
      logTail: [],
      error: null,
      startedAt: now,
      finishedAt: null
    });

    this.logger.info("blender", `Launching Blender (${mode})`, { blenderPath, projectId, usesGpu });

    return new Promise<void>((resolve, reject) => {
      const child = spawn(blenderPath, args, {
        cwd: this.workspaceRoot,
        env,
        stdio: ["ignore", "pipe", "pipe"]
      });
      this.activeChild = child;
      this.activeJobUsesGpu = usesGpu;

      let lineBuf = "";
      let errBuf = "";
      let outMatchedErr = "";
      const savedPathsSeen = new Set<string>();

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;

        if (GPU_ERROR_PATTERNS.some((rx) => rx.test(trimmed))) {
          outMatchedErr = `${outMatchedErr}\n${trimmed}`.slice(-2000);
        }

        if (trimmed.startsWith("SF_PROGRESS:")) {
          try {
            const p = JSON.parse(trimmed.slice("SF_PROGRESS:".length)) as {
              stage: string;
              message: string;
              current: number;
              total: number;
            };
            this.updateJobState({
              stage: p.stage,
              message: p.message,
              current: p.current,
              total: p.total || initialTotal
            });
            return;
          } catch {
            // fall through to log
          }
        }

        const fraMatch = trimmed.match(/Fra:(\d+)/);
        if (fraMatch && fraMatch[1]) {
          const frameNum = Number(fraMatch[1]);
          this.updateJobState({
            currentFrame: frameNum,
            message: trimmed.slice(0, 120)
          });
        }

        const savedMatch = trimmed.match(/(?:^|\|\s*)Saved:\s*'?([^']+)'?/);
        if (savedMatch) {
          const savedPath = (savedMatch[1] ?? "").trim();
          if (savedPath) savedPathsSeen.add(savedPath);
          const frameFileMatch = savedPath.match(/frame_(\d+)\.png/i);
          const nextCurrent = Math.min(
            this.jobState.total || initialTotal,
            Math.max(this.jobState.current, savedPathsSeen.size)
          );
          this.updateJobState({
            current: nextCurrent,
            currentFrame: frameFileMatch ? Number(frameFileMatch[1]) : this.jobState.currentFrame,
            message: `Saved frame ${nextCurrent}/${this.jobState.total || initialTotal}: ${path.basename(savedPath)}`
          });
        }

        const nextTail = [...this.jobState.logTail, trimmed].slice(-40);
        this.updateJobState({ logTail: nextTail });
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        lineBuf += chunk.toString("utf8");
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? "";
        for (const l of lines) handleLine(l);
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        errBuf = (errBuf + text).slice(-4000);
        for (const l of text.split(/\r?\n/)) {
          const t = l.trim();
          if (t) {
            const nextTail = [...this.jobState.logTail, `[stderr] ${t}`].slice(-40);
            this.updateJobState({ logTail: nextTail });
          }
        }
      });

      child.on("error", (err) => {
        this.activeChild = null;
        this.activeJobUsesGpu = false;
        if (usesGpu) this.clearGpuRunMarker();
        this.db.updateJob(jobId, "failed", err.message);
        this.updateJobState({
          status: "failed",
          error: err.message,
          finishedAt: new Date().toISOString()
        });
        reject(err);
      });

      child.on("exit", (code, signal) => {
        if (lineBuf.trim()) handleLine(lineBuf);
        this.activeChild = null;
        this.activeJobUsesGpu = false;
        if (usesGpu) this.clearGpuRunMarker();
        const finishedAt = new Date().toISOString();

        if (this.cancelRequested) {
          this.db.updateJob(jobId, "cancelled", "Cancelled by user");
          this.updateJobState({
            status: "cancelled",
            message: "Blender job cancelled.",
            finishedAt
          });
          reject(new Error("Blender job was cancelled."));
          return;
        }

        const detectedGpuErr = usesGpu
          ? extractGpuErrorFromText(`${errBuf}\n${outMatchedErr}`)
          : null;
        if (code !== 0 || detectedGpuErr) {
          const rawErr =
            detectedGpuErr ||
            errBuf.trim() ||
            this.jobState.logTail.slice(-6).join("\n") ||
            `Blender exited cleanly flag mismatch`;
          const errMsg = `${rawErr} [exit=${code ?? "null"}, signal=${signal ?? "null"}]`;
          this.db.updateJob(jobId, "failed", errMsg.slice(0, 1000));
          this.logger.error("blender", `Blender (${mode}) failed`, errMsg);
          this.updateJobState({
            status: "failed",
            error: errMsg,
            message: "Blender execution failed.",
            finishedAt
          });
          reject(new Error(errMsg));
          return;
        }

        this.db.updateJob(jobId, "completed", null);
        this.logger.info("blender", `Blender (${mode}) completed successfully`, { projectId });
        this.updateJobState({
          status: "completed",
          current: this.jobState.total,
          message: `Blender ${mode} complete.`,
          finishedAt
        });
        resolve();
      });
    });
  }

  private ensureNoActiveJob(): void {
    if (this.activeChild) {
      throw new Error("A Blender job is already running. Wait for completion or cancel it first.");
    }
  }

  private requireProject(projectId: string) {
    const project = this.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    this.projectManager.ensureProjectDirectories(project);
    return project;
  }

  private updateJobState(patch: Partial<BlenderJobState>): void {
    this.jobState = { ...this.jobState, ...patch };
    this.emitProgress(this.getJobState());
  }
}

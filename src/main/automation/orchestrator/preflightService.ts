import fs from "node:fs";

export interface PreflightCheckItem {
  name: string;
  required: boolean;
  ok: boolean;
  detail: string;
}

export interface OrchestratorPreflightReport {
  ok: boolean;
  checkedAt: string;
  requiredChecks: PreflightCheckItem[];
  optionalChecks: PreflightCheckItem[];
  blockingErrors: string[];
  warnings: string[];
}

export interface PreflightCheckInputs {
  projectsRootDir: string;
  minFreeDiskGb?: number;
  blenderInstalled: boolean;
  blenderVersion?: string | null;
  ffmpegInstalled: boolean;
  acpConnected: boolean;
  ttsConfigured: boolean;
  freeAssetProvidersEnabled: boolean;
  gpuBackendSummary: string;
  youtubeConnected: boolean;
}

/**
 * Evaluates Stage 1 (Preparation) preflight checks.
 * Clearly separates REQUIRED dependencies (Blender, FFmpeg, writable output dir, disk space)
 * from OPTIONAL integrations (ACP, TTS, free 3D assets, GPU backends, YouTube) so an
 * unavailable optional service never fails an entire production run.
 */
export function runOrchestratorPreflight(
  inputs: PreflightCheckInputs
): OrchestratorPreflightReport {
  const requiredChecks: PreflightCheckItem[] = [];
  const optionalChecks: PreflightCheckItem[] = [];

  // Required: output directory writable
  let dirOk = false;
  let dirDetail = "";
  try {
    fs.mkdirSync(inputs.projectsRootDir, { recursive: true });
    fs.accessSync(inputs.projectsRootDir, fs.constants.W_OK);
    dirOk = true;
    dirDetail = `Writable: ${inputs.projectsRootDir}`;
  } catch (err) {
    dirDetail = `Output directory not writable: ${err instanceof Error ? err.message : String(err)}`;
  }
  requiredChecks.push({
    name: "Output Directory",
    required: true,
    ok: dirOk,
    detail: dirDetail
  });

  // Required: disk space
  const minGb = inputs.minFreeDiskGb ?? 1.0;
  let diskOk = true;
  let diskDetail = "Disk check passed";
  try {
    if (typeof fs.statfsSync === "function" && dirOk) {
      const stat = fs.statfsSync(inputs.projectsRootDir);
      const freeGb = (Number(stat.bavail) * Number(stat.bsize)) / (1024 * 1024 * 1024);
      diskOk = freeGb >= minGb;
      diskDetail = `${freeGb.toFixed(2)} GB free (min ${minGb.toFixed(1)} GB)`;
    }
  } catch {
    diskDetail = "Disk space probe unavailable on platform; continuing.";
  }
  requiredChecks.push({
    name: "Disk Space",
    required: true,
    ok: diskOk,
    detail: diskDetail
  });

  requiredChecks.push({
    name: "Blender",
    required: true,
    ok: inputs.blenderInstalled,
    detail: inputs.blenderInstalled
      ? inputs.blenderVersion || "Installed"
      : "Blender executable not found"
  });

  requiredChecks.push({
    name: "FFmpeg",
    required: true,
    ok: inputs.ffmpegInstalled,
    detail: inputs.ffmpegInstalled ? "Installed" : "FFmpeg executable not found"
  });

  // Optional integrations (never fail preflight by themselves)
  optionalChecks.push({
    name: "Antigravity ACP",
    required: false,
    ok: inputs.acpConnected,
    detail: inputs.acpConnected ? "Connected" : "Disconnected (deterministic/manual fallbacks available)"
  });
  optionalChecks.push({
    name: "TTS Narration Provider",
    required: false,
    ok: inputs.ttsConfigured,
    detail: inputs.ttsConfigured ? "Configured" : "Not configured (manual narration import available)"
  });
  optionalChecks.push({
    name: "Free 3D Asset Providers",
    required: false,
    ok: inputs.freeAssetProvidersEnabled,
    detail: inputs.freeAssetProvidersEnabled
      ? "Enabled (3D Asset Server, Poly Haven, Grab3D — procedural fallback)"
      : "Disabled (using procedural Blender engine)"
  });
  optionalChecks.push({
    name: "Rendering Backend",
    required: false,
    ok: true,
    detail: inputs.gpuBackendSummary || "CPU (safe default)"
  });
  optionalChecks.push({
    name: "YouTube Publishing",
    required: false,
    ok: inputs.youtubeConnected,
    detail: inputs.youtubeConnected
      ? "Connected (independent of local production)"
      : "Not connected (local video package will finish normally)"
  });

  const blockingErrors = requiredChecks
    .filter((c) => !c.ok)
    .map((c) => `${c.name}: ${c.detail}`);
  const warnings = optionalChecks
    .filter((c) => !c.ok)
    .map((c) => `${c.name}: ${c.detail}`);

  return {
    ok: blockingErrors.length === 0,
    checkedAt: new Date().toISOString(),
    requiredChecks,
    optionalChecks,
    blockingErrors,
    warnings
  };
}

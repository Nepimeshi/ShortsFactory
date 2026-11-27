import React, { useState } from "react";
import type {
  AppSettings,
  BlenderComputeDevicePref,
  BlenderComputeInfo,
  BlenderGpuHealthState,
  BlenderJobState,
  BlenderProjectStatus,
  EnvironmentStatus,
  ProjectContentBundle,
  ProjectRecord
} from "../../shared/domainTypes.js";
import type { BlenderExecutionOptions } from "../../shared/ipcTypes.js";

interface SceneBuilderViewProps {
  activeProject: ProjectRecord | null;
  projectBundle?: ProjectContentBundle | null;
  environment: EnvironmentStatus;
  settings: AppSettings;
  computeInfo: BlenderComputeInfo | null;
  gpuHealth: BlenderGpuHealthState | null;
  blenderStatus: BlenderProjectStatus | null;
  jobState: BlenderJobState;
  onProbeCompute: () => Promise<void>;
  onRunGpuPreflight: (options?: {
    backend?: "OPTIX" | "CUDA" | "HIP";
    selectedDeviceIds?: string[];
  }) => Promise<void>;
  onGenerateScenes: (options: BlenderExecutionOptions) => Promise<void>;
  onRenderPreviews: (options: BlenderExecutionOptions) => Promise<void>;
  onCancelJob: () => Promise<void>;
  onGoToStoryboard: () => void;
  onGoToBlueprint?: () => void;
  onGoToRenderQueue: () => void;
}

export const SceneBuilderView: React.FC<SceneBuilderViewProps> = ({
  activeProject,
  projectBundle,
  environment,
  settings,
  computeInfo,
  gpuHealth,
  blenderStatus,
  jobState,
  onProbeCompute,
  onRunGpuPreflight,
  onGenerateScenes,
  onRenderPreviews,
  onCancelJob,
  onGoToStoryboard,
  onGoToBlueprint,
  onGoToRenderQueue
}) => {
  const [device, setDevice] = useState<BlenderComputeDevicePref>("CPU");
  const [selectedDeviceIds, setSelectedDeviceIds] = useState<string[]>([]);
  const [previewEngine, setPreviewEngine] = useState<"CYCLES" | "BLENDER_EEVEE">("CYCLES");
  const [previewSamples, setPreviewSamples] = useState<number>(12);
  const [probingGpu, setProbingGpu] = useState(false);
  const [runningPreflight, setRunningPreflight] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!activeProject) {
    return (
      <div className="card">
        <h1 className="page-title" style={{ marginBottom: 8 }}>
          3D Scene Builder
        </h1>
        <p style={{ color: "var(--text-secondary)" }}>
          Select or create a project first to generate Blender 3D scenes from{" "}
          <code className="mono">production.json</code>.
        </p>
      </div>
    );
  }

  const isRunning = jobState.status === "running";
  const pct =
    jobState.total > 0 ? Math.min(100, Math.round((jobState.current / jobState.total) * 100)) : 0;

  const handleGenerate = async () => {
    setError(null);
    try {
      await onGenerateScenes({
        projectId: activeProject.id,
        device,
        selectedDeviceIds: selectedDeviceIds.length > 0 ? selectedDeviceIds : undefined
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePreviews = async () => {
    setError(null);
    try {
      await onRenderPreviews({
        projectId: activeProject.id,
        device,
        selectedDeviceIds: selectedDeviceIds.length > 0 ? selectedDeviceIds : undefined,
        engine: previewEngine,
        samples: previewSamples,
        resScale: 0.5
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleProbeGpu = async () => {
    setProbingGpu(true);
    try {
      await onProbeCompute();
    } finally {
      setProbingGpu(false);
    }
  };

  const handlePreflight = async (backend?: "OPTIX" | "CUDA" | "HIP") => {
    setError(null);
    setRunningPreflight(true);
    try {
      await onRunGpuPreflight(
        backend
          ? {
              backend,
              selectedDeviceIds: selectedDeviceIds.length > 0 ? selectedDeviceIds : undefined
            }
          : undefined
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningPreflight(false);
    }
  };

  const hipDisabled = Boolean(settings.disableGpuHip);

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
            <h1 className="page-title">3D Scene Builder</h1>
            <span className="badge badge-ok">Phase 3 Active</span>
            <span className="badge badge-accent">{activeProject.name}</span>
            {projectBundle?.animationBlueprint && (
              <span
                className={`badge ${
                  !projectBundle.animationBlueprint.validation.valid
                    ? "badge-err"
                    : projectBundle.animationBlueprint.approvalStatus === "approved"
                      ? "badge-ok"
                      : "badge-warn"
                }`}
              >
                Blueprint:{" "}
                {!projectBundle.animationBlueprint.validation.valid
                  ? `${projectBundle.animationBlueprint.validation.errors.length} Error(s)`
                  : projectBundle.animationBlueprint.approvalStatus.toUpperCase()}
              </span>
            )}
          </div>
          <p className="page-subtitle">
            Procedural Blender 5.3 geometry, Principled BSDF materials, 9:16 cameras, lighting, and
            timeline animation compiled from <code className="mono">production.json</code>.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {!blenderStatus?.hasProductionJson && (
            <button type="button" className="btn" onClick={onGoToStoryboard}>
              ← Build production.json First
            </button>
          )}
          {onGoToBlueprint && (
            <button type="button" className="btn" onClick={onGoToBlueprint}>
              Animation Blueprint
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!blenderStatus?.hasProductionJson || isRunning || !environment.blender.installed}
            onClick={() => void handleGenerate()}
          >
            {isRunning && jobState.mode === "generate"
              ? "Generating 3D Scenes..."
              : blenderStatus?.hasBlendFile
                ? "Regenerate 3D Scenes"
                : "Generate 3D Scenes"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!blenderStatus?.hasBlendFile || isRunning}
            onClick={() => void handlePreviews()}
          >
            {isRunning && jobState.mode === "preview"
              ? "Rendering Previews..."
              : "Render Scene Previews"}
          </button>
          {blenderStatus?.hasBlendFile && (
            <button type="button" className="btn" onClick={onGoToRenderQueue}>
              Render Queue →
            </button>
          )}
        </div>
      </div>

      <div className="grid-cards">
        <div className="card">
          <div className="card-label">Blender Engine</div>
          <div className="metric-value" style={{ fontSize: 15 }}>
            {environment.blender.version ?? "Unavailable"}
          </div>
          <div className="metric-sub mono">{environment.blender.path}</div>
        </div>

        <div className="card">
          <div className="card-label">Cycles Compute & GPU Health</div>
          <div className="metric-value" style={{ fontSize: 15 }}>
            {hipDisabled
              ? "CPU Only (HIP Disabled)"
              : computeInfo
                ? `${computeInfo.backend}: ${computeInfo.deviceName}`
                : "Not probed"}
          </div>
          <div className="metric-sub" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span
              className={`badge ${
                hipDisabled
                  ? "badge-warn"
                  : gpuHealth?.status === "healthy"
                    ? "badge-ok"
                    : gpuHealth?.status === "failed" || gpuHealth?.status === "interrupted"
                      ? "badge-err"
                      : "badge-warn"
              }`}
            >
              {hipDisabled
                ? "HIP Disabled"
                : `Health: ${gpuHealth?.status ?? (computeInfo?.gpuAvailable ? "untested" : "cpu")}`}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={probingGpu || runningPreflight || isRunning}
              onClick={() => void handleProbeGpu()}
            >
              {probingGpu ? "Probing..." : "Detect GPU"}
            </button>
            {!hipDisabled && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={probingGpu || runningPreflight || isRunning}
                onClick={() => void handlePreflight()}
              >
                {runningPreflight ? "Testing..." : "GPU Preflight (64×64)"}
              </button>
            )}
          </div>
          {!hipDisabled && gpuHealth?.isolatedRocrVisibleDevices !== null && gpuHealth?.isolatedRocrVisibleDevices !== undefined && (
            <div className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 4 }}>
              ROCR_VISIBLE_DEVICES={gpuHealth.isolatedRocrVisibleDevices} • HIP RT:{" "}
              {settings.enableHipRt ? "ON" : "OFF"}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-label">Project .blend Status</div>
          <div className="metric-value" style={{ fontSize: 15 }}>
            <span className={`badge ${blenderStatus?.hasBlendFile ? "badge-ok" : "badge-warn"}`}>
              {blenderStatus?.hasBlendFile ? "scene.blend Ready" : "Not Generated"}
            </span>
          </div>
          <div className="metric-sub mono">
            {blenderStatus?.blendPath ?? `${activeProject.workspacePath}/07_blender/scene.blend`}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <h2 className="card-title">Scene & Preview Settings</h2>
          {isRunning && (
            <button type="button" className="btn btn-danger btn-sm" onClick={() => void onCancelJob()}>
              Cancel Active Job
            </button>
          )}
        </div>

        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <div className="field-group" style={{ marginBottom: 0, width: 250 }}>
            <label className="field-label">Compute Device</label>
            <select
              className="select"
              value={device}
              disabled={isRunning}
              onChange={(e) => {
                setDevice(e.target.value as BlenderComputeDevicePref);
                setSelectedDeviceIds([]);
              }}
            >
              <option value="CPU">CPU (Recommended Safe Default)</option>
              {computeInfo?.backends?.OPTIX?.available && (
                <option value="OPTIX">
                  NVIDIA OptiX ({computeInfo.backends.OPTIX.devices.map((d) => d.name).join(" + ")})
                </option>
              )}
              {computeInfo?.backends?.CUDA?.available && (
                <option value="CUDA">
                  NVIDIA CUDA ({computeInfo.backends.CUDA.devices.map((d) => d.name).join(" + ")})
                </option>
              )}
              {!hipDisabled && computeInfo?.backends?.HIP?.available && (
                <option value="HIP">
                  AMD HIP ({computeInfo.backends.HIP.devices.map((d) => d.name).join(" + ")})
                </option>
              )}
              {!hipDisabled && <option value="AUTO">Auto (Verified GPU w/ CPU Fallback)</option>}
            </select>
          </div>

          {computeInfo?.backends && (
            <div style={{ width: "100%", marginTop: 8 }}>
              <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginBottom: 6 }}>
                Compute Backends Status (separate per manufacturer — never mixes AMD &amp; NVIDIA):
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {(["CPU", "OPTIX", "CUDA", "HIP"] as const).map((bKey) => {
                  const rep = computeInfo.backends?.[bKey];
                  if (!rep) return null;
                  const badgeCls =
                    rep.status === "healthy" || rep.status === "available"
                      ? "badge-ok"
                      : rep.status === "initialization_failed" ||
                          rep.status === "interrupted" ||
                          rep.status === "driver_unavailable"
                        ? "badge-err"
                        : "badge-warn";
                  return (
                    <div
                      key={bKey}
                      style={{
                        border: "1px solid var(--border-subtle)",
                        borderRadius: 6,
                        padding: "6px 10px",
                        fontSize: 11.5,
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap"
                      }}
                    >
                      <strong>{rep.label}</strong>
                      <span className={`badge ${badgeCls}`}>{rep.status}</span>
                      {rep.devices.length > 0 && bKey !== "CPU" && (
                        <span className="mono">
                          {rep.devices
                            .map((d) =>
                              d.vramMb ? `${d.name} (${Math.round(d.vramMb / 1024)} GB)` : d.name
                            )
                            .join(", ")}
                        </span>
                      )}
                      {rep.driverVersion && (
                        <span className="mono" style={{ color: "var(--text-secondary)" }}>
                          drv {rep.driverVersion}
                        </span>
                      )}
                      {rep.available && bKey !== "CPU" && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={runningPreflight || isRunning}
                          onClick={() => void handlePreflight(bKey)}
                        >
                          Preflight {bKey}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {(device === "OPTIX" || device === "CUDA") &&
                (computeInfo.backends[device]?.devices.length ?? 0) > 1 && (
                  <div style={{ marginTop: 8, display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12 }}>
                    <span style={{ color: "var(--text-secondary)" }}>Select {device} GPUs:</span>
                    {computeInfo.backends[device].devices.map((d) => {
                      const checked =
                        selectedDeviceIds.length === 0 || selectedDeviceIds.includes(d.id);
                      return (
                        <label key={d.id} style={{ display: "flex", alignItems: "center", gap: 5 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const allIds = computeInfo.backends![device].devices.map((x) => x.id);
                              const cur = selectedDeviceIds.length === 0 ? allIds : selectedDeviceIds;
                              const next = e.target.checked
                                ? Array.from(new Set([...cur, d.id]))
                                : cur.filter((id) => id !== d.id);
                              setSelectedDeviceIds(next.length > 0 ? next : [d.id]);
                            }}
                          />
                          <span>
                            {d.name}
                            {d.vramMb ? ` (${Math.round(d.vramMb / 1024)} GB)` : ""}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
            </div>
          )}

          <div className="field-group" style={{ marginBottom: 0, width: 180 }}>
            <label className="field-label">Preview Engine</label>
            <select
              className="select"
              value={previewEngine}
              disabled={isRunning}
              onChange={(e) => setPreviewEngine(e.target.value as "CYCLES" | "BLENDER_EEVEE")}
            >
              <option value="CYCLES">Cycles</option>
              <option value="BLENDER_EEVEE">EEVEE</option>
            </select>
          </div>

          <div className="field-group" style={{ marginBottom: 0, width: 150 }}>
            <label className="field-label">Preview Samples</label>
            <select
              className="select"
              value={previewSamples}
              disabled={isRunning}
              onChange={(e) => setPreviewSamples(Number(e.target.value))}
            >
              {[8, 12, 24, 32].map((s) => (
                <option key={s} value={s}>
                  {s} samples
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {(isRunning || jobState.status === "failed" || jobState.status === "completed") &&
        jobState.projectId === activeProject.id && (
          <div
            className={`card ${jobState.status === "failed" ? "alert-err" : ""}`}
            style={{ marginBottom: 14 }}
          >
            <div className="card-header">
              <span className="card-title">
                Blender Job ({jobState.mode}) — {jobState.status.toUpperCase()}
              </span>
              <span className="mono badge">
                {jobState.current}/{jobState.total} ({pct}%)
              </span>
            </div>
            <div
              style={{
                height: 6,
                background: "var(--bg-input)",
                borderRadius: 4,
                overflow: "hidden",
                marginBottom: 8
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: "100%",
                  background:
                    jobState.status === "failed" ? "var(--status-err)" : "var(--accent-primary)",
                  transition: "width 0.15s ease"
                }}
              />
            </div>
            <div className="mono" style={{ fontSize: 12 }}>
              {jobState.message}
            </div>
            {jobState.logTail.length > 0 && (
              <details style={{ marginTop: 8 }}>
                <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--text-muted)" }}>
                  Blender output log ({jobState.logTail.length} lines)
                </summary>
                <pre className="diff-box" style={{ marginTop: 6, maxHeight: 180 }}>
                  {jobState.logTail.join("\n")}
                </pre>
              </details>
            )}
          </div>
        )}

      {!hipDisabled && (gpuHealth?.status === "failed" || gpuHealth?.status === "interrupted") && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          GPU HIP is locked ({gpuHealth.status}):{" "}
          {gpuHealth.lastFailureReason ?? "Run GPU Preflight (64×64) before re-enabling HIP."}
        </div>
      )}

      {(error || jobState.error) && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          {error || jobState.error}
        </div>
      )}

      {blenderStatus?.previews && blenderStatus.previews.length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">
              Rendered Scene Previews ({blenderStatus.previews.length})
            </h2>
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
              gap: 12
            }}
          >
            {blenderStatus.previews.map((p) => (
              <div
                key={p.sceneNumber}
                style={{
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-input)",
                  overflow: "hidden"
                }}
              >
                {p.dataUrl ? (
                  <img
                    src={p.dataUrl}
                    alt={`Scene ${p.sceneNumber} preview`}
                    style={{ width: "100%", display: "block", aspectRatio: "9 / 16", objectFit: "cover" }}
                  />
                ) : (
                  <div style={{ padding: 24, color: "var(--text-muted)" }}>Missing preview</div>
                )}
                <div
                  style={{
                    padding: "6px 8px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    fontSize: 11.5
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <strong>Scene {p.sceneNumber}</strong>
                    <span className="mono">Frame {p.frame}</span>
                  </div>
                  {p.deviceUsed && (
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                      <span
                        className={`badge ${
                          p.fallbackUsed ? "badge-warn" : p.usedGpu ? "badge-ok" : ""
                        }`}
                        style={{ fontSize: 10 }}
                      >
                        {p.deviceUsed}
                      </span>
                      {p.attempts && p.attempts > 1 && (
                        <span className="badge" style={{ fontSize: 10 }}>
                          {p.attempts} tries
                        </span>
                      )}
                    </div>
                  )}
                  {p.failureReason && (
                    <div style={{ fontSize: 10.5, color: "var(--status-warn)" }}>
                      GPU note: {p.failureReason.slice(0, 90)}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {blenderStatus?.report && (
        <>
          <div className="card" style={{ marginBottom: 14 }}>
            <div className="card-header">
              <h2 className="card-title">Scene Organization & Framing Validation</h2>
              <span className="badge mono">
                {blenderStatus.report.frameRange.start}..{blenderStatus.report.frameRange.end} @{" "}
                {blenderStatus.report.frameRange.fps}fps
              </span>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
              {blenderStatus.report.collections.map((c) => (
                <span key={c} className="badge mono">
                  {c}
                </span>
              ))}
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Scene</th>
                    <th>Midpoint Frame</th>
                    <th>Objects in View</th>
                    <th>Framing Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {blenderStatus.report.framingReport.map((fr) => (
                    <tr key={fr.sceneNumber}>
                      <td>Scene {fr.sceneNumber}</td>
                      <td className="mono">{fr.checkedFrame}</td>
                      <td>{fr.objectsInView}</td>
                      <td style={{ fontSize: 12 }}>
                        {fr.outOfFrameWarnings.length === 0 ? (
                          <span className="badge badge-ok">All hero/prop objects framed</span>
                        ) : (
                          <span className="badge badge-warn">
                            {fr.outOfFrameWarnings.join("; ")}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h2 className="card-title">
                Generated 3D Objects ({blenderStatus.report.objectsBuilt.length})
              </h2>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Object Name</th>
                    <th>Geometry Type</th>
                    <th>Builder Family</th>
                    <th>Meshes / Parts</th>
                  </tr>
                </thead>
                <tbody>
                  {blenderStatus.report.objectsBuilt.map((obj) => (
                    <tr key={obj.name}>
                      <td className="mono">{obj.name}</td>
                      <td className="mono">{obj.geometryType}</td>
                      <td>
                        <span className="badge badge-accent">{obj.builderFamily}</span>
                      </td>
                      <td className="mono">{obj.meshOrChildCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

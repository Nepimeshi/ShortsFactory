import React, { useEffect, useState } from "react";
import type {
  AppSettings,
  BlenderComputeDevicePref,
  BlenderComputeInfo,
  BlenderGpuHealthState,
  BlenderJobState,
  BlenderProjectStatus,
  EnvironmentStatus,
  ProductionJobRecord,
  ProjectRecord,
  VideoAssemblyJobState,
  VideoProjectStatus
} from "../../shared/domainTypes.js";
import type { BlenderExecutionOptions } from "../../shared/ipcTypes.js";

interface RenderQueueViewProps {
  activeProject: ProjectRecord | null;
  environment: EnvironmentStatus;
  settings: AppSettings;
  computeInfo: BlenderComputeInfo | null;
  gpuHealth: BlenderGpuHealthState | null;
  blenderStatus: BlenderProjectStatus | null;
  jobState: BlenderJobState;
  videoStatus: VideoProjectStatus | null;
  videoJob: VideoAssemblyJobState;
  productionJobs: ProductionJobRecord[];
  onRunGpuPreflight: (options?: {
    backend?: "OPTIX" | "CUDA" | "HIP";
    selectedDeviceIds?: string[];
  }) => Promise<void>;
  onRenderAnimation: (options: BlenderExecutionOptions) => Promise<void>;
  onCancelJob: () => Promise<void>;
  onCancelVideoAssembly: () => Promise<void>;
  onGoToSceneBuilder: () => void;
  onGoToVideoAssembly: () => void;
}

export const RenderQueueView: React.FC<RenderQueueViewProps> = ({
  activeProject,
  environment,
  settings,
  computeInfo,
  gpuHealth,
  blenderStatus,
  jobState,
  videoStatus,
  videoJob,
  productionJobs,
  onRunGpuPreflight,
  onRenderAnimation,
  onCancelJob,
  onCancelVideoAssembly,
  onGoToSceneBuilder,
  onGoToVideoAssembly
}) => {
  const maxFrame = blenderStatus?.report?.frameRange.end ?? 1200;
  const [device, setDevice] = useState<BlenderComputeDevicePref>("CPU");
  const [engine, setEngine] = useState<"CYCLES" | "BLENDER_EEVEE">("CYCLES");
  const [samples, setSamples] = useState<number>(64);
  const [resScale, setResScale] = useState<number>(1.0);
  const [startFrame, setStartFrame] = useState<number>(1);
  const [endFrame, setEndFrame] = useState<number>(maxFrame);
  const [runningPreflight, setRunningPreflight] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hipDisabled = Boolean(settings.disableGpuHip);

  useEffect(() => {
    setStartFrame(1);
    setEndFrame(blenderStatus?.report?.frameRange.end ?? 1200);
  }, [blenderStatus?.report?.frameRange.end, activeProject?.id]);

  const isRunning = jobState.status === "running";
  const pct =
    jobState.total > 0 ? Math.min(100, Math.round((jobState.current / jobState.total) * 100)) : 0;

  const handlePreflight = async (backend?: "OPTIX" | "CUDA" | "HIP") => {
    setError(null);
    setRunningPreflight(true);
    try {
      await onRunGpuPreflight(backend ? { backend } : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningPreflight(false);
    }
  };

  const handleRender = async () => {
    if (!activeProject) return;
    setError(null);
    try {
      const effectiveDevice =
        device === "HIP" && hipDisabled ? "CPU" : device;
      await onRenderAnimation({
        projectId: activeProject.id,
        device: effectiveDevice,
        engine,
        samples,
        resScale,
        startFrame,
        endFrame
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <h1 className="page-title">Render Queue</h1>
            <span className="badge badge-ok">Phase 3 Blender Render</span>
            <span className="badge badge-ok">Phase 5 FFmpeg Active</span>
          </div>
          <p className="page-subtitle">
            Headless Blender frame rendering into <code className="mono">10_renders/frames/</code>{" "}
            with live progress and SQLite job history.
          </p>
        </div>

        {activeProject && !blenderStatus?.hasBlendFile && (
          <button type="button" className="btn" onClick={onGoToSceneBuilder}>
            ← Generate 3D Scenes First
          </button>
        )}
      </div>

      {activeProject && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">Render Configuration — {activeProject.name}</h2>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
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
                {hipDisabled ? "HIP Disabled (CPU Only)" : `GPU: ${gpuHealth?.status ?? "untested"}`}
              </span>
              {!hipDisabled && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={isRunning || runningPreflight}
                  onClick={() => void handlePreflight()}
                >
                  {runningPreflight ? "Testing GPU..." : "Run GPU Preflight"}
                </button>
              )}
              <span className="mono badge">
                {blenderStatus?.renderedFramesCount ?? 0} PNG frames on disk
              </span>
            </div>
          </div>

          {!hipDisabled && (gpuHealth?.status === "failed" || gpuHealth?.status === "interrupted") && (
            <div className="alert-banner alert-err" style={{ marginBottom: 12 }}>
              GPU HIP is locked back to CPU fallback ({gpuHealth.status}):{" "}
              {gpuHealth.lastFailureReason ?? "Run GPU Preflight before reusing HIP."}
            </div>
          )}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
              gap: 10,
              marginBottom: 12
            }}
          >
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Compute Device</label>
              <select
                className="select"
                value={device}
                disabled={isRunning}
                onChange={(e) => setDevice(e.target.value as BlenderComputeDevicePref)}
              >
                <option value="CPU">CPU (Recommended Default)</option>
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
                {!hipDisabled && (
                  <option value="AUTO">
                    Auto (Verified {computeInfo?.gpuAvailable ? computeInfo.backend : "GPU"} w/ CPU Fallback)
                  </option>
                )}
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Engine</label>
              <select
                className="select"
                value={engine}
                disabled={isRunning}
                onChange={(e) => setEngine(e.target.value as "CYCLES" | "BLENDER_EEVEE")}
              >
                <option value="CYCLES">Cycles</option>
                <option value="BLENDER_EEVEE">EEVEE</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Samples</label>
              <select
                className="select"
                value={samples}
                disabled={isRunning}
                onChange={(e) => setSamples(Number(e.target.value))}
              >
                {[16, 32, 64, 128].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Resolution</label>
              <select
                className="select"
                value={resScale}
                disabled={isRunning}
                onChange={(e) => setResScale(Number(e.target.value))}
              >
                <option value={1.0}>1080 × 1920 (100%)</option>
                <option value={0.5}>540 × 960 (50%)</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Start Frame</label>
              <input
                type="number"
                className="input mono"
                min={1}
                max={maxFrame}
                value={startFrame}
                disabled={isRunning}
                onChange={(e) => setStartFrame(Math.max(1, Number(e.target.value) || 1))}
              />
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">End Frame</label>
              <input
                type="number"
                className="input mono"
                min={startFrame}
                max={maxFrame}
                value={endFrame}
                disabled={isRunning}
                onChange={(e) => setEndFrame(Math.max(startFrame, Number(e.target.value) || startFrame))}
              />
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Output: {blenderStatus?.framesDir}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {isRunning ? (
                <button type="button" className="btn btn-danger" onClick={() => void onCancelJob()}>
                  Cancel Render
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!blenderStatus?.hasBlendFile}
                  onClick={() => void handleRender()}
                >
                  Render Frames ({startFrame}–{endFrame})
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      {(isRunning || jobState.mode === "render") && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <span className="card-title">Active Render Status: {jobState.status.toUpperCase()}</span>
            <span className="mono badge">
              {jobState.currentFrame ? `Fra:${jobState.currentFrame} • ` : ""}
              {jobState.current}/{jobState.total} ({pct}%)
            </span>
          </div>
          <div
            style={{
              height: 7,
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
                  jobState.status === "failed" ? "var(--status-err)" : "var(--accent-primary)"
              }}
            />
          </div>
          <div className="mono" style={{ fontSize: 12 }}>
            {jobState.message}
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <h2 className="card-title">FFmpeg Video Assembly Status (Phase 5)</h2>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <span className="badge">{environment.ffmpeg.version ?? "FFmpeg"}</span>
            {videoJob.status === "running" && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => void onCancelVideoAssembly()}
              >
                Cancel Assembly ({videoJob.progressPercent}%)
              </button>
            )}
            <button type="button" className="btn btn-sm btn-primary" onClick={onGoToVideoAssembly}>
              Open Video Assembly
            </button>
          </div>
        </div>
        {videoJob.status === "running" ? (
          <div>
            <div className="mono" style={{ fontSize: 12, marginBottom: 6 }}>
              Active Assembly: {videoJob.message} ({videoJob.progressPercent}%)
            </div>
            <div
              style={{
                height: 7,
                background: "var(--bg-input)",
                borderRadius: 4,
                overflow: "hidden"
              }}
            >
              <div
                style={{
                  width: `${videoJob.progressPercent}%`,
                  height: "100%",
                  background: "var(--accent-primary)"
                }}
              />
            </div>
          </div>
        ) : videoStatus?.lastReport?.ffprobe.valid ? (
          <div className="mono" style={{ color: "var(--text-secondary)", fontSize: 12 }}>
            Verified Output: {videoStatus.lastReport.outputMp4RelativePath} •{" "}
            {videoStatus.lastReport.ffprobe.durationSeconds.toFixed(2)}s •{" "}
            {videoStatus.lastReport.ffprobe.width}×{videoStatus.lastReport.ffprobe.height} (
            {videoStatus.lastReport.ffprobe.videoCodec}/{videoStatus.lastReport.ffprobe.audioCodec})
          </div>
        ) : (
          <div style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>
            Rendered frames in <code className="mono">10_renders/frames/</code> combine with Phase 4
            narration &amp; subtitles into <code className="mono">11_video/</code> and are validated
            with FFprobe before marking complete.
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Production Job History ({productionJobs.length})</h2>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Stage</th>
                <th>Status</th>
                <th>Duration</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {productionJobs.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ color: "var(--text-muted)" }}>
                    No production jobs recorded yet.
                  </td>
                </tr>
              ) : (
                productionJobs.map((job) => {
                  const elapsedSec = Math.max(
                    0,
                    (new Date(job.updatedAt).getTime() - new Date(job.createdAt).getTime()) / 1000
                  );
                  return (
                    <tr key={job.id}>
                      <td className="mono">{new Date(job.createdAt).toLocaleTimeString()}</td>
                      <td className="mono">{job.stage}</td>
                      <td>
                        <span
                          className={`badge ${
                            job.status === "completed"
                              ? "badge-ok"
                              : job.status === "failed"
                                ? "badge-err"
                                : "badge-warn"
                          }`}
                        >
                          {job.status}
                        </span>
                      </td>
                      <td className="mono">{elapsedSec.toFixed(1)}s</td>
                      <td style={{ fontSize: 12 }}>
                        {job.errorMessage ??
                          (job.stage === "video_assembly" && videoStatus?.finalVideoRelativePath
                            ? videoStatus.finalVideoRelativePath
                            : "OK")}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

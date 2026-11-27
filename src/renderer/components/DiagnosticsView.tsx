import React, { useEffect, useState } from "react";
import type {
  DiagnosticsSnapshot,
  ProjectRecord,
  QualityControlReport,
  TempCleanupResult
} from "../../shared/domainTypes.js";

interface DiagnosticsViewProps {
  activeProject: ProjectRecord | null;
  onProbeEnvironment: () => Promise<void>;
}

export const DiagnosticsView: React.FC<DiagnosticsViewProps> = ({
  activeProject,
  onProbeEnvironment
}) => {
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null);
  const [qcReport, setQcReport] = useState<QualityControlReport | null>(null);
  const [cleanupRes, setCleanupRes] = useState<TempCleanupResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSnapshot = async () => {
    const data = await window.shortsFactory.getDiagnosticsSnapshot();
    setSnapshot(data);
  };

  useEffect(() => {
    void loadSnapshot().catch((err) => {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    });
  }, []);

  const runTask = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setNotice(null);
    setErrorMsg(null);
    try {
      await fn();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  if (!snapshot) {
    return (
      <div className="card" style={{ padding: 24 }}>
        <h2>System Diagnostics</h2>
        <p style={{ color: "var(--text-muted)" }}>
          {errorMsg ? errorMsg : "Collecting environment, logs, and recovery telemetry..."}
        </p>
      </div>
    );
  }

  const totalRecentErrors =
    snapshot.recentErrors.appLogs.length +
    snapshot.recentErrors.automationLogs.length +
    snapshot.recentErrors.failedJobs.length +
    snapshot.recentErrors.failedAutomationJobs.length +
    snapshot.recentErrors.failedYoutubeUploads.length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card" style={{ padding: 18 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 12,
            flexWrap: "wrap"
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <h2 style={{ margin: 0 }}>Diagnostics & Release Health</h2>
              <span className="badge badge-accent">v{snapshot.appVersion}</span>
              <span className="badge">{snapshot.isPackaged ? "Packaged Release" : "Development Build"}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "var(--text-muted)", fontSize: 13 }}>
              Dependency probes, storage paths, crash recovery summary, project QC check, and sanitized diagnostic export (API keys & OAuth tokens are stripped automatically).
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              className="btn"
              disabled={Boolean(busy)}
              onClick={() =>
                void runTask("Refresh diagnostics", async () => {
                  await onProbeEnvironment();
                  await loadSnapshot();
                  setNotice("Diagnostics refreshed.");
                })
              }
            >
              Refresh Probes
            </button>
            <button
              className="btn btn-primary"
              disabled={Boolean(busy)}
              onClick={() =>
                void runTask("Export sanitized report", async () => {
                  const res = await window.shortsFactory.exportDiagnosticsReport();
                  if (res.savedPath) {
                    setNotice(`Sanitized diagnostics exported to ${res.savedPath}`);
                  }
                })
              }
            >
              Export Diagnostic Report
            </button>
            <button
              className="btn"
              disabled={Boolean(busy)}
              onClick={() =>
                void runTask("Prune old logs", async () => {
                  if (!window.confirm("Keep only the newest 500 log entries in SQLite?")) return;
                  const pruned = await window.shortsFactory.pruneOldLogs(500);
                  await loadSnapshot();
                  setNotice(
                    `Pruned ${pruned.prunedAppLogs} app logs and ${pruned.prunedAutomationLogs} automation logs.`
                  );
                })
              }
            >
              Prune Old Logs
            </button>
          </div>
        </div>

        {(errorMsg || notice) && (
          <div style={{ marginTop: 10 }}>
            {errorMsg && <div style={{ color: "var(--danger)", fontSize: 13 }}>{errorMsg}</div>}
            {notice && <div style={{ color: "var(--success)", fontSize: 13 }}>{notice}</div>}
          </div>
        )}
      </div>

      {/* Dependencies & Health Grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 12 }}>
        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>Blender 3D</strong>
            <span className={`badge ${snapshot.environment.blender.installed ? "badge-ok" : "badge-err"}`}>
              {snapshot.environment.blender.installed ? "Ready" : "Missing"}
            </span>
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 6 }}>
            {snapshot.environment.blender.version || snapshot.environment.blender.error}
          </div>
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>FFmpeg / FFprobe</strong>
            <span className={`badge ${snapshot.environment.ffmpeg.installed ? "badge-ok" : "badge-err"}`}>
              {snapshot.environment.ffmpeg.installed ? "Ready" : "Missing"}
            </span>
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 6 }}>
            {snapshot.environment.ffmpeg.version || snapshot.environment.ffmpeg.error}
          </div>
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>Antigravity CLI</strong>
            <span className={`badge ${snapshot.environment.antigravityCli.installed ? "badge-ok" : "badge-err"}`}>
              {snapshot.environment.antigravityCli.installed ? "Ready" : "Missing"}
            </span>
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 6 }}>
            {snapshot.environment.antigravityCli.version || snapshot.environment.antigravityCli.error}
          </div>
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>Storage & RAM</strong>
            <span className={`badge ${snapshot.freeDiskGb >= 5 ? "badge-ok" : "badge-warn"}`}>
              {snapshot.freeDiskGb} GB Free
            </span>
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 6 }}>
            RAM: {snapshot.freeMemoryMb} / {snapshot.totalMemoryMb} MB · Log: {Math.round(snapshot.logFileSizeBytes / 1024)} KB
          </div>
        </div>
      </div>

      {/* Persistent Locations + Service Status */}
      <div className="card" style={{ padding: 16 }}>
        <h3 style={{ margin: "0 0 10px" }}>Runtime Paths & Optional Integrations</h3>
        <div className="mono" style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 4, color: "var(--text-secondary)" }}>
          <div>Platform: {snapshot.platform} · Electron {snapshot.electronVersion} · Node {snapshot.nodeVersion}</div>
          <div>SQLite Database: {snapshot.databasePath}</div>
          <div>Projects Directory: {snapshot.projectsRootDir}</div>
          <div>User Data Directory: {snapshot.userDataDir}</div>
          <div>Log File: {snapshot.logFilePath || "memory-only"}</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          {snapshot.ttsSummary.map((tts) => (
            <span key={tts.providerId} className={`badge ${tts.configured ? "badge-ok" : "badge"}`}>
              TTS {tts.displayName}: {tts.configured ? `configured (${tts.source})` : "unconfigured"}
            </span>
          ))}
          <span className={`badge ${snapshot.youtubeSummary.connected ? "badge-ok" : "badge"}`}>
            YouTube: {snapshot.youtubeSummary.connected ? `${snapshot.youtubeSummary.channelTitle}` : snapshot.youtubeSummary.authStatus} (Auto-upload: {snapshot.youtubeSummary.autoUploadEnabled ? "ON" : "OFF"})
          </span>
        </div>
      </div>

      {/* Active Project Video Quality Gate & Safe Temp Cleanup */}
      <div className="card" style={{ padding: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div>
            <h3 style={{ margin: 0 }}>Project Video Quality Validation & Safe Cleanup</h3>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
              {activeProject
                ? `Active project: ${activeProject.name}`
                : "Select a project on Dashboard to validate MP4/audio/subtitles/thumbnail/metadata or clean scratch files."}
            </div>
          </div>
          {activeProject && (
            <div style={{ display: "flex", gap: 8 }}>
              <button
                className="btn btn-primary"
                disabled={Boolean(busy)}
                onClick={() =>
                  void runTask("Run Video QC", async () => {
                    const report = await window.shortsFactory.validateProjectQuality({
                      projectId: activeProject.id
                    });
                    setQcReport(report);
                  })
                }
              >
                Run Video Quality Check
              </button>
              <button
                className="btn"
                disabled={Boolean(busy)}
                onClick={() =>
                  void runTask("Clean temporary files", async () => {
                    if (
                      !window.confirm(
                        `Clean temporary staging/scratch files in "${activeProject.name}"?\n\nFinal videos, audio, subtitles, metadata, thumbnails, and .blend files are preserved.`
                      )
                    ) {
                      return;
                    }
                    const res = await window.shortsFactory.cleanupProjectTempFiles(activeProject.id);
                    setCleanupRes(res);
                  })
                }
              >
                Clean Temp Scratch Files
              </button>
            </div>
          )}
        </div>

        {cleanupRes && (
          <div style={{ marginTop: 10, fontSize: 12.5, color: "var(--success)" }}>
            {cleanupRes.notes.join(" ")}
          </div>
        )}

        {qcReport && (
          <div style={{ marginTop: 12, padding: 12, border: "1px solid var(--border)", borderRadius: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <strong>QC Result:</strong>
              <span className={`badge ${qcReport.passed ? "badge-ok" : "badge-err"}`}>
                {qcReport.passed ? "PASSED" : "CRITICAL ISSUES FOUND"}
              </span>
              {qcReport.width && qcReport.height && (
                <span className="badge">
                  {qcReport.width}x{qcReport.height} @ {qcReport.fps}fps ({qcReport.videoDurationSeconds}s)
                </span>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              {qcReport.checks.map((c) => (
                <div key={c.name}>
                  <span className={`badge ${c.passed ? "badge-ok" : "badge-err"}`} style={{ marginRight: 6 }}>
                    {c.passed ? "PASS" : "FAIL"}
                  </span>
                  <code>{c.name}</code>: {c.detail}
                </div>
              ))}
            </div>
            {qcReport.warnings.length > 0 && (
              <div style={{ marginTop: 8, color: "#f59e0b", fontSize: 12 }}>
                Warnings: {qcReport.warnings.join(" · ")}
              </div>
            )}
            {qcReport.accuracyDisclaimer && (
              <div style={{ marginTop: 8, color: "var(--text-muted)", fontSize: 11.5 }}>
                Note: {qcReport.accuracyDisclaimer}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Recent Errors & Recovery State */}
      <div className="card" style={{ padding: 16 }}>
        <h3 style={{ margin: "0 0 10px" }}>
          Recent Errors, Failed Jobs & Recovery State ({totalRecentErrors})
        </h3>
        {totalRecentErrors === 0 && snapshot.recentErrors.recoveryItems.length === 0 ? (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
            No errors, failed jobs, or interrupted recovery items recorded.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12 }}>
            {snapshot.recentErrors.failedAutomationJobs.map((j) => (
              <div key={j.id} style={{ color: "var(--danger)" }}>
                [Automation] {j.title} ({j.status} @ {j.currentStage}): {j.errorMessage || "No details"}
              </div>
            ))}
            {snapshot.recentErrors.failedYoutubeUploads.map((u) => (
              <div key={u.id} style={{ color: "var(--danger)" }}>
                [YouTube] {u.title} ({u.authError ? "Auth Error" : "Upload Error"}): {u.errorMessage}
              </div>
            ))}
            {snapshot.recentErrors.appLogs.slice(0, 15).map((l) => (
              <div key={l.id} className="mono" style={{ color: l.level === "error" ? "var(--danger)" : "#f59e0b" }}>
                [{new Date(l.createdAt).toLocaleTimeString()}] [{l.source}] {l.message}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

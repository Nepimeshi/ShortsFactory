import React, { useEffect, useState } from "react";
import type {
  InspectionJobState,
  InspectionRepairActionType,
  ProjectInspectionSummary,
  ProjectRecord,
  ShotInspectionReport
} from "../../shared/domainTypes.js";

interface AnimationInspectionViewProps {
  activeProject: ProjectRecord | null;
  summary: ProjectInspectionSummary | null;
  jobState: InspectionJobState;
  onRefreshSummary: (projectId: string) => Promise<void>;
  onRunProjectInspection: (input: {
    projectId: string;
    autoRepair?: boolean;
    renderPreviews?: boolean;
  }) => Promise<ProjectInspectionSummary>;
  onRunShotInspection: (input: {
    projectId: string;
    shotId: string;
    renderPreviews?: boolean;
  }) => Promise<ProjectInspectionSummary>;
  onApplyRepair: (input: {
    projectId: string;
    shotId: string;
    actionType?: InspectionRepairActionType;
    targetObject?: string | null;
  }) => Promise<ProjectInspectionSummary>;
  onRejectRepair: (input: {
    projectId: string;
    shotId: string;
  }) => Promise<ProjectInspectionSummary>;
  onApproveShot: (input: {
    projectId: string;
    shotId: string;
    approved: boolean;
  }) => Promise<ProjectInspectionSummary>;
  onApproveAll: (projectId: string) => Promise<ProjectInspectionSummary>;
  onMarkIntentional: (input: {
    projectId: string;
    shotId: string;
    issueId: string;
    reason: string;
  }) => Promise<ProjectInspectionSummary>;
  onCancelJob: () => Promise<void>;
  onOpenBlend: (projectId: string) => Promise<void>;
  onReadImageDataUrl: (filePath: string) => Promise<string | null>;
  onGoToSceneBuilder: () => void;
  onGoToRenderQueue: () => void;
}

function statusBadgeClass(status: ShotInspectionReport["status"]): string {
  if (status === "PASS") return "badge-ok";
  if (status === "WARNING" || status === "MANUAL_REVIEW_REQUIRED") return "badge-warn";
  return "badge-err";
}

export const AnimationInspectionView: React.FC<AnimationInspectionViewProps> = ({
  activeProject,
  summary,
  jobState,
  onRefreshSummary,
  onRunProjectInspection,
  onRunShotInspection,
  onApplyRepair,
  onRejectRepair,
  onApproveShot,
  onApproveAll,
  onMarkIntentional,
  onCancelJob,
  onOpenBlend,
  onReadImageDataUrl,
  onGoToSceneBuilder,
  onGoToRenderQueue
}) => {
  const [contactSheetUrls, setContactSheetUrls] = useState<Record<string, string>>({});
  const [intentionalDrafts, setIntentionalDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!activeProject) return;
    void onRefreshSummary(activeProject.id);
  }, [activeProject?.id]);

  useEffect(() => {
    let cancelled = false;
    const loadSheets = async () => {
      if (!summary) return;
      const next: Record<string, string> = {};
      for (const shot of summary.shots) {
        const imgPath = shot.contactSheetPath || shot.keyframePaths[0];
        if (imgPath) {
          const dataUrl = await onReadImageDataUrl(imgPath);
          if (!cancelled && dataUrl) {
            next[shot.shotId] = dataUrl;
          }
        }
      }
      if (!cancelled) {
        setContactSheetUrls(next);
      }
    };
    void loadSheets();
    return () => {
      cancelled = true;
    };
  }, [summary?.inspectedAt, summary?.projectId]);

  if (!activeProject) {
    return (
      <div className="card">
        <h1 className="page-title" style={{ marginBottom: 8 }}>
          Animation Inspection &amp; Quality Control
        </h1>
        <p style={{ color: "var(--text-secondary)" }}>
          Select or create a project first to run CPU-only animation inspection before final
          rendering.
        </p>
      </div>
    );
  }

  const isRunning = jobState.status === "running" || busy !== null;

  const runAction = async (key: string, fn: () => Promise<void>, successMsg?: string) => {
    setError(null);
    setNotice(null);
    setBusy(key);
    try {
      await fn();
      if (successMsg) setNotice(successMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
            <h1 className="page-title">Animation Inspection &amp; QC</h1>
            <span className="badge badge-ok">CPU-Only Safe Gate</span>
            <span className="badge badge-accent">{activeProject.name}</span>
          </div>
          <p className="page-subtitle">
            Deterministic Blender structure/motion/camera inspection, low-res CPU previews under{" "}
            <code className="mono">10_renders/inspection/</code>, reversible safe repairs, and
            pre-render approval gate.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn" onClick={onGoToSceneBuilder}>
            ← 3D Scene Builder
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isRunning}
            onClick={() =>
              void runAction(
                "run-all",
                async () => {
                  await onRunProjectInspection({
                    projectId: activeProject.id,
                    autoRepair: true,
                    renderPreviews: true
                  });
                },
                "CPU Animation Inspection completed."
              )
            }
          >
            {jobState.status === "running" ? "Inspecting..." : "Run Inspection (CPU)"}
          </button>
          {jobState.status === "running" && (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void onCancelJob()}
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            className="btn"
            disabled={isRunning}
            onClick={() => void onOpenBlend(activeProject.id)}
          >
            Open Blender Scene
          </button>
          {summary && (
            <>
              <button
                type="button"
                className="btn"
                disabled={isRunning}
                onClick={() =>
                  void runAction(
                    "approve-all",
                    async () => {
                      await onApproveAll(activeProject.id);
                    },
                    "Approved all non-failing shots."
                  )
                }
              >
                Approve All Passing
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!summary.canProceedToFinalRender}
                onClick={onGoToRenderQueue}
                title={
                  summary.canProceedToFinalRender
                    ? "Proceed to Final Render Queue"
                    : summary.blockingReason ?? "Resolve critical inspection failures first"
                }
              >
                Render Queue →
              </button>
            </>
          )}
        </div>
      </div>

      {jobState.status === "running" && (
        <div className="alert-banner" style={{ marginBottom: 14 }}>
          <strong>
            INSPECTION ({jobState.percent}%) {jobState.currentShotId ? `[${jobState.currentShotId}]` : ""}:
          </strong>{" "}
          {jobState.message}
        </div>
      )}

      {error && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}
      {notice && (
        <div className="alert-banner" style={{ marginBottom: 14, borderColor: "var(--status-ok)" }}>
          {notice}
        </div>
      )}

      {/* Overview Metrics */}
      {summary ? (
        <>
          <div className="card" style={{ marginBottom: 14, padding: "12px 14px" }}>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
              <span>
                <strong>Total Shots:</strong> {summary.totalShots}
              </span>
              <span className="badge badge-ok">PASS: {summary.passedShots}</span>
              <span className="badge badge-warn">WARNING: {summary.warningShots}</span>
              <span className="badge badge-err">FAIL: {summary.failedShots}</span>
              <span className="badge badge-warn">MANUAL REVIEW: {summary.manualReviewShots}</span>
              <span className="badge badge-accent">
                APPROVED: {summary.approvedShots}/{summary.totalShots}
              </span>
              <span
                className={`badge ${summary.canProceedToFinalRender ? "badge-ok" : "badge-err"}`}
              >
                {summary.canProceedToFinalRender
                  ? "READY FOR FINAL RENDER"
                  : "BLOCKED BEFORE FINAL RENDER"}
              </span>
            </div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 8 }}>
              <strong>Visual AI Capability:</strong>{" "}
              {summary.visualAiAvailable ? "Available (Multimodal ACP)" : "Unavailable (Deterministic + Manual Review)"} —{" "}
              {summary.visualAiCapabilityNote}
            </div>
            {summary.blockingReason && (
              <div className="alert-banner alert-err" style={{ marginTop: 8, marginBottom: 0 }}>
                {summary.blockingReason}
              </div>
            )}
          </div>

          {/* Shot-by-Shot Inspector */}
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {summary.shots.map((shot) => {
              const hasRepairable = shot.issues.some(
                (i) => !i.intentionalOverride && i.repairable && i.repairActionType !== "none"
              );
              const hasAcceptedRepair = shot.repairAttempts.some((r) => r.accepted && !r.rolledBack);
              const imgUrl = contactSheetUrls[shot.shotId];

              return (
                <div key={shot.shotId} className="card">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                      marginBottom: 10
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="badge badge-accent mono">{shot.shotId}</span>
                      <strong>
                        Scene {shot.sceneId}: {shot.shotTitle}
                      </strong>
                      <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        Frames {shot.startFrame}–{shot.endFrame}
                      </span>
                      <span className={`badge ${statusBadgeClass(shot.status)}`}>
                        {shot.status}
                      </span>
                      {shot.approved && <span className="badge badge-ok">APPROVED ✓</span>}
                      <span className="badge">{shot.inspectionMethod}</span>
                    </div>

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isRunning}
                        onClick={() =>
                          void runAction(`inspect-${shot.shotId}`, async () => {
                            await onRunShotInspection({
                              projectId: activeProject.id,
                              shotId: shot.shotId,
                              renderPreviews: true
                            });
                          })
                        }
                      >
                        Reinspect &amp; Preview
                      </button>
                      {hasRepairable && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={isRunning}
                          onClick={() =>
                            void runAction(`repair-${shot.shotId}`, async () => {
                              await onApplyRepair({
                                projectId: activeProject.id,
                                shotId: shot.shotId
                              });
                            })
                          }
                        >
                          Apply Suggested Repair
                        </button>
                      )}
                      {hasAcceptedRepair && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={isRunning}
                          onClick={() =>
                            void runAction(`reject-${shot.shotId}`, async () => {
                              await onRejectRepair({
                                projectId: activeProject.id,
                                shotId: shot.shotId
                              });
                            })
                          }
                        >
                          Reject Repair (Rollback)
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn btn-sm ${shot.approved ? "" : "btn-primary"}`}
                        disabled={isRunning || shot.status === "FAIL"}
                        onClick={() =>
                          void runAction(`approve-${shot.shotId}`, async () => {
                            await onApproveShot({
                              projectId: activeProject.id,
                              shotId: shot.shotId,
                              approved: !shot.approved
                            });
                          })
                        }
                      >
                        {shot.approved ? "Unapprove" : "Approve Shot"}
                      </button>
                    </div>
                  </div>

                  {imgUrl && (
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginBottom: 4 }}>
                        CPU Low-Res Contact Sheet (Start • Mid • End)
                      </div>
                      <img
                        src={imgUrl}
                        alt={`Contact sheet for ${shot.shotId}`}
                        style={{
                          maxWidth: "100%",
                          maxHeight: 240,
                          borderRadius: 6,
                          border: "1px solid var(--border-subtle)"
                        }}
                      />
                    </div>
                  )}

                  <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginBottom: 8 }}>
                    {shot.narrationSegment && (
                      <div>
                        <strong>Narration:</strong> “{shot.narrationSegment}”
                      </div>
                    )}
                    {shot.intendedAnimation && (
                      <div>
                        <strong>Intended Animation:</strong> {shot.intendedAnimation}
                      </div>
                    )}
                  </div>

                  {/* Detected Issues */}
                  {shot.issues.length === 0 ? (
                    <div style={{ fontSize: 12.5, color: "var(--status-ok)" }}>
                      No structural, motion, camera, or geometry defects detected.
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {shot.issues.map((iss) => {
                        const draftKey = `${shot.shotId}:${iss.id}`;
                        return (
                          <div
                            key={iss.id}
                            style={{
                              padding: 10,
                              borderRadius: 6,
                              border: `1px solid ${
                                iss.intentionalOverride
                                  ? "var(--border-subtle)"
                                  : iss.severity === "critical"
                                    ? "var(--status-err)"
                                    : "var(--status-warn)"
                              }`,
                              opacity: iss.intentionalOverride ? 0.65 : 1,
                              fontSize: 12.5
                            }}
                          >
                            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
                              <span
                                className={`badge ${
                                  iss.intentionalOverride
                                    ? "badge-ok"
                                    : iss.severity === "critical"
                                      ? "badge-err"
                                      : "badge-warn"
                                }`}
                              >
                                {iss.intentionalOverride ? "INTENTIONAL" : iss.severity.toUpperCase()}
                              </span>
                              <strong className="mono">{iss.code}</strong>
                              <span className="badge">{iss.category}</span>
                              {iss.objectName && <span className="mono">obj: {iss.objectName}</span>}
                              {iss.evidenceFrame !== null && (
                                <span className="mono">frame {iss.evidenceFrame}</span>
                              )}
                              <span className="mono">conf {(iss.confidence * 100).toFixed(0)}%</span>
                            </div>
                            <div>{iss.explanation}</div>
                            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>
                              <strong>Suggested Correction:</strong> {iss.suggestedCorrection}
                            </div>

                            {iss.intentionalOverride ? (
                              <div style={{ fontSize: 11.5, color: "var(--status-ok)", marginTop: 4 }}>
                                Marked intentional: “{iss.intentionalOverride.reason}”
                              </div>
                            ) : (
                              <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                                {iss.repairable && iss.repairActionType !== "none" && (
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={isRunning}
                                    onClick={() =>
                                      void runAction(`fix-${iss.id}`, async () => {
                                        await onApplyRepair({
                                          projectId: activeProject.id,
                                          shotId: shot.shotId,
                                          actionType: iss.repairActionType,
                                          targetObject: iss.objectName
                                        });
                                      })
                                    }
                                  >
                                    Apply Repair ({iss.repairActionType})
                                  </button>
                                )}
                                <input
                                  className="input"
                                  style={{ maxWidth: 260, fontSize: 12, padding: "4px 8px" }}
                                  placeholder="Reason if intentionally designed..."
                                  value={intentionalDrafts[draftKey] ?? ""}
                                  onChange={(e) =>
                                    setIntentionalDrafts((p) => ({
                                      ...p,
                                      [draftKey]: e.target.value
                                    }))
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={isRunning || !(intentionalDrafts[draftKey] ?? "").trim()}
                                  onClick={() =>
                                    void runAction(`intent-${iss.id}`, async () => {
                                      await onMarkIntentional({
                                        projectId: activeProject.id,
                                        shotId: shot.shotId,
                                        issueId: iss.id,
                                        reason: (intentionalDrafts[draftKey] ?? "").trim()
                                      });
                                    })
                                  }
                                >
                                  Mark Intentional
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Repair Attempt Audit Trail */}
                  {shot.repairAttempts.length > 0 && (
                    <div style={{ marginTop: 10, fontSize: 12, color: "var(--text-secondary)" }}>
                      <strong>Repair Attempts ({shot.repairAttempts.length}):</strong>
                      {shot.repairAttempts.map((r) => (
                        <div key={`${shot.shotId}-rep-${r.attemptNumber}`} style={{ marginTop: 4 }}>
                          <span className={`badge ${r.accepted ? "badge-ok" : "badge-warn"}`}>
                            #{r.attemptNumber} {r.accepted ? "ACCEPTED" : "ROLLED BACK"}
                          </span>{" "}
                          <span className="mono">{r.actionType}</span> — {r.notes}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>No Inspection Report Yet</h3>
          <p style={{ color: "var(--text-secondary)", marginBottom: 0 }}>
            Click <strong>Run Inspection (CPU)</strong> above to inspect{" "}
            <code className="mono">scene.blend</code>, render low-res 25% / 4-sample CPU contact
            sheets into <code className="mono">10_renders/inspection/</code>, and verify every shot
            before final rendering.
          </p>
        </div>
      )}
    </div>
  );
};

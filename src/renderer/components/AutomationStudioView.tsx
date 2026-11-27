import React, { useEffect, useState } from "react";
import type {
  AutomationConfig,
  AutomationDashboardState,
  AutomationMode,
  AutomationStageName,
  TopicHistoryStatus,
  TtsVoiceInfo
} from "../../shared/domainTypes.js";

interface AutomationStudioViewProps {
  state: AutomationDashboardState | null;
  onRefresh: () => Promise<void>;
  onSaveConfig: (config: AutomationConfig) => Promise<void>;
  onStartAutomation: () => Promise<void>;
  onPauseAutomation: () => Promise<void>;
  onResumeAutomation: () => Promise<void>;
  onStopAutomation: () => Promise<void>;
  onGenerateOne: (input?: {
    topicPrompt?: string;
    category?: string;
  }) => Promise<void>;
  onGenerateBatch: (input: {
    count: number;
    category?: string;
    focusPrompt?: string;
  }) => Promise<void>;
  onApproveJob: (jobId: string) => Promise<void>;
  onRetryJob: (jobId: string) => Promise<void>;
  onRetryAllFailed: () => Promise<void>;
  onCancelJob: (jobId: string) => Promise<void>;
  onRunRecoveryCheck: () => Promise<void>;
  onUpdateTopicStatus: (input: {
    topicId: string;
    status: TopicHistoryStatus;
    notes?: string;
  }) => Promise<void>;
  onOpenProject: (projectId: string) => Promise<void>;
  onNavigateToPublishing: (projectId: string) => Promise<void>;
  onListVoices: (providerId: "elevenlabs" | "google_cloud") => Promise<TtsVoiceInfo[]>;
}

const ALL_CATEGORIES = [
  "science",
  "engineering",
  "manufacturing",
  "inventions",
  "history",
  "everyday objects",
  "technology",
  "interesting facts"
];

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const STAGE_LABELS: Record<AutomationStageName, string> = {
  idea_generation: "1. Idea",
  research: "2. Research",
  script_generation: "3. Script",
  storyboard_generation: "4. Storyboard",
  production_package: "5. Package",
  blender_scene_generation: "6. 3D Scene",
  blender_full_render: "7. 3D Render",
  tts_generation: "8. Voice TTS",
  audio_alignment: "9. Alignment",
  ffmpeg_assembly: "10. FFmpeg",
  thumbnail_generation: "11. Thumb",
  metadata_generation: "12. Metadata",
  quality_validation: "13. QC Gate",
  ready_for_publishing: "14. Ready"
};

function modeLabel(mode: AutomationMode): string {
  switch (mode) {
    case "manual":
      return "Manual Mode (Default)";
    case "assisted":
      return "Assisted Mode";
    case "semi_automatic":
      return "Semi-Automatic Mode";
    case "full_automation":
      return "Full Automation";
  }
}

export const AutomationStudioView: React.FC<AutomationStudioViewProps> = ({
  state,
  onRefresh,
  onSaveConfig,
  onStartAutomation,
  onPauseAutomation,
  onResumeAutomation,
  onStopAutomation,
  onGenerateOne,
  onGenerateBatch,
  onApproveJob,
  onRetryJob,
  onRetryAllFailed,
  onCancelJob,
  onRunRecoveryCheck,
  onUpdateTopicStatus,
  onOpenProject,
  onNavigateToPublishing,
  onListVoices
}) => {
  const [subtab, setSubtab] = useState<
    "queue" | "settings" | "topics" | "ready" | "logs"
  >("queue");
  const [draftConfig, setDraftConfig] = useState<AutomationConfig | null>(null);
  const [batchCount, setBatchCount] = useState(2);
  const [singleCategory, setSingleCategory] = useState("");
  const [focusPrompt, setFocusPrompt] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [voices, setVoices] = useState<TtsVoiceInfo[]>([]);

  useEffect(() => {
    if (state?.config) {
      setDraftConfig(state.config);
    }
  }, [state?.config]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusyAction(label);
    setErrorBanner(null);
    setStatusMessage(null);
    try {
      await fn();
      setStatusMessage(`${label} completed.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  if (!state || !draftConfig) {
    return (
      <div className="card" style={{ padding: 24 }}>
        <h2>Automation Studio</h2>
        <p style={{ color: "var(--text-muted)" }}>Loading automation engine state...</p>
      </div>
    );
  }

  const awaitingApprovalCount = state.jobs.filter((j) => j.awaitingApproval).length;
  const failedCount = state.jobs.filter((j) => j.status === "failed" || j.status === "paused").length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Header + Daily Summary */}
      <div className="card" style={{ padding: 18 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 16,
            flexWrap: "wrap"
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <h2 style={{ margin: 0 }}>Automation Studio</h2>
              <span className="badge badge-accent">{modeLabel(state.config.mode)}</span>
              <span
                className={`badge ${
                  state.engineStatus === "running"
                    ? "badge-ok"
                    : state.engineStatus === "error"
                      ? "badge-err"
                      : "badge"
                }`}
              >
                Engine: {state.engineStatus.toUpperCase()}
              </span>
            </div>
            <p style={{ margin: "6px 0 0", color: "var(--text-muted)", fontSize: 13 }}>
              End-to-end Shorts batch orchestration (CPU-first Blender, cost-guarded TTS, local scheduling, QC gate). Manual Mode workflow remains independent.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              className="btn"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction("Refresh state", onRefresh)}
            >
              Refresh
            </button>
            <button
              className="btn"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction("Crash recovery check", onRunRecoveryCheck)}
            >
              Inspect Recovery
            </button>
            {state.engineStatus === "running" ? (
              <button
                className="btn"
                disabled={Boolean(busyAction)}
                onClick={() => void runAction("Pause automation", onPauseAutomation)}
              >
                Pause
              </button>
            ) : state.engineStatus === "paused" ? (
              <button
                className="btn btn-primary"
                disabled={Boolean(busyAction)}
                onClick={() => void runAction("Resume automation", onResumeAutomation)}
              >
                Resume
              </button>
            ) : (
              <button
                className="btn btn-primary"
                disabled={Boolean(busyAction) || state.config.mode === "manual"}
                title={
                  state.config.mode === "manual"
                    ? "Switch out of Manual Mode in Settings tab to start autonomous loop"
                    : "Start autonomous queue processing"
                }
                onClick={() => void runAction("Start automation", onStartAutomation)}
              >
                Start Automation
              </button>
            )}
            <button
              className="btn btn-danger"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction("Stop automation", onStopAutomation)}
            >
              Stop All
            </button>
          </div>
        </div>

        {/* Metrics Strip */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
            gap: 10,
            marginTop: 14
          }}
        >
          <div className="card" style={{ padding: 10 }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>Today Produced</div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>
              {state.todayCompletedCount} / {state.config.dailyTargetCount}
            </div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              {state.todayCreatedCount} queued/created today
            </div>
          </div>
          <div className="card" style={{ padding: 10 }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>TTS Budget Today</div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>
              {state.ttsUsage.dailyCharactersUsed.toLocaleString()} /{" "}
              {state.ttsUsage.dailyBudget.toLocaleString()} ch
            </div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Est. \${state.ttsUsage.estimatedDailyCostUsd.toFixed(3)} today
            </div>
          </div>
          <div className="card" style={{ padding: 10 }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>System Headroom</div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>
              {state.resources.freeDiskGb} GB disk / {state.resources.freeMemoryMb} MB RAM
            </div>
            <div
              style={{
                fontSize: 11,
                color:
                  state.resources.diskOk && state.resources.memoryOk
                    ? "var(--success)"
                    : "var(--danger)"
              }}
            >
              Blender: {state.config.blender.device} (max {state.config.blender.maxConcurrentProcesses})
            </div>
          </div>
          <div className="card" style={{ padding: 10 }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>Queue Status</div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>
              {state.jobs.length} job(s)
            </div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              {awaitingApprovalCount} awaiting approval · {failedCount} failed/paused
            </div>
          </div>
        </div>

        {/* Modular 13-Stage Workflow & Optional Services Overview */}
        <div
          style={{
            marginTop: 12,
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-input)",
            fontSize: 11.5
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
            <strong>Complete Modular Production Workflow (13 Stages)</strong>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <span className="badge badge-ok">Manual Mode Preserved</span>
              <span className="badge badge-ok">Animation Blueprint</span>
              <span className="badge badge-accent">Free 3D Assets (Optional)</span>
              <span className="badge badge-ok">CPU Animation QC Gate</span>
              <span className="badge">Device: {state.config.blender.device}</span>
              <span className="badge">TTS: {state.config.ttsProviderId}</span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", color: "var(--text-secondary)" }}>
            {[
              "1. Prep",
              "2. Idea & Research",
              "3. Animation Blueprint",
              "4. Free 3D Assets (Opt)",
              "5. Blender Scene",
              "6. Animation QC (CPU)",
              "7. Final Render",
              "8. Narration",
              "9. Subtitles",
              "10. FFmpeg Assembly",
              "11. Thumb & Metadata",
              "12. Final QC",
              "13. YouTube (Opt)"
            ].map((label) => (
              <span key={label} className="badge" style={{ fontSize: 10.5 }}>
                {label}
              </span>
            ))}
          </div>
        </div>

        {/* Quick Queue Launch Bar */}
        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
            marginTop: 14,
            paddingTop: 12,
            borderTop: "1px solid var(--border)"
          }}
        >
          <select
            className="select"
            style={{ width: 170 }}
            value={singleCategory}
            onChange={(e) => setSingleCategory(e.target.value)}
          >
            <option value="">Auto Rotate Category</option>
            {ALL_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <input
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            placeholder="Optional focus topic / prompt hint (checked against duplicate history)..."
            value={focusPrompt}
            onChange={(e) => setFocusPrompt(e.target.value)}
          />
          <button
            className="btn btn-primary"
            disabled={Boolean(busyAction)}
            onClick={() =>
              void runAction("Generate 1 automated video", () =>
                onGenerateOne({
                  category: singleCategory || undefined,
                  topicPrompt: focusPrompt.trim() || undefined
                })
              )
            }
          >
            Generate 1 Video
          </button>
          <input
            type="number"
            min={1}
            max={10}
            className="input"
            style={{ width: 68 }}
            value={batchCount}
            onChange={(e) => setBatchCount(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
          />
          <button
            className="btn"
            disabled={Boolean(busyAction)}
            onClick={() =>
              void runAction(`Queue batch (${batchCount})`, () =>
                onGenerateBatch({
                  count: batchCount,
                  category: singleCategory || undefined,
                  focusPrompt: focusPrompt.trim() || undefined
                })
              )
            }
          >
            Generate Batch ({batchCount})
          </button>
          {failedCount > 0 && (
            <button
              className="btn"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction("Retry failed jobs", onRetryAllFailed)}
            >
              Retry Failed ({failedCount})
            </button>
          )}
        </div>

        {(errorBanner || statusMessage || state.resources.warnings.length > 0) && (
          <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
            {errorBanner && (
              <div style={{ color: "var(--danger)", fontSize: 13 }}>{errorBanner}</div>
            )}
            {statusMessage && (
              <div style={{ color: "var(--success)", fontSize: 13 }}>{statusMessage}</div>
            )}
            {state.resources.warnings.map((w, idx) => (
              <div key={idx} style={{ color: "#f59e0b", fontSize: 12 }}>
                Resource Warning: {w}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recovery Notice */}
      {state.recoveryItems.length > 0 && (
        <div className="card" style={{ padding: 14, borderColor: "#f59e0b" }}>
          <strong style={{ fontSize: 13 }}>Resumable / In-Progress Jobs Detected</strong>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
            {state.recoveryItems.map((item) => (
              <div
                key={item.jobId}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  fontSize: 12
                }}
              >
                <div>
                  <strong>{item.title}</strong> · stage=<code>{item.currentStage}</code> · frames{" "}
                  {item.renderedFramesCount}/{item.totalExpectedFrames} ·{" "}
                  {item.hasValidTtsCache ? "TTS cached" : "TTS pending"} ·{" "}
                  <span style={{ color: "var(--text-muted)" }}>{item.recommendation}</span>
                </div>
                {(item.status === "paused" || item.status === "failed") && (
                  <button
                    className="btn btn-sm"
                    onClick={() => void runAction(`Resume ${item.title}`, () => onRetryJob(item.jobId))}
                  >
                    Resume From {item.currentStage}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Subtabs */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {(
          [
            ["queue", `Production Queue (${state.jobs.length})`],
            ["settings", "Automation & Cost Settings"],
            ["topics", `Topic History (${state.topicHistory.length})`],
            ["ready", `Ready for Publishing (${state.completedVideos.length})`],
            ["logs", `Activity Logs (${state.logs.length})`]
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className={subtab === id ? "btn btn-primary" : "btn"}
            onClick={() => setSubtab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: Production Queue */}
      {subtab === "queue" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {state.jobs.length === 0 ? (
            <div className="card" style={{ padding: 20, color: "var(--text-muted)" }}>
              No automation jobs queued yet. Use "Generate 1 Video", "Generate Batch", or enable a local schedule.
            </div>
          ) : (
            state.jobs.map((job) => (
              <div key={job.id} className="card" style={{ padding: 14 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    flexWrap: "wrap"
                  }}
                >
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <strong>{job.title}</strong>
                      <span className="badge">{job.category}</span>
                      <span className="badge badge-accent">{job.mode}</span>
                      <span
                        className={`badge ${
                          job.status === "completed"
                            ? "badge-ok"
                            : job.status === "failed" || job.status === "cancelled"
                              ? "badge-err"
                              : job.awaitingApproval
                                ? "badge-accent"
                                : "badge"
                        }`}
                      >
                        {job.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                      Current Stage: <code>{job.currentStage}</code> · Retries: {job.retryCount}/
                      {job.maxRetries}
                      {job.errorMessage ? ` · ${job.errorMessage}` : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {job.awaitingApproval && (
                      <button
                        className="btn btn-primary"
                        onClick={() =>
                          void runAction(`Approve ${job.title}`, () => onApproveJob(job.id))
                        }
                      >
                        Approve & Continue
                      </button>
                    )}
                    {(job.status === "failed" || job.status === "paused") && (
                      <button
                        className="btn"
                        onClick={() =>
                          void runAction(`Retry ${job.title}`, () => onRetryJob(job.id))
                        }
                      >
                        Retry
                      </button>
                    )}
                    {job.projectId && (
                      <button
                        className="btn"
                        onClick={() => void onOpenProject(job.projectId!)}
                      >
                        Open Project
                      </button>
                    )}
                    {(job.status === "queued" ||
                      job.status === "running" ||
                      job.status === "awaiting_approval") && (
                      <button
                        className="btn btn-danger"
                        onClick={() =>
                          void runAction(`Cancel ${job.title}`, () => onCancelJob(job.id))
                        }
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>

                {/* 14-Stage Strip */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))",
                    gap: 6,
                    marginTop: 10
                  }}
                >
                  {job.stageResults.map((st) => {
                    const bg =
                      st.status === "completed"
                        ? "rgba(34, 197, 94, 0.16)"
                        : st.status === "recovered"
                          ? "rgba(59, 130, 246, 0.18)"
                          : st.status === "running"
                            ? "rgba(245, 158, 11, 0.22)"
                            : st.status === "failed"
                              ? "rgba(239, 68, 68, 0.2)"
                              : "rgba(255, 255, 255, 0.04)";
                    return (
                      <div
                        key={st.stage}
                        title={st.error || st.notes || st.status}
                        style={{
                          padding: "5px 7px",
                          borderRadius: 6,
                          fontSize: 11,
                          background: bg,
                          border: "1px solid var(--border)"
                        }}
                      >
                        <div style={{ fontWeight: 600 }}>{STAGE_LABELS[st.stage]}</div>
                        <div style={{ fontSize: 10, color: "var(--text-muted)" }}>
                          {st.recovered ? "recovered" : st.status}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {job.qualityReport && (
                  <div style={{ marginTop: 8, fontSize: 12, color: "var(--text-muted)" }}>
                    QC Gate:{" "}
                    <strong
                      style={{
                        color: job.qualityReport.passed ? "var(--success)" : "var(--danger)"
                      }}
                    >
                      {job.qualityReport.passed ? "PASSED" : "FAILED"}
                    </strong>{" "}
                    · {job.qualityReport.width}x{job.qualityReport.height} @{" "}
                    {job.qualityReport.fps}fps · {job.qualityReport.videoDurationSeconds}s
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 2: Automation & Cost Settings */}
      {subtab === "settings" && (
        <div className="card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Automation Mode</label>
              <select
                className="select"
                value={draftConfig.mode}
                onChange={(e) =>
                  setDraftConfig({ ...draftConfig, mode: e.target.value as AutomationMode })
                }
              >
                <option value="manual">Manual Mode (No auto-runs)</option>
                <option value="assisted">Assisted (Approve idea & package)</option>
                <option value="semi_automatic">Semi-Automatic (Approve before 3D render)</option>
                <option value="full_automation">Full Automation (Opt-in end-to-end)</option>
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Daily Video Target</label>
              <input
                type="number"
                min={1}
                max={20}
                className="input"
                value={draftConfig.dailyTargetCount}
                onChange={(e) =>
                  setDraftConfig({
                    ...draftConfig,
                    dailyTargetCount: Math.max(1, Number(e.target.value) || 1)
                  })
                }
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Target Short Duration (s)</label>
              <input
                type="number"
                min={15}
                max={60}
                className="input"
                value={draftConfig.targetDurationSeconds}
                onChange={(e) =>
                  setDraftConfig({
                    ...draftConfig,
                    targetDurationSeconds: Math.max(15, Math.min(60, Number(e.target.value) || 38))
                  })
                }
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Blender Device (CPU Default)</label>
              <select
                className="select"
                value={draftConfig.blender.device}
                onChange={(e) =>
                  setDraftConfig({
                    ...draftConfig,
                    blender: {
                      ...draftConfig.blender,
                      device: e.target.value as "CPU" | "GPU" | "AUTO"
                    }
                  })
                }
              >
                <option value="CPU">CPU (Recommended for Unattended Runs)</option>
                <option value="AUTO">AUTO</option>
                <option value="GPU">GPU (Opt-in)</option>
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Blender Samples Cap</label>
              <input
                type="number"
                min={8}
                max={256}
                className="input"
                value={draftConfig.blender.samples}
                onChange={(e) =>
                  setDraftConfig({
                    ...draftConfig,
                    blender: {
                      ...draftConfig.blender,
                      samples: Math.max(8, Number(e.target.value) || 24)
                    }
                  })
                }
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Max Concurrent Blender Processes</label>
              <input
                type="number"
                min={1}
                max={4}
                className="input"
                value={draftConfig.blender.maxConcurrentProcesses}
                onChange={(e) =>
                  setDraftConfig({
                    ...draftConfig,
                    blender: {
                      ...draftConfig.blender,
                      maxConcurrentProcesses: Math.max(1, Math.min(4, Number(e.target.value) || 1))
                    }
                  })
                }
              />
            </div>
          </div>

          {/* Local Schedule */}
          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <h4 style={{ margin: "0 0 8px" }}>Local Persistent Schedule (Runs Only While App Is Open)</h4>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={draftConfig.scheduleEnabled}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, scheduleEnabled: e.target.checked })
                  }
                />
                Enable Scheduled Generation
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={draftConfig.autoResumeInterruptedOnStartup}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      autoResumeInterruptedOnStartup: e.target.checked
                    })
                  }
                />
                Auto-resume interrupted jobs on startup
              </label>
              <label style={{ fontSize: 12 }}>
                Window:
                <input
                  type="time"
                  className="input"
                  style={{ width: 110, marginLeft: 6, marginRight: 6 }}
                  value={draftConfig.scheduleStartTime}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, scheduleStartTime: e.target.value })
                  }
                />
                to
                <input
                  type="time"
                  className="input"
                  style={{ width: 110, marginLeft: 6 }}
                  value={draftConfig.scheduleEndTime}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, scheduleEndTime: e.target.value })
                  }
                />
              </label>
              <select
                className="select"
                style={{ width: 220 }}
                value={draftConfig.missedRunPolicy}
                onChange={(e) =>
                  setDraftConfig({
                    ...draftConfig,
                    missedRunPolicy: e.target.value as "skip_missed" | "run_one_catchup"
                  })
                }
              >
                <option value="skip_missed">Missed Window: Skip</option>
                <option value="run_one_catchup">Missed Window: Run 1 Catch-Up</option>
              </select>
            </div>
            <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
              {WEEKDAY_LABELS.map((label, dayIdx) => {
                const active = draftConfig.activeDays.includes(dayIdx);
                return (
                  <button
                    key={label}
                    className={active ? "btn btn-primary btn-sm" : "btn btn-sm"}
                    onClick={() => {
                      const next = active
                        ? draftConfig.activeDays.filter((d) => d !== dayIdx)
                        : [...draftConfig.activeDays, dayIdx].sort();
                      setDraftConfig({ ...draftConfig, activeDays: next });
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Categories & Topic Preferences */}
          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <h4 style={{ margin: "0 0 8px" }}>Categories & Topic Preferences</h4>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
              {ALL_CATEGORIES.map((cat) => {
                const selected = draftConfig.categories.includes(cat);
                return (
                  <button
                    key={cat}
                    className={selected ? "btn btn-primary btn-sm" : "btn btn-sm"}
                    onClick={() => {
                      const next = selected
                        ? draftConfig.categories.filter((c) => c !== cat)
                        : [...draftConfig.categories, cat];
                      setDraftConfig({
                        ...draftConfig,
                        categories: next.length > 0 ? next : [cat]
                      });
                    }}
                  >
                    {cat}
                  </button>
                );
              })}
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={draftConfig.rotateCategories}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, rotateCategories: e.target.checked })
                  }
                />
                Rotate Categories
              </label>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                  Preferred Topics (comma-separated)
                </label>
                <input
                  className="input"
                  value={draftConfig.preferredTopics.join(", ")}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      preferredTopics: e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean)
                    })
                  }
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                  Excluded Topics / Keywords (comma-separated)
                </label>
                <input
                  className="input"
                  value={draftConfig.excludedTopics.join(", ")}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      excludedTopics: e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean)
                    })
                  }
                />
              </div>
            </div>
          </div>

          {/* TTS Cost & Resource Thresholds */}
          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <h4 style={{ margin: "0 0 8px" }}>TTS Cost Budget & Hardware Headroom</h4>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>TTS Provider</label>
                <select
                  className="select"
                  value={draftConfig.ttsProviderId}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      ttsProviderId: e.target.value as "elevenlabs" | "google_cloud"
                    })
                  }
                >
                  <option value="elevenlabs">ElevenLabs</option>
                  <option value="google_cloud">Google Cloud TTS</option>
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                  Default Voice ID{" "}
                  <button
                    className="btn btn-sm"
                    style={{ fontSize: 10, padding: "2px 6px", marginLeft: 4 }}
                    onClick={() =>
                      void onListVoices(draftConfig.ttsProviderId).then(setVoices).catch(() => undefined)
                    }
                  >
                    Load Voices
                  </button>
                </label>
                {voices.length > 0 ? (
                  <select
                    className="select"
                    value={draftConfig.ttsVoiceId}
                    onChange={(e) =>
                      setDraftConfig({ ...draftConfig, ttsVoiceId: e.target.value })
                    }
                  >
                    <option value="">First Available Voice</option>
                    {voices.map((v) => (
                      <option key={v.voiceId} value={v.voiceId}>
                        {v.name} ({v.voiceId.slice(0, 8)})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="input"
                    placeholder="Blank = auto-select first voice"
                    value={draftConfig.ttsVoiceId}
                    onChange={(e) =>
                      setDraftConfig({ ...draftConfig, ttsVoiceId: e.target.value })
                    }
                  />
                )}
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Daily TTS Char Budget</label>
                <input
                  type="number"
                  className="input"
                  value={draftConfig.dailyCharacterBudget}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      dailyCharacterBudget: Math.max(500, Number(e.target.value) || 20000)
                    })
                  }
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Per-Video Char Limit</label>
                <input
                  type="number"
                  className="input"
                  value={draftConfig.perVideoCharacterLimit}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      perVideoCharacterLimit: Math.max(300, Number(e.target.value) || 3500)
                    })
                  }
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Min Free Disk (GB)</label>
                <input
                  type="number"
                  className="input"
                  value={draftConfig.minFreeDiskGb}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      minFreeDiskGb: Math.max(1, Number(e.target.value) || 5)
                    })
                  }
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Min Free RAM (MB)</label>
                <input
                  type="number"
                  className="input"
                  value={draftConfig.minFreeMemoryMb}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      minFreeMemoryMb: Math.max(512, Number(e.target.value) || 1536)
                    })
                  }
                />
              </div>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              className="btn btn-primary"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction("Save automation settings", () => onSaveConfig(draftConfig))}
            >
              Save Automation Settings
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: Topic History */}
      {subtab === "topics" && (
        <div className="card" style={{ padding: 16 }}>
          <h4 style={{ margin: "0 0 10px" }}>Duplicate Prevention & Topic History</h4>
          {state.topicHistory.length === 0 ? (
            <p style={{ color: "var(--text-muted)", fontSize: 13 }}>No topics recorded yet.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {state.topicHistory.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    padding: "8px 10px",
                    border: "1px solid var(--border)",
                    borderRadius: 6
                  }}
                >
                  <div>
                    <strong style={{ fontSize: 13 }}>{item.title}</strong>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {item.category} · status=<code>{item.status}</code> · key=
                      <code>{item.normalizedKey}</code>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {item.status !== "rejected" ? (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          void runAction("Exclude topic", () =>
                            onUpdateTopicStatus({
                              topicId: item.id,
                              status: "rejected",
                              notes: "Excluded via Automation Studio"
                            })
                          )
                        }
                      >
                        Block / Reject
                      </button>
                    ) : (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          void runAction("Restore topic", () =>
                            onUpdateTopicStatus({
                              topicId: item.id,
                              status: "generated"
                            })
                          )
                        }
                      >
                        Allow Again
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Completed Ready-for-Publishing Videos */}
      {subtab === "ready" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 14 }}>
          {state.completedVideos.length === 0 ? (
            <div className="card" style={{ padding: 20, color: "var(--text-muted)" }}>
              No completed videos ready for publishing yet. Publishing / YouTube upload remains manual review in Phase 8.
            </div>
          ) : (
            state.completedVideos.map((item) => (
              <div key={item.jobId} className="card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: 14 }}>{item.title}</strong>
                  <span className={`badge ${item.qualityPassed ? "badge-ok" : "badge-accent"}`}>
                    {item.qualityPassed ? "QC Passed" : "Ready"}
                  </span>
                </div>
                {item.thumbnailJpgRelativePath && (
                  <img
                    alt={item.title}
                    src={`sf-media://${encodeURIComponent(item.projectId)}/${item.thumbnailJpgRelativePath.replace(/\\/g, "/").replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/")}`}
                    style={{ width: "100%", borderRadius: 6, maxHeight: 170, objectFit: "cover" }}
                  />
                )}
                {item.videoRelativePath && (
                  <video
                    controls
                    src={`sf-media://${encodeURIComponent(item.projectId)}/${item.videoRelativePath.replace(/\\/g, "/").replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/")}`}
                    style={{ width: "100%", borderRadius: 6, maxHeight: 220, background: "#000" }}
                  />
                )}
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  Category: {item.category} · Duration: {item.durationSeconds ?? "?"}s · Completed:{" "}
                  {new Date(item.completedAt).toLocaleString()}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    className="btn btn-primary"
                    onClick={() => void onNavigateToPublishing(item.projectId)}
                  >
                    Review Publishing Package
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 5: Activity Logs */}
      {subtab === "logs" && (
        <div className="card" style={{ padding: 16 }}>
          <h4 style={{ margin: "0 0 10px" }}>Automation Activity Logs</h4>
          {state.logs.length === 0 ? (
            <p style={{ color: "var(--text-muted)", fontSize: 13 }}>No automation logs yet.</p>
          ) : (
            <div style={{ maxHeight: 420, overflowY: "auto", fontFamily: "monospace", fontSize: 12 }}>
              {state.logs.map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    padding: "4px 0",
                    borderBottom: "1px solid var(--border)",
                    color:
                      entry.level === "error"
                        ? "var(--danger)"
                        : entry.level === "warn"
                          ? "#f59e0b"
                          : "var(--text-primary)"
                  }}
                >
                  [{new Date(entry.createdAt).toLocaleTimeString()}] [{entry.level.toUpperCase()}] [
                  {entry.stage}] {entry.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

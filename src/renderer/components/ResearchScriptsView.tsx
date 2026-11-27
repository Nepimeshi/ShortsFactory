import React, { useEffect, useState } from "react";
import type {
  ContentGenerationProgress,
  NarrationScript,
  ProjectContentBundle,
  ScriptSection
} from "../../shared/domainTypes.js";

interface ResearchScriptsViewProps {
  bundle: ProjectContentBundle | null;
  progress: ContentGenerationProgress | null;
  onRunResearch: (projectId: string) => Promise<void>;
  onGenerateScript: (input: {
    projectId: string;
    targetDurationSeconds: number;
    toneNotes?: string;
  }) => Promise<void>;
  onSaveScript: (projectId: string, script: NarrationScript) => Promise<void>;
  onGoToIdeas: () => void;
  onGoToStoryboard: () => void;
}

export const ResearchScriptsView: React.FC<ResearchScriptsViewProps> = ({
  bundle,
  progress,
  onRunResearch,
  onGenerateScript,
  onSaveScript,
  onGoToIdeas,
  onGoToStoryboard
}) => {
  const [targetDuration, setTargetDuration] = useState<number>(40);
  const [toneNotes, setToneNotes] = useState<string>("");
  const [draftScript, setDraftScript] = useState<NarrationScript | null>(null);
  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  useEffect(() => {
    setDraftScript(bundle?.script ?? null);
    if (bundle?.idea?.targetDurationSeconds) {
      setTargetDuration(bundle.idea.targetDurationSeconds);
    }
    setSaveNotice(null);
    setError(null);
  }, [bundle?.project.id, bundle?.script]);

  if (!bundle) {
    return (
      <div className="card">
        <h1 className="page-title" style={{ marginBottom: 8 }}>
          Research & Scripts
        </h1>
        <p style={{ color: "var(--text-secondary)" }}>
          No active project selected. Select an existing project from the Dashboard or generate and
          develop an idea first.
        </p>
        <button type="button" className="btn btn-primary" onClick={onGoToIdeas}>
          Go to Idea Generator
        </button>
      </div>
    );
  }

  const { project, research } = bundle;

  const handleResearch = async () => {
    setError(null);
    setBusyStage("research");
    try {
      await onRunResearch(project.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStage(null);
    }
  };

  const handleGenScript = async () => {
    setError(null);
    setSaveNotice(null);
    setBusyStage("script");
    try {
      await onGenerateScript({
        projectId: project.id,
        targetDurationSeconds: targetDuration,
        toneNotes: toneNotes.trim() || undefined
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStage(null);
    }
  };

  const updateSection = (idx: number, patch: Partial<ScriptSection>) => {
    if (!draftScript) return;
    const nextSections = draftScript.sections.map((s, i) =>
      i === idx ? { ...s, ...patch } : s
    );
    const fullNarrationText = nextSections.map((s) => s.narrationText.trim()).join("\n\n");
    const wordCount = fullNarrationText.split(/\s+/).filter(Boolean).length;
    const estimatedDurationSeconds = Math.round(
      nextSections.reduce((acc, s) => acc + (Number(s.durationSeconds) || 0), 0)
    );
    setDraftScript({
      ...draftScript,
      sections: nextSections,
      fullNarrationText,
      wordCount,
      estimatedDurationSeconds
    });
  };

  const handleSave = async () => {
    if (!draftScript) return;
    setError(null);
    setSaveNotice(null);
    setBusyStage("save");
    try {
      await onSaveScript(project.id, draftScript);
      setSaveNotice("Script validated and saved to 03_script/script.json and narration.txt.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStage(null);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <h1 className="page-title">Research & Scripts</h1>
            <span className="badge badge-accent">{project.name}</span>
          </div>
          <p className="page-subtitle">{project.topic}</p>
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busyStage !== null}
            onClick={() => void handleResearch()}
          >
            {busyStage === "research"
              ? "Researching..."
              : research
                ? "Re-run Research"
                : "1. Run Factual Research"}
          </button>
          {draftScript && (
            <button type="button" className="btn" onClick={onGoToStoryboard}>
              3. Open Storyboard →
            </button>
          )}
        </div>
      </div>

      {progress && (progress.stage === "research" || progress.stage === "script") && (
        <div
          className={`alert-banner ${progress.status === "failed" ? "alert-err" : ""}`}
          style={{ marginBottom: 14 }}
        >
          <strong>{progress.stage.toUpperCase()}:</strong> {progress.message}
        </div>
      )}

      {error && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      {saveNotice && (
        <div className="alert-banner" style={{ marginBottom: 14, borderColor: "var(--status-ok)" }}>
          {saveNotice}
        </div>
      )}

      {/* RESEARCH VIEWER */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <h2 className="card-title">1. Factual Research & Source Verification</h2>
          {research && (
            <span
              className={`badge ${
                research.researchStatus === "completed"
                  ? "badge-ok"
                  : research.researchStatus === "partial"
                    ? "badge-warn"
                    : "badge-err"
              }`}
            >
              Status: {research.researchStatus}
            </span>
          )}
        </div>

        {!research ? (
          <div style={{ color: "var(--text-secondary)" }}>
            Click <strong>1. Run Factual Research</strong> to have Antigravity verify claims via{" "}
            <code className="mono">search_web</code> and record authoritative sources in{" "}
            <code className="mono">01_research/research.json</code>.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {research.limitations.length > 0 && (
              <div className="alert-banner alert-warn">
                <strong>Research Limitations:</strong>
                <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
                  {research.limitations.map((lim, i) => (
                    <li key={i}>{lim}</li>
                  ))}
                </ul>
              </div>
            )}

            {research.contradictions.length > 0 && (
              <div className="alert-banner alert-err">
                <strong>Contradictions Identified:</strong>
                <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
                  {research.contradictions.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <div className="card-label" style={{ marginBottom: 8 }}>
                Verified & Uncertain Claims ({research.claims.length})
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {research.claims.map((claim) => {
                  const badgeCls =
                    claim.verificationStatus === "verified"
                      ? "badge-ok"
                      : claim.verificationStatus === "uncertain"
                        ? "badge-warn"
                        : "badge-err";
                  return (
                    <div
                      key={claim.id}
                      style={{
                        padding: 10,
                        borderRadius: "var(--radius-sm)",
                        border: "1px solid var(--border-subtle)",
                        background: "var(--bg-input)"
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <strong>{claim.claim}</strong>
                        <span className={`badge ${badgeCls}`}>{claim.verificationStatus}</span>
                      </div>
                      <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 4 }}>
                        {claim.explanation}
                      </div>
                      {claim.sourceIds.length > 0 && (
                        <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
                          Sources: {claim.sourceIds.join(", ")}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="card-label" style={{ marginBottom: 8 }}>
                Sources ({research.sources.length})
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Title / Publisher</th>
                      <th>Authority</th>
                      <th>URL</th>
                      <th>Supports</th>
                    </tr>
                  </thead>
                  <tbody>
                    {research.sources.map((src) => (
                      <tr key={src.id}>
                        <td className="mono">{src.id}</td>
                        <td>
                          <div>{src.title}</div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                            {src.publisher}
                          </div>
                        </td>
                        <td>
                          <span className="badge">{src.authorityTier}</span>
                        </td>
                        <td className="mono" style={{ maxWidth: 240, wordBreak: "break-all" }}>
                          {src.url ?? "No URL returned"}
                        </td>
                        <td style={{ fontSize: 12 }}>{src.supportsNotes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* SCRIPT GENERATOR & EDITOR */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">2. Narration Script Generator & Editor</h2>
          {draftScript && (
            <div style={{ display: "flex", gap: 6 }}>
              <span className="badge mono">{draftScript.wordCount} words</span>
              <span className="badge mono">~{draftScript.estimatedDurationSeconds}s</span>
            </div>
          )}
        </div>

        <div
          style={{
            display: "flex",
            gap: 10,
            flexWrap: "wrap",
            alignItems: "flex-end",
            marginBottom: 14
          }}
        >
          <div className="field-group" style={{ marginBottom: 0, width: 160 }}>
            <label className="field-label">Target Duration</label>
            <select
              className="select"
              value={targetDuration}
              disabled={busyStage !== null}
              onChange={(e) => setTargetDuration(Number(e.target.value))}
            >
              {[25, 30, 35, 40, 45, 50, 60].map((sec) => (
                <option key={sec} value={sec}>
                  {sec} seconds
                </option>
              ))}
            </select>
          </div>

          <div className="field-group" style={{ marginBottom: 0, flex: 1, minWidth: 220 }}>
            <label className="field-label">Tone / Pacing Notes (Optional)</label>
            <input
              className="input"
              placeholder="e.g. Crisp engineering curiosity, vivid spatial analogies"
              value={toneNotes}
              disabled={busyStage !== null}
              onChange={(e) => setToneNotes(e.target.value)}
            />
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!research || busyStage !== null}
            onClick={() => void handleGenScript()}
          >
            {busyStage === "script"
              ? "Writing Script..."
              : draftScript
                ? "Regenerate Script"
                : "Generate Script"}
          </button>
        </div>

        {!draftScript ? (
          <div style={{ color: "var(--text-muted)" }}>
            {research
              ? "Click Generate Script to create a scene-segmented narration script grounded in the verified research."
              : "Complete step 1 (Factual Research) before generating the narration script."}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Script Title</label>
              <input
                className="input"
                value={draftScript.title}
                onChange={(e) => setDraftScript({ ...draftScript, title: e.target.value })}
              />
            </div>

            {draftScript.sections.map((sec, idx) => (
              <div
                key={sec.id}
                style={{
                  padding: 12,
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-input)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span className="badge mono">Scene {sec.sectionNumber}</span>
                    <span className="badge badge-accent">{sec.role}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Duration (s):</span>
                    <input
                      type="number"
                      min={1}
                      max={45}
                      step={0.5}
                      className="input mono"
                      style={{ width: 74, padding: "4px 6px" }}
                      value={sec.durationSeconds}
                      onChange={(e) =>
                        updateSection(idx, { durationSeconds: Number(e.target.value) || 1 })
                      }
                    />
                  </div>
                </div>

                <textarea
                  className="textarea"
                  rows={2}
                  value={sec.narrationText}
                  onChange={(e) => updateSection(idx, { narrationText: e.target.value })}
                />

                <input
                  className="input"
                  style={{ fontSize: 12, color: "var(--text-secondary)" }}
                  value={sec.visualCueSummary}
                  onChange={(e) => updateSection(idx, { visualCueSummary: e.target.value })}
                  placeholder="Visual cue summary for 3D scene"
                />
              </div>
            ))}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyStage !== null}
                onClick={() => void handleSave()}
              >
                {busyStage === "save" ? "Saving..." : "Save Script Changes"}
              </button>
              <button type="button" className="btn" onClick={onGoToStoryboard}>
                Continue to Storyboard →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

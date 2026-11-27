import React, { useEffect, useState } from "react";
import type {
  ContentGenerationProgress,
  ProjectContentBundle,
  StoryboardDocument,
  StoryboardScene
} from "../../shared/domainTypes.js";

interface StoryboardViewProps {
  bundle: ProjectContentBundle | null;
  progress: ContentGenerationProgress | null;
  onGenerateStoryboard: (projectId: string) => Promise<void>;
  onSaveStoryboard: (projectId: string, storyboard: StoryboardDocument) => Promise<void>;
  onBuildPackage: (projectId: string) => Promise<void>;
  onGoToResearch: () => void;
  onGoToBlueprint?: () => void;
}

export const StoryboardView: React.FC<StoryboardViewProps> = ({
  bundle,
  progress,
  onGenerateStoryboard,
  onSaveStoryboard,
  onBuildPackage,
  onGoToResearch,
  onGoToBlueprint
}) => {
  const [draft, setDraft] = useState<StoryboardDocument | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setDraft(bundle?.storyboard ?? null);
    setError(null);
    setNotice(null);
  }, [bundle?.project.id, bundle?.storyboard]);

  if (!bundle) {
    return (
      <div className="card">
        <h1 className="page-title" style={{ marginBottom: 8 }}>
          Storyboard & Blender Production Package
        </h1>
        <p style={{ color: "var(--text-secondary)" }}>
          Select or create a project first to generate a Blender-ready 3D storyboard.
        </p>
      </div>
    );
  }

  const { project, script, productionPackage } = bundle;

  const handleGenerate = async () => {
    setError(null);
    setNotice(null);
    setBusy("generate");
    try {
      await onGenerateStoryboard(project.id);
      setNotice("Storyboard generated and validated production.json saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async () => {
    if (!draft) return;
    setError(null);
    setNotice(null);
    setBusy("save");
    try {
      await onSaveStoryboard(project.id, draft);
      setNotice("Storyboard & production.json validated and saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleExportPackage = async () => {
    setError(null);
    setNotice(null);
    setBusy("package");
    try {
      await onBuildPackage(project.id);
      setNotice("Validated and exported production.json (schema v2.0.0).");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const updateScene = (idx: number, patch: Partial<StoryboardScene>) => {
    if (!draft) return;
    const scenes = draft.scenes.map((sc, i) => (i === idx ? { ...sc, ...patch } : sc));
    const totalDurationSeconds = Number(
      scenes.reduce((acc, s) => acc + (Number(s.durationSeconds) || 0), 0).toFixed(2)
    );
    setDraft({ ...draft, scenes, totalDurationSeconds });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <h1 className="page-title">Storyboard & Production Package</h1>
            <span className="badge badge-accent">{project.name}</span>
          </div>
          <p className="page-subtitle">
            Concrete Blender-producible 3D scenes, object geometry, camera paths, and versioned{" "}
            <code className="mono">production.json</code>.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {!script && (
            <button type="button" className="btn" onClick={onGoToResearch}>
              ← Complete Script First
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!script || busy !== null}
            onClick={() => void handleGenerate()}
          >
            {busy === "generate"
              ? "Generating Storyboard..."
              : draft
                ? "Regenerate Storyboard"
                : "Generate Storyboard"}
          </button>
          {draft && (
            <>
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                onClick={() => void handleSave()}
              >
                {busy === "save" ? "Saving..." : "Save Storyboard"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy !== null || !bundle.research}
                onClick={() => void handleExportPackage()}
              >
                Validate & Export production.json
              </button>
              {onGoToBlueprint && (
                <button type="button" className="btn btn-primary" onClick={onGoToBlueprint}>
                  Animation Blueprint →
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {progress?.stage === "storyboard" && (
        <div
          className={`alert-banner ${progress.status === "failed" ? "alert-err" : ""}`}
          style={{ marginBottom: 14 }}
        >
          <strong>STORYBOARD:</strong> {progress.message}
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

      {!draft ? (
        <div className="card" style={{ color: "var(--text-secondary)" }}>
          {script
            ? "Click Generate Storyboard to translate your narration sections into concrete 3D Blender scenes and export production.json."
            : "Generate and save a narration script in Research & Scripts before creating the storyboard."}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span className="badge badge-ok">{draft.scenes.length} Scenes</span>
              <span className="badge mono">Total: {draft.totalDurationSeconds}s</span>
              <span className="badge mono">Schema v{draft.schemaVersion}</span>
            </div>
            {productionPackage && (
              <span className="badge badge-ok">
                production.json validated ({productionPackage.objectSpecifications.length} 3D objects)
              </span>
            )}
          </div>

          {draft.scenes.map((scene, idx) => (
            <div key={`${scene.sceneNumber}-${idx}`} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <strong>Scene {scene.sceneNumber}</strong>
                  <span className="badge mono">{scene.sectionId}</span>
                  <span className="badge mono">{scene.durationSeconds}s</span>
                </div>
                <span className="badge">{scene.transition}</span>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label">Narration Segment</label>
                <textarea
                  className="textarea"
                  rows={2}
                  value={scene.narrationSegment}
                  onChange={(e) => updateScene(idx, { narrationSegment: e.target.value })}
                />
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label">Blender Visual Description</label>
                <textarea
                  className="textarea"
                  rows={2}
                  value={scene.visualDescription}
                  onChange={(e) => updateScene(idx, { visualDescription: e.target.value })}
                />
              </div>

              <div className="grid-two" style={{ marginBottom: 0 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Animation Instructions</label>
                  <textarea
                    className="textarea"
                    rows={2}
                    value={scene.animationInstructions}
                    onChange={(e) => updateScene(idx, { animationInstructions: e.target.value })}
                  />
                </div>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Lighting & Transition</label>
                  <textarea
                    className="textarea"
                    rows={2}
                    value={scene.lighting}
                    onChange={(e) => updateScene(idx, { lighting: e.target.value })}
                  />
                </div>
              </div>

              <div
                style={{
                  padding: 10,
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-input)",
                  border: "1px solid var(--border-subtle)",
                  fontSize: 12
                }}
              >
                <strong>Camera ({scene.camera.lensMm}mm):</strong> {scene.camera.movement} —{" "}
                <span className="mono">
                  [{scene.camera.startPosition.join(", ")}] → [{scene.camera.endPosition.join(", ")}]
                  {" "}lookAt [{scene.camera.lookAt.join(", ")}]
                </span>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Object</th>
                      <th>Role</th>
                      <th>Geometry</th>
                      <th>Pos (m)</th>
                      <th>Size (m)</th>
                      <th>Material</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scene.requiredObjects.map((obj, oIdx) => (
                      <tr key={oIdx}>
                        <td className="mono">{obj.name}</td>
                        <td>
                          <span className="badge">{obj.role}</span>
                        </td>
                        <td className="mono">{obj.geometryType}</td>
                        <td className="mono">[{obj.positionMeters.join(", ")}]</td>
                        <td className="mono">[{obj.dimensionsMeters.join(", ")}]</td>
                        <td>{obj.materialAppearance}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {scene.sfxSuggestions.length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>SFX:</span>
                  {scene.sfxSuggestions.map((sfx, sIdx) => (
                    <span key={sIdx} className="badge">
                      {sfx}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}

          {productionPackage && (
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">
                  Blender Production Package (<code>production.json</code>)
                </h2>
                <span className="badge badge-ok">Schema v{productionPackage.schemaVersion} Validated</span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                <span className="badge mono">
                  {productionPackage.renderingSettings.resolutionX}x
                  {productionPackage.renderingSettings.resolutionY} @{" "}
                  {productionPackage.renderingSettings.fps}fps
                </span>
                <span className="badge mono">{productionPackage.renderingSettings.engine}</span>
                <span className="badge mono">
                  {productionPackage.objectSpecifications.length} Objects
                </span>
                <span className="badge mono">
                  {productionPackage.animationTimings.length} Scene Timings
                </span>
              </div>
              <details>
                <summary style={{ cursor: "pointer", fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Inspect full production.json payload
                </summary>
                <pre className="diff-box" style={{ maxHeight: 340, marginTop: 8 }}>
                  {JSON.stringify(productionPackage, null, 2)}
                </pre>
              </details>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

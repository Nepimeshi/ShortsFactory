import React, { useEffect, useState } from "react";
import type {
  AnimationBlueprintDocument,
  AnimationBlueprintShot,
  AnimationEasingBehavior,
  AssetRegistryDocument,
  BlueprintValidationReport,
  ContentGenerationProgress,
  PersistentAssetRecord,
  ProjectContentBundle,
  VisualStyleBible,
  VisualStylePreset
} from "../../shared/domainTypes.js";

interface AnimationBlueprintViewProps {
  bundle: ProjectContentBundle | null;
  progress: ContentGenerationProgress | null;
  stylePresets: VisualStylePreset[];
  onGenerateBlueprint: (input: {
    projectId: string;
    stylePresetId?: string | null;
    useAi?: boolean;
  }) => Promise<AnimationBlueprintDocument>;
  onSaveBlueprint: (
    projectId: string,
    blueprint: AnimationBlueprintDocument
  ) => Promise<AnimationBlueprintDocument>;
  onApproveBlueprint: (projectId: string) => Promise<AnimationBlueprintDocument>;
  onValidateBlueprint: (projectId: string) => Promise<BlueprintValidationReport>;
  onSaveStyleBible: (
    projectId: string,
    styleBible: VisualStyleBible
  ) => Promise<VisualStyleBible>;
  onSaveStylePreset: (preset: VisualStylePreset) => Promise<VisualStylePreset[]>;
  onDeleteStylePreset: (presetId: string) => Promise<VisualStylePreset[]>;
  onSaveAssetRegistry: (
    projectId: string,
    registry: AssetRegistryDocument
  ) => Promise<AssetRegistryDocument>;
  onGoToStoryboard: () => void;
  onGoToSceneBuilder: () => void;
}

type SubTab = "shots" | "style" | "assets" | "validation";

function formatVec3(v: [number, number, number]): string {
  return `${v[0].toFixed(2)}, ${v[1].toFixed(2)}, ${v[2].toFixed(2)}`;
}

function parseLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const AnimationBlueprintView: React.FC<AnimationBlueprintViewProps> = ({
  bundle,
  progress,
  stylePresets,
  onGenerateBlueprint,
  onSaveBlueprint,
  onApproveBlueprint,
  onValidateBlueprint,
  onSaveStyleBible,
  onSaveStylePreset,
  onDeleteStylePreset,
  onSaveAssetRegistry,
  onGoToStoryboard,
  onGoToSceneBuilder
}) => {
  const [subTab, setSubTab] = useState<SubTab>("shots");
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [blueprintDraft, setBlueprintDraft] = useState<AnimationBlueprintDocument | null>(null);
  const [styleDraft, setStyleDraft] = useState<VisualStyleBible | null>(null);
  const [registryDraft, setRegistryDraft] = useState<AssetRegistryDocument | null>(null);
  const [expandedShotIds, setExpandedShotIds] = useState<Record<string, boolean>>({});
  const [newPresetName, setNewPresetName] = useState<string>("");
  const [newPresetDesc, setNewPresetDesc] = useState<string>("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setBlueprintDraft(bundle?.animationBlueprint ?? null);
    setStyleDraft(bundle?.visualStyleBible ?? null);
    setRegistryDraft(bundle?.assetRegistry ?? null);
    setSelectedPresetId(bundle?.visualStyleBible?.presetId ?? stylePresets[0]?.id ?? "");
    setError(null);
    setNotice(null);
  }, [
    bundle?.project.id,
    bundle?.animationBlueprint,
    bundle?.visualStyleBible,
    bundle?.assetRegistry,
    stylePresets
  ]);

  if (!bundle) {
    return (
      <div className="card">
        <h1 className="page-title" style={{ marginBottom: 8 }}>
          AI Animation Director & Blueprint
        </h1>
        <p style={{ color: "var(--text-secondary)" }}>
          Select or create a project first to generate a frame-accurate Animation Blueprint,
          Visual Style Bible, and Persistent Asset Registry.
        </p>
      </div>
    );
  }

  const { project, storyboard } = bundle;
  const validation = blueprintDraft?.validation ?? null;
  const isApproved = blueprintDraft?.approvalStatus === "approved";

  const handleGenerate = async (useAi: boolean) => {
    setError(null);
    setNotice(null);
    setBusy(useAi ? "generate-ai" : "generate-fast");
    try {
      const bp = await onGenerateBlueprint({
        projectId: project.id,
        stylePresetId: selectedPresetId || undefined,
        useAi
      });
      setBlueprintDraft(bp);
      setNotice(
        useAi
          ? `AI Animation Director generated ${bp.shots.length} shots (${bp.validation.valid ? "VALID" : `${bp.validation.errors.length} validation error(s)`}).`
          : `Synthesized deterministic blueprint (${bp.shots.length} shots, ${bp.validation.valid ? "VALID" : `${bp.validation.errors.length} error(s)`}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSaveBlueprint = async () => {
    if (!blueprintDraft) return;
    setError(null);
    setNotice(null);
    setBusy("save-bp");
    try {
      const saved = await onSaveBlueprint(project.id, blueprintDraft);
      setBlueprintDraft(saved);
      setNotice(
        saved.validation.valid
          ? "Blueprint saved and passed validation. Ready for approval."
          : `Blueprint saved with ${saved.validation.errors.length} validation error(s).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleValidate = async () => {
    setError(null);
    setNotice(null);
    setBusy("validate");
    try {
      const report = await onValidateBlueprint(project.id);
      if (blueprintDraft) {
        setBlueprintDraft({ ...blueprintDraft, validation: report });
      }
      setNotice(
        report.valid
          ? `Validation passed (${report.warnings.length} warning(s)).`
          : `Validation found ${report.errors.length} error(s) and ${report.warnings.length} warning(s).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleApprove = async () => {
    setError(null);
    setNotice(null);
    setBusy("approve");
    try {
      if (blueprintDraft) {
        await onSaveBlueprint(project.id, blueprintDraft);
      }
      const approved = await onApproveBlueprint(project.id);
      setBlueprintDraft(approved);
      setNotice("Animation Blueprint approved and synced into production.json for Blender.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleApplyPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const preset = stylePresets.find((p) => p.id === presetId);
    if (!preset) return;
    const { id: _id, isBuiltIn: _isBuiltIn, description: _desc, ...bibleFields } = preset;
    const nextBible: VisualStyleBible = {
      ...bibleFields,
      presetId: preset.id,
      presetName: preset.presetName,
      updatedAt: new Date().toISOString()
    };
    setStyleDraft(nextBible);
    setNotice(`Loaded preset "${preset.presetName}" into editor. Click "Save Style Bible" to apply.`);
  };

  const handleSaveStyle = async () => {
    if (!styleDraft) return;
    setError(null);
    setNotice(null);
    setBusy("save-style");
    try {
      const saved = await onSaveStyleBible(project.id, styleDraft);
      setStyleDraft(saved);
      setNotice("Visual Style Bible saved to project and synced into production.json.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSaveAsPreset = async () => {
    if (!styleDraft || !newPresetName.trim()) {
      setError("Enter a preset name before saving a reusable Visual Style Preset.");
      return;
    }
    setError(null);
    setNotice(null);
    setBusy("save-preset");
    try {
      const slug = newPresetName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const preset: VisualStylePreset = {
        ...styleDraft,
        id: `custom-${slug || Date.now()}`,
        presetId: `custom-${slug || Date.now()}`,
        presetName: newPresetName.trim(),
        description:
          newPresetDesc.trim() || `Custom visual style preset (${styleDraft.overallVisualStyle}).`,
        isBuiltIn: false,
        updatedAt: new Date().toISOString()
      };
      await onSaveStylePreset(preset);
      setNewPresetName("");
      setNewPresetDesc("");
      setSelectedPresetId(preset.id);
      setNotice(`Saved reusable style preset "${preset.presetName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleDeletePreset = async (presetId: string) => {
    setError(null);
    setNotice(null);
    setBusy("delete-preset");
    try {
      await onDeleteStylePreset(presetId);
      setNotice("Deleted custom style preset.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSaveRegistry = async () => {
    if (!registryDraft) return;
    setError(null);
    setNotice(null);
    setBusy("save-registry");
    try {
      const saved = await onSaveAssetRegistry(project.id, registryDraft);
      setRegistryDraft(saved);
      setNotice(`Saved Persistent Asset Registry (${saved.assets.length} persistent assets).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const updateShot = (shotIdx: number, patch: Partial<AnimationBlueprintShot>) => {
    if (!blueprintDraft) return;
    const shots = blueprintDraft.shots.map((s, idx) =>
      idx === shotIdx ? { ...s, ...patch } : s
    );
    setBlueprintDraft({
      ...blueprintDraft,
      approvalStatus: "draft",
      shots
    });
  };

  const updateAsset = (assetIdx: number, patch: Partial<PersistentAssetRecord>) => {
    if (!registryDraft) return;
    const assets = registryDraft.assets.map((a, idx) =>
      idx === assetIdx ? { ...a, ...patch } : a
    );
    setRegistryDraft({ ...registryDraft, assets });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
            <h1 className="page-title">AI Animation Director</h1>
            <span className="badge badge-accent">{project.name}</span>
            {blueprintDraft && (
              <span className={`badge ${isApproved ? "badge-ok" : "badge-warn"}`}>
                {isApproved ? "APPROVED" : "DRAFT"}
              </span>
            )}
            {validation && (
              <span className={`badge ${validation.valid ? "badge-ok" : "badge-err"}`}>
                {validation.valid
                  ? `VALID (${validation.warnings.length} warn)`
                  : `${validation.errors.length} ERROR(S)`}
              </span>
            )}
          </div>
          <p className="page-subtitle">
            Frame-accurate Animation Blueprint, Visual Style Bible, Persistent Asset Registry, and
            pre-Blender validation.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {!storyboard && (
            <button type="button" className="btn" onClick={onGoToStoryboard}>
              ← Create Storyboard First
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!storyboard || busy !== null}
            onClick={() => void handleGenerate(true)}
          >
            {busy === "generate-ai" ? "Directing with AI..." : "Generate with AI Director"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!storyboard || busy !== null}
            onClick={() => void handleGenerate(false)}
          >
            {busy === "generate-fast" ? "Synthesizing..." : "Synthesize from Storyboard"}
          </button>
          {blueprintDraft && (
            <>
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                onClick={() => void handleValidate()}
              >
                Validate Plan
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                onClick={() => void handleSaveBlueprint()}
              >
                {busy === "save-bp" ? "Saving..." : "Save Edits"}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null || !validation?.valid}
                onClick={() => void handleApprove()}
                title={
                  validation?.valid
                    ? "Approve blueprint for Blender scene generation"
                    : "Fix validation errors before approving"
                }
              >
                {isApproved ? "Approved ✓" : "Approve Blueprint"}
              </button>
              <button type="button" className="btn" onClick={onGoToSceneBuilder}>
                3D Scene Builder →
              </button>
            </>
          )}
        </div>
      </div>

      {progress?.stage === "blueprint" && (
        <div
          className={`alert-banner ${progress.status === "failed" ? "alert-err" : ""}`}
          style={{ marginBottom: 14 }}
        >
          <strong>ANIMATION DIRECTOR:</strong> {progress.message}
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

      {/* Sub-navigation bar */}
      <div className="card" style={{ marginBottom: 14, padding: "10px 14px" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className={`btn btn-sm ${subTab === "shots" ? "btn-primary" : ""}`}
              onClick={() => setSubTab("shots")}
            >
              Shot Blueprint ({blueprintDraft?.shots.length ?? 0})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${subTab === "style" ? "btn-primary" : ""}`}
              onClick={() => setSubTab("style")}
            >
              Visual Style Bible ({stylePresets.length} presets)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${subTab === "assets" ? "btn-primary" : ""}`}
              onClick={() => setSubTab("assets")}
            >
              Persistent Asset Registry ({registryDraft?.assets.length ?? 0})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${subTab === "validation" ? "btn-primary" : ""}`}
              onClick={() => setSubTab("validation")}
            >
              Validation ({validation ? `${validation.errors.length}E / ${validation.warnings.length}W` : "—"})
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>Style Preset:</span>
            <select
              className="select"
              style={{ minWidth: 210 }}
              value={selectedPresetId}
              onChange={(e) => handleApplyPreset(e.target.value)}
            >
              {stylePresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.presetName} {p.isBuiltIn ? "(Built-in)" : "(Custom)"}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* TAB 1: SHOT SEQUENCE BLUEPRINT */}
      {subTab === "shots" && (
        <div>
          {!blueprintDraft ? (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>No Animation Blueprint Yet</h3>
              <p style={{ color: "var(--text-secondary)" }}>
                Choose a Visual Style Preset above, then click{" "}
                <strong>Generate with AI Director</strong> (uses Antigravity ACP) or{" "}
                <strong>Synthesize from Storyboard</strong> (fast deterministic compiler) to create
                a frame-accurate shot plan before building Blender scenes.
              </p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="card" style={{ padding: "10px 14px" }}>
                <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
                  <span>
                    <strong>Shots:</strong> {blueprintDraft.shots.length}
                  </span>
                  <span>
                    <strong>Total Frames:</strong> {blueprintDraft.totalFrames} @ {blueprintDraft.fps} fps (
                    {blueprintDraft.totalDurationSeconds.toFixed(1)}s)
                  </span>
                  <span>
                    <strong>Style Preset:</strong>{" "}
                    <code className="mono">{blueprintDraft.stylePresetName}</code>
                  </span>
                  <span>
                    <strong>Style:</strong> {styleDraft?.presetName ?? styleDraft?.overallVisualStyle ?? "Custom"}
                  </span>
                </div>
              </div>

              {blueprintDraft.shots.map((shot, idx) => {
                const expanded = Boolean(expandedShotIds[shot.shotId]);
                return (
                  <div key={shot.shotId} className="card">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 10,
                        flexWrap: "wrap"
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span className="badge badge-accent mono">{shot.shotId}</span>
                        <strong>
                          Scene {shot.sceneNumber} — Frames {shot.startFrame}–{shot.endFrame} (
                          {shot.durationSeconds.toFixed(1)}s)
                        </strong>
                        <span
                          className={`badge ${
                            shot.scaleRepresentation === "literal_physical_scale"
                              ? "badge-ok"
                              : "badge-warn"
                          }`}
                        >
                          {shot.scaleRepresentation}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          setExpandedShotIds((prev) => ({
                            ...prev,
                            [shot.shotId]: !prev[shot.shotId]
                          }))
                        }
                      >
                        {expanded
                          ? "Hide Object Keyframes"
                          : `Inspect ${shot.objectPlans.length} Object Plan(s)`}
                      </button>
                    </div>

                    <div style={{ fontSize: 13, marginBottom: 10, color: "var(--text-secondary)" }}>
                      <strong>Narration:</strong> “{shot.narrationSegment}”
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                        gap: 10,
                        marginBottom: 10
                      }}
                    >
                      <div className="field">
                        <label className="field-label">Visual Purpose</label>
                        <input
                          className="input"
                          value={shot.visualPurpose}
                          onChange={(e) => updateShot(idx, { visualPurpose: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">Main Action</label>
                        <input
                          className="input"
                          value={shot.mainAction}
                          onChange={(e) => updateShot(idx, { mainAction: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">Secondary Movement</label>
                        <input
                          className="input"
                          value={shot.secondaryMovement}
                          onChange={(e) => updateShot(idx, { secondaryMovement: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">Movement Path & Timing</label>
                        <input
                          className="input"
                          value={shot.movementPathAndTiming}
                          onChange={(e) => updateShot(idx, { movementPathAndTiming: e.target.value })}
                        />
                      </div>
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                        gap: 10,
                        marginBottom: 10
                      }}
                    >
                      <div className="field">
                        <label className="field-label">Camera Movement & Angle</label>
                        <input
                          className="input"
                          value={shot.camera.movementType}
                          onChange={(e) =>
                            updateShot(idx, {
                              camera: { ...shot.camera, movementType: e.target.value }
                            })
                          }
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">Focal Length (mm)</label>
                        <input
                          className="input mono"
                          type="number"
                          min={16}
                          max={200}
                          value={shot.camera.lensMm}
                          onChange={(e) =>
                            updateShot(idx, {
                              camera: { ...shot.camera, lensMm: Number(e.target.value) || 50 }
                            })
                          }
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">Camera Easing</label>
                        <select
                          className="select"
                          value={shot.camera.easing}
                          onChange={(e) =>
                            updateShot(idx, {
                              camera: {
                                ...shot.camera,
                                easing: e.target.value as AnimationEasingBehavior
                              }
                            })
                          }
                        >
                          <option value="ease_in_out">ease_in_out</option>
                          <option value="ease_in">ease_in</option>
                          <option value="ease_out">ease_out</option>
                          <option value="linear_constant_speed">linear_constant_speed</option>
                          <option value="stepped_hold">stepped_hold</option>
                        </select>
                      </div>
                      <div className="field">
                        <label className="field-label">Entry / Exit Transitions</label>
                        <div style={{ display: "flex", gap: 6 }}>
                          <input
                            className="input"
                            value={shot.entryTransition}
                            onChange={(e) => updateShot(idx, { entryTransition: e.target.value })}
                            placeholder="Entry"
                          />
                          <input
                            className="input"
                            value={shot.exitTransition}
                            onChange={(e) => updateShot(idx, { exitTransition: e.target.value })}
                            placeholder="Exit"
                          />
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                        gap: 10,
                        marginBottom: 10
                      }}
                    >
                      <div className="field">
                        <label className="field-label">Physical & Scientific Constraints (1 per line)</label>
                        <textarea
                          className="textarea"
                          rows={2}
                          value={shot.physicalAndScientificConstraints.join("\n")}
                          onChange={(e) =>
                            updateShot(idx, {
                              physicalAndScientificConstraints: parseLines(e.target.value)
                            })
                          }
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">Must Never Happen (1 per line)</label>
                        <textarea
                          className="textarea"
                          rows={2}
                          value={shot.mustNeverHappen.join("\n")}
                          onChange={(e) =>
                            updateShot(idx, { mustNeverHappen: parseLines(e.target.value) })
                          }
                        />
                      </div>
                    </div>

                    <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: expanded ? 10 : 0 }}>
                      <strong>Required Persistent Assets:</strong>{" "}
                      {shot.requiredAssetIds.map((id) => (
                        <span key={id} className="badge mono" style={{ marginRight: 6 }}>
                          {id}
                        </span>
                      ))}
                      <span style={{ marginLeft: 8 }}>
                        <strong>Camera:</strong> ({formatVec3(shot.camera.startPositionMeters)}) → (
                        {formatVec3(shot.camera.endPositionMeters)})
                      </span>
                    </div>

                    {expanded && (
                      <div style={{ marginTop: 10, overflowX: "auto" }}>
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                          <thead>
                            <tr style={{ borderBottom: "1px solid var(--border-subtle)", textAlign: "left" }}>
                              <th style={{ padding: 6 }}>Asset ID</th>
                              <th style={{ padding: 6 }}>Object</th>
                              <th style={{ padding: 6 }}>Start → End Pos (m)</th>
                              <th style={{ padding: 6 }}>Rot (deg)</th>
                              <th style={{ padding: 6 }}>Technique / Easing</th>
                              <th style={{ padding: 6 }}>Parent / Constraint</th>
                            </tr>
                          </thead>
                          <tbody>
                            {shot.objectPlans.map((plan) => (
                              <tr
                                key={plan.assetId}
                                style={{ borderBottom: "1px solid var(--border-subtle)" }}
                              >
                                <td className="mono" style={{ padding: 6 }}>
                                  {plan.assetId}
                                </td>
                                <td style={{ padding: 6 }}>{plan.objectName}</td>
                                <td className="mono" style={{ padding: 6 }}>
                                  [{formatVec3(plan.startPositionMeters)}] → [
                                  {formatVec3(plan.endPositionMeters)}]
                                </td>
                                <td className="mono" style={{ padding: 6 }}>
                                  [{formatVec3(plan.startRotationEulerDeg)}] → [
                                  {formatVec3(plan.endRotationEulerDeg)}]
                                </td>
                                <td className="mono" style={{ padding: 6 }}>
                                  {plan.technique} / {plan.easing}
                                </td>
                                <td className="mono" style={{ padding: 6 }}>
                                  {plan.parentAssetId ? `parent:${plan.parentAssetId}` : "—"}
                                  {plan.constraintType && plan.constraintTargetAssetId
                                    ? ` | ${plan.constraintType}→${plan.constraintTargetAssetId}`
                                    : ""}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: VISUAL STYLE BIBLE & PRESETS */}
      {subTab === "style" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {!styleDraft ? (
            <div className="card">
              <p style={{ color: "var(--text-secondary)" }}>
                Select a preset from the dropdown above or generate an Animation Blueprint to
                initialize this project&apos;s Visual Style Bible.
              </p>
            </div>
          ) : (
            <>
              <div className="card">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 12
                  }}
                >
                  <h3 style={{ margin: 0 }}>Project Visual Style Bible</h3>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy !== null}
                    onClick={() => void handleSaveStyle()}
                  >
                    {busy === "save-style" ? "Saving..." : "Save Style Bible to Project"}
                  </button>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                    gap: 12
                  }}
                >
                  <div className="field">
                    <label className="field-label">Overall Visual Style</label>
                    <input
                      className="input"
                      value={styleDraft.overallVisualStyle}
                      onChange={(e) =>
                        setStyleDraft({ ...styleDraft, overallVisualStyle: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">Lighting Style</label>
                    <input
                      className="input"
                      value={styleDraft.lightingStyle}
                      onChange={(e) =>
                        setStyleDraft({ ...styleDraft, lightingStyle: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">Material Characteristics</label>
                    <input
                      className="input"
                      value={styleDraft.materialCharacteristics}
                      onChange={(e) =>
                        setStyleDraft({ ...styleDraft, materialCharacteristics: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">Camera Language</label>
                    <input
                      className="input"
                      value={styleDraft.cameraLanguage}
                      onChange={(e) =>
                        setStyleDraft({ ...styleDraft, cameraLanguage: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">Environment Design</label>
                    <input
                      className="input"
                      value={styleDraft.environmentDesign}
                      onChange={(e) =>
                        setStyleDraft({ ...styleDraft, environmentDesign: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">Background Style</label>
                    <input
                      className="input"
                      value={styleDraft.backgroundStyle}
                      onChange={(e) =>
                        setStyleDraft({ ...styleDraft, backgroundStyle: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">Object Proportions</label>
                    <input
                      className="input"
                      value={styleDraft.objectProportions}
                      onChange={(e) =>
                        setStyleDraft({ ...styleDraft, objectProportions: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">Level of Realism</label>
                    <input
                      className="input"
                      value={styleDraft.levelOfRealism}
                      onChange={(e) =>
                        setStyleDraft({ ...styleDraft, levelOfRealism: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <label className="field-label">Color Palette</label>
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6 }}>
                    {(
                      [
                        ["primaryHex", "Primary"],
                        ["secondaryHex", "Secondary"],
                        ["accentHex", "Accent"],
                        ["neutralHex", "Neutral"],
                        ["backgroundHex", "Background"]
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <input
                          type="color"
                          value={styleDraft.colorPalette[key]}
                          onChange={(e) =>
                            setStyleDraft({
                              ...styleDraft,
                              colorPalette: { ...styleDraft.colorPalette, [key]: e.target.value }
                            })
                          }
                        />
                        <span style={{ fontSize: 12 }}>
                          {label}: <code className="mono">{styleDraft.colorPalette[key]}</code>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                    gap: 12,
                    marginTop: 14
                  }}
                >
                  <div className="field">
                    <label className="field-label">Exposure EV</label>
                    <input
                      className="input mono"
                      type="number"
                      step={0.1}
                      value={styleDraft.contrastAndExposure.exposure}
                      onChange={(e) =>
                        setStyleDraft({
                          ...styleDraft,
                          contrastAndExposure: {
                            ...styleDraft.contrastAndExposure,
                            exposure: Number(e.target.value) || 0
                          }
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">AgX Contrast Look</label>
                    <input
                      className="input"
                      value={styleDraft.contrastAndExposure.contrastLook}
                      onChange={(e) =>
                        setStyleDraft({
                          ...styleDraft,
                          contrastAndExposure: {
                            ...styleDraft.contrastAndExposure,
                            contrastLook: e.target.value
                          }
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">Key-to-Fill Ratio</label>
                    <input
                      className="input"
                      value={styleDraft.contrastAndExposure.keyToFillRatio}
                      onChange={(e) =>
                        setStyleDraft({
                          ...styleDraft,
                          contrastAndExposure: {
                            ...styleDraft.contrastAndExposure,
                            keyToFillRatio: e.target.value
                          }
                        })
                      }
                    />
                  </div>
                </div>
              </div>

              {/* Reusable Style Presets */}
              <div className="card">
                <h3 style={{ marginTop: 0 }}>Save as Reusable Style Preset</h3>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div className="field" style={{ flex: 1, minWidth: 200 }}>
                    <label className="field-label">Preset Name</label>
                    <input
                      className="input"
                      placeholder="e.g. Forensic Lab Cutaway"
                      value={newPresetName}
                      onChange={(e) => setNewPresetName(e.target.value)}
                    />
                  </div>
                  <div className="field" style={{ flex: 2, minWidth: 260 }}>
                    <label className="field-label">Description</label>
                    <input
                      className="input"
                      placeholder="Short description of when to reuse this visual style"
                      value={newPresetDesc}
                      onChange={(e) => setNewPresetDesc(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy !== null}
                    onClick={() => void handleSaveAsPreset()}
                  >
                    Save Reusable Preset
                  </button>
                </div>

                {stylePresets.some((p) => !p.isBuiltIn) && (
                  <div style={{ marginTop: 14 }}>
                    <div className="field-label" style={{ marginBottom: 6 }}>
                      Saved Custom Presets
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {stylePresets
                        .filter((p) => !p.isBuiltIn)
                        .map((preset) => (
                          <div
                            key={preset.id}
                            className="badge"
                            style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px" }}
                          >
                            <span>{preset.presetName}</span>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => handleApplyPreset(preset.id)}
                            >
                              Apply
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void handleDeletePreset(preset.id)}
                            >
                              Delete
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: PERSISTENT ASSET REGISTRY */}
      {subTab === "assets" && (
        <div className="card">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 12
            }}
          >
            <h3 style={{ margin: 0 }}>Persistent Asset Registry</h3>
            {registryDraft && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => void handleSaveRegistry()}
              >
                {busy === "save-registry" ? "Saving..." : "Save Asset Registry"}
              </button>
            )}
          </div>

          {!registryDraft || registryDraft.assets.length === 0 ? (
            <p style={{ color: "var(--text-secondary)" }}>
              Generate an Animation Blueprint first to populate the Persistent Asset Registry.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {registryDraft.assets.map((asset, idx) => (
                <div
                  key={asset.assetId}
                  style={{
                    border: "1px solid var(--border-subtle)",
                    borderRadius: 8,
                    padding: 12
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                      marginBottom: 8
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="badge badge-accent mono">{asset.assetId}</span>
                      <strong>{asset.objectName}</strong>
                      <span className="badge mono">{asset.geometryType}</span>
                      <span className="badge">{asset.role}</span>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      Scenes: <strong>{asset.sceneNumbers.join(", ")}</strong> • Dims:{" "}
                      <code className="mono">[{formatVec3(asset.dimensionsMeters)}]m</code>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                      gap: 10
                    }}
                  >
                    <div className="field">
                      <label className="field-label">Description</label>
                      <input
                        className="input"
                        value={asset.description}
                        onChange={(e) => updateAsset(idx, { description: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label">Material Definition</label>
                      <input
                        className="input"
                        value={asset.materialDefinition}
                        onChange={(e) => updateAsset(idx, { materialDefinition: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label">Reference Image Path (optional)</label>
                      <input
                        className="input mono"
                        placeholder="06_assets/refs/example.png"
                        value={asset.referenceImagePath ?? ""}
                        onChange={(e) =>
                          updateAsset(idx, {
                            referenceImagePath: e.target.value.trim() || null
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: VALIDATION REPORT */}
      {subTab === "validation" && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Pre-Blender Validation Report</h3>
          {!validation ? (
            <p style={{ color: "var(--text-secondary)" }}>
              No validation report available yet. Generate a blueprint first.
            </p>
          ) : (
            <div>
              <div style={{ marginBottom: 12 }}>
                <span className={`badge ${validation.valid ? "badge-ok" : "badge-err"}`}>
                  {validation.valid ? "VALID — READY FOR BLENDER" : "INVALID — BLOCKED BEFORE BLENDER"}
                </span>
                <span style={{ marginLeft: 10, fontSize: 12, color: "var(--text-secondary)" }}>
                  Checked at {new Date(validation.checkedAt).toLocaleString()}
                </span>
              </div>

              {validation.errors.length === 0 && validation.warnings.length === 0 && (
                <p style={{ color: "var(--status-ok)" }}>
                  All shot timing, asset references, camera instructions, transitions, dependencies,
                  and continuity checks passed with zero issues.
                </p>
              )}

              {validation.errors.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <h4 style={{ color: "var(--status-err)", marginBottom: 6 }}>
                    Blocking Errors ({validation.errors.length})
                  </h4>
                  {validation.errors.map((issue, idx) => (
                    <div
                      key={`${issue.code}-${idx}`}
                      className="alert-banner alert-err"
                      style={{ marginBottom: 6 }}
                    >
                      <strong className="mono">{issue.code}</strong>
                      {issue.shotId ? ` [${issue.shotId}]` : ""}
                      {issue.assetId ? ` (${issue.assetId})` : ""}: {issue.message}
                    </div>
                  ))}
                </div>
              )}

              {validation.warnings.length > 0 && (
                <div>
                  <h4 style={{ color: "var(--status-warn)", marginBottom: 6 }}>
                    Warnings ({validation.warnings.length})
                  </h4>
                  {validation.warnings.map((issue, idx) => (
                    <div
                      key={`${issue.code}-${idx}`}
                      className="alert-banner"
                      style={{ marginBottom: 6, borderColor: "var(--status-warn)" }}
                    >
                      <strong className="mono">{issue.code}</strong>
                      {issue.shotId ? ` [${issue.shotId}]` : ""}
                      {issue.assetId ? ` (${issue.assetId})` : ""}: {issue.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

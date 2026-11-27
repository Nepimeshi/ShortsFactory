import React, { useEffect, useState } from "react";
import type {
  EnvironmentBlueprintDocument,
  EnvironmentConstructionMethod,
  EnvironmentPresetDefinition,
  EnvironmentPresetId,
  EnvironmentStyleParameters,
  ProjectContentBundle,
  ProjectRecord
} from "../../shared/domainTypes";

interface EnvironmentEditorViewProps {
  activeProject: ProjectRecord | null;
  projectBundle: ProjectContentBundle | null;
  onRefreshBundle: () => Promise<void>;
  onGoToSceneBuilder: () => void;
  onGoToAssetLibrary: () => void;
}

export const EnvironmentEditorView: React.FC<EnvironmentEditorViewProps> = ({
  activeProject,
  projectBundle,
  onRefreshBundle,
  onGoToSceneBuilder,
  onGoToAssetLibrary
}) => {
  const [presets, setPresets] = useState<EnvironmentPresetDefinition[]>([]);
  const [blueprint, setBlueprint] = useState<EnvironmentBlueprintDocument | null>(
    projectBundle?.environmentBlueprint ?? null
  );
  const [selectedPresetId, setSelectedPresetId] = useState<EnvironmentPresetId>(
    projectBundle?.environmentBlueprint?.defaultPresetId ?? "cinematic_scientific"
  );
  const [constructionMethod, setConstructionMethod] =
    useState<EnvironmentConstructionMethod>("hybrid");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    void window.shortsFactory.listEnvironmentPresets().then(setPresets);
  }, []);

  useEffect(() => {
    setBlueprint(projectBundle?.environmentBlueprint ?? null);
    if (projectBundle?.environmentBlueprint?.defaultPresetId) {
      setSelectedPresetId(projectBundle.environmentBlueprint.defaultPresetId);
    }
  }, [projectBundle?.environmentBlueprint, activeProject?.id]);

  if (!activeProject) {
    return (
      <div className="card">
        <h2 className="card-title">Environment Director</h2>
        <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
          Open or create a project first to direct its 3D environments, lighting, and depth layers.
        </p>
      </div>
    );
  }

  const styleParams: EnvironmentStyleParameters = blueprint?.styleParams ?? {
    brightness: 1.0,
    contrast: 1.05,
    palettePrimaryHex: "#38b6ff",
    paletteSecondaryHex: "#f59e0b",
    paletteBackgroundHex: "#1c2a3e",
    paletteAccentHex: "#22d3ee",
    complexity: "medium",
    lightingIntensity: 1.0,
    atmosphericDensity: 0.18,
    backgroundDetail: "medium",
    depthOfFieldEnabled: true,
    dofFStop: 3.2,
    realism: 0.78
  };

  const handleAutoDirectAi = async () => {
    setBusy(true);
    setStatusMsg("Running AI Diagnostics & resolving free CC0 HDRI environment maps...");
    try {
      const doc = await window.shortsFactory.autoDirectEnvironmentWithAi({
        projectId: activeProject.id,
        useAi: true,
        autoDownloadHdri: true,
        autoApprove: false
      });
      setBlueprint(doc);
      await onRefreshBundle();
      const hdriCount = doc.aiDiagnostics?.selectedHdriMaps.length ?? 0;
      const modeLabel =
        doc.aiDiagnostics?.method === "acp_ai" ? "Antigravity AI Diagnostics" : "Deterministic Diagnostics";
      setStatusMsg(
        `${modeLabel} selected ${doc.shots.length} shot environments and ${hdriCount} free CC0 HDRI map(s), synced to production.json.`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGenerate = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const doc = await window.shortsFactory.generateEnvironmentBlueprint({
        projectId: activeProject.id,
        defaultPresetId: selectedPresetId,
        constructionMethod,
        styleParams,
        autoGenerateEnabled: blueprint?.autoGenerateEnabled ?? true
      });
      setBlueprint(doc);
      await onRefreshBundle();
      setStatusMsg(
        `Generated ${doc.shots.length} shot environments (${doc.continuityGroups.length} continuity groups) and synced to production.json.`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (updated: EnvironmentBlueprintDocument) => {
    setBusy(true);
    try {
      const saved = await window.shortsFactory.saveEnvironmentBlueprint(activeProject.id, updated);
      setBlueprint(saved);
      await onRefreshBundle();
      setStatusMsg("Environment Blueprint saved and synced to production.json.");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (approved: boolean) => {
    setBusy(true);
    try {
      const saved = await window.shortsFactory.approveEnvironmentBlueprint(
        activeProject.id,
        approved
      );
      setBlueprint(saved);
      await onRefreshBundle();
      setStatusMsg(approved ? "Environment Blueprint approved." : "Environment approval cleared.");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const updateStyle = (patch: Partial<EnvironmentStyleParameters>) => {
    if (!blueprint) return;
    setBlueprint({
      ...blueprint,
      styleParams: { ...blueprint.styleParams, ...patch }
    });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Environment Director &amp; Cinematic Backgrounds</h1>
          <p className="page-subtitle">
            Compose multi-layered 3D environments (foreground, midground, background, world shader,
            cinematic lighting, and scene continuity) for 9:16 Shorts — eliminating accidental black
            voids.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={onGoToAssetLibrary}>
            Free 3D / HDRI Assets
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={onGoToSceneBuilder}>
            Open 3D Scene Builder →
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="alert-banner" style={{ marginBottom: 12 }}>
          {statusMsg}
        </div>
      )}

      {blueprint?.aiDiagnostics && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">AI Environment Diagnostics &amp; Auto-Selected HDRI Maps</h2>
            <span
              className={`badge ${
                blueprint.aiDiagnostics.method === "acp_ai" ? "badge-ok" : "badge-warn"
              }`}
            >
              {blueprint.aiDiagnostics.method === "acp_ai"
                ? "Antigravity ACP AI"
                : "Deterministic Fallback"}
            </span>
          </div>
          <p style={{ margin: "0 0 8px", fontSize: 12.5, color: "var(--text-secondary)" }}>
            {blueprint.aiDiagnostics.summary}
          </p>
          {blueprint.aiDiagnostics.selectedHdriMaps.length > 0 ? (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
              {blueprint.aiDiagnostics.selectedHdriMaps.map((m) => (
                <span key={`${m.environmentId}_${m.hdriId}`} className="badge badge-ok mono">
                  {m.environmentId}: {m.hdriName} ({m.license}
                  {m.reusedFromCache ? " • cached" : " • downloaded"})
                </span>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
              Using procedural Blender gradient World dome (no external HDRI map cached).
            </div>
          )}
        </div>
      )}

      <div className="grid-two" style={{ marginBottom: 14 }}>
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Environment Style Presets ({presets.length})</h2>
            <span className={`badge ${blueprint?.approvedAt ? "badge-ok" : "badge-warn"}`}>
              {blueprint?.approvedAt ? "Approved" : blueprint ? "Draft" : "Not Generated"}
            </span>
          </div>

          <div className="field-group">
            <label className="field-label">Primary Style Preset</label>
            <select
              className="select"
              value={selectedPresetId}
              onChange={(e) => setSelectedPresetId(e.target.value as EnvironmentPresetId)}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.environmentType.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label className="field-label">Environment Construction Method</label>
            <select
              className="select"
              value={constructionMethod}
              onChange={(e) =>
                setConstructionMethod(e.target.value as EnvironmentConstructionMethod)
              }
            >
              <option value="hybrid">Hybrid (Procedural 3D + Free Assets + Gradient/HDRI)</option>
              <option value="procedural">Procedural Blender 3D Environment</option>
              <option value="free_assets">Free CC0 Environment Assets + HDRI</option>
              <option value="image_plate">Image-Based Background Plate + 3D Ground</option>
            </select>
          </div>

          <p style={{ fontSize: 12, color: "var(--text-secondary)", margin: "0 0 12px" }}>
            {presets.find((p) => p.id === selectedPresetId)?.description}
          </p>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void handleAutoDirectAi()}
            >
              {busy ? "Analyzing..." : "AI Auto-Direct Environment & HDRI Map"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void handleGenerate()}
            >
              {blueprint ? "Apply Manual Preset" : "Generate from Preset"}
            </button>
            {blueprint && (
              <>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void handleSave(blueprint)}
                >
                  Save Edits
                </button>
                <button
                  type="button"
                  className="btn btn-ok"
                  disabled={busy}
                  onClick={() => void handleApprove(!blueprint.approvedAt)}
                >
                  {blueprint.approvedAt ? "Revoke Approval" : "Approve Environments"}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Art Direction &amp; Lighting Controls</h2>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div className="field">
              <label className="field-label">Brightness ({styleParams.brightness.toFixed(2)})</label>
              <input
                type="range"
                min={0.6}
                max={1.5}
                step={0.05}
                value={styleParams.brightness}
                onChange={(e) => updateStyle({ brightness: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label className="field-label">
                Lighting Intensity ({styleParams.lightingIntensity.toFixed(2)})
              </label>
              <input
                type="range"
                min={0.6}
                max={1.8}
                step={0.05}
                value={styleParams.lightingIntensity}
                onChange={(e) => updateStyle({ lightingIntensity: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label className="field-label">
                Atmospheric Density ({styleParams.atmosphericDensity.toFixed(2)})
              </label>
              <input
                type="range"
                min={0}
                max={0.45}
                step={0.02}
                value={styleParams.atmosphericDensity}
                onChange={(e) => updateStyle({ atmosphericDensity: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label className="field-label">Depth of Field f-stop ({styleParams.dofFStop.toFixed(1)})</label>
              <input
                type="range"
                min={1.4}
                max={8.0}
                step={0.2}
                value={styleParams.dofFStop}
                onChange={(e) => updateStyle({ dofFStop: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label className="field-label">Environment Complexity</label>
              <select
                className="select"
                value={styleParams.complexity}
                onChange={(e) =>
                  updateStyle({ complexity: e.target.value as "low" | "medium" | "high" })
                }
              >
                <option value="low">Low (Minimal / Fast CPU)</option>
                <option value="medium">Medium (Balanced Depth)</option>
                <option value="high">High (Full Architectural Detail)</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">Background Color Hex</label>
              <input
                className="input mono"
                value={styleParams.paletteBackgroundHex}
                onChange={(e) => updateStyle({ paletteBackgroundHex: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: "flex", gap: 14, marginTop: 10, fontSize: 12.5 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={styleParams.depthOfFieldEnabled}
                onChange={(e) => updateStyle({ depthOfFieldEnabled: e.target.checked })}
              />
              <span>Enable Camera Depth of Field</span>
            </label>
            {blueprint && (
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={blueprint.autoGenerateEnabled}
                  onChange={(e) =>
                    setBlueprint({ ...blueprint, autoGenerateEnabled: e.target.checked })
                  }
                />
                <span>Auto-generate in Automation Mode</span>
              </label>
            )}
          </div>
        </div>
      </div>

      {blueprint && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              Per-Shot Environment Blueprints ({blueprint.shots.length} Shots •{" "}
              {blueprint.continuityGroups.length} Continuity Groups)
            </h2>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {blueprint.shots.map((shot) => (
              <div
                key={shot.shotId}
                style={{
                  padding: 12,
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-input)"
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 8
                  }}
                >
                  <div>
                    <strong>Scene {shot.sceneNumber}</strong> — {shot.environmentName}{" "}
                    <span className="badge mono">{shot.environmentId}</span>{" "}
                    <span className="badge">{shot.constructionMethod}</span>
                    {shot.intentionalDarkScene && (
                      <span className="badge badge-warn" style={{ marginLeft: 4 }}>
                        Intentional Dark
                      </span>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <select
                      className="select"
                      style={{ width: 200, padding: "4px 6px", fontSize: 12 }}
                      value={shot.presetId}
                      onChange={async (e) => {
                        setBusy(true);
                        try {
                          const updated = await window.shortsFactory.regenerateShotEnvironment({
                            projectId: activeProject.id,
                            sceneNumber: shot.sceneNumber,
                            presetId: e.target.value as EnvironmentPresetId
                          });
                          setBlueprint(updated);
                          await onRefreshBundle();
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {presets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 6 }}>
                  {shot.description}
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr 1fr",
                    gap: 8,
                    fontSize: 11.5
                  }}
                >
                  <div>
                    <strong>Midground:</strong> {shot.midgroundElements.join("; ") || "None"}
                  </div>
                  <div>
                    <strong>Background:</strong> {shot.backgroundElements.join("; ") || "None"}
                  </div>
                  <div>
                    <strong>World / HDRI Map:</strong>{" "}
                    <span className="mono">
                      {shot.worldShader.hdriName
                        ? `HDRI: ${shot.worldShader.hdriName} (${shot.worldShader.hdriLicense ?? "CC0"})`
                        : `${shot.worldShader.mode} (${shot.worldShader.horizonHex}, str ${shot.worldShader.strength})`}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

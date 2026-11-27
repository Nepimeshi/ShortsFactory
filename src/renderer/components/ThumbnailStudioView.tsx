import React, { useEffect, useMemo, useState } from "react";
import type {
  ChannelBrandingConfig,
  ProjectContentBundle,
  PublishingPackageDocument,
  ThumbnailAspectPreset,
  ThumbnailConcept,
  ThumbnailFontFamily,
  ThumbnailGenerationConfig,
  ThumbnailProgress,
  ThumbnailProjectStatus,
  ThumbnailStylePreset,
  ThumbnailTextPlacement,
  ThumbnailTextTreatment,
  YoutubeMetadataDocument
} from "../../shared/domainTypes.js";

interface ThumbnailStudioViewProps {
  bundle: ProjectContentBundle | null;
  thumbnailStatus: ThumbnailProjectStatus | null;
  thumbnailProgress: ThumbnailProgress | null;
  onRefreshStatus: (projectId: string) => Promise<void>;
  onSaveBranding: (branding: ChannelBrandingConfig) => Promise<ChannelBrandingConfig>;
  onImportLogo: () => Promise<ChannelBrandingConfig>;
  onGenerateConcepts: (projectId: string) => Promise<ThumbnailConcept[]>;
  onGenerateThumbnails: (config: ThumbnailGenerationConfig) => Promise<ThumbnailProjectStatus>;
  onImportManualImage: (projectId: string) => Promise<ThumbnailProjectStatus>;
  onSelectFinalThumbnail: (input: {
    projectId: string;
    variationIndex: number;
  }) => Promise<ThumbnailProjectStatus>;
  onCancelGeneration: () => Promise<void>;
  onOpenFolder: (projectId: string) => Promise<void>;
  onRevealFile: (projectId: string, relativePath: string) => Promise<void>;
  onGenerateMetadata: (input: {
    projectId: string;
    field?: "all" | "titles" | "description" | "hashtags" | "tags" | "pinnedComment" | "promotionalDescription";
    existingDraft?: YoutubeMetadataDocument | null;
  }) => Promise<ThumbnailProjectStatus>;
  onSaveMetadata: (
    projectId: string,
    metadata: YoutubeMetadataDocument
  ) => Promise<ThumbnailProjectStatus>;
  onRestoreMetadataVersion: (
    projectId: string,
    versionId: string
  ) => Promise<ThumbnailProjectStatus>;
  onSavePublishingPackage: (projectId: string) => Promise<PublishingPackageDocument>;
}

function thumbUrl(projectId: string, relPath: string, stamp?: string): string {
  const encodedRel = relPath
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  return `sf-media://${encodeURIComponent(projectId)}/${encodedRel}${stamp ? `?v=${encodeURIComponent(stamp)}` : ""}`;
}

export const ThumbnailStudioView: React.FC<ThumbnailStudioViewProps> = ({
  bundle,
  thumbnailStatus,
  thumbnailProgress,
  onRefreshStatus,
  onSaveBranding,
  onImportLogo,
  onGenerateConcepts,
  onGenerateThumbnails,
  onImportManualImage,
  onSelectFinalThumbnail,
  onCancelGeneration,
  onOpenFolder,
  onRevealFile,
  onGenerateMetadata,
  onSaveMetadata,
  onRestoreMetadataVersion,
  onSavePublishingPackage
}) => {
  const [config, setConfig] = useState<ThumbnailGenerationConfig | null>(null);
  const [branding, setBranding] = useState<ChannelBrandingConfig | null>(null);
  const [showBranding, setShowBranding] = useState(false);
  const [metaDraft, setMetaDraft] = useState<YoutubeMetadataDocument | null>(null);
  const [hashtagsText, setHashtagsText] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (thumbnailStatus?.savedConfig) {
      setConfig(thumbnailStatus.savedConfig);
    }
    if (thumbnailStatus?.branding) {
      setBranding(thumbnailStatus.branding);
    }
    if (thumbnailStatus?.metadata) {
      setMetaDraft(thumbnailStatus.metadata);
      setHashtagsText(thumbnailStatus.metadata.hashtags.join(" "));
      setTagsText(thumbnailStatus.metadata.tags.join(", "));
    } else {
      setMetaDraft(null);
      setHashtagsText("");
      setTagsText("");
    }
  }, [bundle?.project.id, thumbnailStatus]);

  const parsedTagsPreview = useMemo(
    () =>
      tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    [tagsText]
  );

  const longTagsWarning = useMemo(() => {
    const bad = parsedTagsPreview.filter((t) => t.split(/\s+/).length > 5 || t.length > 42 || /[.!?]$/.test(t));
    return bad.length > 0
      ? `Long sentence or oversized tags detected (${bad.length}): keep search phrases short (<= 5 words, <= 42 chars).`
      : null;
  }, [parsedTagsPreview]);

  if (!bundle) {
    return (
      <div className="card">
        <h1 className="page-title" style={{ marginBottom: 8 }}>
          Thumbnail Studio
        </h1>
        <p style={{ color: "var(--text-secondary)" }}>
          Select or create a project first to design AI thumbnail concepts, render Blender artwork,
          and prepare verified YouTube Shorts metadata.
        </p>
      </div>
    );
  }

  const { project } = bundle;
  const isRunning = thumbnailProgress?.status === "running" || busy !== null;
  const concepts = thumbnailStatus?.concepts ?? [];
  const report = thumbnailStatus?.report ?? null;
  const pkg = thumbnailStatus?.publishingPackage ?? null;

  const syncDraftArrays = (draft: YoutubeMetadataDocument): YoutubeMetadataDocument => {
    const hashtags = hashtagsText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => (s.startsWith("#") ? s : `#${s}`));
    const tags = tagsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      ...draft,
      hashtags,
      tags
    };
  };

  const applyConceptToConfig = (c: ThumbnailConcept) => {
    if (!config) return;
    setConfig({
      ...config,
      selectedConceptNumber: c.conceptNumber,
      customHeadlineText: c.thumbnailTitle,
      customSupportingText: c.supportingText,
      textPlacement: c.textPlacement,
      primaryColorHex: c.colorPalette.primaryHex,
      outlineColorHex: c.colorPalette.backgroundHex
    });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <h1 className="page-title">Thumbnail Studio &amp; Metadata</h1>
            <span className="badge badge-ok">Phase 6 Active</span>
            <span className="badge badge-accent">{project.name}</span>
          </div>
          <p className="page-subtitle">
            Antigravity Creative Director concepts, isolated CPU Blender thumbnail renders in{" "}
            <code className="mono">12_thumbnail/</code>, research-grounded metadata in{" "}
            <code className="mono">09_metadata/</code>. (Phase 6 never auto-uploads.)
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn"
            disabled={isRunning}
            onClick={() => void onRefreshStatus(project.id)}
          >
            Refresh
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setShowBranding((s) => !s)}
          >
            {showBranding ? "Hide Channel Branding" : "Channel Branding"}
          </button>
          <button type="button" className="btn" onClick={() => void onOpenFolder(project.id)}>
            Open Output Folder
          </button>
        </div>
      </div>

      {error && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}
      {notice && (
        <div className="alert-banner" style={{ marginBottom: 14 }}>
          {notice}
        </div>
      )}

      {thumbnailProgress?.status === "running" && (
        <div className="alert-banner" style={{ marginBottom: 14 }}>
          <strong>
            Thumbnail Studio ({thumbnailProgress.current}/{thumbnailProgress.total}):
          </strong>{" "}
          {thumbnailProgress.message}
        </div>
      )}

      {/* CHANNEL BRANDING SYSTEM */}
      {showBranding && branding && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">Channel Branding Identity (Persists Across Topics)</h2>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={async () => {
                setError(null);
                const saved = await onSaveBranding(branding);
                setBranding(saved);
                setNotice("Channel branding updated without regenerating video.");
              }}
            >
              Save Branding
            </button>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 10,
              marginBottom: 10
            }}
          >
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Channel Name (optional)</label>
              <input
                className="input"
                placeholder="Enter your channel name..."
                value={branding.channelName}
                onChange={(e) => setBranding({ ...branding, channelName: e.target.value })}
              />
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Recurring Badge Text (optional)</label>
              <input
                className="input"
                placeholder="e.g. HOW IT WORKS"
                value={branding.recurringBadgeText}
                onChange={(e) => setBranding({ ...branding, recurringBadgeText: e.target.value })}
              />
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Thumbnail Visual Style</label>
              <select
                className="select"
                value={branding.thumbnailStyle}
                onChange={(e) =>
                  setBranding({ ...branding, thumbnailStyle: e.target.value as ThumbnailStylePreset })
                }
              >
                <option value="high_contrast_science">High-Contrast Science</option>
                <option value="cinematic_cutaway">Cinematic Cutaway</option>
                <option value="dramatic_spotlight">Dramatic Spotlight</option>
                <option value="minimal_tech">Minimal Tech</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Brand Typography</label>
              <select
                className="select"
                value={branding.fontFamily}
                onChange={(e) =>
                  setBranding({ ...branding, fontFamily: e.target.value as ThumbnailFontFamily })
                }
              >
                <option value="DejaVu Sans Bold">DejaVu Sans Bold</option>
                <option value="Noto Sans Bold">Noto Sans Bold</option>
                <option value="DejaVu Serif Bold">DejaVu Serif Bold</option>
                <option value="DejaVu Sans Mono Bold">DejaVu Sans Mono Bold</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Text Treatment</label>
              <select
                className="select"
                value={branding.textTreatment}
                onChange={(e) =>
                  setBranding({
                    ...branding,
                    textTreatment: e.target.value as ThumbnailTextTreatment
                  })
                }
              >
                <option value="bold_outline_shadow">Bold Outline &amp; Drop Shadow</option>
                <option value="pill_backdrop">High-Contrast Dark Box</option>
                <option value="split_highlight">Split Accent Highlight</option>
              </select>
            </div>
          </div>

          <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
            <label style={{ fontSize: 12 }}>
              Primary:{" "}
              <input
                type="color"
                value={branding.primaryColorHex}
                onChange={(e) => setBranding({ ...branding, primaryColorHex: e.target.value })}
              />
            </label>
            <label style={{ fontSize: 12 }}>
              Secondary:{" "}
              <input
                type="color"
                value={branding.secondaryColorHex}
                onChange={(e) => setBranding({ ...branding, secondaryColorHex: e.target.value })}
              />
            </label>
            <label style={{ fontSize: 12 }}>
              Text:{" "}
              <input
                type="color"
                value={branding.textColorHex}
                onChange={(e) => setBranding({ ...branding, textColorHex: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const updated = await onImportLogo();
                setBranding(updated);
              }}
            >
              Import Channel Logo
            </button>
            {branding.logoPath && (
              <span className="badge mono badge-ok">
                Logo: {branding.logoPath.split(/[/\\]/).pop()}
              </span>
            )}
          </div>
        </div>
      )}

      {/* A. DESIGN CONCEPTS */}
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <h2 className="card-title">A. AI Thumbnail Design Concepts ({concepts.length}/3)</h2>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={isRunning}
            onClick={async () => {
              setError(null);
              setBusy("concepts");
              try {
                const list = await onGenerateConcepts(project.id);
                if (list[0]) applyConceptToConfig(list[0]);
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              } finally {
                setBusy(null);
              }
            }}
          >
            {busy === "concepts" ? "Generating Concepts..." : "Generate Concepts (ACP)"}
          </button>
        </div>

        {concepts.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
            Click <strong>Generate Concepts (ACP)</strong> for Antigravity Gemini to inspect your
            project&apos;s script, research, and 3D Blender objects and design 3 grounded thumbnail
            directions.
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: 10
            }}
          >
            {concepts.map((c) => {
              const selected = config?.selectedConceptNumber === c.conceptNumber;
              return (
                <div
                  key={c.id}
                  style={{
                    padding: 12,
                    borderRadius: "var(--radius-sm)",
                    border: `1px solid ${selected ? "var(--accent-primary)" : "var(--border-subtle)"}`,
                    background: "var(--bg-input)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span className="badge mono">Concept #{c.conceptNumber} (Scene {c.targetSceneNumber})</span>
                    <button
                      type="button"
                      className={`btn btn-sm ${selected ? "btn-primary" : ""}`}
                      onClick={() => applyConceptToConfig(c)}
                    >
                      {selected ? "Selected" : "Select Concept"}
                    </button>
                  </div>
                  <strong style={{ fontSize: 14 }}>{c.thumbnailTitle}</strong>
                  {c.supportingText && (
                    <span className="mono" style={{ fontSize: 11.5, color: "var(--accent-primary)" }}>
                      {c.supportingText}
                    </span>
                  )}
                  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                    <strong>Subject:</strong> <code className="mono">{c.mainSubject}</code>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                    <strong>Composition &amp; Camera:</strong> {c.composition} ({c.cameraAngle})
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                    <strong>Lighting &amp; Backdrop:</strong> {c.lighting} — {c.background}
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                    <strong>Grounding:</strong> {c.contentRelationship}
                  </div>
                  <div style={{ display: "flex", gap: 4, marginTop: "auto", paddingTop: 4 }}>
                    {Object.entries(c.colorPalette).map(([k, hex]) => (
                      <span
                        key={k}
                        title={`${k}: ${hex}`}
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: 4,
                          background: hex,
                          border: "1px solid rgba(255,255,255,0.2)"
                        }}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* B. GENERATION SETTINGS */}
      {config && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">B. Thumbnail Generation Settings (CPU Isolated Blender)</h2>
            <div style={{ display: "flex", gap: 6 }}>
              <span className="badge mono">
                {thumbnailStatus?.hasBlendFile ? "scene.blend Ready" : "Using production.json / Fallback"}
              </span>
              {thumbnailStatus && thumbnailStatus.availableRenderedFrames.length > 0 && (
                <span className="badge mono">
                  {thumbnailStatus.availableRenderedFrames.length} frames available
                </span>
              )}
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
              gap: 10,
              marginBottom: 12
            }}
          >
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Artwork Source</label>
              <select
                className="select"
                value={config.sourceMode}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    sourceMode: e.target.value as ThumbnailGenerationConfig["sourceMode"]
                  })
                }
              >
                <option value="blender_assets">3D Blender Assets (CPU Isolated)</option>
                <option
                  value="rendered_frame"
                  disabled={!thumbnailStatus?.availableRenderedFrames.length}
                >
                  Existing Rendered Frame PNG
                </option>
                <option value="manual_import">Imported Custom Image</option>
              </select>
            </div>

            {config.sourceMode === "rendered_frame" && (
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label">Select Frame PNG</label>
                <select
                  className="select"
                  value={config.renderedFrameRelativePath ?? ""}
                  onChange={(e) =>
                    setConfig({ ...config, renderedFrameRelativePath: e.target.value || null })
                  }
                >
                  <option value="">Select frame...</option>
                  {(thumbnailStatus?.availableRenderedFrames ?? []).map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Format &amp; Resolution</label>
              <select
                className="select"
                value={config.resolutionPreset}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    resolutionPreset: e.target.value as ThumbnailAspectPreset
                  })
                }
              >
                <option value="9:16_uhd">2160 × 3840 (Shorts 9:16 UHD)</option>
                <option value="9:16_hd">1080 × 1920 (Shorts 9:16 Preview)</option>
                <option value="16:9_hd">1920 × 1080 (Landscape 16:9)</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Text Placement</label>
              <select
                className="select"
                value={config.textPlacement}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    textPlacement: e.target.value as ThumbnailTextPlacement
                  })
                }
              >
                <option value="top_safe">Top Safe Margin</option>
                <option value="upper_third">Upper Third</option>
                <option value="center_bottom">Center Bottom</option>
                <option value="lower_third">Lower Third</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Lighting Preset</label>
              <select
                className="select"
                value={config.lightingPreset}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    lightingPreset: e.target.value as ThumbnailGenerationConfig["lightingPreset"]
                  })
                }
              >
                <option value="dramatic_rim">Dramatic Rim Separation</option>
                <option value="neon_science">Neon Science Glow</option>
                <option value="warm_amber">Warm High-Contrast Key</option>
                <option value="studio_high_key">Bright Studio High Key</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Font Family</label>
              <select
                className="select"
                value={config.fontFamily}
                onChange={(e) =>
                  setConfig({ ...config, fontFamily: e.target.value as ThumbnailFontFamily })
                }
              >
                <option value="DejaVu Sans Bold">DejaVu Sans Bold</option>
                <option value="Noto Sans Bold">Noto Sans Bold</option>
                <option value="DejaVu Serif Bold">DejaVu Serif Bold</option>
                <option value="DejaVu Sans Mono Bold">DejaVu Sans Mono Bold</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Variations ({config.variationsCount})</label>
              <select
                className="select"
                value={config.variationsCount}
                onChange={(e) =>
                  setConfig({ ...config, variationsCount: Number(e.target.value) as 1 | 2 | 3 })
                }
              >
                <option value={1}>1 Variation</option>
                <option value={2}>2 Variations</option>
                <option value={3}>3 Variations</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">CPU Samples ({config.samples})</label>
              <input
                type="number"
                className="input mono"
                min={4}
                max={64}
                value={config.samples}
                onChange={(e) => setConfig({ ...config, samples: Number(e.target.value) || 16 })}
              />
            </div>
          </div>

          <div className="grid-two" style={{ marginBottom: 10 }}>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Headline Text Overlay</label>
              <input
                className="input"
                placeholder="Concise 2-5 word curiosity headline..."
                value={config.customHeadlineText}
                onChange={(e) => setConfig({ ...config, customHeadlineText: e.target.value })}
              />
            </div>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Supporting Text (optional)</label>
              <input
                className="input"
                placeholder="e.g. 500 VOLT CASCADE"
                value={config.customSupportingText}
                onChange={(e) => setConfig({ ...config, customSupportingText: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ fontSize: 12 }}>
                Accent:{" "}
                <input
                  type="color"
                  value={config.primaryColorHex}
                  onChange={(e) => setConfig({ ...config, primaryColorHex: e.target.value })}
                />
              </label>
              <label style={{ fontSize: 12 }}>
                Text:{" "}
                <input
                  type="color"
                  value={config.textColorHex}
                  onChange={(e) => setConfig({ ...config, textColorHex: e.target.value })}
                />
              </label>
              <label style={{ fontSize: 12 }}>
                Contrast ({config.contrastBoost}):{" "}
                <input
                  type="range"
                  min={0.9}
                  max={1.4}
                  step={0.05}
                  value={config.contrastBoost}
                  onChange={(e) => setConfig({ ...config, contrastBoost: Number(e.target.value) })}
                />
              </label>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const st = await onImportManualImage(project.id);
                  if (st.savedConfig) setConfig(st.savedConfig);
                }}
              >
                Import Source Image
              </button>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              {thumbnailProgress?.status === "running" ? (
                <button type="button" className="btn btn-danger" onClick={() => void onCancelGeneration()}>
                  Cancel Render
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={isRunning}
                  onClick={async () => {
                    setError(null);
                    setBusy("render");
                    try {
                      await onGenerateThumbnails(config);
                      setNotice("Thumbnail variations generated and validated via FFprobe.");
                    } catch (err) {
                      setError(err instanceof Error ? err.message : String(err));
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  Render Thumbnail Variations
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* C & D. THUMBNAIL PREVIEWS & FINAL VALIDATION */}
      {report && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">C &amp; D. Thumbnail Previews &amp; Saved Final Artwork</h2>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {report.finalValidation?.valid && (
                <span className="badge badge-ok mono">
                  Final Verified: {report.finalValidation.width}×{report.finalValidation.height} (
                  {(report.finalValidation.jpgBytes / 1024).toFixed(0)} KB JPG)
                </span>
              )}
              {report.finalJpgRelativePath && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void onRevealFile(project.id, report.finalJpgRelativePath!)}
                >
                  Reveal Final JPG
                </button>
              )}
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 12,
              marginBottom: 10
            }}
          >
            {report.variations.map((v) => {
              const isSelected = report.selectedVariationIndex === v.variationIndex;
              return (
                <div
                  key={v.variationIndex}
                  style={{
                    padding: 10,
                    borderRadius: "var(--radius-sm)",
                    border: `2px solid ${isSelected ? "var(--accent-primary)" : "var(--border-subtle)"}`,
                    background: "var(--bg-input)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8
                  }}
                >
                  <img
                    src={thumbUrl(project.id, v.relativePath, report.generatedAt)}
                    alt={`Variation ${v.variationIndex}`}
                    style={{
                      width: "100%",
                      maxHeight: 320,
                      objectFit: "contain",
                      background: "#000",
                      borderRadius: 4
                    }}
                  />
                  <div style={{ fontSize: 11.5 }} className="mono">
                    #{v.variationIndex} • {v.width}×{v.height} ({v.aspectRatio}) •{" "}
                    {(v.fileSizeBytes / 1024).toFixed(0)} KB
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{v.surfaceNote}</div>
                  <div style={{ display: "flex", gap: 6, marginTop: "auto" }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${isSelected ? "btn-primary" : ""}`}
                      onClick={() =>
                        void onSelectFinalThumbnail({
                          projectId: project.id,
                          variationIndex: v.variationIndex
                        })
                      }
                    >
                      {isSelected ? "Selected Final (PNG+JPG)" : "Select as Final"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void onRevealFile(project.id, v.relativePath)}
                    >
                      Reveal
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {report.versions.length > 0 && (
            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              Preserved thumbnail versions in <code className="mono">12_thumbnail/versions/</code>:{" "}
              {report.versions.length} file(s).
            </div>
          )}
        </div>
      )}

      {/* E. YOUTUBE METADATA EDITOR & PUBLISHING PACKAGE */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">E. YouTube Metadata Editor &amp; Research Fact-Check</h2>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isRunning}
              onClick={async () => {
                setError(null);
                setBusy("metadata");
                try {
                  await onGenerateMetadata({ projectId: project.id, field: "all", existingDraft: metaDraft });
                  setNotice("Generated & fact-checked YouTube metadata package.");
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === "metadata" ? "Generating Metadata..." : "Generate Metadata (ACP)"}
            </button>
            {metaDraft && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={isRunning}
                onClick={async () => {
                  setError(null);
                  try {
                    await onSaveMetadata(project.id, syncDraftArrays(metaDraft));
                    setNotice("Metadata validated and saved to 09_metadata/.");
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Save Metadata
              </button>
            )}
          </div>
        </div>

        {!metaDraft ? (
          <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
            Click <strong>Generate Metadata (ACP)</strong> to generate 3 title alternatives,
            research-grounded description, concise search tags, hashtags, and pinned comment.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {metaDraft.factCheckReport.warnings.length > 0 && (
              <div className="alert-banner alert-warn">
                <strong>Research Grounding Warnings:</strong>
                {metaDraft.factCheckReport.warnings.map((w, i) => (
                  <div key={i} style={{ fontSize: 12 }}>
                    • {w}
                  </div>
                ))}
              </div>
            )}

            {/* Title Alternatives */}
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <label className="field-label" style={{ margin: 0 }}>
                  Alternative Titles (Choose &amp; Edit • {metaDraft.selectedTitle.length}/100 chars)
                </label>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={isRunning}
                  onClick={() =>
                    void onGenerateMetadata({
                      projectId: project.id,
                      field: "titles",
                      existingDraft: syncDraftArrays(metaDraft)
                    })
                  }
                >
                  Regenerate Titles Only
                </button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
                {metaDraft.titleOptions.map((opt) => (
                  <label
                    key={opt.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "6px 10px",
                      borderRadius: "var(--radius-sm)",
                      border: "1px solid var(--border-subtle)",
                      background: "var(--bg-input)",
                      cursor: "pointer"
                    }}
                  >
                    <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                      <input
                        type="radio"
                        checked={metaDraft.selectedTitle === opt.title}
                        onChange={() => setMetaDraft({ ...metaDraft, selectedTitle: opt.title })}
                      />
                      <span>{opt.title}</span>
                    </span>
                    <span className="badge mono">
                      {opt.angle} • {opt.title.length}/100
                    </span>
                  </label>
                ))}
              </div>
              <input
                className="input"
                value={metaDraft.selectedTitle}
                onChange={(e) => setMetaDraft({ ...metaDraft, selectedTitle: e.target.value })}
              />
            </div>

            {/* Description */}
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <label className="field-label" style={{ margin: 0 }}>
                  Description ({metaDraft.description.length} chars)
                </label>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={isRunning}
                  onClick={() =>
                    void onGenerateMetadata({
                      projectId: project.id,
                      field: "description",
                      existingDraft: syncDraftArrays(metaDraft)
                    })
                  }
                >
                  Regenerate Description
                </button>
              </div>
              <textarea
                className="textarea"
                rows={4}
                value={metaDraft.description}
                onChange={(e) => setMetaDraft({ ...metaDraft, description: e.target.value })}
              />
            </div>

            <div className="grid-two" style={{ marginBottom: 0 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label">Hashtags (space separated)</label>
                <input
                  className="input mono"
                  value={hashtagsText}
                  onChange={(e) => setHashtagsText(e.target.value)}
                />
              </div>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label">
                  Short Search Tags ({parsedTagsPreview.length} tags, comma separated)
                </label>
                <input
                  className="input mono"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                />
                {longTagsWarning && (
                  <div style={{ fontSize: 11.5, color: "var(--status-warn)", marginTop: 4 }}>
                    {longTagsWarning}
                  </div>
                )}
              </div>
            </div>

            <div className="grid-two" style={{ marginBottom: 0 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label">Pinned Comment</label>
                <textarea
                  className="textarea"
                  rows={2}
                  value={metaDraft.pinnedComment}
                  onChange={(e) => setMetaDraft({ ...metaDraft, pinnedComment: e.target.value })}
                />
              </div>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label">Short Promotional Teaser</label>
                <textarea
                  className="textarea"
                  rows={2}
                  value={metaDraft.promotionalDescription}
                  onChange={(e) =>
                    setMetaDraft({ ...metaDraft, promotionalDescription: e.target.value })
                  }
                />
              </div>
            </div>

            {/* Version Restore + Publishing Package */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
                paddingTop: 10,
                borderTop: "1px solid var(--border-subtle)"
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {(thumbnailStatus?.metadataVersions.length ?? 0) > 0 && (
                  <select
                    className="select"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        void onRestoreMetadataVersion(project.id, e.target.value);
                      }
                    }}
                  >
                    <option value="">Restore Previous Metadata Version...</option>
                    {(thumbnailStatus?.metadataVersions ?? []).map((mv) => (
                      <option key={mv.versionId} value={mv.versionId}>
                        {mv.versionId} — {mv.selectedTitle.slice(0, 40)}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <button
                type="button"
                className="btn btn-primary"
                disabled={isRunning || !report?.finalJpgRelativePath}
                onClick={async () => {
                  setError(null);
                  try {
                    await onSaveMetadata(project.id, syncDraftArrays(metaDraft));
                    await onSavePublishingPackage(project.id);
                    setNotice("Unified Phase 6 Publishing Package validated and saved.");
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Save Unified Publishing Package (Phase 8 Ready)
              </button>
            </div>

            {pkg && (
              <div className="alert-banner" style={{ marginTop: 4 }}>
                <strong>Publishing Package Ready:</strong>{" "}
                <span className="mono">{pkg.finalTitle}</span> • Thumbnail:{" "}
                <span className="mono">
                  {pkg.thumbnailJpgRelativePath} ({pkg.thumbnailDimensions?.width}×
                  {pkg.thumbnailDimensions?.height})
                </span>{" "}
                • Video:{" "}
                <span className="mono">
                  {pkg.videoRelativePath ?? "Pending Phase 5 assembly"}
                </span>{" "}
                • Research Sources: {pkg.researchReferences.length}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

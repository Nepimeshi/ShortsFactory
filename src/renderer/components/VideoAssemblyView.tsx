import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  AudioSfxCueConfig,
  ProjectContentBundle,
  SupportedVideoCodec,
  TtsProjectStatus,
  VideoAssemblyConfig,
  VideoAssemblyJobState,
  VideoAssemblyReport,
  VideoProjectStatus
} from "../../shared/domainTypes.js";

interface VideoAssemblyViewProps {
  bundle: ProjectContentBundle | null;
  videoStatus: VideoProjectStatus | null;
  ttsStatus: TtsProjectStatus | null;
  videoJob: VideoAssemblyJobState;
  onRefreshStatus: (projectId: string) => Promise<void>;
  onSaveConfig: (projectId: string, config: VideoAssemblyConfig) => Promise<VideoAssemblyConfig>;
  onImportAudioAsset: (input: { projectId: string; kind: "music" | "sfx" }) => Promise<void>;
  onRemoveAudioAsset: (input: { projectId: string; relativePath: string }) => Promise<void>;
  onAssembleFinal: (config: VideoAssemblyConfig) => Promise<VideoAssemblyReport>;
  onCancelAssembly: () => Promise<void>;
  onOpenOutputFolder: (projectId: string) => Promise<void>;
  onRevealOutputFile: (projectId: string, relativePath: string) => Promise<void>;
  onGoToRenderQueue: () => void;
  onGoToVoiceStudio: () => void;
}

function buildMediaUrl(projectId: string, relPath: string): string {
  const cleanRel = relPath
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  return `sf-media://${encodeURIComponent(projectId)}/${cleanRel}`;
}

export const VideoAssemblyView: React.FC<VideoAssemblyViewProps> = ({
  bundle,
  videoStatus,
  ttsStatus,
  videoJob,
  onRefreshStatus,
  onSaveConfig,
  onImportAudioAsset,
  onRemoveAudioAsset,
  onAssembleFinal,
  onCancelAssembly,
  onOpenOutputFolder,
  onRevealOutputFile,
  onGoToRenderQueue,
  onGoToVoiceStudio
}) => {
  const [config, setConfig] = useState<VideoAssemblyConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewMode, setPreviewMode] = useState<"final" | "preview">("final");
  const [videoTime, setVideoTime] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (videoStatus?.savedConfig) {
      setConfig(videoStatus.savedConfig);
    } else {
      setConfig(null);
    }
  }, [bundle?.project.id, videoStatus?.savedConfig]);

  const activeVideoRelPath = useMemo(() => {
    if (!videoStatus) return null;
    if (previewMode === "preview" && videoStatus.previewVideoRelativePath) {
      return videoStatus.previewVideoRelativePath;
    }
    return videoStatus.finalVideoRelativePath ?? videoStatus.previewVideoRelativePath;
  }, [videoStatus, previewMode]);

  const activeCueText = useMemo(() => {
    const cues = ttsStatus?.subtitleCues ?? [];
    const hit = cues.find((c) => videoTime >= c.startSeconds && videoTime <= c.endSeconds);
    return hit?.text ?? "";
  }, [ttsStatus?.subtitleCues, videoTime]);

  if (!bundle) {
    return (
      <div className="card">
        <h1 className="page-title" style={{ marginBottom: 8 }}>
          Video Assembly
        </h1>
        <p style={{ color: "var(--text-secondary)" }}>
          Select or create a project first to validate inputs, mix audio, burn subtitles, and assemble
          the final MP4 with FFmpeg.
        </p>
      </div>
    );
  }

  const { project } = bundle;
  const validation = videoStatus?.validation ?? null;
  const caps = videoStatus?.encoderCapabilities ?? null;
  const report = videoStatus?.lastReport ?? null;
  const isRunning = videoJob.status === "running" || busy;

  const totalTimelineDuration = Math.max(
    1,
    validation?.durationMismatch.videoDurationSeconds ?? 0,
    validation?.narrationDurationSeconds ?? 0,
    validation?.durationMismatch.targetDurationSeconds ?? 40
  );

  const handleAssemble = async () => {
    if (!config) return;
    setError(null);
    setBusy(true);
    try {
      await onAssembleFinal(config);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const addSfxCue = () => {
    if (!config || !validation?.sfxAssets[0]) return;
    const first = validation.sfxAssets[0];
    const nextCue: AudioSfxCueConfig = {
      id: `sfx-cue-${Date.now()}`,
      relativePath: first.relativePath,
      label: first.fileName,
      startSeconds: 0,
      volume: 0.55,
      fadeInSeconds: 0.05,
      fadeOutSeconds: 0.1
    };
    setConfig({
      ...config,
      audioMix: {
        ...config.audioMix,
        sfxCues: [...config.audioMix.sfxCues, nextCue]
      }
    });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <h1 className="page-title">Video Assembly</h1>
            <span className="badge badge-ok">Phase 5 FFmpeg</span>
            <span className="badge badge-accent">{project.name}</span>
          </div>
          <p className="page-subtitle">
            Synchronize rendered Blender frames, Phase 4 narration, optional music/SFX, and styled
            subtitles into <code className="mono">11_video/</code> and validate with FFprobe.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn"
            disabled={isRunning}
            onClick={() => void onRefreshStatus(project.id)}
          >
            Refresh Inputs
          </button>
          <button type="button" className="btn" onClick={() => void onOpenOutputFolder(project.id)}>
            Open Output Folder
          </button>
        </div>
      </div>

      {error && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      {videoJob.status === "running" && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <span className="card-title">FFmpeg Encoding Progress</span>
            <span className="mono badge">
              {videoJob.currentSeconds.toFixed(1)}s / {videoJob.totalSeconds.toFixed(1)}s (
              {videoJob.progressPercent}%)
            </span>
          </div>
          <div
            style={{
              height: 8,
              background: "var(--bg-input)",
              borderRadius: 4,
              overflow: "hidden",
              marginBottom: 8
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
          <div className="mono" style={{ fontSize: 12 }}>
            {videoJob.message}
          </div>
        </div>
      )}

      {/* A. INPUT MEDIA */}
      {validation && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">A. Input Media Discovery & Validation</h2>
            <span className={`badge ${validation.readyToAssemble ? "badge-ok" : "badge-warn"}`}>
              {validation.readyToAssemble ? "Inputs Validated" : "Missing Required Assets"}
            </span>
          </div>

          {validation.previewOnlyWarning && (
            <div className="alert-banner alert-warn" style={{ marginBottom: 12 }}>
              <strong>Preview stills detected without full animation render:</strong>{" "}
              {validation.previewOnlyWarning}
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-sm btn-primary" onClick={onGoToRenderQueue}>
                  Open Render Queue to Render Full Frames →
                </button>
              </div>
            </div>
          )}

          {validation.missingRequired.length > 0 && !validation.previewOnlyWarning && (
            <div className="alert-banner alert-warn" style={{ marginBottom: 12 }}>
              {validation.missingRequired.map((msg, i) => (
                <div key={i}>• {msg}</div>
              ))}
            </div>
          )}

          <div className="grid-two" style={{ marginBottom: 10 }}>
            <div
              style={{
                padding: 10,
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-input)"
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <strong>Blender Animation</strong>
                <span
                  className={`badge ${
                    validation.blenderSourceType === "video" ||
                    validation.blenderSourceType === "image_sequence"
                      ? "badge-ok"
                      : "badge-warn"
                  }`}
                >
                  {validation.blenderSourceType}
                </span>
              </div>
              {validation.blenderSourceType === "video" && validation.blenderVideoPath && (
                <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                  {validation.blenderVideoPath} ({validation.blenderVideoDurationSeconds?.toFixed(2)}s)
                </div>
              )}
              {validation.framesSequence && (
                <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                  {validation.framesSequence.count}/{validation.framesSequence.expectedFrames} frames @{" "}
                  {validation.framesSequence.fps}fps ({validation.framesSequence.durationSeconds?.toFixed(2)}s)
                  {validation.framesSequence.width
                    ? ` • ${validation.framesSequence.width}x${validation.framesSequence.height}`
                    : ""}
                  {validation.framesSequence.missingFrames.length > 0 && (
                    <span style={{ color: "var(--status-warn)" }}>
                      {" "}
                      • Missing #{validation.framesSequence.missingFrames[0]}
                    </span>
                  )}
                </div>
              )}
              {validation.blenderSourceType === "missing" && (
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  No completed animation video or <code className="mono">10_renders/frames/</code>{" "}
                  sequence yet.
                </div>
              )}
            </div>

            <div
              style={{
                padding: 10,
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-input)"
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <strong>Narration & Subtitles</strong>
                <span className={`badge ${validation.narrationSourcePath ? "badge-ok" : "badge-warn"}`}>
                  {validation.narrationDurationSeconds
                    ? `${validation.narrationDurationSeconds.toFixed(2)}s`
                    : "Missing"}
                </span>
              </div>
              <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                Audio: {validation.narrationRelativePath ?? "None"}
              </div>
              <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                Subtitles: {validation.subtitlesSrtPath ? "SRT" : "No SRT"} /{" "}
                {validation.subtitlesVttPath ? "VTT" : "No VTT"} ({validation.subtitleCuesCount} cues,{" "}
                {validation.timingPrecision ?? "no alignment"})
              </div>
            </div>
          </div>

          <div
            style={{
              padding: 10,
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-input)"
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8
              }}
            >
              <strong>Optional Background Music & Sound Effects (User Assets)</strong>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void onImportAudioAsset({ projectId: project.id, kind: "music" })}
                >
                  + Import Music
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void onImportAudioAsset({ projectId: project.id, kind: "sfx" })}
                >
                  + Import SFX
                </button>
              </div>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {validation.backgroundMusicAssets.length === 0 && validation.sfxAssets.length === 0 ? (
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  No background music or SFX imported yet. Video assembly works cleanly with narration
                  alone, or import licensed audio files above.
                </span>
              ) : (
                [...validation.backgroundMusicAssets, ...validation.sfxAssets].map((asset) => (
                  <span
                    key={asset.relativePath}
                    className="badge mono"
                    style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                  >
                    [{asset.kind.toUpperCase()}] {asset.fileName} (
                    {asset.durationSeconds ? `${asset.durationSeconds.toFixed(1)}s` : "?"})
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: "0 4px", lineHeight: 1.2 }}
                      onClick={() =>
                        void onRemoveAudioAsset({
                          projectId: project.id,
                          relativePath: asset.relativePath
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* B. TIMELINE & DURATION SYNC */}
      {validation && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">B. Multi-Track Synchronization Timeline</h2>
            <span className="mono badge">
              Timeline Span: {totalTimelineDuration.toFixed(2)}s
            </span>
          </div>

          {validation.durationMismatch.detected && validation.durationMismatch.explanation && (
            <div className="alert-banner alert-warn" style={{ marginBottom: 12 }}>
              <strong>Duration / Scene Boundary Difference Detected:</strong>{" "}
              {validation.durationMismatch.explanation}
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-sm" onClick={onGoToVoiceStudio}>
                  Use Phase 4 Auto-fit Speed →
                </button>
                <button type="button" className="btn btn-sm" onClick={onGoToRenderQueue}>
                  Review Rendered Frames in Render Queue
                </button>
              </div>
            </div>
          )}

          {/* Track Visualization */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 11.5 }}>
            <div>
              <div className="mono" style={{ color: "var(--text-secondary)", marginBottom: 2 }}>
                Video Track ({validation.blenderVideoDurationSeconds ?? validation.framesSequence?.durationSeconds ?? 0}s) &{" "}
                {ttsStatus?.alignment?.scenes.length ?? validation.storyboardScenesCount} Scene Boundaries
              </div>
              <div
                style={{
                  height: 20,
                  background: "var(--bg-input)",
                  borderRadius: 4,
                  display: "flex",
                  overflow: "hidden",
                  border: "1px solid var(--border-subtle)"
                }}
              >
                {(ttsStatus?.alignment?.scenes ?? []).map((sc) => {
                  const pct = Math.max(
                    4,
                    (sc.storyboardDurationSeconds / totalTimelineDuration) * 100
                  );
                  return (
                    <div
                      key={sc.sceneNumber}
                      title={`Scene ${sc.sceneNumber}: SB ${sc.storyboardDurationSeconds.toFixed(1)}s vs Audio ${sc.actualAudioDurationSeconds.toFixed(1)}s`}
                      style={{
                        width: `${pct}%`,
                        borderRight: "1px solid #0d0f12",
                        background: sc.hasConflict ? "#92400e" : "#1d4ed8",
                        color: "#fff",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 10
                      }}
                    >
                      S{sc.sceneNumber}
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mono" style={{ color: "var(--text-secondary)", marginBottom: 2 }}>
                Narration Track (Primary • {validation.narrationDurationSeconds?.toFixed(2) ?? "0.00"}s)
              </div>
              <div
                style={{
                  height: 14,
                  background: "var(--bg-input)",
                  borderRadius: 4,
                  overflow: "hidden",
                  border: "1px solid var(--border-subtle)"
                }}
              >
                <div
                  style={{
                    width: `${Math.min(
                      100,
                      ((validation.narrationDurationSeconds ?? 0) / totalTimelineDuration) * 100
                    )}%`,
                    height: "100%",
                    background: "#059669"
                  }}
                />
              </div>
            </div>

            <div>
              <div className="mono" style={{ color: "var(--text-secondary)", marginBottom: 2 }}>
                Music ({config?.audioMix.backgroundMusicRelativePath ? pathLabel(config.audioMix.backgroundMusicRelativePath) : "None"}) •
                SFX ({config?.audioMix.sfxCues.length ?? 0} cues) •
                Subtitles ({validation.subtitleCuesCount} cues)
              </div>
              <div
                style={{
                  height: 12,
                  background: "var(--bg-input)",
                  borderRadius: 4,
                  position: "relative",
                  border: "1px solid var(--border-subtle)"
                }}
              >
                {(config?.audioMix.sfxCues ?? []).map((cue) => (
                  <div
                    key={cue.id}
                    title={`${cue.label} @ ${cue.startSeconds}s`}
                    style={{
                      position: "absolute",
                      left: `${Math.min(98, (cue.startSeconds / totalTimelineDuration) * 100)}%`,
                      width: 6,
                      height: "100%",
                      background: "#f59e0b"
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* C. ASSEMBLY SETTINGS */}
      {config && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">C. Assembly, Audio Mix & Subtitle Settings</h2>
            <button
              type="button"
              className="btn btn-sm"
              disabled={isRunning}
              onClick={() => void onSaveConfig(project.id, config)}
            >
              Save Config
            </button>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
              gap: 10,
              marginBottom: 14
            }}
          >
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Resolution (9:16 Vertical)</label>
              <select
                className="select"
                value={`${config.width}x${config.height}`}
                onChange={(e) => {
                  const [w, h] = e.target.value.split("x").map(Number);
                  if (w && h) setConfig({ ...config, width: w, height: h });
                }}
              >
                <option value="1080x1920">1080 × 1920 (Full HD Short)</option>
                <option value="720x1280">720 × 1280 (HD Short)</option>
                <option value="2160x3840">2160 × 3840 (4K Short)</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Frame Rate (FPS)</label>
              <select
                className="select"
                value={config.fps}
                onChange={(e) => setConfig({ ...config, fps: Number(e.target.value) })}
              >
                <option value={24}>24 fps</option>
                <option value={30}>30 fps</option>
                <option value={60}>60 fps</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Video Codec</label>
              <select
                className="select"
                value={config.videoCodec}
                onChange={(e) =>
                  setConfig({ ...config, videoCodec: e.target.value as SupportedVideoCodec })
                }
              >
                <option value="libx264">libx264 (CPU Safe Default)</option>
                {caps?.availableVideoEncoders.includes("libx265") && (
                  <option value="libx265">libx265 (HEVC CPU)</option>
                )}
                {caps?.hardwareEncodersAvailable.map((hw) => (
                  <option key={hw} value={hw}>
                    {hw} (Detected Hardware)
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">CRF Quality ({config.crf})</label>
              <input
                type="number"
                className="input mono"
                min={12}
                max={34}
                value={config.crf}
                onChange={(e) => setConfig({ ...config, crf: Number(e.target.value) || 20 })}
              />
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Audio Bitrate (AAC)</label>
              <select
                className="select"
                value={config.audioBitrate}
                onChange={(e) => setConfig({ ...config, audioBitrate: e.target.value })}
              >
                <option value="128k">128 kbps</option>
                <option value="192k">192 kbps</option>
                <option value="256k">256 kbps</option>
                <option value="320k">320 kbps</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Output Filename</label>
              <input
                className="input mono"
                value={config.outputFilename}
                onChange={(e) => setConfig({ ...config, outputFilename: e.target.value })}
              />
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Timeline Mismatch Handling</label>
              <select
                className="select"
                value={config.durationMismatchStrategy}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    durationMismatchStrategy: e.target.value as VideoAssemblyConfig["durationMismatchStrategy"]
                  })
                }
              >
                <option value="preserve_full">Preserve Full Narration & Extend Hold Frame</option>
                <option value="trim_video_to_audio">Match Narration Duration</option>
                <option value="fail_on_mismatch">Fail on Mismatch</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label className="field-label">Scene Transitions</label>
              <select
                className="select"
                value={config.sceneTransition}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    sceneTransition: e.target.value as VideoAssemblyConfig["sceneTransition"]
                  })
                }
              >
                <option value="none">None (Continuous Cuts)</option>
                <option value="fade">Fade In / Fade Out</option>
              </select>
            </div>
          </div>

          {/* Audio Mixer + Subtitle Styling */}
          <div className="grid-two" style={{ marginBottom: 12 }}>
            <div
              style={{
                padding: 12,
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-input)"
              }}
            >
              <h3 style={{ margin: "0 0 8px", fontSize: 13.5 }}>Audio Mixer Controls</h3>
              <div className="field-group">
                <label className="field-label">
                  Narration Volume ({Math.round(config.audioMix.narrationVolume * 100)}%)
                </label>
                <input
                  type="range"
                  min={0.5}
                  max={1.8}
                  step={0.05}
                  value={config.audioMix.narrationVolume}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      audioMix: { ...config.audioMix, narrationVolume: Number(e.target.value) }
                    })
                  }
                />
              </div>

              <div className="field-group">
                <label className="field-label">Background Music Track</label>
                <select
                  className="select"
                  value={config.audioMix.backgroundMusicRelativePath ?? ""}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      audioMix: {
                        ...config.audioMix,
                        backgroundMusicRelativePath: e.target.value || null
                      }
                    })
                  }
                >
                  <option value="">None (Narration Only)</option>
                  {(validation?.backgroundMusicAssets ?? []).map((m) => (
                    <option key={m.relativePath} value={m.relativePath}>
                      {m.fileName} ({m.durationSeconds?.toFixed(1) ?? "?"}s)
                    </option>
                  ))}
                </select>
              </div>

              {config.audioMix.backgroundMusicRelativePath && (
                <div className="grid-two" style={{ marginBottom: 8 }}>
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label className="field-label">
                      Music Vol ({Math.round(config.audioMix.musicVolume * 100)}%)
                    </label>
                    <input
                      type="range"
                      min={0.05}
                      max={0.6}
                      step={0.02}
                      value={config.audioMix.musicVolume}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          audioMix: { ...config.audioMix, musicVolume: Number(e.target.value) }
                        })
                      }
                    />
                  </div>
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label className="field-label">
                      Fade In / Out ({config.audioMix.musicFadeInSeconds}s /{" "}
                      {config.audioMix.musicFadeOutSeconds}s)
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={4}
                      step={0.5}
                      value={config.audioMix.musicFadeOutSeconds}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          audioMix: { ...config.audioMix, musicFadeOutSeconds: Number(e.target.value) }
                        })
                      }
                    />
                  </div>
                </div>
              )}

              <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 8 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={config.audioMix.duckMusicUnderNarration}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        audioMix: { ...config.audioMix, duckMusicUnderNarration: e.target.checked }
                      })
                    }
                  />
                  Prevent music from overpowering narration
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={config.audioMix.loudnessNormalize}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        audioMix: { ...config.audioMix, loudnessNormalize: e.target.checked }
                      })
                    }
                  />
                  EBU R128 Loudness Normalize
                </label>
              </div>

              {(validation?.sfxAssets.length ?? 0) > 0 && (
                <div>
                  <button type="button" className="btn btn-sm" onClick={addSfxCue}>
                    + Add SFX Cue Timeline Trigger
                  </button>
                  {config.audioMix.sfxCues.map((cue, idx) => (
                    <div
                      key={cue.id}
                      style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "center" }}
                    >
                      <select
                        className="select"
                        value={cue.relativePath}
                        onChange={(e) => {
                          const next = [...config.audioMix.sfxCues];
                          next[idx] = { ...cue, relativePath: e.target.value };
                          setConfig({ ...config, audioMix: { ...config.audioMix, sfxCues: next } });
                        }}
                      >
                        {(validation?.sfxAssets ?? []).map((s) => (
                          <option key={s.relativePath} value={s.relativePath}>
                            {s.fileName}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        className="input mono"
                        style={{ width: 76 }}
                        step={0.1}
                        min={0}
                        value={cue.startSeconds}
                        onChange={(e) => {
                          const next = [...config.audioMix.sfxCues];
                          next[idx] = { ...cue, startSeconds: Number(e.target.value) || 0 };
                          setConfig({ ...config, audioMix: { ...config.audioMix, sfxCues: next } });
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          const next = config.audioMix.sfxCues.filter((_, i) => i !== idx);
                          setConfig({ ...config, audioMix: { ...config.audioMix, sfxCues: next } });
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-input)"
              }}
            >
              <h3 style={{ margin: "0 0 8px", fontSize: 13.5 }}>Subtitle Engine Styling</h3>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 8 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={config.subtitleStyle.burnSubtitles}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        subtitleStyle: { ...config.subtitleStyle, burnSubtitles: e.target.checked }
                      })
                    }
                  />
                  Burn subtitles into video (libass)
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={config.subtitleStyle.exportExternalSubtitles}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        subtitleStyle: {
                          ...config.subtitleStyle,
                          exportExternalSubtitles: e.target.checked
                        }
                      })
                    }
                  />
                  Export external SRT / VTT
                </label>
              </div>

              <div className="grid-two" style={{ marginBottom: 8 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Font Size ({config.subtitleStyle.fontSize}px)</label>
                  <input
                    type="number"
                    className="input mono"
                    min={28}
                    max={96}
                    value={config.subtitleStyle.fontSize}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        subtitleStyle: {
                          ...config.subtitleStyle,
                          fontSize: Number(e.target.value) || 52
                        }
                      })
                    }
                  />
                </div>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Vertical Placement</label>
                  <select
                    className="select"
                    value={config.subtitleStyle.verticalPosition}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        subtitleStyle: {
                          ...config.subtitleStyle,
                          verticalPosition: e.target.value as VideoAssemblyConfig["subtitleStyle"]["verticalPosition"]
                        }
                      })
                    }
                  >
                    <option value="lower_third">Lower Third (Shorts Safe Zone)</option>
                    <option value="bottom">Bottom</option>
                    <option value="center">Center</option>
                    <option value="top">Top</option>
                  </select>
                </div>
              </div>

              <div className="grid-two" style={{ marginBottom: 8 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Max Line Length ({config.subtitleStyle.maxLineLength})</label>
                  <input
                    type="number"
                    className="input mono"
                    min={16}
                    max={48}
                    value={config.subtitleStyle.maxLineLength}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        subtitleStyle: {
                          ...config.subtitleStyle,
                          maxLineLength: Number(e.target.value) || 32
                        }
                      })
                    }
                  />
                </div>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Alignment</label>
                  <select
                    className="select"
                    value={config.subtitleStyle.alignment}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        subtitleStyle: {
                          ...config.subtitleStyle,
                          alignment: e.target.value as "center" | "left" | "right"
                        }
                      })
                    }
                  >
                    <option value="center">Center</option>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                </div>
              </div>

              <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={config.subtitleStyle.backgroundBox}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        subtitleStyle: { ...config.subtitleStyle, backgroundBox: e.target.checked }
                      })
                    }
                  />
                  Background Box
                </label>
                <label style={{ fontSize: 12 }}>
                  Text:{" "}
                  <input
                    type="color"
                    value={config.subtitleStyle.primaryColorHex}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        subtitleStyle: {
                          ...config.subtitleStyle,
                          primaryColorHex: e.target.value
                        }
                      })
                    }
                  />
                </label>
                <label style={{ fontSize: 12 }}>
                  Outline:{" "}
                  <input
                    type="color"
                    value={config.subtitleStyle.outlineColorHex}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        subtitleStyle: {
                          ...config.subtitleStyle,
                          outlineColorHex: e.target.value
                        }
                      })
                    }
                  />
                </label>
              </div>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="checkbox"
                  checked={config.faststart}
                  onChange={(e) => setConfig({ ...config, faststart: e.target.checked })}
                />
                Web Faststart (+faststart)
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="checkbox"
                  checked={config.generatePreviewClip}
                  onChange={(e) => setConfig({ ...config, generatePreviewClip: e.target.checked })}
                />
                Generate Preview Proxy
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="checkbox"
                  checked={config.cleanupTempFiles}
                  onChange={(e) => setConfig({ ...config, cleanupTempFiles: e.target.checked })}
                />
                Clean Temp Intermediate Files
              </label>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              {isRunning ? (
                <button type="button" className="btn btn-danger" onClick={() => void onCancelAssembly()}>
                  Cancel Assembly
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!validation?.readyToAssemble}
                  onClick={() => void handleAssemble()}
                >
                  Assemble Final Video
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* D & E. VIDEO PREVIEW & FFPROBE VERIFICATION OUTPUT */}
      {(activeVideoRelPath || report) && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">D & E. Output Player & FFprobe Verification</h2>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {videoStatus?.finalVideoRelativePath && (
                <button
                  type="button"
                  className={`btn btn-sm ${previewMode === "final" ? "btn-primary" : ""}`}
                  onClick={() => setPreviewMode("final")}
                >
                  Play Final Video
                </button>
              )}
              {videoStatus?.previewVideoRelativePath && (
                <button
                  type="button"
                  className={`btn btn-sm ${previewMode === "preview" ? "btn-primary" : ""}`}
                  onClick={() => setPreviewMode("preview")}
                >
                  Play Preview Proxy
                </button>
              )}
              {activeVideoRelPath && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void onRevealOutputFile(project.id, activeVideoRelPath)}
                >
                  Reveal Final File
                </button>
              )}
            </div>
          </div>

          <div className="grid-two" style={{ marginBottom: 0 }}>
            <div>
              {activeVideoRelPath ? (
                <video
                  ref={videoRef}
                  controls
                  src={buildMediaUrl(project.id, activeVideoRelPath)}
                  onTimeUpdate={(e) => setVideoTime(e.currentTarget.currentTime)}
                  style={{
                    width: "100%",
                    maxHeight: 440,
                    background: "#000",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border-subtle)"
                  }}
                />
              ) : (
                <div style={{ color: "var(--text-muted)", fontSize: 12.5 }}>
                  No assembled MP4 output on disk yet.
                </div>
              )}
              <div
                className="mono"
                style={{
                  marginTop: 6,
                  padding: "6px 10px",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-input)",
                  fontSize: 12
                }}
              >
                Time: {videoTime.toFixed(2)}s • Subtitle Preview: {activeCueText || "—"}
              </div>
            </div>

            {report && (
              <div
                style={{
                  padding: 12,
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-input)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  fontSize: 12.5
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>FFprobe Output Verification</strong>
                  <span className={`badge ${report.ffprobe.valid ? "badge-ok" : "badge-err"}`}>
                    {report.ffprobe.valid ? "VERIFIED PLAYABLE MP4" : "VALIDATION FAILED"}
                  </span>
                </div>
                <div className="mono">
                  Container: {report.ffprobe.containerFormat} • Size:{" "}
                  {(report.ffprobe.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB
                </div>
                <div className="mono">
                  Video: {report.ffprobe.videoCodec} • {report.ffprobe.width}×{report.ffprobe.height} @{" "}
                  {report.ffprobe.fps}fps ({report.ffprobe.pixelFormat})
                </div>
                <div className="mono">
                  Audio: {report.ffprobe.audioCodec ?? "none"} • AudioDur:{" "}
                  {report.ffprobe.audioDurationSeconds?.toFixed(2) ?? "—"}s
                </div>
                <div className="mono">
                  Duration: {report.ffprobe.durationSeconds.toFixed(2)}s (Expected:{" "}
                  {report.ffprobe.expectedDurationSeconds?.toFixed(2) ?? "—"}s, Diff:{" "}
                  {report.ffprobe.durationDifferenceSeconds !== null
                    ? `${report.ffprobe.durationDifferenceSeconds >= 0 ? "+" : ""}${report.ffprobe.durationDifferenceSeconds.toFixed(3)}s`
                    : "—"}
                  )
                </div>
                <div className="mono">
                  Decode Verified: {report.ffprobe.decodeVerified ? "YES" : "NO"} • Job Time:{" "}
                  {(report.jobDurationMs / 1000).toFixed(1)}s
                </div>
                <div className="mono">
                  Levels: max={report.audioCheck.maxVolumeDb ?? "?"}dB, mean=
                  {report.audioCheck.meanVolumeDb ?? "?"}dB
                  {report.audioCheck.clippingDetected ? " (CLIPPING RISK)" : " (Clean)"}
                </div>
                {report.audioCheck.musicTooLoudWarning && (
                  <div className="alert-banner alert-warn" style={{ marginTop: 4 }}>
                    {report.audioCheck.musicTooLoudWarning}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

function pathLabel(rel: string): string {
  return rel.split(/[/\\]/).pop() ?? rel;
}

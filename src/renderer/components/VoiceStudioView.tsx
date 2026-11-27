import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  NarrationScript,
  ProjectContentBundle,
  SavedVoiceSettings,
  ScriptSection,
  SubtitleCue,
  TtsGenerationProgress,
  TtsProjectStatus,
  TtsProviderCredentialStatus,
  TtsProviderId,
  TtsVoiceInfo
} from "../../shared/domainTypes.js";

interface VoiceStudioViewProps {
  bundle: ProjectContentBundle | null;
  ttsStatus: TtsProjectStatus | null;
  credentials: TtsProviderCredentialStatus[];
  ttsProgress: TtsGenerationProgress | null;
  autoFitByDefault: boolean;
  onToggleAutoFitDefault: (enabled: boolean) => Promise<void>;
  onGoToSettings: () => void;
  onGoToScripts: () => void;
  onGoToStoryboard: () => void;
  onTestConnection: (
    providerId: TtsProviderId
  ) => Promise<{ ok: boolean; providerId: TtsProviderId; message: string }>;
  onListVoices: (providerId: TtsProviderId) => Promise<TtsVoiceInfo[]>;
  onSaveVoiceSettings: (
    projectId: string,
    settings: SavedVoiceSettings
  ) => Promise<SavedVoiceSettings>;
  onSaveScript: (projectId: string, script: NarrationScript) => Promise<void>;
  onGenerateNarration: (input: {
    projectId: string;
    settings: SavedVoiceSettings;
    mode?: "continuous_full" | "scene_by_scene";
    autoFit?: boolean;
    toleranceSeconds?: number;
    maxRegenerations?: number;
  }) => Promise<void>;
  onRegenerateScene: (input: {
    projectId: string;
    sceneNumber: number;
    settings: SavedVoiceSettings;
  }) => Promise<void>;
  onConvertToWav: (projectId: string) => Promise<void>;
  onSaveSubtitles: (projectId: string, cues: SubtitleCue[]) => Promise<void>;
  onRegenerateSubtitles: (projectId: string) => Promise<void>;
  onReadAudioBytes: (
    projectId: string,
    relativeAudioPath: string
  ) => Promise<{ mimeType: string; base64: string }>;
  onRevealAudioFile: (projectId: string, relativeAudioPath: string) => Promise<void>;
  onCancelGeneration: () => Promise<void>;
}

const DEFAULT_SETTINGS: SavedVoiceSettings = {
  providerId: "elevenlabs",
  voiceId: "",
  voiceName: "",
  elevenlabs: {
    modelId: "eleven_multilingual_v2",
    stability: 0.5,
    similarityBoost: 0.75,
    style: 0.0,
    speed: 1.0,
    useSpeakerBoost: true,
    outputFormat: "mp3_44100_128"
  },
  googleCloud: {
    languageCode: "en-US",
    speakingRate: 1.0,
    pitch: 0.0,
    audioEncoding: "MP3"
  },
  updatedAt: ""
};

function formatClock(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}.${tenths}`;
}

export const VoiceStudioView: React.FC<VoiceStudioViewProps> = ({
  bundle,
  ttsStatus,
  credentials,
  ttsProgress,
  autoFitByDefault,
  onToggleAutoFitDefault,
  onGoToSettings,
  onGoToScripts,
  onGoToStoryboard,
  onTestConnection,
  onListVoices,
  onSaveVoiceSettings,
  onSaveScript,
  onGenerateNarration,
  onRegenerateScene,
  onConvertToWav,
  onSaveSubtitles,
  onRegenerateSubtitles,
  onReadAudioBytes,
  onRevealAudioFile,
  onCancelGeneration
}) => {
  const [settings, setSettings] = useState<SavedVoiceSettings>(DEFAULT_SETTINGS);
  const [voices, setVoices] = useState<TtsVoiceInfo[]>([]);
  const [voiceFilter, setVoiceFilter] = useState("");
  const [connMessage, setConnMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [draftScript, setDraftScript] = useState<NarrationScript | null>(null);
  const [draftCues, setDraftCues] = useState<SubtitleCue[]>([]);
  const [subtitleTab, setSubtitleTab] = useState<"cues" | "srt" | "vtt">("cues");

  // Audio player state
  const [activeAudioRelPath, setActiveAudioRelPath] = useState<string | null>(null);
  const [audioObjectUrl, setAudioObjectUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (ttsStatus?.voiceSettings) {
      setSettings(ttsStatus.voiceSettings);
    } else {
      setSettings(DEFAULT_SETTINGS);
    }
    setDraftCues(ttsStatus?.subtitleCues ?? []);
    if (ttsStatus?.primaryAudioRelativePath) {
      setActiveAudioRelPath(ttsStatus.primaryAudioRelativePath);
    } else {
      setActiveAudioRelPath(null);
    }
  }, [bundle?.project.id, ttsStatus]);

  useEffect(() => {
    setDraftScript(bundle?.script ?? null);
  }, [bundle?.project.id, bundle?.script]);

  // Load audio bytes into Blob URL & decode waveform whenever activeAudioRelPath changes
  useEffect(() => {
    if (!bundle?.project.id || !activeAudioRelPath) {
      setAudioObjectUrl(null);
      setWaveformPeaks([]);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;

    void onReadAudioBytes(bundle.project.id, activeAudioRelPath)
      .then(async ({ mimeType, base64 }) => {
        if (cancelled) return;
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: mimeType });
        createdUrl = URL.createObjectURL(blob);
        setAudioObjectUrl(createdUrl);

        try {
          const audioCtx = new AudioContext();
          const decoded = await audioCtx.decodeAudioData(bytes.buffer.slice(0));
          const ch = decoded.getChannelData(0);
          const buckets = 96;
          const step = Math.max(1, Math.floor(ch.length / buckets));
          const peaks: number[] = [];
          for (let b = 0; b < buckets; b++) {
            let max = 0;
            const start = b * step;
            const end = Math.min(ch.length, start + step);
            for (let j = start; j < end; j++) {
              const v = Math.abs(ch[j] ?? 0);
              if (v > max) max = v;
            }
            peaks.push(max);
          }
          if (!cancelled) setWaveformPeaks(peaks);
          await audioCtx.close();
        } catch {
          if (!cancelled) setWaveformPeaks([]);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAudioObjectUrl(null);
          setWaveformPeaks([]);
        }
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [bundle?.project.id, activeAudioRelPath, ttsStatus?.metadata?.generatedAt]);

  // Draw waveform canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#101318";
    ctx.fillRect(0, 0, w, h);

    if (waveformPeaks.length === 0) return;
    const progressRatio = duration > 0 ? currentTime / duration : 0;
    const barW = w / waveformPeaks.length;

    waveformPeaks.forEach((peak, idx) => {
      const barH = Math.max(3, peak * (h - 10));
      const x = idx * barW;
      const y = (h - barH) / 2;
      ctx.fillStyle = idx / waveformPeaks.length <= progressRatio ? "#3b82f6" : "#3a4354";
      ctx.fillRect(x + 1, y, Math.max(1, barW - 2), barH);
    });
  }, [waveformPeaks, currentTime, duration]);

  const activeCred = useMemo(
    () => credentials.find((c) => c.providerId === settings.providerId) ?? null,
    [credentials, settings.providerId]
  );

  const filteredVoices = useMemo(() => {
    const q = voiceFilter.trim().toLowerCase();
    return voices.filter(
      (v) =>
        v.providerId === settings.providerId &&
        (!q ||
          v.name.toLowerCase().includes(q) ||
          (v.language ?? "").toLowerCase().includes(q) ||
          (v.accent ?? "").toLowerCase().includes(q) ||
          (v.description ?? "").toLowerCase().includes(q))
    );
  }, [voices, settings.providerId, voiceFilter]);

  if (!bundle) {
    return (
      <div className="card">
        <h1 className="page-title" style={{ marginBottom: 8 }}>
          Voice Studio
        </h1>
        <p style={{ color: "var(--text-secondary)" }}>
          Select or create a project first to generate narration and subtitles.
        </p>
      </div>
    );
  }

  const { project } = bundle;
  const isGenerating = ttsProgress?.status === "running" || busyAction === "generate";

  const handleTestAndLoadVoices = async () => {
    setError(null);
    setConnMessage(null);
    setBusyAction("voices");
    try {
      const conn = await onTestConnection(settings.providerId);
      setConnMessage(conn.message);
      const list = await onListVoices(settings.providerId);
      setVoices(list);
      if (!settings.voiceId && list[0]) {
        const updated: SavedVoiceSettings = {
          ...settings,
          voiceId: list[0].voiceId,
          voiceName: list[0].name
        };
        setSettings(updated);
        await onSaveVoiceSettings(project.id, updated);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerate = async (
    mode: "continuous_full" | "scene_by_scene",
    autoFit = false
  ) => {
    setError(null);
    setBusyAction("generate");
    try {
      await onGenerateNarration({
        projectId: project.id,
        settings,
        mode,
        autoFit,
        toleranceSeconds: 1.0,
        maxRegenerations: 2
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePlay = () => {
    const el = audioRef.current;
    if (!el || !audioObjectUrl) return;
    if (el.paused) {
      el.playbackRate = playbackSpeed;
      void el.play();
    } else {
      el.pause();
    }
  };

  const updateSectionText = (idx: number, patch: Partial<ScriptSection>) => {
    if (!draftScript) return;
    const nextSections = draftScript.sections.map((s, i) =>
      i === idx ? { ...s, ...patch } : s
    );
    const fullNarrationText = nextSections.map((s) => s.narrationText.trim()).join("\n\n");
    const wordCount = fullNarrationText.split(/\s+/).filter(Boolean).length;
    setDraftScript({
      ...draftScript,
      sections: nextSections,
      fullNarrationText,
      wordCount
    });
  };

  const alignment = ttsStatus?.alignment ?? null;

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <h1 className="page-title">Voice Studio</h1>
            <span className="badge badge-ok">Phase 4 Active</span>
            <span className="badge badge-accent">{project.name}</span>
          </div>
          <p className="page-subtitle">
            Provider-independent narration synthesis, alignment, scene synchronization, and SRT/VTT
            subtitles saved to <code className="mono">08_audio/</code>.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn" onClick={onGoToSettings}>
            Configure Credentials
          </button>
          {!draftScript && (
            <button type="button" className="btn" onClick={onGoToScripts}>
              ← Complete Script First
            </button>
          )}
        </div>
      </div>

      {/* A. PROVIDER SELECTOR */}
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <h2 className="card-title">A. Cloud TTS Provider</h2>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span className={`badge ${activeCred?.configured ? "badge-ok" : "badge-warn"}`}>
              {activeCred?.configured
                ? `Configured (${activeCred.source}: ${activeCred.hint})`
                : "Not Configured"}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!activeCred?.configured || busyAction !== null}
              onClick={() => void handleTestAndLoadVoices()}
            >
              {busyAction === "voices" ? "Testing & Loading..." : "Test Connection & Load Voices"}
            </button>
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className={`btn ${settings.providerId === "elevenlabs" ? "btn-primary" : ""}`}
            onClick={() => setSettings({ ...settings, providerId: "elevenlabs", voiceId: "", voiceName: "" })}
          >
            ElevenLabs (Primary)
          </button>
          <button
            type="button"
            className={`btn ${settings.providerId === "google_cloud" ? "btn-primary" : ""}`}
            onClick={() => setSettings({ ...settings, providerId: "google_cloud", voiceId: "", voiceName: "" })}
          >
            Google Cloud TTS (Secondary)
          </button>
          {connMessage && <span className="badge badge-ok">{connMessage}</span>}
        </div>
      </div>

      {error && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      {ttsProgress && ttsProgress.status === "running" && (
        <div className="alert-banner" style={{ marginBottom: 14 }}>
          <strong>TTS Progress ({ttsProgress.current}/{ttsProgress.total}):</strong>{" "}
          {ttsProgress.message}
        </div>
      )}

      <div className="grid-two">
        {/* B. VOICE LIBRARY */}
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">B. Voice Library ({filteredVoices.length})</h2>
            {settings.voiceId && (
              <span className="badge badge-accent">
                Selected: {settings.voiceName || settings.voiceId}
              </span>
            )}
          </div>

          <div className="field-group">
            <input
              className="input"
              placeholder="Filter voices by name, language, accent..."
              value={voiceFilter}
              onChange={(e) => setVoiceFilter(e.target.value)}
            />
          </div>

          {!activeCred?.configured ? (
            <div style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>
              Configure your {settings.providerId === "elevenlabs" ? "ElevenLabs" : "Google Cloud"} API
              key in <strong>Settings</strong>, then click <strong>Test Connection & Load Voices</strong>.
            </div>
          ) : filteredVoices.length === 0 ? (
            <div style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>
              Click <strong>Test Connection & Load Voices</strong> above to fetch live voices from the
              provider.
            </div>
          ) : (
            <div style={{ maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
              {filteredVoices.slice(0, 60).map((v) => {
                const selected = settings.voiceId === v.voiceId;
                return (
                  <div
                    key={v.voiceId}
                    style={{
                      padding: 10,
                      borderRadius: "var(--radius-sm)",
                      border: `1px solid ${selected ? "var(--accent-primary)" : "var(--border-subtle)"}`,
                      background: "var(--bg-input)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>
                        {v.name}{" "}
                        <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                          ({v.voiceId})
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 4 }}>
                        {v.language && <span className="badge">{v.language}</span>}
                        {v.accent && <span className="badge">{v.accent}</span>}
                        {v.gender && <span className="badge">{v.gender}</span>}
                      </div>
                      {v.description && (
                        <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 4 }}>
                          {v.description}
                        </div>
                      )}
                    </div>

                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                      {v.previewUrl && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            if (sampleAudioRef.current) {
                              sampleAudioRef.current.src = v.previewUrl!;
                              void sampleAudioRef.current.play();
                            }
                          }}
                        >
                          Sample
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn btn-sm ${selected ? "btn-primary" : ""}`}
                        onClick={() => {
                          const updated: SavedVoiceSettings = {
                            ...settings,
                            voiceId: v.voiceId,
                            voiceName: v.name
                          };
                          setSettings(updated);
                          void onSaveVoiceSettings(project.id, updated);
                        }}
                      >
                        {selected ? "Selected" : "Select"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <audio ref={sampleAudioRef} hidden />
        </div>

        {/* C. PROVIDER-SPECIFIC VOICE SETTINGS */}
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">C. Voice Settings</h2>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void onSaveVoiceSettings(project.id, settings)}
            >
              Save Voice Config
            </button>
          </div>

          <div className="field-group">
            <label className="field-label">Voice ID</label>
            <input
              className="input mono"
              placeholder="Select from Voice Library or enter exact provider Voice ID"
              value={settings.voiceId}
              onChange={(e) => setSettings({ ...settings, voiceId: e.target.value })}
            />
          </div>

          {settings.providerId === "elevenlabs" ? (
            <>
              <div className="grid-two" style={{ marginBottom: 8 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Model</label>
                  <select
                    className="select"
                    value={settings.elevenlabs.modelId}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        elevenlabs: { ...settings.elevenlabs, modelId: e.target.value }
                      })
                    }
                  >
                    <option value="eleven_multilingual_v2">eleven_multilingual_v2</option>
                    <option value="eleven_flash_v2_5">eleven_flash_v2_5</option>
                    <option value="eleven_turbo_v2_5">eleven_turbo_v2_5</option>
                  </select>
                </div>

                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Output Format</label>
                  <select
                    className="select"
                    value={settings.elevenlabs.outputFormat}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        elevenlabs: {
                          ...settings.elevenlabs,
                          outputFormat: e.target.value as SavedVoiceSettings["elevenlabs"]["outputFormat"]
                        }
                      })
                    }
                  >
                    <option value="mp3_44100_128">MP3 44.1kHz 128kbps</option>
                    <option value="mp3_44100_192">MP3 44.1kHz 192kbps</option>
                    <option value="pcm_44100">PCM WAV 44.1kHz</option>
                  </select>
                </div>
              </div>

              <div className="grid-two" style={{ marginBottom: 8 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Stability ({settings.elevenlabs.stability})</label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.elevenlabs.stability}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        elevenlabs: { ...settings.elevenlabs, stability: Number(e.target.value) }
                      })
                    }
                  />
                </div>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">
                    Similarity Boost ({settings.elevenlabs.similarityBoost})
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.elevenlabs.similarityBoost}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        elevenlabs: {
                          ...settings.elevenlabs,
                          similarityBoost: Number(e.target.value)
                        }
                      })
                    }
                  />
                </div>
              </div>

              <div className="grid-two" style={{ marginBottom: 8 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Style ({settings.elevenlabs.style})</label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.elevenlabs.style}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        elevenlabs: { ...settings.elevenlabs, style: Number(e.target.value) }
                      })
                    }
                  />
                </div>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Speed ({settings.elevenlabs.speed}x)</label>
                  <input
                    type="range"
                    min={0.7}
                    max={1.2}
                    step={0.05}
                    value={settings.elevenlabs.speed}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        elevenlabs: { ...settings.elevenlabs, speed: Number(e.target.value) }
                      })
                    }
                  />
                </div>
              </div>

              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={settings.elevenlabs.useSpeakerBoost}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      elevenlabs: {
                        ...settings.elevenlabs,
                        useSpeakerBoost: e.target.checked
                      }
                    })
                  }
                />
                <span style={{ fontSize: 12.5 }}>Use Speaker Boost</span>
              </label>
            </>
          ) : (
            <>
              <div className="grid-two" style={{ marginBottom: 8 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Language Code</label>
                  <input
                    className="input mono"
                    value={settings.googleCloud.languageCode}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        googleCloud: { ...settings.googleCloud, languageCode: e.target.value }
                      })
                    }
                  />
                </div>

                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Audio Encoding</label>
                  <select
                    className="select"
                    value={settings.googleCloud.audioEncoding}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        googleCloud: {
                          ...settings.googleCloud,
                          audioEncoding: e.target.value as SavedVoiceSettings["googleCloud"]["audioEncoding"]
                        }
                      })
                    }
                  >
                    <option value="MP3">MP3</option>
                    <option value="LINEAR16">LINEAR16 (WAV)</option>
                    <option value="OGG_OPUS">OGG_OPUS</option>
                  </select>
                </div>
              </div>

              <div className="grid-two" style={{ marginBottom: 0 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">
                    Speaking Rate ({settings.googleCloud.speakingRate}x)
                  </label>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={settings.googleCloud.speakingRate}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        googleCloud: {
                          ...settings.googleCloud,
                          speakingRate: Number(e.target.value)
                        }
                      })
                    }
                  />
                </div>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label">Pitch ({settings.googleCloud.pitch} st)</label>
                  <input
                    type="range"
                    min={-10}
                    max={10}
                    step={0.5}
                    value={settings.googleCloud.pitch}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        googleCloud: { ...settings.googleCloud, pitch: Number(e.target.value) }
                      })
                    }
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* D & F. NARRATION EDITOR + GENERATION CONTROLS */}
      {draftScript && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">D. Narration Script & Generation Controls</h2>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <span className="badge mono">{draftScript.wordCount} words</span>
              <span className="badge mono">{draftScript.fullNarrationText.length} chars</span>
              <span className="badge mono">Target: {draftScript.targetDurationSeconds}s</span>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
            {draftScript.sections.map((sec, idx) => (
              <div
                key={sec.id}
                style={{
                  padding: 10,
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-input)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ display: "flex", gap: 6 }}>
                    <span className="badge mono">Scene {sec.sectionNumber}</span>
                    <span className="badge">{sec.role}</span>
                    <span className="badge mono">{sec.durationSeconds}s</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!settings.voiceId || isGenerating}
                    onClick={() =>
                      void onRegenerateScene({
                        projectId: project.id,
                        sceneNumber: sec.sectionNumber,
                        settings
                      })
                    }
                  >
                    Regenerate Scene Audio
                  </button>
                </div>
                <textarea
                  className="textarea"
                  rows={2}
                  value={sec.narrationText}
                  onChange={(e) => updateSectionText(idx, { narrationText: e.target.value })}
                />
              </div>
            ))}
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
              marginBottom: 10
            }}
          >
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                cursor: "pointer",
                fontSize: 12.5
              }}
            >
              <input
                type="checkbox"
                checked={autoFitByDefault}
                disabled={isGenerating}
                onChange={(e) => void onToggleAutoFitDefault(e.target.checked)}
              />
              <span>Automatically fit narration to storyboard duration (±1s, max 2 retries)</span>
            </label>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="btn"
              disabled={isGenerating}
              onClick={() => void onSaveScript(project.id, draftScript)}
            >
              Save Edited Narration
            </button>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {isGenerating ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => void onCancelGeneration()}
                >
                  Stop Auto-fit / Cancel Synthesis
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={!settings.voiceId || !activeCred?.configured}
                    onClick={() => void handleGenerate("scene_by_scene", false)}
                  >
                    Generate Scene-by-Scene
                  </button>
                  <button
                    type="button"
                    className={`btn ${!autoFitByDefault ? "btn-primary" : ""}`}
                    disabled={!settings.voiceId || !activeCred?.configured}
                    onClick={() => void handleGenerate("continuous_full", false)}
                  >
                    Generate Narration
                  </button>
                  <button
                    type="button"
                    className={`btn ${autoFitByDefault ? "btn-primary" : "btn-accent"}`}
                    disabled={!settings.voiceId || !activeCred?.configured}
                    onClick={() => void handleGenerate("continuous_full", true)}
                  >
                    Generate and Auto-fit
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* E. AUDIO PLAYER & WAVEFORM */}
      {ttsStatus?.primaryAudioRelativePath && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">E. Narration Audio Player</h2>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {ttsStatus.metadata && (
                <span className="badge badge-ok">
                  {ttsStatus.metadata.providerId} • {ttsStatus.metadata.timingPrecision}
                </span>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void onConvertToWav(project.id)}
              >
                {ttsStatus.wavAudioRelativePath ? "WAV Ready (Re-export)" : "Convert to WAV"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  void onRevealAudioFile(project.id, activeAudioRelPath ?? ttsStatus.primaryAudioRelativePath!)
                }
              >
                Reveal Audio File
              </button>
            </div>
          </div>

          <audio
            ref={audioRef}
            src={audioObjectUrl ?? undefined}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
          />

          <canvas
            ref={canvasRef}
            width={900}
            height={68}
            style={{
              width: "100%",
              height: 68,
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border-subtle)",
              marginBottom: 10,
              cursor: "pointer"
            }}
            onClick={(e) => {
              const el = audioRef.current;
              if (!el || !duration) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              el.currentTime = ratio * duration;
            }}
          />

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleTogglePlay}>
                {isPlaying ? "Pause" : "Play"}
              </button>
              <span className="mono" style={{ fontSize: 12 }}>
                {formatClock(currentTime)} / {formatClock(duration)}
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Preview Playback Only:</span>
              {[0.85, 1.0, 1.15, 1.25].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className={`btn btn-sm ${playbackSpeed === sp ? "btn-primary" : ""}`}
                  onClick={() => {
                    setPlaybackSpeed(sp);
                    if (audioRef.current) audioRef.current.playbackRate = sp;
                  }}
                >
                  {sp}x
                </button>
              ))}
            </div>
          </div>

          {ttsStatus.audioVersions && ttsStatus.audioVersions.length > 0 && (
            <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--border-subtle)" }}>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 6 }}>
                Preserved Audio Versions ({ttsStatus.audioVersions.length} saved in{" "}
                <code className="mono">08_audio/narration/versions/</code>):
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`btn btn-sm ${
                    activeAudioRelPath === ttsStatus.primaryAudioRelativePath ? "btn-primary" : ""
                  }`}
                  onClick={() => setActiveAudioRelPath(ttsStatus.primaryAudioRelativePath)}
                >
                  Active Selected Take
                </button>
                {ttsStatus.audioVersions.map((ver) => (
                  <button
                    key={ver.relativePath}
                    type="button"
                    className={`btn btn-sm ${activeAudioRelPath === ver.relativePath ? "btn-primary" : ""}`}
                    onClick={() => setActiveAudioRelPath(ver.relativePath)}
                  >
                    {ver.fileName} ({ver.speedLabel})
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* DURATION MISMATCH WARNING, AUTO-FIT REPORT & SCENE SYNCHRONIZATION */}
      {alignment && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <h2 className="card-title">Scene Synchronization & Duration Fitting</h2>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <span className="badge mono">
                Actual: {alignment.totalAudioDurationSeconds.toFixed(2)}s / Target:{" "}
                {alignment.targetDurationSeconds}s
              </span>
              {alignment.autoFit && (
                <span
                  className={`badge mono ${
                    alignment.autoFit.status === "matched"
                      ? "badge-ok"
                      : alignment.autoFit.status === "not_run"
                        ? ""
                        : "badge-warn"
                  }`}
                >
                  Speed: {alignment.autoFit.finalSpeed.toFixed(2)}x (
                  {alignment.autoFit.remainingDeltaSeconds >= 0 ? "+" : ""}
                  {alignment.autoFit.remainingDeltaSeconds.toFixed(2)}s)
                </span>
              )}
              <span className="badge">{alignment.timingPrecision}</span>
              {alignment.sceneSyncSummary?.originalBlenderTimelinePreserved && (
                <span className="badge badge-ok">Blender Timeline Preserved</span>
              )}
            </div>
          </div>

          {alignment.autoFit && (
            <div
              className={`alert-banner ${
                alignment.autoFit.status === "matched"
                  ? ""
                  : alignment.autoFit.status === "not_run"
                    ? ""
                    : "alert-warn"
              }`}
              style={{ marginBottom: 12 }}
            >
              <div>
                <strong>
                  Auto-Fit Status ({alignment.autoFit.status.replace(/_/g, " ")}):
                </strong>{" "}
                {alignment.autoFit.reasonMessage}
              </div>
              <div className="mono" style={{ fontSize: 11.5, marginTop: 6, color: "var(--text-secondary)" }}>
                Final Speed: {alignment.autoFit.finalSpeed.toFixed(2)}x (initial:{" "}
                {alignment.autoFit.initialSpeed.toFixed(2)}x, allowed range:{" "}
                {alignment.autoFit.naturalSpeedRange.min.toFixed(2)}x–
                {alignment.autoFit.naturalSpeedRange.max.toFixed(2)}x) • Regens Used:{" "}
                {alignment.autoFit.regenerationsUsed}/{alignment.autoFit.maxRegenerations}
              </div>
              {alignment.autoFit.attempts.length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                  {alignment.autoFit.attempts.map((att) => (
                    <span key={att.attemptNumber} className="badge mono">
                      #{att.attemptNumber}: {att.speedUsed.toFixed(2)}x →{" "}
                      {att.measuredDurationSeconds.toFixed(2)}s (
                      {att.deltaSeconds >= 0 ? "+" : ""}
                      {att.deltaSeconds.toFixed(2)}s)
                    </span>
                  ))}
                </div>
              )}
              {alignment.autoFit.status !== "matched" && (
                <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={isGenerating || !settings.voiceId || !activeCred?.configured}
                    onClick={() => void handleGenerate("continuous_full", true)}
                  >
                    Run Auto-fit (±1s)
                  </button>
                  <button type="button" className="btn btn-sm" onClick={onGoToScripts}>
                    Tighten Narration Script
                  </button>
                  <button type="button" className="btn btn-sm" onClick={onGoToStoryboard}>
                    Adjust Scene Durations in Storyboard
                  </button>
                </div>
              )}
            </div>
          )}

          {alignment.sceneSyncSummary && alignment.sceneSyncSummary.timingNotes.length > 0 && (
            <div
              className={`alert-banner ${
                alignment.sceneSyncSummary.mismatchedScenesCount > 0 ? "alert-warn" : ""
              }`}
              style={{ marginBottom: 12 }}
            >
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                Phase 5 Scene Boundary Readiness (
                {alignment.sceneSyncSummary.phase5AssemblyReady
                  ? "Ready for Phase 5 Assembly"
                  : "Needs Duration or Scene Review"}
                {" • "}Max Drift: {alignment.sceneSyncSummary.maxBoundaryDriftSeconds.toFixed(2)}s)
              </div>
              {alignment.sceneSyncSummary.timingNotes.map((note, idx) => (
                <div key={idx} style={{ fontSize: 12 }}>
                  • {note}
                </div>
              ))}
            </div>
          )}

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Scene</th>
                  <th>Storyboard</th>
                  <th>Speech Window</th>
                  <th>Boundary Drift</th>
                  <th>Actual</th>
                  <th>Delta</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {alignment.scenes.map((sc) => (
                  <tr key={sc.sceneNumber}>
                    <td className="mono">
                      Scene {sc.sceneNumber}
                      {typeof sc.storyboardStartSeconds === "number" &&
                        typeof sc.storyboardEndSeconds === "number" && (
                          <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                            SB {sc.storyboardStartSeconds.toFixed(1)}s–{sc.storyboardEndSeconds.toFixed(1)}s
                          </div>
                        )}
                    </td>
                    <td className="mono">{sc.storyboardDurationSeconds.toFixed(2)}s</td>
                    <td className="mono">
                      {sc.audioStartSeconds.toFixed(2)}s → {sc.audioEndSeconds.toFixed(2)}s
                    </td>
                    <td className="mono">
                      {typeof sc.startOffsetSeconds === "number"
                        ? `${sc.startOffsetSeconds >= 0 ? "+" : ""}${sc.startOffsetSeconds.toFixed(2)}s`
                        : "—"}
                    </td>
                    <td className="mono">{sc.actualAudioDurationSeconds.toFixed(2)}s</td>
                    <td className="mono">
                      {sc.deltaSeconds >= 0 ? `+${sc.deltaSeconds.toFixed(2)}s` : `${sc.deltaSeconds.toFixed(2)}s`}
                    </td>
                    <td>
                      <span className={`badge ${sc.hasConflict ? "badge-warn" : "badge-ok"}`}>
                        {sc.alignmentStatus}
                        {sc.hasConflict ? " (scene timing conflict)" : ""}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTITLE GENERATOR & EDITOR */}
      {ttsStatus && (ttsStatus.subtitleCues.length > 0 || ttsStatus.subtitlesSrt) && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Subtitles (SRT & WebVTT)</h2>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className={`btn btn-sm ${subtitleTab === "cues" ? "btn-primary" : ""}`}
                onClick={() => setSubtitleTab("cues")}
              >
                Cue Editor ({draftCues.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${subtitleTab === "srt" ? "btn-primary" : ""}`}
                onClick={() => setSubtitleTab("srt")}
              >
                SRT
              </button>
              <button
                type="button"
                className={`btn btn-sm ${subtitleTab === "vtt" ? "btn-primary" : ""}`}
                onClick={() => setSubtitleTab("vtt")}
              >
                WebVTT
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void onRegenerateSubtitles(project.id)}
              >
                Regenerate
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void onSaveSubtitles(project.id, draftCues)}
              >
                Save Subtitles
              </button>
            </div>
          </div>

          {subtitleTab === "cues" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 320, overflowY: "auto" }}>
              {draftCues.map((cue, idx) => (
                <div
                  key={`${cue.index}-${idx}`}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "80px 90px 90px 1fr",
                    gap: 8,
                    alignItems: "center"
                  }}
                >
                  <span className="mono badge">#{idx + 1}</span>
                  <input
                    type="number"
                    step={0.05}
                    className="input mono"
                    value={cue.startSeconds}
                    onChange={(e) => {
                      const next = [...draftCues];
                      next[idx] = { ...cue, startSeconds: Number(e.target.value) || 0 };
                      setDraftCues(next);
                    }}
                  />
                  <input
                    type="number"
                    step={0.05}
                    className="input mono"
                    value={cue.endSeconds}
                    onChange={(e) => {
                      const next = [...draftCues];
                      next[idx] = { ...cue, endSeconds: Number(e.target.value) || 0 };
                      setDraftCues(next);
                    }}
                  />
                  <input
                    className="input"
                    value={cue.text}
                    onChange={(e) => {
                      const next = [...draftCues];
                      next[idx] = { ...cue, text: e.target.value };
                      setDraftCues(next);
                    }}
                  />
                </div>
              ))}
            </div>
          ) : (
            <pre className="diff-box" style={{ maxHeight: 300 }}>
              {subtitleTab === "srt" ? ttsStatus.subtitlesSrt : ttsStatus.subtitlesVtt}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};

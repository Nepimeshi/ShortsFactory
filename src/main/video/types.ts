import type {
  AudioMixSettings,
  SubtitleStyleSettings,
  VideoAssemblyConfig
} from "../../shared/domainTypes.js";

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyleSettings = {
  burnSubtitles: true,
  exportExternalSubtitles: true,
  sourceFormat: "srt",
  fontSize: 52,
  fontName: "DejaVu Sans",
  primaryColorHex: "#FFFFFF",
  outlineColorHex: "#0B0F17",
  outlineWidth: 4,
  backgroundBox: true,
  backgroundOpacity: 0.55,
  verticalPosition: "lower_third",
  alignment: "center",
  maxLineLength: 32
};

export const DEFAULT_AUDIO_MIX: AudioMixSettings = {
  narrationVolume: 1.0,
  backgroundMusicRelativePath: null,
  musicVolume: 0.18,
  musicFadeInSeconds: 1.0,
  musicFadeOutSeconds: 2.0,
  duckMusicUnderNarration: true,
  loudnessNormalize: true,
  sfxCues: []
};

export function createDefaultVideoAssemblyConfig(projectId: string): VideoAssemblyConfig {
  return {
    projectId,
    width: 1080,
    height: 1920,
    fps: 30,
    videoCodec: "libx264",
    crf: 20,
    preset: "medium",
    audioBitrate: "192k",
    pixelFormat: "yuv420p",
    faststart: true,
    outputFilename: "final_short.mp4",
    generatePreviewClip: true,
    cleanupTempFiles: true,
    sceneTransition: "none",
    durationMismatchStrategy: "preserve_full",
    subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
    audioMix: { ...DEFAULT_AUDIO_MIX, sfxCues: [] }
  };
}

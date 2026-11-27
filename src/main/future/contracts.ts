/**
 * Modular service boundaries for Phases 2–8 of Shorts Factory.
 * Phase 1 defines these contracts cleanly so subsequent phases can be
 * implemented independently without refactoring the Electron/ACP core.
 */

export interface IdeaConcept {
  title: string;
  hook: string;
  category: string;
  factualClaims: string[];
  visualPitch: string;
}

export interface ScriptBundle {
  narrationText: string;
  estimatedDurationSeconds: number;
  sources: Array<{ title: string; url?: string; notes: string }>;
}

export interface StoryboardShot {
  shotIndex: number;
  durationSeconds: number;
  narrationSegment: string;
  visualDescription: string;
  cameraMovement: string;
}

/** Phase 2 — AI Idea, Research, Script, and Storyboard Generation */
export interface IdeaGenerationService {
  discoverTopics(category: string, count: number): Promise<IdeaConcept[]>;
  researchAndScript(concept: IdeaConcept): Promise<ScriptBundle>;
  generateStoryboard(concept: IdeaConcept, script: ScriptBundle): Promise<StoryboardShot[]>;
}

/** Phase 3 — Blender 3D Scene Generation & Background Rendering */
export interface BlenderRenderConfig {
  scriptPath: string;
  outputDir: string;
  resolutionX: number;
  resolutionY: number;
  fps: number;
  frameStart: number;
  frameEnd: number;
}

export interface BlenderSceneService {
  generateSceneScript(
    storyboard: StoryboardShot[],
    outputScriptPath: string
  ): Promise<{ scriptPath: string; templateUsed: string | null }>;
  renderInBackground(config: BlenderRenderConfig): Promise<{
    renderedFramesDir: string;
    frameCount: number;
  }>;
}

/** Phase 4 — Provider-Independent Text-to-Speech Interface */
export interface TtsSynthesisRequest {
  text: string;
  voiceId: string;
  outputPath: string;
  speakingRate?: number;
}

export interface TtsSynthesisResult {
  audioPath: string;
  durationSeconds: number;
  wordTimings?: Array<{ word: string; startSeconds: number; endSeconds: number }>;
}

export interface TtsProvider {
  readonly providerId: string;
  readonly displayName: string;
  isConfigured(): Promise<boolean>;
  listVoices(): Promise<Array<{ id: string; name: string; language: string }>>;
  synthesize(request: TtsSynthesisRequest): Promise<TtsSynthesisResult>;
}

/** Phase 5 — FFmpeg Video Assembly */
export interface FfmpegAssemblyRequest {
  framesPatternOrVideo: string;
  narrationAudioPath: string;
  backgroundMusicPath?: string;
  subtitlesPath?: string;
  fps: number;
  outputMp4Path: string;
}

export interface FfmpegAssemblerService {
  assembleShort(request: FfmpegAssemblyRequest): Promise<{ outputMp4Path: string; durationSeconds: number }>;
}

/** Phase 6 — Thumbnails & YouTube Metadata */
export interface YoutubeMetadataDraft {
  title: string;
  description: string;
  tags: string[];
  thumbnailConcept: string;
}

export interface ThumbnailMetadataService {
  generateMetadata(concept: IdeaConcept, script: ScriptBundle): Promise<YoutubeMetadataDraft>;
}

/** Phase 8 — YouTube OAuth & Publishing */
export interface YoutubeUploadRequest {
  videoPath: string;
  thumbnailPath?: string;
  metadata: YoutubeMetadataDraft;
  privacyStatus: "private" | "unlisted" | "public";
}

export interface YoutubePublisherService {
  isAuthenticated(): Promise<boolean>;
  uploadShort(request: YoutubeUploadRequest): Promise<{ videoId: string; url: string }>;
}

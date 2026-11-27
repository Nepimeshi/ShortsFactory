import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type {
  AcpRuntimeInfo,
  AnimationBlueprintDocument,
  AppSettings,
  AssetLibraryProgressEvent,
  AssetRegistryDocument,
  AssetSearchRequest,
  AutomationConfig,
  AutomationProgressEvent,
  BlenderJobState,
  ChannelBrandingConfig,
  ContentGenerationProgress,
  InspectionJobState,
  InspectionRepairActionType,
  LogEntry,
  NarrationScript,
  PendingPermissionRequest,
  PermissionDecision,
  QualityControlThresholdConfig,
  RemoteAssetCandidate,
  SavedVoiceSettings,
  StoryboardDocument,
  SubtitleCue,
  ThumbnailGenerationConfig,
  ThumbnailProgress,
  TopicHistoryStatus,
  TtsGenerationProgress,
  TtsProviderId,
  TtsVoiceInfo,
  VideoAssemblyConfig,
  VideoAssemblyJobState,
  VisualStyleBible,
  VisualStylePreset,
  YoutubeAutomationConfig,
  YoutubeMetadataDocument,
  YoutubeUploadProgressEvent,
  YoutubeUploadRequest
} from "../shared/domainTypes";
import type {
  AcpPlanEvent,
  AcpPromptCompleteEvent,
  AcpStreamChunkEvent,
  AcpToolCallEvent,
  BlenderExecutionOptions,
  CreateProjectInput,
  GenerateIdeasInput,
  GenerateScriptInput,
  IPC_CHANNELS as SHARED_IPC_CHANNELS,
  ShortsFactoryBridge,
  UpdateProjectInput
} from "../shared/ipcTypes";

// Sandboxed Electron preload scripts may only require("electron") at runtime.
// Typing against typeof SHARED_IPC_CHANNELS guarantees compile-time parity with src/shared/ipcTypes.ts.
const IPC_CHANNELS: typeof SHARED_IPC_CHANNELS = {
  APP_GET_STATE: "app:get-state",
  ENV_PROBE: "env:probe",
  SETTINGS_GET: "settings:get",
  SETTINGS_UPDATE: "settings:update",
  SETTINGS_BROWSE_PATH: "settings:browse-path",

  ENV_DIRECTOR_LIST_PRESETS: "env-director:list-presets",
  ENV_DIRECTOR_GET_BLUEPRINT: "env-director:get-blueprint",
  ENV_DIRECTOR_GENERATE: "env-director:generate",
  ENV_DIRECTOR_SAVE: "env-director:save",
  ENV_DIRECTOR_APPROVE: "env-director:approve",
  ENV_DIRECTOR_REGENERATE_SHOT: "env-director:regenerate-shot",
  ENV_DIRECTOR_AUTO_DIRECT: "env-director:auto-direct",

  ACP_CONNECT: "acp:connect",
  ACP_DISCONNECT: "acp:disconnect",
  ACP_RECONNECT: "acp:reconnect",
  ACP_GET_STATUS: "acp:get-status",
  ACP_CREATE_SESSION: "acp:create-session",
  ACP_SELECT_SESSION: "acp:select-session",
  ACP_SEND_PROMPT: "acp:send-prompt",
  ACP_CANCEL_TURN: "acp:cancel-turn",
  ACP_SET_MODE: "acp:set-mode",
  ACP_SET_CONFIG_OPTION: "acp:set-config-option",
  ACP_RESPOND_PERMISSION: "acp:respond-permission",

  PROJECT_LIST: "project:list",
  PROJECT_CREATE: "project:create",
  PROJECT_OPEN: "project:open",
  PROJECT_UPDATE: "project:update",
  PROJECT_GET_STRUCTURE: "project:get-structure",

  CONTENT_GENERATE_IDEAS: "content:generate-ideas",
  CONTENT_LIST_IDEAS: "content:list-ideas",
  CONTENT_DEVELOP_IDEA: "content:develop-idea",
  CONTENT_GET_PROJECT_BUNDLE: "content:get-project-bundle",
  CONTENT_RUN_RESEARCH: "content:run-research",
  CONTENT_GENERATE_SCRIPT: "content:generate-script",
  CONTENT_SAVE_SCRIPT: "content:save-script",
  CONTENT_GENERATE_STORYBOARD: "content:generate-storyboard",
  CONTENT_SAVE_STORYBOARD: "content:save-storyboard",
  CONTENT_GENERATE_BLUEPRINT: "content:generate-blueprint",
  CONTENT_SAVE_BLUEPRINT: "content:save-blueprint",
  CONTENT_APPROVE_BLUEPRINT: "content:approve-blueprint",
  CONTENT_VALIDATE_BLUEPRINT: "content:validate-blueprint",
  CONTENT_SAVE_STYLE_BIBLE: "content:save-style-bible",
  CONTENT_LIST_STYLE_PRESETS: "content:list-style-presets",
  CONTENT_SAVE_STYLE_PRESET: "content:save-style-preset",
  CONTENT_DELETE_STYLE_PRESET: "content:delete-style-preset",
  CONTENT_SAVE_ASSET_REGISTRY: "content:save-asset-registry",
  CONTENT_BUILD_PRODUCTION_PACKAGE: "content:build-production-package",

  BLENDER_PROBE_COMPUTE: "blender:probe-compute",
  BLENDER_GET_GPU_HEALTH: "blender:get-gpu-health",
  BLENDER_RUN_GPU_PREFLIGHT: "blender:run-gpu-preflight",
  BLENDER_GET_PROJECT_STATUS: "blender:get-project-status",
  BLENDER_GET_JOB_STATE: "blender:get-job-state",
  BLENDER_GENERATE_SCENES: "blender:generate-scenes",
  BLENDER_RENDER_PREVIEWS: "blender:render-previews",
  BLENDER_RENDER_ANIMATION: "blender:render-animation",
  BLENDER_CANCEL_JOB: "blender:cancel-job",
  BLENDER_LIST_JOBS: "blender:list-jobs",

  TTS_LIST_CREDENTIALS: "tts:list-credentials",
  TTS_SAVE_CREDENTIAL: "tts:save-credential",
  TTS_CLEAR_CREDENTIAL: "tts:clear-credential",
  TTS_TEST_CONNECTION: "tts:test-connection",
  TTS_LIST_VOICES: "tts:list-voices",
  TTS_GET_PROJECT_STATUS: "tts:get-project-status",
  TTS_SAVE_VOICE_SETTINGS: "tts:save-voice-settings",
  TTS_GENERATE_NARRATION: "tts:generate-narration",
  TTS_REGENERATE_SCENE: "tts:regenerate-scene",
  TTS_CONVERT_WAV: "tts:convert-wav",
  TTS_SAVE_SUBTITLES: "tts:save-subtitles",
  TTS_REGENERATE_SUBTITLES: "tts:regenerate-subtitles",
  TTS_READ_AUDIO_BYTES: "tts:read-audio-bytes",
  TTS_REVEAL_AUDIO_FILE: "tts:reveal-audio-file",
  TTS_CANCEL: "tts:cancel",

  VIDEO_PROBE_ENCODERS: "video:probe-encoders",
  VIDEO_GET_PROJECT_STATUS: "video:get-project-status",
  VIDEO_SAVE_CONFIG: "video:save-config",
  VIDEO_IMPORT_AUDIO_ASSET: "video:import-audio-asset",
  VIDEO_REMOVE_AUDIO_ASSET: "video:remove-audio-asset",
  VIDEO_ASSEMBLE_FINAL: "video:assemble-final",
  VIDEO_CANCEL_ASSEMBLY: "video:cancel-assembly",
  VIDEO_GET_JOB_STATE: "video:get-job-state",
  VIDEO_OPEN_FOLDER: "video:open-folder",
  VIDEO_REVEAL_FILE: "video:reveal-file",

  THUMBNAIL_GET_STATUS: "thumbnail:get-status",
  THUMBNAIL_GET_BRANDING: "thumbnail:get-branding",
  THUMBNAIL_SAVE_BRANDING: "thumbnail:save-branding",
  THUMBNAIL_IMPORT_LOGO: "thumbnail:import-logo",
  THUMBNAIL_GENERATE_CONCEPTS: "thumbnail:generate-concepts",
  THUMBNAIL_GENERATE_VARIATIONS: "thumbnail:generate-variations",
  THUMBNAIL_IMPORT_MANUAL: "thumbnail:import-manual",
  THUMBNAIL_SELECT_FINAL: "thumbnail:select-final",
  THUMBNAIL_CANCEL: "thumbnail:cancel",
  THUMBNAIL_OPEN_FOLDER: "thumbnail:open-folder",
  THUMBNAIL_REVEAL_FILE: "thumbnail:reveal-file",
  METADATA_GENERATE: "metadata:generate",
  METADATA_SAVE: "metadata:save",
  METADATA_RESTORE_VERSION: "metadata:restore-version",
  PUBLISHING_SAVE_PACKAGE: "publishing:save-package",

  AUTOMATION_GET_STATE: "automation:get-state",
  AUTOMATION_SAVE_CONFIG: "automation:save-config",
  AUTOMATION_START: "automation:start",
  AUTOMATION_PAUSE: "automation:pause",
  AUTOMATION_RESUME: "automation:resume",
  AUTOMATION_STOP: "automation:stop",
  AUTOMATION_GENERATE_ONE: "automation:generate-one",
  AUTOMATION_GENERATE_BATCH: "automation:generate-batch",
  AUTOMATION_APPROVE_JOB: "automation:approve-job",
  AUTOMATION_RETRY_JOB: "automation:retry-job",
  AUTOMATION_RETRY_FAILED: "automation:retry-failed",
  AUTOMATION_CANCEL_JOB: "automation:cancel-job",
  AUTOMATION_RUN_RECOVERY: "automation:run-recovery",
  AUTOMATION_UPDATE_TOPIC_STATUS: "automation:update-topic-status",
  AUTOMATION_LIST_LOGS: "automation:list-logs",

  YOUTUBE_GET_STATE: "youtube:get-state",
  YOUTUBE_IMPORT_OAUTH_CLIENT: "youtube:import-oauth-client",
  YOUTUBE_CLEAR_OAUTH_CLIENT: "youtube:clear-oauth-client",
  YOUTUBE_CONNECT: "youtube:connect",
  YOUTUBE_DISCONNECT: "youtube:disconnect",
  YOUTUBE_REFRESH_ACCOUNT: "youtube:refresh-account",
  YOUTUBE_PREPARE_DRAFT: "youtube:prepare-draft",
  YOUTUBE_ENQUEUE_UPLOAD: "youtube:enqueue-upload",
  YOUTUBE_RETRY_UPLOAD: "youtube:retry-upload",
  YOUTUBE_REMOVE_UPLOAD: "youtube:remove-upload",
  YOUTUBE_REFRESH_UPLOAD_STATUS: "youtube:refresh-upload-status",
  YOUTUBE_SAVE_AUTOMATION_CONFIG: "youtube:save-automation-config",

  PROJECT_VALIDATE_QUALITY: "project:validate-quality",
  PROJECT_CLEANUP_TEMP: "project:cleanup-temp",
  DIAGNOSTICS_GET_SNAPSHOT: "diagnostics:get-snapshot",
  DIAGNOSTICS_EXPORT_REPORT: "diagnostics:export-report",
  DIAGNOSTICS_PRUNE_LOGS: "diagnostics:prune-logs",
  SYSTEM_OPEN_EXTERNAL_URL: "system:open-external-url",

  ASSET_GET_LIBRARY_STATE: "asset:get-library-state",
  ASSET_SEARCH: "asset:search",
  ASSET_DOWNLOAD_AND_VALIDATE: "asset:download-and-validate",
  ASSET_DISCOVER_FOR_PROJECT: "asset:discover-for-project",
  ASSET_REUSE_IN_PROJECT: "asset:reuse-in-project",
  ASSET_TOGGLE_FAVORITE: "asset:toggle-favorite",
  ASSET_REMOVE: "asset:remove",
  ASSET_RETRY_VALIDATION: "asset:retry-validation",
  ASSET_IMPORT_LOCAL: "asset:import-local",
  ASSET_OPEN_FOLDER: "asset:open-folder",

  INSPECTION_GET_SUMMARY: "inspection:get-summary",
  INSPECTION_GET_JOB_STATE: "inspection:get-job-state",
  INSPECTION_RUN_PROJECT: "inspection:run-project",
  INSPECTION_RUN_SHOT: "inspection:run-shot",
  INSPECTION_APPLY_REPAIR: "inspection:apply-repair",
  INSPECTION_REJECT_REPAIR: "inspection:reject-repair",
  INSPECTION_APPROVE_SHOT: "inspection:approve-shot",
  INSPECTION_APPROVE_ALL: "inspection:approve-all",
  INSPECTION_MARK_INTENTIONAL: "inspection:mark-intentional",
  INSPECTION_CANCEL: "inspection:cancel",
  INSPECTION_OPEN_BLEND: "inspection:open-blend",
  INSPECTION_READ_IMAGE: "inspection:read-image",

  SESSION_LIST: "session:list",
  SESSION_MESSAGES: "session:messages",
  LOGS_LIST: "logs:list",
  PERMISSION_LOGS_LIST: "permission-logs:list",

  EVENT_ACP_STATUS: "event:acp-status",
  EVENT_ACP_STREAM_CHUNK: "event:acp-stream-chunk",
  EVENT_ACP_TOOL_CALL: "event:acp-tool-call",
  EVENT_ACP_PLAN: "event:acp-plan",
  EVENT_ACP_PROMPT_COMPLETE: "event:acp-prompt-complete",
  EVENT_ACP_PERMISSION_REQUEST: "event:acp-permission-request",
  EVENT_ACP_PERMISSION_RESOLVED: "event:acp-permission-resolved",
  EVENT_LOG_APPENDED: "event:log-appended",
  EVENT_CONTENT_PROGRESS: "event:content-progress",
  EVENT_BLENDER_PROGRESS: "event:blender-progress",
  EVENT_TTS_PROGRESS: "event:tts-progress",
  EVENT_VIDEO_PROGRESS: "event:video-progress",
  EVENT_THUMBNAIL_PROGRESS: "event:thumbnail-progress",
  EVENT_AUTOMATION_PROGRESS: "event:automation-progress",
  EVENT_YOUTUBE_PROGRESS: "event:youtube-progress",
  EVENT_ASSET_PROGRESS: "event:asset-progress",
  EVENT_INSPECTION_PROGRESS: "event:inspection-progress"
};

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => {
    cb(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: ShortsFactoryBridge = {
  getInitialState: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_STATE),
  probeEnvironment: () => ipcRenderer.invoke(IPC_CHANNELS.ENV_PROBE),
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  updateSettings: (partial: Partial<AppSettings>) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, partial),
  browseSettingPath: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_BROWSE_PATH, input),

  listEnvironmentPresets: () => ipcRenderer.invoke(IPC_CHANNELS.ENV_DIRECTOR_LIST_PRESETS),
  getEnvironmentBlueprint: (projectId) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENV_DIRECTOR_GET_BLUEPRINT, { projectId }),
  generateEnvironmentBlueprint: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENV_DIRECTOR_GENERATE, input),
  saveEnvironmentBlueprint: (projectId, doc) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENV_DIRECTOR_SAVE, { projectId, doc }),
  approveEnvironmentBlueprint: (projectId, approved) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENV_DIRECTOR_APPROVE, { projectId, approved }),
  regenerateShotEnvironment: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENV_DIRECTOR_REGENERATE_SHOT, input),
  autoDirectEnvironmentWithAi: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENV_DIRECTOR_AUTO_DIRECT, input),

  connectAcp: () => ipcRenderer.invoke(IPC_CHANNELS.ACP_CONNECT),
  disconnectAcp: () => ipcRenderer.invoke(IPC_CHANNELS.ACP_DISCONNECT),
  reconnectAcp: () => ipcRenderer.invoke(IPC_CHANNELS.ACP_RECONNECT),
  getAcpStatus: () => ipcRenderer.invoke(IPC_CHANNELS.ACP_GET_STATUS),
  createSession: (input) => ipcRenderer.invoke(IPC_CHANNELS.ACP_CREATE_SESSION, input),
  selectSession: (sessionId) => ipcRenderer.invoke(IPC_CHANNELS.ACP_SELECT_SESSION, sessionId),
  sendPrompt: (input) => ipcRenderer.invoke(IPC_CHANNELS.ACP_SEND_PROMPT, input),
  cancelTurn: (sessionId) => ipcRenderer.invoke(IPC_CHANNELS.ACP_CANCEL_TURN, sessionId),
  setSessionMode: (input) => ipcRenderer.invoke(IPC_CHANNELS.ACP_SET_MODE, input),
  setSessionConfigOption: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ACP_SET_CONFIG_OPTION, input),
  respondPermission: (decision: PermissionDecision) =>
    ipcRenderer.invoke(IPC_CHANNELS.ACP_RESPOND_PERMISSION, decision),

  listProjects: () => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_LIST),
  createProject: (input: CreateProjectInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_CREATE, input),
  openProject: (projectId: string) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_OPEN, projectId),
  updateProject: (input: UpdateProjectInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_UPDATE, input),
  getProjectStructure: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_GET_STRUCTURE, projectId),

  generateIdeas: (input: GenerateIdeasInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_GENERATE_IDEAS, input),
  listIdeas: () => ipcRenderer.invoke(IPC_CHANNELS.CONTENT_LIST_IDEAS),
  developIdeaToProject: (ideaId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_DEVELOP_IDEA, ideaId),
  getProjectBundle: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_GET_PROJECT_BUNDLE, projectId),
  runResearch: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_RUN_RESEARCH, projectId),
  generateScript: (input: GenerateScriptInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_GENERATE_SCRIPT, input),
  saveScript: (projectId: string, script: NarrationScript) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_SAVE_SCRIPT, { projectId, script }),
  generateStoryboard: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_GENERATE_STORYBOARD, projectId),
  saveStoryboard: (projectId: string, storyboard: StoryboardDocument) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_SAVE_STORYBOARD, { projectId, storyboard }),
  generateAnimationBlueprint: (input: {
    projectId: string;
    stylePresetId?: string | null;
    useAi?: boolean;
  }) => ipcRenderer.invoke(IPC_CHANNELS.CONTENT_GENERATE_BLUEPRINT, input),
  saveAnimationBlueprint: (projectId: string, blueprint: AnimationBlueprintDocument) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_SAVE_BLUEPRINT, { projectId, blueprint }),
  approveAnimationBlueprint: (projectId: string, approved: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_APPROVE_BLUEPRINT, { projectId, approved }),
  validateAnimationBlueprint: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_VALIDATE_BLUEPRINT, projectId),
  saveVisualStyleBible: (projectId: string, styleBible: VisualStyleBible) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_SAVE_STYLE_BIBLE, { projectId, styleBible }),
  listVisualStylePresets: () => ipcRenderer.invoke(IPC_CHANNELS.CONTENT_LIST_STYLE_PRESETS),
  saveVisualStylePreset: (preset: VisualStylePreset) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_SAVE_STYLE_PRESET, preset),
  deleteVisualStylePreset: (presetId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_DELETE_STYLE_PRESET, presetId),
  saveAssetRegistry: (projectId: string, registry: AssetRegistryDocument) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_SAVE_ASSET_REGISTRY, { projectId, registry }),
  buildProductionPackage: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONTENT_BUILD_PRODUCTION_PACKAGE, projectId),

  probeBlenderCompute: () => ipcRenderer.invoke(IPC_CHANNELS.BLENDER_PROBE_COMPUTE),
  getBlenderGpuHealth: () => ipcRenderer.invoke(IPC_CHANNELS.BLENDER_GET_GPU_HEALTH),
  runBlenderGpuPreflight: (options?: {
    backend?: "OPTIX" | "CUDA" | "HIP";
    selectedDeviceIds?: string[];
  }) => ipcRenderer.invoke(IPC_CHANNELS.BLENDER_RUN_GPU_PREFLIGHT, options),
  getBlenderProjectStatus: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.BLENDER_GET_PROJECT_STATUS, projectId),
  getBlenderJobState: () => ipcRenderer.invoke(IPC_CHANNELS.BLENDER_GET_JOB_STATE),
  generateBlenderScenes: (options: BlenderExecutionOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.BLENDER_GENERATE_SCENES, options),
  renderBlenderPreviews: (options: BlenderExecutionOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.BLENDER_RENDER_PREVIEWS, options),
  renderBlenderAnimation: (options: BlenderExecutionOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.BLENDER_RENDER_ANIMATION, options),
  cancelBlenderJob: () => ipcRenderer.invoke(IPC_CHANNELS.BLENDER_CANCEL_JOB),
  listProductionJobs: (projectId?: string | null) =>
    ipcRenderer.invoke(IPC_CHANNELS.BLENDER_LIST_JOBS, projectId),

  listTtsCredentials: () => ipcRenderer.invoke(IPC_CHANNELS.TTS_LIST_CREDENTIALS),
  saveTtsCredential: (input: {
    providerId: TtsProviderId;
    secret: string;
    sessionOnly?: boolean;
  }) => ipcRenderer.invoke(IPC_CHANNELS.TTS_SAVE_CREDENTIAL, input),
  clearTtsCredential: (providerId: TtsProviderId) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_CLEAR_CREDENTIAL, providerId),
  testTtsConnection: (providerId: TtsProviderId) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_TEST_CONNECTION, providerId),
  listTtsVoices: (providerId: TtsProviderId) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_LIST_VOICES, providerId),
  getTtsProjectStatus: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_GET_PROJECT_STATUS, projectId),
  saveTtsVoiceSettings: (projectId: string, settings: SavedVoiceSettings) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_SAVE_VOICE_SETTINGS, { projectId, settings }),
  generateTtsNarration: (input: {
    projectId: string;
    settings: SavedVoiceSettings;
    mode?: "continuous_full" | "scene_by_scene";
    autoFit?: boolean;
    toleranceSeconds?: number;
    maxRegenerations?: number;
  }) => ipcRenderer.invoke(IPC_CHANNELS.TTS_GENERATE_NARRATION, input),
  regenerateTtsScene: (input: {
    projectId: string;
    sceneNumber: number;
    settings: SavedVoiceSettings;
  }) => ipcRenderer.invoke(IPC_CHANNELS.TTS_REGENERATE_SCENE, input),
  convertTtsNarrationToWav: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_CONVERT_WAV, projectId),
  saveTtsSubtitles: (projectId: string, cues: SubtitleCue[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_SAVE_SUBTITLES, { projectId, cues }),
  regenerateTtsSubtitles: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_REGENERATE_SUBTITLES, projectId),
  readTtsAudioBytes: (projectId: string, relativeAudioPath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_READ_AUDIO_BYTES, { projectId, relativeAudioPath }),
  revealTtsAudioFile: (projectId: string, relativeAudioPath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_REVEAL_AUDIO_FILE, { projectId, relativeAudioPath }),
  cancelTtsGeneration: () => ipcRenderer.invoke(IPC_CHANNELS.TTS_CANCEL),

  probeFfmpegEncoders: () => ipcRenderer.invoke(IPC_CHANNELS.VIDEO_PROBE_ENCODERS),
  getVideoProjectStatus: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIDEO_GET_PROJECT_STATUS, projectId),
  saveVideoAssemblyConfig: (projectId: string, config: VideoAssemblyConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIDEO_SAVE_CONFIG, { projectId, config }),
  importVideoAudioAsset: (input: {
    projectId: string;
    kind: "music" | "sfx";
    sourceFilePath?: string;
  }) => ipcRenderer.invoke(IPC_CHANNELS.VIDEO_IMPORT_AUDIO_ASSET, input),
  removeVideoAudioAsset: (input: { projectId: string; relativePath: string }) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIDEO_REMOVE_AUDIO_ASSET, input),
  assembleFinalVideo: (config: VideoAssemblyConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIDEO_ASSEMBLE_FINAL, config),
  cancelVideoAssembly: () => ipcRenderer.invoke(IPC_CHANNELS.VIDEO_CANCEL_ASSEMBLY),
  getVideoJobState: () => ipcRenderer.invoke(IPC_CHANNELS.VIDEO_GET_JOB_STATE),
  openVideoOutputFolder: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIDEO_OPEN_FOLDER, projectId),
  revealVideoOutputFile: (projectId: string, relativePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VIDEO_REVEAL_FILE, { projectId, relativePath }),

  getThumbnailProjectStatus: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_GET_STATUS, projectId),
  getChannelBranding: () => ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_GET_BRANDING),
  saveChannelBranding: (branding: ChannelBrandingConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_SAVE_BRANDING, branding),
  importChannelBrandingLogo: (sourceFilePath?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_IMPORT_LOGO, sourceFilePath),
  generateThumbnailConcepts: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_GENERATE_CONCEPTS, projectId),
  generateThumbnails: (config: ThumbnailGenerationConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_GENERATE_VARIATIONS, config),
  importManualThumbnailSource: (input: { projectId: string; sourceFilePath?: string }) =>
    ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_IMPORT_MANUAL, input),
  selectFinalThumbnail: (input: { projectId: string; variationIndex: number }) =>
    ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_SELECT_FINAL, input),
  cancelThumbnailGeneration: () => ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_CANCEL),
  openThumbnailFolder: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_OPEN_FOLDER, projectId),
  revealThumbnailFile: (projectId: string, relativePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.THUMBNAIL_REVEAL_FILE, { projectId, relativePath }),
  generateYoutubeMetadata: (input: {
    projectId: string;
    field?: "all" | "titles" | "description" | "hashtags" | "tags" | "pinnedComment" | "promotionalDescription";
    existingDraft?: YoutubeMetadataDocument | null;
  }) => ipcRenderer.invoke(IPC_CHANNELS.METADATA_GENERATE, input),
  saveYoutubeMetadata: (projectId: string, metadata: YoutubeMetadataDocument) =>
    ipcRenderer.invoke(IPC_CHANNELS.METADATA_SAVE, { projectId, metadata }),
  restoreMetadataVersion: (projectId: string, versionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.METADATA_RESTORE_VERSION, { projectId, versionId }),
  savePublishingPackage: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PUBLISHING_SAVE_PACKAGE, projectId),

  getAutomationState: () => ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_GET_STATE),
  saveAutomationConfig: (config: AutomationConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_SAVE_CONFIG, config),
  startAutomation: () => ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_START),
  pauseAutomation: () => ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_PAUSE),
  resumeAutomation: () => ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_RESUME),
  stopAutomation: () => ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_STOP),
  generateOneAutomatedVideo: (input?: {
    topicPrompt?: string;
    category?: string;
    priority?: number;
  }) => ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_GENERATE_ONE, input),
  generateBatchAutomatedVideos: (input: {
    count: number;
    category?: string;
    focusPrompt?: string;
  }) => ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_GENERATE_BATCH, input),
  approveAutomationJob: (jobId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_APPROVE_JOB, jobId),
  retryAutomationJob: (jobId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_RETRY_JOB, jobId),
  retryAllFailedAutomationJobs: () =>
    ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_RETRY_FAILED),
  cancelAutomationJob: (jobId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_CANCEL_JOB, jobId),
  runAutomationRecoveryCheck: () =>
    ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_RUN_RECOVERY),
  updateTopicHistoryStatus: (input: {
    topicId: string;
    status: TopicHistoryStatus;
    notes?: string;
  }) => ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_UPDATE_TOPIC_STATUS, input),
  listAutomationLogs: (limit?: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.AUTOMATION_LIST_LOGS, limit),

  getYoutubeState: () => ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_GET_STATE),
  importYoutubeOAuthClient: (input: {
    jsonContent?: string;
    filePath?: string;
    sessionOnly?: boolean;
  }) => ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_IMPORT_OAUTH_CLIENT, input),
  clearYoutubeOAuthClient: () =>
    ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_CLEAR_OAUTH_CLIENT),
  connectYoutubeAccount: () => ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_CONNECT),
  disconnectYoutubeAccount: () =>
    ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_DISCONNECT),
  refreshYoutubeAccount: () =>
    ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_REFRESH_ACCOUNT),
  prepareYoutubeUploadDraft: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_PREPARE_DRAFT, projectId),
  enqueueYoutubeUpload: (input: YoutubeUploadRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_ENQUEUE_UPLOAD, input),
  retryYoutubeUpload: (jobId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_RETRY_UPLOAD, jobId),
  removeYoutubeUpload: (jobId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_REMOVE_UPLOAD, jobId),
  refreshYoutubeUploadStatus: (jobId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_REFRESH_UPLOAD_STATUS, jobId),
  saveYoutubeAutomationConfig: (config: YoutubeAutomationConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.YOUTUBE_SAVE_AUTOMATION_CONFIG, config),

  validateProjectQuality: (input: {
    projectId: string;
    thresholds?: QualityControlThresholdConfig;
  }) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_VALIDATE_QUALITY, input),
  cleanupProjectTempFiles: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_CLEANUP_TEMP, projectId),
  getDiagnosticsSnapshot: () =>
    ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS_GET_SNAPSHOT),
  exportDiagnosticsReport: () =>
    ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS_EXPORT_REPORT),
  pruneOldLogs: (keepCount?: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS_PRUNE_LOGS, keepCount),
  openSafeExternalUrl: (url: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_EXTERNAL_URL, url),

  getAssetLibraryState: () =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_GET_LIBRARY_STATE),
  searchRemoteAssets: (request: AssetSearchRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_SEARCH, request),
  downloadAndValidateAsset: (input: {
    candidate: RemoteAssetCandidate;
    projectId?: string | null;
    preferredFormat?: string;
    allowCcBy?: boolean;
  }) => ipcRenderer.invoke(IPC_CHANNELS.ASSET_DOWNLOAD_AND_VALIDATE, input),
  discoverAssetsForProject: (input: { projectId: string; allowCcBy?: boolean }) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_DISCOVER_FOR_PROJECT, input),
  reuseLocalAssetInProject: (input: {
    localAssetId: string;
    projectId: string;
    persistentAssetId?: string | null;
  }) => ipcRenderer.invoke(IPC_CHANNELS.ASSET_REUSE_IN_PROJECT, input),
  toggleAssetFavorite: (localAssetId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_TOGGLE_FAVORITE, localAssetId),
  removeLocalAsset: (localAssetId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_REMOVE, localAssetId),
  retryLocalAssetValidation: (localAssetId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_RETRY_VALIDATION, localAssetId),
  importLocalCharacterOrAnimation: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_IMPORT_LOCAL, input),
  openLocalAssetFolder: (localAssetId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSET_OPEN_FOLDER, localAssetId),

  getInspectionSummary: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_GET_SUMMARY, projectId),
  getInspectionJobState: () =>
    ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_GET_JOB_STATE),
  runProjectInspection: (input: {
    projectId: string;
    autoRepair?: boolean;
    renderPreviews?: boolean;
  }) => ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_RUN_PROJECT, input),
  runShotInspection: (input: {
    projectId: string;
    shotId: string;
    renderPreviews?: boolean;
  }) => ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_RUN_SHOT, input),
  applyShotRepair: (input: {
    projectId: string;
    shotId: string;
    actionType?: InspectionRepairActionType;
    targetObject?: string | null;
  }) => ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_APPLY_REPAIR, input),
  rejectShotRepair: (input: { projectId: string; shotId: string }) =>
    ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_REJECT_REPAIR, input),
  approveInspectionShot: (input: {
    projectId: string;
    shotId: string;
    approved: boolean;
  }) => ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_APPROVE_SHOT, input),
  approveAllInspectionShots: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_APPROVE_ALL, projectId),
  markInspectionIssueIntentional: (input: {
    projectId: string;
    shotId: string;
    issueId: string;
    reason: string;
  }) => ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_MARK_INTENTIONAL, input),
  cancelInspectionJob: () => ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_CANCEL),
  openProjectBlendInBlender: (projectId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_OPEN_BLEND, projectId),
  readInspectionImageDataUrl: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.INSPECTION_READ_IMAGE, filePath),

  listSessions: (projectId?: string | null) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_LIST, projectId),
  getSessionMessages: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_MESSAGES, sessionId),
  listLogs: (limit?: number) => ipcRenderer.invoke(IPC_CHANNELS.LOGS_LIST, limit),
  listPermissionLogs: (limit?: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.PERMISSION_LOGS_LIST, limit),

  onAcpStatus: (cb: (info: AcpRuntimeInfo) => void) =>
    subscribe<AcpRuntimeInfo>(IPC_CHANNELS.EVENT_ACP_STATUS, cb),
  onStreamChunk: (cb: (evt: AcpStreamChunkEvent) => void) =>
    subscribe<AcpStreamChunkEvent>(IPC_CHANNELS.EVENT_ACP_STREAM_CHUNK, cb),
  onToolCall: (cb: (evt: AcpToolCallEvent) => void) =>
    subscribe<AcpToolCallEvent>(IPC_CHANNELS.EVENT_ACP_TOOL_CALL, cb),
  onPlan: (cb: (evt: AcpPlanEvent) => void) =>
    subscribe<AcpPlanEvent>(IPC_CHANNELS.EVENT_ACP_PLAN, cb),
  onPromptComplete: (cb: (evt: AcpPromptCompleteEvent) => void) =>
    subscribe<AcpPromptCompleteEvent>(IPC_CHANNELS.EVENT_ACP_PROMPT_COMPLETE, cb),
  onPermissionRequest: (cb: (req: PendingPermissionRequest) => void) =>
    subscribe<PendingPermissionRequest>(IPC_CHANNELS.EVENT_ACP_PERMISSION_REQUEST, cb),
  onPermissionResolved: (cb: (data: { requestId: string }) => void) =>
    subscribe<{ requestId: string }>(IPC_CHANNELS.EVENT_ACP_PERMISSION_RESOLVED, cb),
  onLogAppended: (cb: (entry: LogEntry) => void) =>
    subscribe<LogEntry>(IPC_CHANNELS.EVENT_LOG_APPENDED, cb),
  onContentProgress: (cb: (progress: ContentGenerationProgress) => void) =>
    subscribe<ContentGenerationProgress>(IPC_CHANNELS.EVENT_CONTENT_PROGRESS, cb),
  onBlenderProgress: (cb: (state: BlenderJobState) => void) =>
    subscribe<BlenderJobState>(IPC_CHANNELS.EVENT_BLENDER_PROGRESS, cb),
  onTtsProgress: (cb: (progress: TtsGenerationProgress) => void) =>
    subscribe<TtsGenerationProgress>(IPC_CHANNELS.EVENT_TTS_PROGRESS, cb),
  onVideoProgress: (cb: (state: VideoAssemblyJobState) => void) =>
    subscribe<VideoAssemblyJobState>(IPC_CHANNELS.EVENT_VIDEO_PROGRESS, cb),
  onThumbnailProgress: (cb: (progress: ThumbnailProgress) => void) =>
    subscribe<ThumbnailProgress>(IPC_CHANNELS.EVENT_THUMBNAIL_PROGRESS, cb),
  onAutomationProgress: (cb: (evt: AutomationProgressEvent) => void) =>
    subscribe<AutomationProgressEvent>(IPC_CHANNELS.EVENT_AUTOMATION_PROGRESS, cb),
  onYoutubeProgress: (cb: (evt: YoutubeUploadProgressEvent) => void) =>
    subscribe<YoutubeUploadProgressEvent>(IPC_CHANNELS.EVENT_YOUTUBE_PROGRESS, cb),
  onAssetProgress: (cb: (evt: AssetLibraryProgressEvent) => void) =>
    subscribe<AssetLibraryProgressEvent>(IPC_CHANNELS.EVENT_ASSET_PROGRESS, cb),
  onInspectionProgress: (cb: (state: InspectionJobState) => void) =>
    subscribe<InspectionJobState>(IPC_CHANNELS.EVENT_INSPECTION_PROGRESS, cb)
};

contextBridge.exposeInMainWorld("shortsFactory", api);

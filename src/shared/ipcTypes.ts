import type {
  AcpRuntimeInfo,
  AnimationBlueprintDocument,
  AppSettings,
  AssetDiscoveryReport,
  AssetLibraryDashboardState,
  AssetLibraryProgressEvent,
  AssetRegistryDocument,
  AssetSearchRequest,
  AssetSearchResponse,
  BlenderComputeDevicePref,
  BlenderComputeInfo,
  BlenderGpuHealthState,
  BlenderJobState,
  BlenderProjectStatus,
  BlueprintValidationReport,
  ChatMessage,
  ContentGenerationProgress,
  DashboardSummary,
  EnvironmentBlueprintDocument,
  EnvironmentConstructionMethod,
  EnvironmentPresetDefinition,
  EnvironmentPresetId,
  EnvironmentStatus,
  EnvironmentStyleParameters,
  FfmpegEncoderCapabilities,
  IdeaItem,
  InspectionJobState,
  InspectionRepairActionType,
  LocalAssetRecord,
  LogEntry,
  NarrationScript,
  PendingPermissionRequest,
  PermissionDecision,
  PermissionLogEntry,
  PlanEntryRecord,
  ProductionJobRecord,
  ProductionPackageV2,
  ProjectContentBundle,
  ProjectDirectoryEntry,
  ProjectInspectionSummary,
  ProjectRecord,
  RemoteAssetCandidate,
  ResearchReport,
  SavedVoiceSettings,
  SessionRecord,
  ShotInspectionReport,
  StoryboardDocument,
  SubtitleCue,
  ThumbnailConcept,
  ThumbnailGenerationConfig,
  ThumbnailProgress,
  ThumbnailProjectStatus,
  ToolCallRecord,
  TtsGenerationProgress,
  TtsProjectStatus,
  TtsProviderCredentialStatus,
  TtsProviderId,
  TtsVoiceInfo,
  VideoAssemblyConfig,
  VideoAssemblyJobState,
  VideoAssemblyReport,
  VideoProjectStatus,
  VisualStyleBible,
  VisualStylePreset,
  ChannelBrandingConfig,
  PublishingPackageDocument,
  YoutubeMetadataDocument,
  AutomationActivityLog,
  AutomationConfig,
  AutomationDashboardState,
  AutomationJobRecord,
  AutomationProgressEvent,
  DiagnosticsSnapshot,
  QualityControlReport,
  QualityControlThresholdConfig,
  TempCleanupResult,
  TopicHistoryEntry,
  TopicHistoryStatus,
  YoutubeAutomationConfig,
  YoutubeDashboardState,
  YoutubeUploadDraft,
  YoutubeUploadJobRecord,
  YoutubeUploadProgressEvent,
  YoutubeUploadRequest
} from "./domainTypes.js";

export const IPC_CHANNELS = {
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

  // Phase 2 Content Pipeline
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

  // Phase 3 Blender 3D Engine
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

  // Phase 4 TTS & Voice Studio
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

  // Phase 5 FFmpeg Video Assembly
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

  // Phase 6 Thumbnail Studio & YouTube Metadata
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

  // Phase 7 Autonomous Batch Production & Automation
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

  // Phase 8 YouTube Integration & Optional Auto-Publishing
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

  // Phase 9 Quality Assurance, Diagnostics & Safe Utilities
  PROJECT_VALIDATE_QUALITY: "project:validate-quality",
  PROJECT_CLEANUP_TEMP: "project:cleanup-temp",
  DIAGNOSTICS_GET_SNAPSHOT: "diagnostics:get-snapshot",
  DIAGNOSTICS_EXPORT_REPORT: "diagnostics:export-report",
  DIAGNOSTICS_PRUNE_LOGS: "diagnostics:prune-logs",
  SYSTEM_OPEN_EXTERNAL_URL: "system:open-external-url",

  // Free 3D Asset Library & Automatic Downloader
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

  // Step 4 Animation Inspection & Automatic Quality Control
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

  // Main -> Renderer push events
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
} as const;

export interface CreateProjectInput {
  name: string;
  topic: string;
  category: string;
  notes?: string;
}

export interface UpdateProjectInput {
  id: string;
  name?: string;
  topic?: string;
  category?: string;
  status?: "draft" | "active" | "completed" | "archived";
  notes?: string;
  acpSessionId?: string | null;
  modelId?: string | null;
}

export interface GenerateIdeasInput {
  category: string;
  count: number;
  targetDurationSeconds: number;
  focusPrompt?: string;
}

export interface GenerateScriptInput {
  projectId: string;
  targetDurationSeconds: number;
  toneNotes?: string;
}

export interface AcpStreamChunkEvent {
  sessionId: string;
  messageId: string;
  kind: "agent_message_chunk" | "agent_thought_chunk" | "user_message_chunk";
  text: string;
}

export interface AcpToolCallEvent {
  sessionId: string;
  toolCall: ToolCallRecord;
}

export interface AcpPlanEvent {
  sessionId: string;
  entries: PlanEntryRecord[];
}

export interface AcpPromptCompleteEvent {
  sessionId: string;
  stopReason: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    cachedReadTokens?: number;
    cachedWriteTokens?: number;
    thoughtTokens?: number;
    totalTokens?: number;
  } | null;
  error?: string | null;
}

export interface BlenderExecutionOptions {
  projectId: string;
  device?: BlenderComputeDevicePref;
  selectedDeviceIds?: string[];
  engine?: "CYCLES" | "BLENDER_EEVEE";
  samples?: number;
  resScale?: number;
  startFrame?: number;
  endFrame?: number;
}

export interface InitialAppState {
  acp: AcpRuntimeInfo;
  environment: EnvironmentStatus;
  settings: AppSettings;
  projects: ProjectRecord[];
  activeProjectId: string | null;
  sessions: SessionRecord[];
  dashboard: DashboardSummary;
  logs: LogEntry[];
  permissionLogs: PermissionLogEntry[];
  pendingPermissions: PendingPermissionRequest[];
  ideas: IdeaItem[];
  ttsCredentials: TtsProviderCredentialStatus[];
}

export interface ShortsFactoryBridge {
  getInitialState(): Promise<InitialAppState>;
  probeEnvironment(): Promise<EnvironmentStatus>;
  getSettings(): Promise<AppSettings>;
  updateSettings(partial: Partial<AppSettings>): Promise<AppSettings>;
  browseSettingPath(input: {
    kind: "file" | "directory";
    title?: string;
    defaultPath?: string;
  }): Promise<string | null>;

  listEnvironmentPresets(): Promise<EnvironmentPresetDefinition[]>;
  getEnvironmentBlueprint(projectId: string): Promise<EnvironmentBlueprintDocument | null>;
  generateEnvironmentBlueprint(input: {
    projectId: string;
    defaultPresetId?: EnvironmentPresetId;
    constructionMethod?: EnvironmentConstructionMethod;
    styleParams?: Partial<EnvironmentStyleParameters>;
    autoGenerateEnabled?: boolean;
  }): Promise<EnvironmentBlueprintDocument>;
  saveEnvironmentBlueprint(
    projectId: string,
    doc: EnvironmentBlueprintDocument
  ): Promise<EnvironmentBlueprintDocument>;
  approveEnvironmentBlueprint(
    projectId: string,
    approved: boolean
  ): Promise<EnvironmentBlueprintDocument>;
  regenerateShotEnvironment(input: {
    projectId: string;
    sceneNumber: number;
    presetId?: EnvironmentPresetId;
    constructionMethod?: EnvironmentConstructionMethod;
  }): Promise<EnvironmentBlueprintDocument>;
  autoDirectEnvironmentWithAi(input: {
    projectId: string;
    useAi?: boolean;
    autoDownloadHdri?: boolean;
    autoApprove?: boolean;
  }): Promise<EnvironmentBlueprintDocument>;

  connectAcp(): Promise<AcpRuntimeInfo>;
  disconnectAcp(): Promise<AcpRuntimeInfo>;
  reconnectAcp(): Promise<AcpRuntimeInfo>;
  getAcpStatus(): Promise<AcpRuntimeInfo>;
  createSession(input: {
    projectId?: string | null;
    cwd?: string;
    title?: string;
  }): Promise<{ session: SessionRecord; acp: AcpRuntimeInfo }>;
  selectSession(sessionId: string): Promise<{
    session: SessionRecord | null;
    messages: ChatMessage[];
    acp: AcpRuntimeInfo;
  }>;
  sendPrompt(input: {
    sessionId: string;
    text: string;
  }): Promise<{ stopReason: string; assistantText?: string }>;
  cancelTurn(sessionId: string): Promise<void>;
  setSessionMode(input: {
    sessionId: string;
    modeId: string;
  }): Promise<AcpRuntimeInfo>;
  setSessionConfigOption(input: {
    sessionId: string;
    configId: string;
    value: string | boolean;
  }): Promise<AcpRuntimeInfo>;
  respondPermission(decision: PermissionDecision): Promise<void>;

  listProjects(): Promise<ProjectRecord[]>;
  createProject(input: CreateProjectInput): Promise<ProjectRecord>;
  openProject(projectId: string): Promise<{
    project: ProjectRecord;
    structure: ProjectDirectoryEntry[];
    sessions: SessionRecord[];
    bundle: ProjectContentBundle;
  }>;
  updateProject(input: UpdateProjectInput): Promise<ProjectRecord>;
  getProjectStructure(projectId: string): Promise<ProjectDirectoryEntry[]>;

  generateIdeas(input: GenerateIdeasInput): Promise<IdeaItem[]>;
  listIdeas(): Promise<IdeaItem[]>;
  developIdeaToProject(ideaId: string): Promise<{
    project: ProjectRecord;
    structure: ProjectDirectoryEntry[];
    bundle: ProjectContentBundle;
  }>;
  getProjectBundle(projectId: string): Promise<ProjectContentBundle>;
  runResearch(projectId: string): Promise<ResearchReport>;
  generateScript(input: GenerateScriptInput): Promise<NarrationScript>;
  saveScript(projectId: string, script: NarrationScript): Promise<NarrationScript>;
  generateStoryboard(projectId: string): Promise<StoryboardDocument>;
  saveStoryboard(
    projectId: string,
    storyboard: StoryboardDocument
  ): Promise<StoryboardDocument>;
  generateAnimationBlueprint(input: {
    projectId: string;
    stylePresetId?: string | null;
    useAi?: boolean;
  }): Promise<{
    blueprint: AnimationBlueprintDocument;
    styleBible: VisualStyleBible;
    assetRegistry: AssetRegistryDocument;
  }>;
  saveAnimationBlueprint(
    projectId: string,
    blueprint: AnimationBlueprintDocument
  ): Promise<AnimationBlueprintDocument>;
  approveAnimationBlueprint(
    projectId: string,
    approved: boolean
  ): Promise<AnimationBlueprintDocument>;
  validateAnimationBlueprint(projectId: string): Promise<BlueprintValidationReport>;
  saveVisualStyleBible(
    projectId: string,
    styleBible: VisualStyleBible
  ): Promise<VisualStyleBible>;
  listVisualStylePresets(): Promise<VisualStylePreset[]>;
  saveVisualStylePreset(preset: VisualStylePreset): Promise<VisualStylePreset[]>;
  deleteVisualStylePreset(presetId: string): Promise<VisualStylePreset[]>;
  saveAssetRegistry(
    projectId: string,
    registry: AssetRegistryDocument
  ): Promise<AssetRegistryDocument>;
  buildProductionPackage(projectId: string): Promise<ProductionPackageV2>;

  probeBlenderCompute(): Promise<BlenderComputeInfo>;
  getBlenderGpuHealth(): Promise<BlenderGpuHealthState>;
  runBlenderGpuPreflight(options?: {
    backend?: "OPTIX" | "CUDA" | "HIP";
    selectedDeviceIds?: string[];
  }): Promise<BlenderGpuHealthState>;
  getBlenderProjectStatus(projectId: string): Promise<BlenderProjectStatus>;
  getBlenderJobState(): Promise<BlenderJobState>;
  generateBlenderScenes(options: BlenderExecutionOptions): Promise<BlenderProjectStatus>;
  renderBlenderPreviews(options: BlenderExecutionOptions): Promise<BlenderProjectStatus>;
  renderBlenderAnimation(options: BlenderExecutionOptions): Promise<BlenderProjectStatus>;
  cancelBlenderJob(): Promise<void>;
  listProductionJobs(projectId?: string | null): Promise<ProductionJobRecord[]>;

  listTtsCredentials(): Promise<TtsProviderCredentialStatus[]>;
  saveTtsCredential(input: {
    providerId: TtsProviderId;
    secret: string;
    sessionOnly?: boolean;
  }): Promise<TtsProviderCredentialStatus>;
  clearTtsCredential(providerId: TtsProviderId): Promise<TtsProviderCredentialStatus>;
  testTtsConnection(
    providerId: TtsProviderId
  ): Promise<{ ok: boolean; providerId: TtsProviderId; message: string }>;
  listTtsVoices(providerId: TtsProviderId): Promise<TtsVoiceInfo[]>;
  getTtsProjectStatus(projectId: string): Promise<TtsProjectStatus>;
  saveTtsVoiceSettings(
    projectId: string,
    settings: SavedVoiceSettings
  ): Promise<SavedVoiceSettings>;
  generateTtsNarration(input: {
    projectId: string;
    settings: SavedVoiceSettings;
    mode?: "continuous_full" | "scene_by_scene";
    autoFit?: boolean;
    toleranceSeconds?: number;
    maxRegenerations?: number;
  }): Promise<TtsProjectStatus>;
  regenerateTtsScene(input: {
    projectId: string;
    sceneNumber: number;
    settings: SavedVoiceSettings;
  }): Promise<TtsProjectStatus>;
  convertTtsNarrationToWav(projectId: string): Promise<TtsProjectStatus>;
  saveTtsSubtitles(projectId: string, cues: SubtitleCue[]): Promise<TtsProjectStatus>;
  regenerateTtsSubtitles(projectId: string): Promise<TtsProjectStatus>;
  readTtsAudioBytes(
    projectId: string,
    relativeAudioPath: string
  ): Promise<{ mimeType: string; base64: string }>;
  revealTtsAudioFile(projectId: string, relativeAudioPath: string): Promise<void>;
  cancelTtsGeneration(): Promise<void>;

  probeFfmpegEncoders(): Promise<FfmpegEncoderCapabilities>;
  getVideoProjectStatus(projectId: string): Promise<VideoProjectStatus>;
  saveVideoAssemblyConfig(
    projectId: string,
    config: VideoAssemblyConfig
  ): Promise<VideoAssemblyConfig>;
  importVideoAudioAsset(input: {
    projectId: string;
    kind: "music" | "sfx";
    sourceFilePath?: string;
  }): Promise<VideoProjectStatus>;
  removeVideoAudioAsset(input: {
    projectId: string;
    relativePath: string;
  }): Promise<VideoProjectStatus>;
  assembleFinalVideo(config: VideoAssemblyConfig): Promise<VideoAssemblyReport>;
  cancelVideoAssembly(): Promise<void>;
  getVideoJobState(): Promise<VideoAssemblyJobState>;
  openVideoOutputFolder(projectId: string): Promise<void>;
  revealVideoOutputFile(projectId: string, relativePath: string): Promise<void>;

  getThumbnailProjectStatus(projectId: string): Promise<ThumbnailProjectStatus>;
  getChannelBranding(): Promise<ChannelBrandingConfig>;
  saveChannelBranding(branding: ChannelBrandingConfig): Promise<ChannelBrandingConfig>;
  importChannelBrandingLogo(sourceFilePath?: string): Promise<ChannelBrandingConfig>;
  generateThumbnailConcepts(projectId: string): Promise<ThumbnailConcept[]>;
  generateThumbnails(config: ThumbnailGenerationConfig): Promise<ThumbnailProjectStatus>;
  importManualThumbnailSource(input: {
    projectId: string;
    sourceFilePath?: string;
  }): Promise<ThumbnailProjectStatus>;
  selectFinalThumbnail(input: {
    projectId: string;
    variationIndex: number;
  }): Promise<ThumbnailProjectStatus>;
  cancelThumbnailGeneration(): Promise<void>;
  openThumbnailFolder(projectId: string): Promise<void>;
  revealThumbnailFile(projectId: string, relativePath: string): Promise<void>;
  generateYoutubeMetadata(input: {
    projectId: string;
    field?: "all" | "titles" | "description" | "hashtags" | "tags" | "pinnedComment" | "promotionalDescription";
    existingDraft?: YoutubeMetadataDocument | null;
  }): Promise<ThumbnailProjectStatus>;
  saveYoutubeMetadata(
    projectId: string,
    metadata: YoutubeMetadataDocument
  ): Promise<ThumbnailProjectStatus>;
  restoreMetadataVersion(
    projectId: string,
    versionId: string
  ): Promise<ThumbnailProjectStatus>;
  savePublishingPackage(projectId: string): Promise<PublishingPackageDocument>;

  getAutomationState(): Promise<AutomationDashboardState>;
  saveAutomationConfig(config: AutomationConfig): Promise<AutomationDashboardState>;
  startAutomation(): Promise<AutomationDashboardState>;
  pauseAutomation(): Promise<AutomationDashboardState>;
  resumeAutomation(): Promise<AutomationDashboardState>;
  stopAutomation(): Promise<AutomationDashboardState>;
  generateOneAutomatedVideo(input?: {
    topicPrompt?: string;
    category?: string;
    priority?: number;
  }): Promise<AutomationJobRecord>;
  generateBatchAutomatedVideos(input: {
    count: number;
    category?: string;
    focusPrompt?: string;
  }): Promise<AutomationJobRecord[]>;
  approveAutomationJob(jobId: string): Promise<AutomationDashboardState>;
  retryAutomationJob(jobId: string): Promise<AutomationDashboardState>;
  retryAllFailedAutomationJobs(): Promise<AutomationDashboardState>;
  cancelAutomationJob(jobId: string): Promise<AutomationDashboardState>;
  runAutomationRecoveryCheck(): Promise<AutomationDashboardState>;
  updateTopicHistoryStatus(input: {
    topicId: string;
    status: TopicHistoryStatus;
    notes?: string;
  }): Promise<TopicHistoryEntry[]>;
  listAutomationLogs(limit?: number): Promise<AutomationActivityLog[]>;

  getYoutubeState(): Promise<YoutubeDashboardState>;
  importYoutubeOAuthClient(input: {
    jsonContent?: string;
    filePath?: string;
    sessionOnly?: boolean;
  }): Promise<YoutubeDashboardState>;
  clearYoutubeOAuthClient(): Promise<YoutubeDashboardState>;
  connectYoutubeAccount(): Promise<YoutubeDashboardState>;
  disconnectYoutubeAccount(): Promise<YoutubeDashboardState>;
  refreshYoutubeAccount(): Promise<YoutubeDashboardState>;
  prepareYoutubeUploadDraft(projectId: string): Promise<YoutubeUploadDraft>;
  enqueueYoutubeUpload(input: YoutubeUploadRequest): Promise<YoutubeUploadJobRecord>;
  retryYoutubeUpload(jobId: string): Promise<YoutubeDashboardState>;
  removeYoutubeUpload(jobId: string): Promise<YoutubeDashboardState>;
  refreshYoutubeUploadStatus(jobId: string): Promise<YoutubeDashboardState>;
  saveYoutubeAutomationConfig(config: YoutubeAutomationConfig): Promise<YoutubeDashboardState>;

  validateProjectQuality(input: {
    projectId: string;
    thresholds?: QualityControlThresholdConfig;
  }): Promise<QualityControlReport>;
  cleanupProjectTempFiles(projectId: string): Promise<TempCleanupResult>;
  getDiagnosticsSnapshot(): Promise<DiagnosticsSnapshot>;
  exportDiagnosticsReport(): Promise<{ savedPath: string | null }>;
  pruneOldLogs(keepCount?: number): Promise<{ prunedAppLogs: number; prunedAutomationLogs: number }>;
  openSafeExternalUrl(url: string): Promise<void>;

  getAssetLibraryState(): Promise<AssetLibraryDashboardState>;
  searchRemoteAssets(request: AssetSearchRequest): Promise<AssetSearchResponse>;
  downloadAndValidateAsset(input: {
    candidate: RemoteAssetCandidate;
    projectId?: string | null;
    preferredFormat?: string;
    allowCcBy?: boolean;
  }): Promise<LocalAssetRecord>;
  discoverAssetsForProject(input: {
    projectId: string;
    allowCcBy?: boolean;
  }): Promise<AssetDiscoveryReport>;
  reuseLocalAssetInProject(input: {
    localAssetId: string;
    projectId: string;
    persistentAssetId?: string | null;
  }): Promise<LocalAssetRecord>;
  toggleAssetFavorite(localAssetId: string): Promise<LocalAssetRecord>;
  removeLocalAsset(localAssetId: string): Promise<AssetLibraryDashboardState>;
  retryLocalAssetValidation(localAssetId: string): Promise<LocalAssetRecord>;
  importLocalCharacterOrAnimation(input: {
    projectId?: string | null;
    assetType?: "character_rigged" | "character_animated" | "animation_clip" | "model";
  }): Promise<LocalAssetRecord | null>;
  openLocalAssetFolder(localAssetId: string): Promise<void>;

  getInspectionSummary(projectId: string): Promise<ProjectInspectionSummary | null>;
  getInspectionJobState(): Promise<InspectionJobState>;
  runProjectInspection(input: {
    projectId: string;
    autoRepair?: boolean;
    renderPreviews?: boolean;
  }): Promise<ProjectInspectionSummary>;
  runShotInspection(input: {
    projectId: string;
    shotId: string;
    renderPreviews?: boolean;
  }): Promise<ProjectInspectionSummary>;
  applyShotRepair(input: {
    projectId: string;
    shotId: string;
    actionType?: InspectionRepairActionType;
    targetObject?: string | null;
  }): Promise<ProjectInspectionSummary>;
  rejectShotRepair(input: {
    projectId: string;
    shotId: string;
  }): Promise<ProjectInspectionSummary>;
  approveInspectionShot(input: {
    projectId: string;
    shotId: string;
    approved: boolean;
  }): Promise<ProjectInspectionSummary>;
  approveAllInspectionShots(projectId: string): Promise<ProjectInspectionSummary>;
  markInspectionIssueIntentional(input: {
    projectId: string;
    shotId: string;
    issueId: string;
    reason: string;
  }): Promise<ProjectInspectionSummary>;
  cancelInspectionJob(): Promise<void>;
  openProjectBlendInBlender(projectId: string): Promise<void>;
  readInspectionImageDataUrl(filePath: string): Promise<string | null>;

  listSessions(projectId?: string | null): Promise<SessionRecord[]>;
  getSessionMessages(sessionId: string): Promise<ChatMessage[]>;
  listLogs(limit?: number): Promise<LogEntry[]>;
  listPermissionLogs(limit?: number): Promise<PermissionLogEntry[]>;

  onAcpStatus(cb: (info: AcpRuntimeInfo) => void): () => void;
  onStreamChunk(cb: (evt: AcpStreamChunkEvent) => void): () => void;
  onToolCall(cb: (evt: AcpToolCallEvent) => void): () => void;
  onPlan(cb: (evt: AcpPlanEvent) => void): () => void;
  onPromptComplete(cb: (evt: AcpPromptCompleteEvent) => void): () => void;
  onPermissionRequest(cb: (req: PendingPermissionRequest) => void): () => void;
  onPermissionResolved(cb: (data: { requestId: string }) => void): () => void;
  onLogAppended(cb: (entry: LogEntry) => void): () => void;
  onContentProgress(cb: (progress: ContentGenerationProgress) => void): () => void;
  onBlenderProgress(cb: (state: BlenderJobState) => void): () => void;
  onTtsProgress(cb: (progress: TtsGenerationProgress) => void): () => void;
  onVideoProgress(cb: (state: VideoAssemblyJobState) => void): () => void;
  onThumbnailProgress(cb: (progress: ThumbnailProgress) => void): () => void;
  onAutomationProgress(cb: (evt: AutomationProgressEvent) => void): () => void;
  onYoutubeProgress(cb: (evt: YoutubeUploadProgressEvent) => void): () => void;
  onAssetProgress(cb: (evt: AssetLibraryProgressEvent) => void): () => void;
  onInspectionProgress(cb: (state: InspectionJobState) => void): () => void;
}

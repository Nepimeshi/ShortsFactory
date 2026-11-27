export type NavSection =
  | "dashboard"
  | "idea-generator"
  | "research-scripts"
  | "storyboard"
  | "animation-blueprint"
  | "environment-director"
  | "asset-library"
  | "scene-builder"
  | "animation-inspection"
  | "voice-studio"
  | "video-assembly"
  | "thumbnail-studio"
  | "automation-studio"
  | "render-queue"
  | "publishing"
  | "diagnostics"
  | "settings";

export type AcpConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export interface SessionConfigOptionItem {
  value: string;
  name: string;
  description?: string | null;
}

export interface SessionConfigOptionSummary {
  id: string;
  name: string;
  description?: string | null;
  category?: string | null;
  type: "select" | "boolean";
  currentValue: string | boolean;
  options?: SessionConfigOptionItem[];
}

export interface AcpRuntimeInfo {
  status: AcpConnectionStatus;
  protocolVersion?: number;
  agentInfo?: {
    name: string;
    version?: string;
    title?: string | null;
  };
  capabilities?: Record<string, unknown>;
  authMethods?: Array<{
    id: string;
    name: string;
    description?: string | null;
  }>;
  activeSessionId: string | null;
  availableModels: Array<{ modelId: string; name: string }>;
  currentModelId: string | null;
  availableModes: Array<{
    id: string;
    name: string;
    description?: string | null;
  }>;
  currentModeId: string | null;
  configOptions: SessionConfigOptionSummary[];
  availableCommands: Array<{ name: string; description: string }>;
  usage?: {
    used?: number;
    size?: number;
  } | null;
  tier?: {
    name?: string;
    id?: string;
    upgradeUri?: string;
  } | null;
  lastError: string | null;
  pid: number | null;
  agyPath: string;
  isPromptRunning: boolean;
  runtimeNotes: string;
}

export interface ToolCallContentItem {
  type: string;
  text?: string;
  path?: string;
  oldText?: string | null;
  newText?: string;
  terminalId?: string;
}

export interface ToolCallRecord {
  toolCallId: string;
  title: string;
  name?: string | null;
  kind?: string;
  status?: string;
  locations?: Array<{ path: string; line?: number | null }>;
  content?: ToolCallContentItem[];
  rawInput?: unknown;
  rawOutput?: unknown;
}

export interface PlanEntryRecord {
  content: string;
  priority: string;
  status: string;
}

export interface UsageSummary {
  inputTokens?: number;
  outputTokens?: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
  thoughtTokens?: number;
  totalTokens?: number;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "thought" | "system";
  content: string;
  toolCalls?: ToolCallRecord[];
  plan?: PlanEntryRecord[];
  stopReason?: string | null;
  usage?: UsageSummary | null;
  isStreaming?: boolean;
  createdAt: string;
}

export interface PendingPermissionRequest {
  requestId: string;
  sessionId: string;
  toolCallId: string;
  title: string;
  toolName?: string | null;
  kind?: string | null;
  locations: Array<{ path: string; line?: number | null }>;
  diffs: Array<{ path: string; oldText?: string | null; newText: string }>;
  rawInputPreview?: string;
  options: Array<{
    optionId: string;
    name: string;
    kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
  }>;
  warnings: string[];
  insideApprovedWorkspace: boolean;
  isDestructive: boolean;
  createdAt: string;
}

export type PermissionDecision =
  | { requestId: string; outcome: "selected"; optionId: string }
  | { requestId: string; outcome: "cancelled" };

export type ProjectCategory =
  | "Science"
  | "Engineering"
  | "Manufacturing"
  | "Inventions"
  | "History"
  | "Everyday Objects"
  | "Technology"
  | "Interesting Facts"
  | "How Everyday Objects Work"
  | "How Products Are Manufactured"
  | "How Inventions Were Created"
  | "Historical Inventions & Engineering"
  | "Scientific Explanations"
  | "Mechanical Systems"
  | "Practical Knowledge & Life Hacks";

export interface ProjectRecord {
  id: string;
  name: string;
  slug: string;
  topic: string;
  category: string;
  status: "draft" | "active" | "completed" | "archived";
  workspacePath: string;
  acpSessionId: string | null;
  modelId: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDirectoryEntry {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  fileCount: number;
}

export interface SessionRecord {
  id: string;
  projectId: string | null;
  title: string;
  cwd: string;
  modelId: string | null;
  modeId: string | null;
  status: "active" | "closed";
  createdAt: string;
  updatedAt: string;
}

export interface ProductionJobRecord {
  id: string;
  projectId: string;
  stage: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ToolBinaryStatus {
  installed: boolean;
  path: string;
  version: string | null;
  error: string | null;
}

export interface EnvironmentStatus {
  antigravityCli: ToolBinaryStatus;
  blender: ToolBinaryStatus;
  ffmpeg: ToolBinaryStatus;
  pythonVenv: ToolBinaryStatus;
  ttsProvider: {
    status: "unconfigured";
    providerName: string;
    detail: string;
  };
  nodeVersion: string;
  platform: string;
  checkedAt: string;
}

export interface AppSettings {
  agyBinaryPath: string;
  projectsRootDir: string;
  blenderBinaryPath: string;
  ffmpegBinaryPath: string;
  defaultCategory: string;
  autoFitNarrationToStoryboard?: boolean;
  disableGpuHip?: boolean;
  enableHipRt?: boolean;
  assetAllowCcBy?: boolean;
  assetDailyUsageTarget?: number;
  assetPreferredResolution?: "1k" | "2k" | "4k";
  animationInspection?: AnimationInspectionSettings;
}

export interface LogEntry {
  id: number;
  level: "info" | "warn" | "error" | "debug";
  source: string;
  message: string;
  details: string | null;
  createdAt: string;
}

export interface PermissionLogEntry {
  id: string;
  sessionId: string;
  toolCallId: string;
  title: string;
  kind: string | null;
  targetPaths: string[];
  decision: string;
  optionId: string | null;
  createdAt: string;
}

export interface DashboardSummary {
  activeJobs: number;
  completedVideos: number;
  failedJobs: number;
  totalProjects: number;
}

// ==========================================
// Phase 2 — AI Content Generation Domain Types
// ==========================================

export const PRODUCTION_PACKAGE_SCHEMA_VERSION = "2.0.0" as const;

export interface IdeaItem {
  id: string;
  title: string;
  category: string;
  targetDurationSeconds: number;
  openingHook: string;
  summary: string;
  visualConcept: string;
  storytellingPotentialScore: number;
  storytellingRationale: string;
  keyClaimsToVerify: string[];
  noveltyAngle: string;
  selectedProjectId?: string | null;
  createdAt: string;
}

export interface ResearchSource {
  id: string;
  title: string;
  url: string | null;
  publisher: string;
  authorityTier:
    | "primary_official"
    | "academic_museum"
    | "reputable_technical"
    | "secondary_reference";
  supportsNotes: string;
}

export interface ResearchClaim {
  id: string;
  claim: string;
  verificationStatus: "verified" | "uncertain" | "contradicted" | "unverified";
  explanation: string;
  sourceIds: string[];
}

export interface ResearchReport {
  schemaVersion: typeof PRODUCTION_PACKAGE_SCHEMA_VERSION;
  ideaId: string;
  topic: string;
  researchStatus: "completed" | "partial" | "limited";
  limitations: string[];
  claims: ResearchClaim[];
  sources: ResearchSource[];
  contradictions: string[];
  keyTakeaways: string[];
  generatedAt: string;
}

export type ScriptSectionRole =
  | "hook"
  | "setup"
  | "mechanism"
  | "climax"
  | "conclusion";

export interface ScriptSection {
  id: string;
  sectionNumber: number;
  role: ScriptSectionRole;
  durationSeconds: number;
  narrationText: string;
  visualCueSummary: string;
}

export interface NarrationScript {
  schemaVersion: typeof PRODUCTION_PACKAGE_SCHEMA_VERSION;
  title: string;
  targetDurationSeconds: number;
  estimatedDurationSeconds: number;
  wordCount: number;
  openingHook: string;
  conclusion: string;
  fullNarrationText: string;
  sections: ScriptSection[];
  updatedAt: string;
}

export interface StoryboardObjectSpec {
  name: string;
  role: "hero" | "prop" | "environment" | "cutaway" | "label";
  geometryType: string;
  positionMeters: [number, number, number];
  dimensionsMeters: [number, number, number];
  materialAppearance: string;
}

export interface StoryboardCameraSpec {
  startPosition: [number, number, number];
  endPosition: [number, number, number];
  lookAt: [number, number, number];
  lensMm: number;
  movement: string;
}

export interface StoryboardScene {
  sceneNumber: number;
  sectionId: string;
  durationSeconds: number;
  narrationSegment: string;
  visualDescription: string;
  requiredObjects: StoryboardObjectSpec[];
  camera: StoryboardCameraSpec;
  animationInstructions: string;
  lighting: string;
  transition: string;
  sfxSuggestions: string[];
}

export interface StoryboardDocument {
  schemaVersion: typeof PRODUCTION_PACKAGE_SCHEMA_VERSION;
  totalDurationSeconds: number;
  scenes: StoryboardScene[];
  updatedAt: string;
}

export interface ProductionPackageV2 {
  schemaVersion: typeof PRODUCTION_PACKAGE_SCHEMA_VERSION;
  generatedBy: "shorts-factory-phase-2";
  projectId: string;
  createdAt: string;
  updatedAt: string;
  videoMetadata: {
    title: string;
    topic: string;
    category: string;
    aspectRatio: "9:16";
    targetDurationSeconds: number;
    estimatedDurationSeconds: number;
    tagsSuggested: string[];
  };
  researchReferences: {
    researchStatus: ResearchReport["researchStatus"];
    limitations: string[];
    verifiedClaimsCount: number;
    uncertainClaimsCount: number;
    contradictions: string[];
    sources: ResearchSource[];
  };
  narration: NarrationScript;
  sceneDescriptions: Array<{
    sceneNumber: number;
    durationSeconds: number;
    narrationSegment: string;
    visualDescription: string;
    lighting: string;
    transition: string;
    sfxSuggestions: string[];
  }>;
  objectSpecifications: Array<StoryboardObjectSpec & { sceneNumbers: number[] }>;
  cameraInstructions: Array<{
    sceneNumber: number;
    startPosition: [number, number, number];
    endPosition: [number, number, number];
    lookAt: [number, number, number];
    lensMm: number;
    movement: string;
  }>;
  animationTimings: Array<{
    sceneNumber: number;
    startSecond: number;
    endSecond: number;
    startFrame: number;
    endFrame: number;
    animationInstructions: string;
  }>;
  renderingSettings: {
    engine: "CYCLES" | "EEVEE_NEXT";
    resolutionX: number;
    resolutionY: number;
    fps: number;
    samples: number;
    colorManagement: "AgX";
  };
  assetRequirements: {
    proceduralObjects: string[];
    customTexturesNeeded: string[];
    audioTracksNeeded: string[];
    sfxNeeded: string[];
  };
  visualStyleBible?: VisualStyleBible | null;
  assetRegistry?: AssetRegistryDocument | null;
  animationBlueprint?: AnimationBlueprintDocument | null;
  environmentBlueprint?: EnvironmentBlueprintDocument | null;
}

// ==========================================
// Animation Quality Upgrade Step 1 — AI Animation Director
// ==========================================

export type AnimationInterpolationMode = "BEZIER" | "LINEAR" | "CONSTANT";
export type AnimationEasingBehavior = "EASE_IN_OUT" | "EASE_IN" | "EASE_OUT" | "LINEAR" | "HOLD";
export type AnimationTechnique =
  | "keyframe_transform"
  | "fcurve_material"
  | "constraint_follow"
  | "parent_child"
  | "rigged_articulation"
  | "physics_simulation";

export interface VisualStyleBible {
  schemaVersion: "1.0.0";
  presetId: string | null;
  presetName: string;
  overallVisualStyle: string;
  colorPalette: {
    primaryHex: string;
    secondaryHex: string;
    accentHex: string;
    backgroundHex: string;
    neutralHex: string;
    notes: string;
  };
  materialCharacteristics: string;
  lightingStyle: string;
  contrastAndExposure: {
    exposure: number;
    contrastLook: string;
    keyToFillRatio: string;
  };
  cameraLanguage: string;
  typicalCameraMovements: string[];
  environmentDesign: string;
  objectProportions: string;
  levelOfRealism: string;
  backgroundStyle: string;
  updatedAt: string;
}

export interface VisualStylePreset extends VisualStyleBible {
  id: string;
  isBuiltIn: boolean;
  description: string;
}

export interface PersistentAssetRecord {
  assetId: string;
  objectName: string;
  displayName: string;
  role: StoryboardObjectSpec["role"];
  geometryType: string;
  description: string;
  dimensionsMeters: [number, number, number];
  proportionsNote: string;
  materialDefinition: string;
  referenceImagePath: string | null;
  originMeters: [number, number, number];
  orientationEulerDeg: [number, number, number];
  sceneNumbers: number[];
  continuityConstraints: string[];
  localAssetId?: string | null;
  localModelPath?: string | null;
}

export interface AssetRegistryDocument {
  schemaVersion: "1.0.0";
  projectId: string;
  assets: PersistentAssetRecord[];
  updatedAt: string;
}

export interface BlueprintObjectTransformPlan {
  assetId: string;
  objectName: string;
  startPositionMeters: [number, number, number];
  endPositionMeters: [number, number, number];
  startRotationEulerDeg: [number, number, number];
  endRotationEulerDeg: [number, number, number];
  startScale: [number, number, number];
  endScale: [number, number, number];
  startFrame: number;
  endFrame: number;
  interpolation: AnimationInterpolationMode;
  easing: AnimationEasingBehavior;
  technique: AnimationTechnique;
  parentAssetId: string | null;
  constraintType: "NONE" | "TRACK_TO" | "COPY_LOCATION" | "CHILD_OF" | "FOLLOW_PATH";
  constraintTargetAssetId: string | null;
  movementPath: string;
  purpose: string;
}

export interface BlueprintCameraPlan {
  startPositionMeters: [number, number, number];
  endPositionMeters: [number, number, number];
  lookAtStartMeters: [number, number, number];
  lookAtEndMeters: [number, number, number];
  angleDescription: string;
  lensMm: number;
  endLensMm: number;
  movementType: string;
  easing: AnimationEasingBehavior;
  trackTargetAssetId: string | null;
}

export interface AnimationBlueprintShot {
  shotId: string;
  sceneNumber: number;
  sectionId: string;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  durationSeconds: number;
  narrationSegment: string;
  visualPurpose: string;
  requiredAssetIds: string[];
  objectPlans: BlueprintObjectTransformPlan[];
  mainAction: string;
  secondaryMovement: string;
  movementPathAndTiming: string;
  accelerationBehavior: AnimationEasingBehavior;
  camera: BlueprintCameraPlan;
  lightingRequirements: string;
  materialRequirements: string;
  entryTransition: string;
  exitTransition: string;
  physicalAndScientificConstraints: string[];
  scaleRepresentation: "literal_physical_scale" | "explanatory_visualization";
  uncertaintyNotes: string[];
  continuityRequirements: string[];
  mustNeverHappen: string[];
}

export interface BlueprintValidationIssue {
  severity: "error" | "warning";
  code:
    | "MISSING_OBJECT_REFERENCE"
    | "INVALID_FRAME_RANGE"
    | "CONFLICTING_OBJECT_POSITIONS"
    | "IMPOSSIBLE_ACTION_DEPENDENCY"
    | "MISSING_CAMERA_INSTRUCTIONS"
    | "MISSING_SCENE_TRANSITION"
    | "CONTINUITY_VIOLATION"
    | "STYLE_BIBLE_MISSING"
    | "SCHEMA_INVALID";
  shotId: string | null;
  assetId: string | null;
  message: string;
}

export interface BlueprintValidationReport {
  valid: boolean;
  checkedAt: string;
  errors: BlueprintValidationIssue[];
  warnings: BlueprintValidationIssue[];
}

export interface AnimationBlueprintDocument {
  schemaVersion: "1.0.0";
  projectId: string;
  fps: number;
  totalFrames: number;
  totalDurationSeconds: number;
  approvalStatus: "draft" | "approved";
  approvedAt: string | null;
  stylePresetName: string;
  shots: AnimationBlueprintShot[];
  validation: BlueprintValidationReport;
  updatedAt: string;
}

export interface ProjectContentBundle {
  project: ProjectRecord;
  idea: IdeaItem | null;
  research: ResearchReport | null;
  script: NarrationScript | null;
  storyboard: StoryboardDocument | null;
  visualStyleBible?: VisualStyleBible | null;
  assetRegistry?: AssetRegistryDocument | null;
  animationBlueprint?: AnimationBlueprintDocument | null;
  environmentBlueprint?: EnvironmentBlueprintDocument | null;
  productionPackage: ProductionPackageV2 | null;
}

export interface ContentGenerationProgress {
  stage: "ideas" | "research" | "script" | "storyboard" | "blueprint" | "package";
  status: "running" | "completed" | "failed";
  projectId?: string | null;
  message: string;
}

// ==========================================
// Phase 3 — Blender 3D Production Engine Types
// ==========================================

export type BlenderComputeDevicePref = "CPU" | "AUTO" | "GPU" | "OPTIX" | "CUDA" | "HIP";

export type GpuBackendId = "CPU" | "OPTIX" | "CUDA" | "HIP";

export type GpuBackendHealthStatus =
  | "available"
  | "healthy"
  | "not_detected"
  | "unsupported"
  | "driver_unavailable"
  | "initialization_failed"
  | "not_tested"
  | "interrupted"
  | "disabled";

export interface DetectedGpuDevice {
  id: string;
  name: string;
  type: string;
  backend: GpuBackendId;
  manufacturer: "NVIDIA" | "AMD" | "Intel" | "CPU" | "Unknown";
  vramMb: number | null;
  driverVersion: string | null;
  use: boolean;
  compatible: boolean;
  notes?: string | null;
}

export interface GpuBackendReport {
  backend: GpuBackendId;
  label: string;
  manufacturer: "NVIDIA" | "AMD" | "CPU";
  status: GpuBackendHealthStatus;
  available: boolean;
  devices: DetectedGpuDevice[];
  driverVersion: string | null;
  blenderCompatible: boolean;
  requiresPreflight: boolean;
  lastCheckedAt: string | null;
  lastFailureReason: string | null;
  guidance: string | null;
}

export type BlenderGpuHealthStatus =
  | "untested"
  | "healthy"
  | "failed"
  | "interrupted"
  | "disabled";

export interface BlenderGpuHealthState {
  status: BlenderGpuHealthStatus;
  deviceName: string | null;
  backend: string | null;
  isolatedRocrVisibleDevices: string | null;
  hipRtEnabled: boolean;
  requiresPreflight: boolean;
  lastCheckedAt: string | null;
  lastFailureAt: string | null;
  lastFailureReason: string | null;
}

export interface BlenderComputeInfo {
  backend: "HIP" | "CUDA" | "OPTIX" | "ONEAPI" | "CPU";
  deviceName: string;
  gpuAvailable: boolean;
  devices: Array<{ name: string; type: string; use: boolean; id?: string; vramMb?: number | null }>;
  isolatedRocrVisibleDevices?: string | null;
  hipRtEnabled?: boolean;
  gpuHealth?: BlenderGpuHealthState;
  backends?: Record<GpuBackendId, GpuBackendReport>;
  preferredNvidiaBackend?: "OPTIX" | "CUDA" | null;
  driverInfo?: {
    nvidiaDriverVersion: string | null;
    amdRocmPresent: boolean;
  };
  checkedAt: string;
}

export interface BlenderSceneReport {
  schemaVersion: string;
  projectId: string;
  blendPath: string;
  frameRange: { start: number; end: number; fps: number };
  renderConfig: {
    engine: string;
    resolutionX: number;
    resolutionY: number;
    fps: number;
    samples: number;
    compute: {
      backend: string;
      deviceName: string;
      usedGpu: boolean;
      detectedDevices: Array<{ name: string; type: string; use: boolean }>;
    };
  };
  collections: string[];
  objectsBuilt: Array<{
    name: string;
    geometryType: string;
    builderFamily: string;
    meshOrChildCount: number;
  }>;
  sceneCameras: string[];
  lightsCreated: number;
  timingWarnings: string[];
  animationNotes: string[];
  framingReport: Array<{
    sceneNumber: number;
    checkedFrame: number;
    objectsInView: number;
    outOfFrameWarnings: string[];
  }>;
}

export interface BlenderPreviewItem {
  sceneNumber: number;
  frame: number;
  path: string;
  dataUrl: string | null;
  deviceUsed?: string;
  backend?: string;
  deviceName?: string;
  usedGpu?: boolean;
  fallbackUsed?: boolean;
  attempts?: number;
  failureReason?: string | null;
}

export interface BlenderProjectStatus {
  hasProductionJson: boolean;
  hasBlendFile: boolean;
  blendPath: string | null;
  scriptPath: string | null;
  report: BlenderSceneReport | null;
  previews: BlenderPreviewItem[];
  renderedFramesCount: number;
  framesDir: string;
}

export interface BlenderJobState {
  jobId: string | null;
  projectId: string | null;
  mode: "generate" | "preview" | "render" | null;
  status: "idle" | "running" | "completed" | "failed" | "cancelled";
  stage: string;
  message: string;
  current: number;
  total: number;
  currentFrame: number | null;
  logTail: string[];
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

// ==========================================
// Phase 4 — Text-to-Speech & Voice Studio Types
// ==========================================

export type TtsProviderId = "elevenlabs" | "google_cloud";

export type TtsCredentialSource = "keychain" | "session" | "env" | "none";

export interface TtsProviderCredentialStatus {
  providerId: TtsProviderId;
  displayName: string;
  configured: boolean;
  source: TtsCredentialSource;
  storageBackend: string;
  persistentStorageAvailable: boolean;
  hint: string | null;
  connectionVerified?: boolean;
  connectionMessage?: string | null;
}

export interface TtsVoiceInfo {
  providerId: TtsProviderId;
  voiceId: string;
  name: string;
  language: string | null;
  accent: string | null;
  gender: string | null;
  description: string | null;
  previewUrl: string | null;
}

export interface ElevenLabsVoiceSettings {
  modelId: string;
  stability: number;
  similarityBoost: number;
  style: number;
  speed: number;
  useSpeakerBoost: boolean;
  outputFormat: "mp3_44100_128" | "mp3_44100_192" | "pcm_44100";
}

export interface GoogleCloudVoiceSettings {
  languageCode: string;
  speakingRate: number;
  pitch: number;
  audioEncoding: "MP3" | "LINEAR16" | "OGG_OPUS";
}

export interface SavedVoiceSettings {
  providerId: TtsProviderId;
  voiceId: string;
  voiceName: string;
  elevenlabs: ElevenLabsVoiceSettings;
  googleCloud: GoogleCloudVoiceSettings;
  updatedAt: string;
}

export interface WordTiming {
  word: string;
  startSeconds: number;
  endSeconds: number;
}

export interface SceneAudioTiming {
  sceneNumber: number;
  sectionId: string;
  narrationSegment: string;
  storyboardDurationSeconds: number;
  storyboardStartSeconds?: number;
  storyboardEndSeconds?: number;
  audioStartSeconds: number;
  audioEndSeconds: number;
  actualAudioDurationSeconds: number;
  startOffsetSeconds?: number;
  deltaSeconds: number;
  hasConflict: boolean;
  alignmentStatus: "word_aligned" | "mark_aligned" | "scene_measured" | "unaligned";
  sceneAudioPath: string | null;
}

export interface AutoFitAttemptRecord {
  attemptNumber: number;
  speedUsed: number;
  measuredDurationSeconds: number;
  targetDurationSeconds: number;
  deltaSeconds: number;
  withinTolerance: boolean;
  audioRelativePath: string;
  timingPrecision: "word_exact" | "section_marks" | "scene_measured" | "none";
  createdAt: string;
}

export interface AutoFitSummary {
  enabled: boolean;
  status:
    | "not_run"
    | "matched"
    | "max_retries_reached"
    | "speed_limit_reached"
    | "cancelled";
  toleranceSeconds: number;
  maxRegenerations: number;
  regenerationsUsed: number;
  initialSpeed: number;
  finalSpeed: number;
  providerSpeedRange: { min: number; max: number };
  naturalSpeedRange: { min: number; max: number };
  initialDurationSeconds: number;
  finalDurationSeconds: number;
  targetDurationSeconds: number;
  remainingDeltaSeconds: number;
  clampedToSpeedLimit: boolean;
  reasonMessage: string;
  attempts: AutoFitAttemptRecord[];
}

export interface SceneSyncSummary {
  mismatchedScenesCount: number;
  maxBoundaryDriftSeconds: number;
  totalDurationWithinTolerance: boolean;
  toleranceSeconds: number;
  originalBlenderTimelinePreserved: boolean;
  phase5AssemblyReady: boolean;
  timingNotes: string[];
}

export interface AlignmentDocument {
  schemaVersion: "4.0.0";
  providerId: TtsProviderId;
  voiceId: string;
  timingPrecision: "word_exact" | "section_marks" | "scene_measured" | "none";
  totalAudioDurationSeconds: number;
  targetDurationSeconds: number;
  durationExceeded: boolean;
  words: WordTiming[];
  scenes: SceneAudioTiming[];
  sceneSyncSummary?: SceneSyncSummary | null;
  autoFit?: AutoFitSummary | null;
  generatedAt: string;
}

export interface SubtitleCue {
  index: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
  sceneNumber?: number;
}

export interface TtsMetadataDocument {
  schemaVersion: "4.0.0";
  providerId: TtsProviderId;
  voiceId: string;
  voiceName: string;
  mode: "continuous_full" | "scene_by_scene";
  primaryAudioPath: string;
  wavAudioPath: string | null;
  totalDurationSeconds: number;
  targetDurationSeconds: number;
  timingPrecision: AlignmentDocument["timingPrecision"];
  autoFit?: AutoFitSummary | null;
  usageMetadata: Record<string, unknown> | null;
  generatedAt: string;
}

export interface TtsAudioVersionItem {
  relativePath: string;
  fileName: string;
  speedLabel: string;
  sizeBytes: number;
  createdAt: string;
}

export interface TtsProjectStatus {
  projectId: string;
  hasScript: boolean;
  voiceSettings: SavedVoiceSettings | null;
  metadata: TtsMetadataDocument | null;
  alignment: AlignmentDocument | null;
  subtitlesSrt: string;
  subtitlesVtt: string;
  subtitleCues: SubtitleCue[];
  primaryAudioRelativePath: string | null;
  wavAudioRelativePath: string | null;
  sceneAudioFiles: Array<{ sceneNumber: number; relativePath: string }>;
  audioVersions?: TtsAudioVersionItem[];
}

export interface TtsGenerationProgress {
  projectId: string;
  status: "idle" | "running" | "completed" | "failed" | "cancelled";
  stage: string;
  message: string;
  current: number;
  total: number;
  error: string | null;
}

// --- Phase 5: FFmpeg Video Assembly ---

export interface VideoAudioAssetInfo {
  id: string;
  kind: "music" | "sfx";
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  durationSeconds: number | null;
}

export interface FramesSequenceInfo {
  dir: string;
  prefix: string;
  digits: number;
  extension: string;
  startNumber: number;
  endNumber: number;
  count: number;
  expectedFrames: number;
  missingFrames: number[];
  fps: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
}

export interface VideoDurationMismatchScene {
  sceneNumber: number;
  storyboardDurationSeconds: number;
  actualAudioDurationSeconds: number;
  deltaSeconds: number;
  startOffsetSeconds: number;
}

export interface VideoDurationMismatchReport {
  detected: boolean;
  videoDurationSeconds: number | null;
  narrationDurationSeconds: number | null;
  targetDurationSeconds: number | null;
  differenceSeconds: number | null;
  affectedScenes: VideoDurationMismatchScene[];
  explanation: string | null;
}

export interface VideoInputValidationResult {
  readyToAssemble: boolean;
  blenderSourceType: "video" | "image_sequence" | "missing" | "incomplete";
  blenderVideoPath: string | null;
  blenderVideoDurationSeconds: number | null;
  framesSequence: FramesSequenceInfo | null;
  previewOnlyWarning: string | null;
  narrationSourcePath: string | null;
  narrationRelativePath: string | null;
  narrationDurationSeconds: number | null;
  subtitlesSrtPath: string | null;
  subtitlesVttPath: string | null;
  subtitleCuesCount: number;
  alignmentAvailable: boolean;
  timingPrecision: string | null;
  storyboardScenesCount: number;
  durationMismatch: VideoDurationMismatchReport;
  backgroundMusicAssets: VideoAudioAssetInfo[];
  sfxAssets: VideoAudioAssetInfo[];
  missingRequired: string[];
  warnings: string[];
}

export interface FfmpegEncoderCapabilities {
  ffmpegInstalled: boolean;
  ffmpegPath: string;
  ffprobeInstalled: boolean;
  ffprobePath: string;
  availableVideoEncoders: string[];
  hardwareEncodersAvailable: string[];
  defaultVideoCodec: "libx264";
  assFilterAvailable: boolean;
  subtitlesFilterAvailable: boolean;
  loudnormAvailable: boolean;
  volumedetectAvailable: boolean;
}

export interface SubtitleStyleSettings {
  burnSubtitles: boolean;
  exportExternalSubtitles: boolean;
  sourceFormat: "srt" | "vtt";
  fontSize: number;
  fontName: string;
  primaryColorHex: string;
  outlineColorHex: string;
  outlineWidth: number;
  backgroundBox: boolean;
  backgroundOpacity: number;
  verticalPosition: "bottom" | "lower_third" | "center" | "top";
  alignment: "center" | "left" | "right";
  maxLineLength: number;
}

export interface AudioSfxCueConfig {
  id: string;
  relativePath: string;
  label: string;
  startSeconds: number;
  volume: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
}

export interface AudioMixSettings {
  narrationVolume: number;
  backgroundMusicRelativePath: string | null;
  musicVolume: number;
  musicFadeInSeconds: number;
  musicFadeOutSeconds: number;
  duckMusicUnderNarration: boolean;
  loudnessNormalize: boolean;
  sfxCues: AudioSfxCueConfig[];
}

export type SupportedVideoCodec = "libx264" | "libx265" | "h264_vaapi" | "h264_amf";

export interface VideoAssemblyConfig {
  projectId: string;
  width: number;
  height: number;
  fps: number;
  videoCodec: SupportedVideoCodec;
  crf: number;
  preset: "ultrafast" | "veryfast" | "fast" | "medium" | "slow";
  audioBitrate: string;
  pixelFormat: "yuv420p";
  faststart: boolean;
  outputFilename: string;
  generatePreviewClip: boolean;
  cleanupTempFiles: boolean;
  sceneTransition: "none" | "fade";
  durationMismatchStrategy: "preserve_full" | "trim_video_to_audio" | "fail_on_mismatch";
  subtitleStyle: SubtitleStyleSettings;
  audioMix: AudioMixSettings;
}

export interface FfprobeValidationReport {
  valid: boolean;
  containerFormat: string;
  durationSeconds: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string | null;
  pixelFormat: string;
  hasVideoStream: boolean;
  hasAudioStream: boolean;
  videoDurationSeconds: number | null;
  audioDurationSeconds: number | null;
  expectedDurationSeconds: number | null;
  durationDifferenceSeconds: number | null;
  fileSizeBytes: number;
  decodeVerified: boolean;
  error: string | null;
}

export interface AudioMixLevelCheck {
  clippingDetected: boolean;
  maxVolumeDb: number | null;
  meanVolumeDb: number | null;
  musicTooLoudWarning: string | null;
}

export interface VideoAssemblyReport {
  schemaVersion: "5.0.0";
  projectId: string;
  jobId: string;
  generatedAt: string;
  jobDurationMs: number;
  config: VideoAssemblyConfig;
  validation: VideoInputValidationResult;
  ffprobe: FfprobeValidationReport;
  audioCheck: AudioMixLevelCheck;
  outputMp4RelativePath: string;
  previewMp4RelativePath: string | null;
  externalSubtitlesRelativePaths: string[];
  commandMetadataRelativePath: string;
}

export interface VideoAssemblyJobState {
  jobId: string | null;
  projectId: string | null;
  status: "idle" | "running" | "completed" | "failed" | "cancelled";
  stage: string;
  message: string;
  progressPercent: number;
  currentSeconds: number;
  totalSeconds: number;
  logTail: string[];
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface VideoProjectStatus {
  projectId: string;
  validation: VideoInputValidationResult;
  encoderCapabilities: FfmpegEncoderCapabilities;
  savedConfig: VideoAssemblyConfig;
  lastReport: VideoAssemblyReport | null;
  finalVideoRelativePath: string | null;
  previewVideoRelativePath: string | null;
  externalSubtitleRelativePaths: string[];
}

// --- Phase 6: Thumbnail Generation & YouTube Metadata ---

export type ThumbnailFontFamily =
  | "DejaVu Sans Bold"
  | "Noto Sans Bold"
  | "DejaVu Serif Bold"
  | "DejaVu Sans Mono Bold";

export type ThumbnailStylePreset =
  | "cinematic_cutaway"
  | "high_contrast_science"
  | "dramatic_spotlight"
  | "minimal_tech";

export type ThumbnailTextTreatment =
  | "bold_outline_shadow"
  | "pill_backdrop"
  | "split_highlight";

export interface ChannelBrandingConfig {
  channelName: string;
  primaryColorHex: string;
  secondaryColorHex: string;
  textColorHex: string;
  backgroundTintHex: string;
  fontFamily: ThumbnailFontFamily;
  thumbnailStyle: ThumbnailStylePreset;
  textTreatment: ThumbnailTextTreatment;
  logoPath: string | null;
  recurringBadgeText: string;
  updatedAt: string;
}

export type ThumbnailTextPlacement =
  | "top_safe"
  | "upper_third"
  | "center_bottom"
  | "lower_third";

export interface ThumbnailConcept {
  conceptNumber: 1 | 2 | 3;
  id: string;
  thumbnailTitle: string;
  supportingText: string;
  mainSubject: string;
  visualFocalPoint: string;
  composition: string;
  cameraAngle: string;
  lighting: string;
  background: string;
  colorPalette: {
    primaryHex: string;
    secondaryHex: string;
    accentHex: string;
    backgroundHex: string;
  };
  typographyInstructions: string;
  contrastAndReadability: string;
  textPlacement: ThumbnailTextPlacement;
  contentRelationship: string;
  targetSceneNumber: number;
}

export type ThumbnailAspectPreset = "9:16_uhd" | "9:16_hd" | "16:9_hd";

export interface ThumbnailGenerationConfig {
  projectId: string;
  selectedConceptNumber: 1 | 2 | 3;
  resolutionPreset: ThumbnailAspectPreset;
  format: "jpg" | "png";
  sourceMode: "blender_assets" | "rendered_frame" | "manual_import";
  manualSourcePath?: string | null;
  renderedFrameRelativePath?: string | null;
  customHeadlineText: string;
  customSupportingText: string;
  textPlacement: ThumbnailTextPlacement;
  fontFamily: ThumbnailFontFamily;
  primaryColorHex: string;
  textColorHex: string;
  outlineColorHex: string;
  textTreatment: ThumbnailTextTreatment;
  contrastBoost: number;
  lightingPreset: "dramatic_rim" | "studio_high_key" | "neon_science" | "warm_amber";
  dofFstop: number;
  samples: number;
  variationsCount: 1 | 2 | 3;
}

export interface ThumbnailVariationRecord {
  variationIndex: number;
  conceptNumber: number;
  relativePath: string;
  rawRenderRelativePath: string | null;
  width: number;
  height: number;
  aspectRatio: string;
  fileSizeBytes: number;
  format: "png" | "jpg";
  sourceMode: "blender_assets" | "rendered_frame" | "manual_import";
  headlineText: string;
  supportingText: string;
  valid: boolean;
  validationError: string | null;
  surfaceNote: string;
  createdAt: string;
}

export interface ThumbnailVersionItem {
  fileName: string;
  relativePath: string;
  format: "png" | "jpg";
  width: number;
  height: number;
  fileSizeBytes: number;
  createdAt: string;
}

export interface ThumbnailReport {
  schemaVersion: "6.0.0";
  projectId: string;
  selectedVariationIndex: number | null;
  finalJpgRelativePath: string | null;
  finalPngRelativePath: string | null;
  finalValidation: {
    valid: boolean;
    width: number;
    height: number;
    aspectRatio: string;
    jpgBytes: number;
    pngBytes: number;
    error: string | null;
  } | null;
  variations: ThumbnailVariationRecord[];
  versions: ThumbnailVersionItem[];
  generatedAt: string;
}

export interface YoutubeTitleOption {
  id: string;
  title: string;
  angle: string;
  charCount: number;
}

export interface FactCheckFlag {
  claim: string;
  status: "verified" | "uncertain" | "contradicted" | "unverified" | "unsupported";
  note: string;
}

export interface YoutubeMetadataDocument {
  schemaVersion: "6.0.0";
  titleOptions: YoutubeTitleOption[];
  selectedTitle: string;
  description: string;
  hashtags: string[];
  tags: string[];
  pinnedComment: string;
  promotionalDescription: string;
  factCheckReport: {
    verifiedAgainstResearch: boolean;
    warnings: string[];
    claimFlags: FactCheckFlag[];
    checkedSourcesCount: number;
  };
  brandingSnapshot: ChannelBrandingConfig;
  updatedAt: string;
}

export interface MetadataVersionItem {
  versionId: string;
  relativePath: string;
  selectedTitle: string;
  savedAt: string;
}

export interface PublishingPackageDocument {
  schemaVersion: "6.0.0";
  projectId: string;
  projectName: string;
  finalTitle: string;
  description: string;
  hashtags: string[];
  tags: string[];
  pinnedComment: string;
  promotionalDescription: string;
  thumbnailJpgRelativePath: string | null;
  thumbnailPngRelativePath: string | null;
  thumbnailDimensions: { width: number; height: number } | null;
  videoRelativePath: string | null;
  videoDurationSeconds: number | null;
  researchReferences: ResearchSource[];
  channelBranding: ChannelBrandingConfig;
  publishingNotes: string[];
  validationPassed: boolean;
  validationErrors: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ThumbnailProgress {
  projectId: string;
  status: "idle" | "running" | "completed" | "failed" | "cancelled";
  stage: string;
  message: string;
  current: number;
  total: number;
  error: string | null;
}

export interface ThumbnailProjectStatus {
  projectId: string;
  concepts: ThumbnailConcept[];
  report: ThumbnailReport | null;
  metadata: YoutubeMetadataDocument | null;
  metadataVersions: MetadataVersionItem[];
  publishingPackage: PublishingPackageDocument | null;
  savedConfig: ThumbnailGenerationConfig;
  branding: ChannelBrandingConfig;
  hasBlendFile: boolean;
  availableRenderedFrames: string[];
  hasResearch: boolean;
  hasScript: boolean;
  finalVideoRelativePath: string | null;
}

export type AutomationMode =
  | "manual"
  | "assisted"
  | "semi_automatic"
  | "full_automation";

export type AutomationEngineStatus =
  | "idle"
  | "running"
  | "paused"
  | "stopping"
  | "error";

export type AutomationStageName =
  | "idea_generation"
  | "research"
  | "script_generation"
  | "storyboard_generation"
  | "production_package"
  | "blender_scene_generation"
  | "blender_full_render"
  | "tts_generation"
  | "audio_alignment"
  | "ffmpeg_assembly"
  | "thumbnail_generation"
  | "metadata_generation"
  | "quality_validation"
  | "ready_for_publishing";

export type AutomationJobStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export type MissedRunPolicy = "skip_missed" | "run_one_catchup";

export interface AutomationBlenderConfig {
  device: BlenderComputeDevicePref;
  engine: "BLENDER_EEVEE_NEXT" | "CYCLES";
  samples: number;
  resScale: number;
  maxConcurrentProcesses: number;
}

export interface AutomationConfig {
  mode: AutomationMode;
  autoEnabled: boolean;
  scheduleEnabled: boolean;
  dailyTargetCount: number;
  scheduleStartTime: string;
  scheduleEndTime: string;
  activeDays: number[];
  missedRunPolicy: MissedRunPolicy;
  autoResumeInterruptedOnStartup: boolean;
  categories: string[];
  rotateCategories: boolean;
  preferredTopics: string[];
  excludedTopics: string[];
  targetDurationSeconds: number;
  blender: AutomationBlenderConfig;
  ttsProviderId: TtsProviderId;
  ttsVoiceId: string;
  dailyCharacterBudget: number;
  perVideoCharacterLimit: number;
  maxAutoRegenerations: number;
  minFreeDiskGb: number;
  minFreeMemoryMb: number;
  maxRetriesPerStage: number;
  durationToleranceSeconds: number;
}

export interface AutomationStageResult {
  stage: AutomationStageName;
  status: "pending" | "running" | "completed" | "recovered" | "failed" | "skipped";
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  recovered: boolean;
  notes: string;
  error: string | null;
}

export interface QualityControlThresholdConfig {
  durationToleranceSeconds?: number;
  avSyncToleranceSeconds?: number;
  minMeanVolumeDb?: number;
  maxAspectRatioDelta?: number;
  requireSubtitles?: boolean;
  requireValidThumbnail?: boolean;
  requireMetadata?: boolean;
}

export interface QualityControlCheck {
  name: string;
  passed: boolean;
  severity?: "critical" | "warning" | "info";
  detail: string;
}

export interface QualityControlReport {
  passed: boolean;
  checkedAt: string;
  projectId: string;
  checks: QualityControlCheck[];
  videoDurationSeconds: number | null;
  audioDurationSeconds: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  thumbnailWidth: number | null;
  thumbnailHeight: number | null;
  infoNotes?: string[];
  accuracyDisclaimer?: string;
  warnings: string[];
  errors: string[];
}

export interface TempCleanupResult {
  projectId: string;
  removedFilesCount: number;
  reclaimedBytes: number;
  preservedFilesCount: number;
  notes: string[];
}

export interface DiagnosticsSnapshot {
  checkedAt: string;
  appVersion: string;
  isPackaged: boolean;
  platform: string;
  nodeVersion: string;
  electronVersion: string;
  environment: EnvironmentStatus;
  databasePath: string;
  userDataDir: string;
  projectsRootDir: string;
  logFilePath: string | null;
  logFileSizeBytes: number;
  freeDiskGb: number;
  freeMemoryMb: number;
  totalMemoryMb: number;
  recentErrors: {
    appLogs: LogEntry[];
    automationLogs: AutomationActivityLog[];
    failedJobs: ProductionJobRecord[];
    failedAutomationJobs: AutomationJobRecord[];
    failedYoutubeUploads: YoutubeUploadJobRecord[];
    recoveryItems: RecoveryInspectionItem[];
  };
  ttsSummary: Array<{
    providerId: TtsProviderId;
    displayName: string;
    configured: boolean;
    source: string;
  }>;
  youtubeSummary: {
    configured: boolean;
    connected: boolean;
    authStatus: string;
    channelTitle: string | null;
    autoUploadEnabled: boolean;
  };
}

export interface AutomationJobRecord {
  id: string;
  projectId: string | null;
  batchId: string | null;
  title: string;
  category: string;
  mode: AutomationMode;
  priority: number;
  currentStage: AutomationStageName;
  status: AutomationJobStatus;
  retryCount: number;
  maxRetries: number;
  awaitingApproval: boolean;
  stageResults: AutomationStageResult[];
  qualityReport: QualityControlReport | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export type TopicHistoryStatus = "generated" | "selected" | "rejected" | "completed";

export interface TopicHistoryEntry {
  id: string;
  title: string;
  normalizedKey: string;
  category: string;
  status: TopicHistoryStatus;
  projectId: string | null;
  notes: string;
  createdAt: string;
}

export interface TtsUsageRecord {
  id: string;
  projectId: string | null;
  providerId: TtsProviderId;
  charactersUsed: number;
  estimatedCostUsd: number;
  dateKey: string;
  createdAt: string;
}

export interface TtsUsageSummary {
  dateKey: string;
  dailyCharactersUsed: number;
  totalCharactersUsed: number;
  estimatedDailyCostUsd: number;
  estimatedTotalCostUsd: number;
  dailyBudget: number;
  remainingDailyBudget: number;
}

export interface AutomationActivityLog {
  id: number;
  jobId: string | null;
  projectId: string | null;
  level: "info" | "warn" | "error";
  stage: AutomationStageName | "scheduler" | "recovery" | "system";
  message: string;
  details: string | null;
  createdAt: string;
}

export interface ResourceSnapshot {
  freeDiskBytes: number;
  freeDiskGb: number;
  freeMemoryMb: number;
  totalMemoryMb: number;
  activeBlenderProcesses: number;
  diskOk: boolean;
  memoryOk: boolean;
  warnings: string[];
}

export interface RecoveryInspectionItem {
  jobId: string;
  projectId: string | null;
  title: string;
  currentStage: AutomationStageName;
  status: AutomationJobStatus;
  renderedFramesCount: number;
  totalExpectedFrames: number;
  missingFrameRanges: Array<{ startFrame: number; endFrame: number }>;
  hasValidTtsCache: boolean;
  hasValidVideo: boolean;
  hasThumbnails: boolean;
  hasMetadata: boolean;
  recommendation: string;
}

export interface AutomationCompletedVideoItem {
  jobId: string;
  projectId: string;
  projectName: string;
  title: string;
  category: string;
  durationSeconds: number | null;
  videoRelativePath: string | null;
  thumbnailJpgRelativePath: string | null;
  completedAt: string;
  qualityPassed: boolean;
}

export interface AutomationProgressEvent {
  engineStatus: AutomationEngineStatus;
  activeJobId: string | null;
  activeStage: AutomationStageName | null;
  message: string;
  updatedAt: string;
}

export interface AutomationDashboardState {
  engineStatus: AutomationEngineStatus;
  config: AutomationConfig;
  jobs: AutomationJobRecord[];
  topicHistory: TopicHistoryEntry[];
  ttsUsage: TtsUsageSummary;
  resources: ResourceSnapshot;
  recoveryItems: RecoveryInspectionItem[];
  completedVideos: AutomationCompletedVideoItem[];
  logs: AutomationActivityLog[];
  schedulerNextCheckAt: string | null;
  lastRunDateKey: string | null;
  todayCompletedCount: number;
  todayCreatedCount: number;
}

// ==========================================
// Phase 8 — YouTube Integration & Optional Auto-Publishing
// ==========================================

export type YoutubePrivacyStatus = "private" | "unlisted" | "public";

export type YoutubeUploadStatus =
  | "waiting"
  | "uploading"
  | "processing"
  | "scheduled"
  | "published"
  | "failed"
  | "cancelled";

export type YoutubeThumbnailUploadStatus =
  | "pending"
  | "uploaded"
  | "failed"
  | "skipped";

export interface YoutubeOAuthConfigStatus {
  configured: boolean;
  projectId: string | null;
  clientIdHint: string | null;
  storageBackend: string;
  persistentStorageAvailable: boolean;
  hasTokens: boolean;
  source: "keychain" | "session" | "none";
}

export interface YoutubeAccountInfo {
  id: string;
  channelId: string;
  channelTitle: string;
  customUrl: string | null;
  thumbnailUrl: string | null;
  subscriberCount: string | null;
  videoCount: string | null;
  authStatus: "connected" | "expired" | "revoked" | "disconnected";
  lastError: string | null;
  connectedAt: string;
  updatedAt: string;
}

export interface YoutubeUploadDraft {
  projectId: string;
  projectName: string;
  videoRelativePath: string | null;
  thumbnailRelativePath: string | null;
  availableThumbnails: string[];
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacyStatus: YoutubePrivacyStatus;
  publishAt: string | null;
  madeForKids: boolean;
  videoExists: boolean;
  thumbnailExists: boolean;
  validationErrors: string[];
}

export interface YoutubeUploadRequest {
  projectId: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  thumbnailRelativePath: string | null;
  privacyStatus: YoutubePrivacyStatus;
  publishAt: string | null;
  madeForKids?: boolean;
  allowReupload?: boolean;
}

export interface YoutubeUploadJobRecord {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  videoRelativePath: string;
  thumbnailRelativePath: string | null;
  privacyStatus: YoutubePrivacyStatus;
  publishAt: string | null;
  madeForKids: boolean;
  status: YoutubeUploadStatus;
  thumbnailUploadStatus: YoutubeThumbnailUploadStatus;
  progressPercent: number;
  uploadedBytes: number;
  totalBytes: number;
  resumableSessionUri: string | null;
  youtubeVideoId: string | null;
  youtubeUrl: string | null;
  processingStatus: string | null;
  errorMessage: string | null;
  authError: boolean;
  retryCount: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface YoutubeAutomationConfig {
  autoUploadCompletedVideos: boolean;
  autoPublishImmediately: boolean;
  autoScheduleUploads: boolean;
  defaultPrivacyStatus: YoutubePrivacyStatus;
  defaultCategoryId: string;
  preferredPublishingDays: number[];
  preferredPublishingTime: string;
  defaultMadeForKids: boolean;
}

export interface YoutubeUploadProgressEvent {
  jobId: string | null;
  status: YoutubeUploadStatus | "idle";
  progressPercent: number;
  message: string;
  updatedAt: string;
}

export interface YoutubeDashboardState {
  oauthStatus: YoutubeOAuthConfigStatus;
  account: YoutubeAccountInfo | null;
  readyProjects: YoutubeUploadDraft[];
  uploadJobs: YoutubeUploadJobRecord[];
  automationConfig: YoutubeAutomationConfig;
}

// ---------------------------------------------------------------------------
// Free AI-Assisted 3D Asset Library & Automatic Downloader
// ---------------------------------------------------------------------------

export type AssetProviderId =
  | "shep3d"
  | "polyhaven"
  | "grab3d"
  | "gobkit"
  | "3dvalley"
  | "mixamo_local";

export type UnifiedAssetType =
  | "model"
  | "prop"
  | "machinery"
  | "environment"
  | "hdri"
  | "material"
  | "texture"
  | "character_rigged"
  | "character_animated"
  | "animation_clip"
  | "skeleton_rig";

export type CanonicalCharacterAction =
  | "idle"
  | "walking"
  | "running"
  | "talking"
  | "pointing"
  | "waving"
  | "sitting"
  | "standing"
  | "picking_up"
  | "working"
  | "reacting"
  | "turning"
  | "jumping"
  | "falling"
  | "dancing"
  | "fighting"
  | "other";

export type SkeletonRigFamily =
  | "mixamo"
  | "rigify"
  | "gobkit_armature"
  | "humanoid_generic"
  | "quadruped"
  | "unknown";

export interface SkeletonMetadata {
  armatureName: string | null;
  boneCount: number;
  boneNames: string[];
  rigFamily: SkeletonRigFamily;
  humanoidMapping: Record<string, string>;
  mappingConfidence: number;
}

export interface AnimationClipMetadata {
  name: string;
  canonicalAction: CanonicalCharacterAction;
  startFrame: number;
  endFrame: number;
  fps: number;
  durationSeconds: number;
  hasRootMotion: boolean;
  source: "embedded" | "manifest_range" | "standalone_clip";
}

export interface CharacterActionSequenceStep {
  action: CanonicalCharacterAction;
  clipName?: string | null;
  startFrame: number;
  endFrame: number;
  blendFrames?: number;
  loop?: boolean;
  moveDistanceMeters?: number;
}

export type AssetLibraryCategory =
  | "machinery"
  | "electronics"
  | "science"
  | "anatomy"
  | "vehicles"
  | "buildings"
  | "environments"
  | "characters"
  | "animals"
  | "nature"
  | "everyday_objects"
  | "other_props";

export type AssetLicenseType =
  | "CC0"
  | "PUBLIC_DOMAIN"
  | "CC-BY"
  | "INCOMPATIBLE"
  | "UNKNOWN";

export interface AssetLicenseInfo {
  type: AssetLicenseType;
  rawName: string;
  commercialUse: boolean;
  attributionRequired: boolean;
  allowed: boolean;
  reason: string;
  author: string | null;
  licenseUrl: string | null;
  attributionText: string | null;
}

export interface AssetDownloadFormat {
  format: "glb" | "gltf" | "fbx" | "blend" | "obj" | "zip" | "hdr" | "exr" | "textures";
  variant?: string | null;
  resolution?: string | null;
  url: string;
  fileName: string;
  sizeBytes: number | null;
  includeFiles?: Array<{
    relativePath: string;
    url: string;
    sizeBytes: number | null;
  }>;
}

export interface RemoteAssetCandidate {
  provider: AssetProviderId;
  providerName: string;
  providerAssetId: string;
  title: string;
  description: string;
  category: AssetLibraryCategory;
  assetType: UnifiedAssetType;
  tags: string[];
  thumbnailUrl: string | null;
  sourceUrl: string;
  author: string | null;
  license: AssetLicenseInfo;
  isFree: boolean;
  downloadable: boolean;
  dimensionsMeters: [number, number, number] | null;
  polygonCount: number | null;
  materials: string[];
  formats: AssetDownloadFormat[];
  detailTier?: string | null;
  rigged?: boolean;
  animated?: boolean;
  skeleton?: SkeletonMetadata | null;
  animations?: AnimationClipMetadata[];
  rankScore: number;
  suitabilityNotes: string;
}

export interface ProviderSearchStatus {
  provider: AssetProviderId;
  providerName: string;
  status: "ok" | "cached" | "rate_limited" | "error" | "skipped";
  count: number;
  tookMs: number;
  error?: string | null;
}

export interface AssetSearchRequest {
  query: string;
  providers?: AssetProviderId[];
  category?: AssetLibraryCategory | "all";
  assetType?: UnifiedAssetType | "all";
  riggedOnly?: boolean;
  animatedOnly?: boolean;
  actionQuery?: string;
  allowCcBy?: boolean;
  limit?: number;
}

export interface AssetSearchResponse {
  query: string;
  results: RemoteAssetCandidate[];
  providers: ProviderSearchStatus[];
  cached: boolean;
  searchedAt: string;
}

export interface BlenderAssetValidationReport {
  valid: boolean;
  checkedAt: string;
  engine: "CPU";
  fileIntegrityOk: boolean;
  meshCount: number;
  polygonCount: number;
  materialCount: number;
  materialNames: string[];
  missingTextures: string[];
  dimensionsMeters: [number, number, number];
  originMeters: [number, number, number];
  orientationEulerDeg: [number, number, number];
  optimized: boolean;
  rigged?: boolean;
  animated?: boolean;
  skeleton?: SkeletonMetadata | null;
  animations?: AnimationClipMetadata[];
  errors: string[];
  warnings: string[];
}

export type LocalAssetImportStatus =
  | "downloaded"
  | "validating"
  | "validated"
  | "imported"
  | "failed";

export interface LocalAssetRecord {
  id: string;
  provider: AssetProviderId;
  providerName: string;
  providerAssetId: string;
  projectId: string | null;
  name: string;
  description: string;
  category: AssetLibraryCategory;
  assetType: UnifiedAssetType;
  tags: string[];
  sourceUrl: string;
  author: string | null;
  license: AssetLicenseInfo;
  directoryPath: string;
  filePath: string;
  originalFilePath: string;
  supportingTextures: string[];
  thumbnailPath: string | null;
  metadataPath: string;
  fileSizeBytes: number;
  dimensionsMeters: [number, number, number] | null;
  polygonCount: number | null;
  materials: string[];
  rigged?: boolean;
  animated?: boolean;
  skeleton?: SkeletonMetadata | null;
  animations?: AnimationClipMetadata[];
  importStatus: LocalAssetImportStatus;
  validationReport: BlenderAssetValidationReport | null;
  favorite: boolean;
  usedInProjectIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AssetDownloadHistoryEntry {
  id: string;
  provider: AssetProviderId;
  providerName: string;
  providerAssetId: string;
  assetName: string;
  projectId: string | null;
  licenseType: AssetLicenseType;
  attributionRequired: boolean;
  attributionText: string | null;
  sourceUrl: string;
  fileSizeBytes: number;
  status: "completed" | "failed" | "skipped" | "reused";
  error: string | null;
  createdAt: string;
}

export interface AssetLibraryProgressEvent {
  stage: "search" | "rank" | "download" | "extract" | "validate" | "import" | "discover";
  status: "running" | "completed" | "failed";
  provider?: AssetProviderId | null;
  assetId?: string | null;
  assetName?: string | null;
  percent: number;
  message: string;
  updatedAt: string;
}

export interface AssetDiscoveryItemResult {
  objectName: string;
  persistentAssetId: string;
  status: "acquired" | "reused_local" | "fallback_procedural";
  selectedAsset: LocalAssetRecord | null;
  attemptedQueries: string[];
  evaluatedCount: number;
  reason: string;
}

export interface AssetDiscoveryReport {
  projectId: string;
  results: AssetDiscoveryItemResult[];
  acquiredCount: number;
  reusedCount: number;
  proceduralFallbackCount: number;
  completedAt: string;
}

export interface AssetAttributionRecord {
  localAssetId: string;
  assetName: string;
  providerName: string;
  author: string | null;
  licenseType: AssetLicenseType;
  licenseRawName: string;
  sourceUrl: string;
  attributionText: string;
}

export interface AssetLibraryDashboardState {
  assets: LocalAssetRecord[];
  history: AssetDownloadHistoryEntry[];
  todayAcquiredCount: number;
  dailyUsageTarget: number;
  allowCcBy: boolean;
  totalStorageBytes: number;
  attributionRecords: AssetAttributionRecord[];
}

// ---------------------------------------------------------------------------
// Step 4: Animation Inspection & Automatic Quality Control
// ---------------------------------------------------------------------------

export type InspectionStatus =
  | "PASS"
  | "WARNING"
  | "FAIL"
  | "MANUAL_REVIEW_REQUIRED";

export type InspectionSeverity = "critical" | "warning" | "info";

export type InspectionCategory =
  | "scene_structure"
  | "animation"
  | "motion_quality"
  | "camera"
  | "geometry_interaction"
  | "environment"
  | "visual_ai";

export type InspectionStrictness = "relaxed" | "standard" | "strict";

export type InspectionRepairActionType =
  | "restore_visibility_keyframe"
  | "fix_camera_framing"
  | "fix_camera_target_or_clipping"
  | "reset_unintended_scale"
  | "smooth_keyframe_discontinuity"
  | "restore_broken_material"
  | "fix_scene_frame_range"
  | "restore_environment_world"
  | "generate_procedural_environment"
  | "none";

export interface AnimationInspectionSettings {
  previewResolutionPercent: number;
  previewSamples: number;
  samplingDensityFrames: number;
  maxAutoRepairAttempts: number;
  strictness: InspectionStrictness;
  autoRepairEnabled: boolean;
  manualApprovalRequired: boolean;
  visualAiEnabled: boolean;
  generatePreviewClips: boolean;
}

export interface InspectionIssue {
  id: string;
  code: string;
  category: InspectionCategory;
  severity: InspectionSeverity;
  confidence: number;
  objectName: string | null;
  assetId: string | null;
  evidenceFrame: number | null;
  explanation: string;
  suggestedCorrection: string;
  repairable: boolean;
  repairActionType: InspectionRepairActionType;
  intentionalOverride?: {
    reason: string;
    markedAt: string;
  } | null;
}

export interface InspectionRepairRecord {
  attemptNumber: number;
  timestamp: string;
  actionType: InspectionRepairActionType;
  targetObject: string | null;
  description: string;
  checkpointBlendPath: string;
  accepted: boolean;
  rolledBack: boolean;
  beforeStatus: InspectionStatus;
  afterStatus: InspectionStatus;
  beforeCriticalCount: number;
  afterCriticalCount: number;
  notes: string;
}

export interface ShotInspectionReport {
  schemaVersion: "1.0.0";
  projectId: string;
  sceneId: number;
  shotId: string;
  shotTitle: string;
  narrationSegment: string;
  intendedAnimation: string;
  startFrame: number;
  endFrame: number;
  timestamp: string;
  previewDir: string;
  keyframePaths: string[];
  contactSheetPath: string | null;
  previewClipPath: string | null;
  inspectedFrames: number[];
  inspectionMethod: "deterministic_only" | "deterministic_and_visual_ai";
  visualAiStatus: "completed" | "unavailable" | "disabled" | "failed";
  visualAiReason: string;
  status: InspectionStatus;
  issues: InspectionIssue[];
  repairAttempts: InspectionRepairRecord[];
  approved: boolean;
  approvedAt: string | null;
  requiresUserAttention: boolean;
}

export interface ProjectInspectionSummary {
  schemaVersion: "1.0.0";
  projectId: string;
  blendPath: string;
  inspectedAt: string;
  visualAiAvailable: boolean;
  visualAiCapabilityNote: string;
  totalShots: number;
  passedShots: number;
  warningShots: number;
  failedShots: number;
  manualReviewShots: number;
  approvedShots: number;
  canProceedToFinalRender: boolean;
  blockingReason: string | null;
  shots: ShotInspectionReport[];
}

export interface InspectionJobState {
  jobId: string | null;
  projectId: string | null;
  status: "idle" | "running" | "completed" | "failed" | "cancelled";
  stage: string;
  currentShotId: string | null;
  percent: number;
  message: string;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

// ==========================================
// Environment Director & Cinematic Backgrounds
// ==========================================

export type EnvironmentPresetId =
  | "cinematic_scientific"
  | "futuristic_laboratory"
  | "realistic_industrial"
  | "microscopic_visualization"
  | "deep_space"
  | "natural_documentary"
  | "architectural"
  | "cinematic_abstract"
  | "minimal_studio"
  | "dark_technical_visualization";

export type EnvironmentConstructionMethod =
  | "procedural"
  | "free_assets"
  | "image_plate"
  | "hybrid";

export type EnvironmentType =
  | "laboratory"
  | "industrial_workshop"
  | "scientific_chamber"
  | "technical_chamber"
  | "natural_landscape"
  | "abstract_scientific"
  | "microscopic_field"
  | "architectural_interior"
  | "deep_space"
  | "studio_cyclorama";

export interface EnvironmentStyleParameters {
  brightness: number; // 0.5 .. 1.6
  contrast: number; // 0.7 .. 1.5
  palettePrimaryHex: string;
  paletteSecondaryHex: string;
  paletteBackgroundHex: string;
  paletteAccentHex: string;
  complexity: "low" | "medium" | "high";
  lightingIntensity: number; // 0.5 .. 2.0
  atmosphericDensity: number; // 0.0 .. 0.5
  backgroundDetail: "low" | "medium" | "high";
  depthOfFieldEnabled: boolean;
  dofFStop: number; // 1.4 .. 8.0
  realism: number; // 0.2 .. 1.0
}

export interface EnvironmentWorldShaderConfig {
  mode:
    | "gradient_dome"
    | "hdri"
    | "studio_cyclorama"
    | "deep_space_nebula"
    | "microscopic_field";
  zenithHex: string;
  horizonHex: string;
  nadirHex: string;
  strength: number;
  hdriPath?: string | null;
  hdriName?: string | null;
  hdriLicense?: string | null;
  hdriSourceUrl?: string | null;
  backgroundPlatePath?: string | null;
}

export interface EnvironmentLightSpec {
  type: "AREA" | "SPOT" | "SUN" | "POINT";
  colorHex: string;
  energy: number;
  offset: [number, number, number];
  size: number;
}

export interface EnvironmentLightingRig {
  keyLight: EnvironmentLightSpec;
  fillLight: EnvironmentLightSpec;
  rimLight: EnvironmentLightSpec;
  environmentalLights: EnvironmentLightSpec[];
  volumetricFog: {
    enabled: boolean;
    density: number;
    colorHex: string;
    anisotropy: number;
  };
}

export interface EnvironmentGeometryElement {
  id: string;
  name: string;
  kind:
    | "floor_plane"
    | "lab_bench"
    | "back_wall_panels"
    | "side_columns"
    | "equipment_rack"
    | "oscilloscope_console"
    | "overhead_truss"
    | "cyclorama_sweep"
    | "field_ring"
    | "bokeh_cluster"
    | "starfield_cluster"
    | "conduit_ribs"
    | "foreground_frame_prop"
    | "background_plate";
  layer: "foreground" | "midground" | "background";
  position: [number, number, number];
  scale: [number, number, number];
  colorHex: string;
  emissiveHex?: string | null;
  emissiveStrength?: number;
  roughness?: number;
  metallic?: number;
}

export interface EnvironmentShotBlueprint {
  shotId: string;
  sceneNumber: number;
  environmentId: string;
  environmentName: string;
  environmentType: EnvironmentType;
  presetId: EnvironmentPresetId;
  constructionMethod: EnvironmentConstructionMethod;
  description: string;
  intentionalDarkScene: boolean;
  transparentBackground: boolean;
  foregroundElements: string[];
  midgroundElements: string[];
  backgroundElements: string[];
  groundSurface: {
    type: string;
    material: string;
    colorHex: string;
    roughness: number;
    metallic: number;
  };
  environmentalGeometry: EnvironmentGeometryElement[];
  worldShader: EnvironmentWorldShaderConfig;
  lightingRig: EnvironmentLightingRig;
  colorPalette: {
    primaryHex: string;
    secondaryHex: string;
    backgroundHex: string;
    accentHex: string;
  };
  cameraComposition: {
    aspectRatio: "9:16" | "16:9";
    framingMode: "establishing" | "medium" | "closeup" | "macro" | "wide";
    depthOfField: boolean;
    fStop: number;
    minClearanceMeters: number;
  };
  continuityRequirements: string[];
  requiredAssets: string[];
  noObscureSubjects: string[];
  approved: boolean;
}

export interface EnvironmentContinuityGroup {
  environmentId: string;
  name: string;
  presetId: EnvironmentPresetId;
  sceneNumbers: number[];
  sharedPaletteHex: string;
  lightingDirectionNote: string;
}

export interface EnvironmentAiDiagnosticsSummary {
  method: "acp_ai" | "deterministic_fallback";
  summary: string;
  selectedHdriMaps: Array<{
    environmentId: string;
    hdriId: string;
    hdriName: string;
    license: string;
    sourceUrl: string;
    localPath: string;
    reusedFromCache: boolean;
  }>;
  analyzedAt: string;
}

export interface EnvironmentBlueprintDocument {
  schemaVersion: "1.0.0";
  projectId: string;
  defaultPresetId: EnvironmentPresetId;
  autoGenerateEnabled: boolean;
  styleParams: EnvironmentStyleParameters;
  shots: EnvironmentShotBlueprint[];
  continuityGroups: EnvironmentContinuityGroup[];
  aiDiagnostics?: EnvironmentAiDiagnosticsSummary | null;
  updatedAt: string;
  approvedAt: string | null;
}

export interface EnvironmentPresetDefinition {
  id: EnvironmentPresetId;
  name: string;
  description: string;
  environmentType: EnvironmentType;
  defaultConstructionMethod: EnvironmentConstructionMethod;
  intentionalDarkScene: boolean;
  worldShader: EnvironmentWorldShaderConfig;
  styleParams: EnvironmentStyleParameters;
  groundMaterial: {
    type: string;
    material: string;
    colorHex: string;
    roughness: number;
    metallic: number;
  };
  lightingProfile: {
    keyColorHex: string;
    keyEnergy: number;
    fillColorHex: string;
    fillEnergy: number;
    rimColorHex: string;
    rimEnergy: number;
    envLightColorHex: string;
    envLightEnergy: number;
  };
}

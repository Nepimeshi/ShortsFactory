import { dialog, ipcMain, shell, type BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import type {
  AnimationBlueprintDocument,
  AnimationInspectionSettings,
  AppSettings,
  AssetRegistryDocument,
  AssetSearchRequest,
  AutomationConfig,
  BlenderComputeDevicePref,
  ChannelBrandingConfig,
  EnvironmentStatus,
  InspectionRepairActionType,
  NarrationScript,
  PermissionDecision,
  ProductionPackageV2,
  QualityControlThresholdConfig,
  RemoteAssetCandidate,
  SavedVoiceSettings,
  StoryboardDocument,
  SubtitleCue,
  ThumbnailGenerationConfig,
  TopicHistoryStatus,
  TtsProviderId,
  VideoAssemblyConfig,
  VisualStyleBible,
  VisualStylePreset,
  YoutubeAutomationConfig,
  YoutubeMetadataDocument,
  YoutubePrivacyStatus,
  YoutubeUploadRequest
} from "../shared/domainTypes.js";
import {
  IPC_CHANNELS,
  type BlenderExecutionOptions,
  type CreateProjectInput,
  type GenerateIdeasInput,
  type GenerateScriptInput,
  type InitialAppState,
  type UpdateProjectInput
} from "../shared/ipcTypes.js";
import type { AntigravityAcpClient } from "./acp/client.js";
import type { AssetLibraryService } from "./assets/assetLibraryService.js";
import type { BlenderService } from "./blender/blenderService.js";
import type { AiContentService } from "./content/aiContentService.js";
import type { ShortsDatabase } from "./db/database.js";
import type { EnvironmentDirectorService } from "./environment/environmentDirectorService.js";
import type { AnimationInspectionService } from "./inspection/animationInspectionService.js";
import type { AppLogger } from "./logging/logger.js";
import type { ProjectManager } from "./projects/projectManager.js";
import type { ThumbnailMetadataService } from "./thumbnail/thumbnailService.js";
import type { AutomationService } from "./automation/automationService.js";
import type { TtsService } from "./tts/ttsService.js";
import type { VideoAssemblyService } from "./video/videoAssemblyService.js";
import type { YoutubePublisherService } from "./youtube/youtubeService.js";
import { runFinalQualityValidation } from "./automation/qualityValidator.js";
import {
  buildDiagnosticsSnapshot,
  cleanupProjectTemporaryFiles,
  formatSanitizedDiagnosticsExport,
  validateSafeExternalUrl
} from "./system/diagnosticsService.js";
import { app } from "electron";

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid ${label}: expected object.`);
  }
  return value as Record<string, unknown>;
}

function assertNonEmptyString(value: unknown, label: string, maxLen = 4000): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Invalid ${label}: expected non-empty string.`);
  }
  if (value.length > maxLen) {
    throw new Error(`Invalid ${label}: exceeds maximum length (${maxLen}).`);
  }
  return value.trim();
}

function optionalString(value: unknown, maxLen = 10000): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new Error("Expected string.");
  }
  if (value.length > maxLen) {
    throw new Error(`Value exceeds maximum length (${maxLen}).`);
  }
  return value;
}

export interface IpcRuntimeContext {
  getWindow: () => BrowserWindow | null;
  db: ShortsDatabase;
  dbPath: string;
  userDataDir: string;
  logger: AppLogger;
  projectManager: ProjectManager;
  acpClient: AntigravityAcpClient;
  contentService: AiContentService;
  blenderService: BlenderService;
  ttsService: TtsService;
  videoService: VideoAssemblyService;
  thumbnailService: ThumbnailMetadataService;
  automationService: AutomationService;
  youtubeService: YoutubePublisherService;
  assetLibraryService: AssetLibraryService;
  animationInspectionService: AnimationInspectionService;
  environmentDirectorService: EnvironmentDirectorService;
  probeEnv: () => Promise<EnvironmentStatus>;
  getActiveProjectId: () => string | null;
  setActiveProjectId: (id: string | null) => void;
  getCachedEnvironment: () => EnvironmentStatus;
  setCachedEnvironment: (env: EnvironmentStatus) => void;
}

export function registerIpcHandlers(ctx: IpcRuntimeContext): void {
  const sendToRenderer = (channel: string, payload: unknown) => {
    const win = ctx.getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  };

  ctx.acpClient.on("status", (info) => {
    sendToRenderer(IPC_CHANNELS.EVENT_ACP_STATUS, info);
  });
  ctx.acpClient.on("stream-chunk", (evt) => {
    sendToRenderer(IPC_CHANNELS.EVENT_ACP_STREAM_CHUNK, evt);
  });
  ctx.acpClient.on("tool-call", (evt) => {
    sendToRenderer(IPC_CHANNELS.EVENT_ACP_TOOL_CALL, evt);
  });
  ctx.acpClient.on("plan", (evt) => {
    sendToRenderer(IPC_CHANNELS.EVENT_ACP_PLAN, evt);
  });
  ctx.acpClient.on("prompt-complete", (evt) => {
    sendToRenderer(IPC_CHANNELS.EVENT_ACP_PROMPT_COMPLETE, evt);
  });
  ctx.acpClient.on("permission-request", (req) => {
    sendToRenderer(IPC_CHANNELS.EVENT_ACP_PERMISSION_REQUEST, req);
  });
  ctx.acpClient.on("permission-resolved", (data) => {
    sendToRenderer(IPC_CHANNELS.EVENT_ACP_PERMISSION_RESOLVED, data);
  });

  ctx.logger.subscribe((entry) => {
    sendToRenderer(IPC_CHANNELS.EVENT_LOG_APPENDED, entry);
  });

  ipcMain.handle(IPC_CHANNELS.APP_GET_STATE, async (): Promise<InitialAppState> => {
    return {
      acp: ctx.acpClient.getStatus(),
      environment: ctx.getCachedEnvironment(),
      settings: ctx.db.getSettings(),
      projects: ctx.projectManager.listProjects(),
      activeProjectId: ctx.getActiveProjectId(),
      sessions: ctx.db.listSessions(),
      dashboard: ctx.db.getDashboardSummary(),
      logs: ctx.db.listAppLogs(150),
      permissionLogs: ctx.db.listPermissionLogs(50),
      pendingPermissions: ctx.acpClient.getPendingPermissions(),
      ideas: ctx.contentService.listIdeas(),
      ttsCredentials: ctx.ttsService.getCredentialStatuses()
    };
  });

  ipcMain.handle(IPC_CHANNELS.ENV_PROBE, async () => {
    const env = await ctx.probeEnv();
    ctx.setCachedEnvironment(env);
    return env;
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, async () => {
    return ctx.db.getSettings();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, async (_event, raw) => {
    const body = assertRecord(raw, "settings");
    const partial: Partial<AppSettings> = {};
    if (body.agyBinaryPath !== undefined) {
      partial.agyBinaryPath = assertNonEmptyString(body.agyBinaryPath, "agyBinaryPath", 512);
    }
    if (body.projectsRootDir !== undefined) {
      partial.projectsRootDir = assertNonEmptyString(body.projectsRootDir, "projectsRootDir", 512);
    }
    if (body.blenderBinaryPath !== undefined) {
      partial.blenderBinaryPath = assertNonEmptyString(
        body.blenderBinaryPath,
        "blenderBinaryPath",
        512
      );
    }
    if (body.ffmpegBinaryPath !== undefined) {
      partial.ffmpegBinaryPath = assertNonEmptyString(body.ffmpegBinaryPath, "ffmpegBinaryPath", 512);
    }
    if (body.defaultCategory !== undefined) {
      partial.defaultCategory = assertNonEmptyString(body.defaultCategory, "defaultCategory", 128);
    }
    if (typeof body.autoFitNarrationToStoryboard === "boolean") {
      partial.autoFitNarrationToStoryboard = body.autoFitNarrationToStoryboard;
    }
    if (typeof body.disableGpuHip === "boolean") {
      partial.disableGpuHip = body.disableGpuHip;
    }
    if (typeof body.enableHipRt === "boolean") {
      partial.enableHipRt = body.enableHipRt;
    }
    if (typeof body.assetAllowCcBy === "boolean") {
      partial.assetAllowCcBy = body.assetAllowCcBy;
    }
    if (typeof body.assetDailyUsageTarget === "number" && Number.isFinite(body.assetDailyUsageTarget)) {
      partial.assetDailyUsageTarget = Math.max(0, Math.min(100, Math.round(body.assetDailyUsageTarget)));
    }
    if (
      body.assetPreferredResolution === "1k" ||
      body.assetPreferredResolution === "2k" ||
      body.assetPreferredResolution === "4k"
    ) {
      partial.assetPreferredResolution = body.assetPreferredResolution;
    }
    if (body.animationInspection && typeof body.animationInspection === "object") {
      partial.animationInspection = body.animationInspection as AnimationInspectionSettings;
    }
    const updated = ctx.db.updateSettings(partial);
    ctx.logger.info("settings", "Updated application settings", partial);
    return updated;
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_BROWSE_PATH, async (_event, raw) => {
    const body = assertRecord(raw, "browseSettingPath");
    const kind = body.kind === "directory" ? "directory" : "file";
    const title = optionalString(body.title, 128) ?? (kind === "directory" ? "Select Directory" : "Select Executable");
    const defaultPath = optionalString(body.defaultPath, 512);
    const win = ctx.getWindow();
    const filters =
      kind === "file" && process.platform === "win32"
        ? [
            { name: "Executables", extensions: ["exe", "cmd", "bat"] },
            { name: "All Files", extensions: ["*"] }
          ]
        : undefined;
    const dialogOpts: Electron.OpenDialogOptions = {
      title,
      defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : undefined,
      properties: kind === "directory" ? ["openDirectory", "createDirectory"] : ["openFile"],
      filters
    };
    const picker = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (picker.canceled || picker.filePaths.length === 0) {
      return null;
    }
    return picker.filePaths[0] ?? null;
  });

  ipcMain.handle(IPC_CHANNELS.ACP_CONNECT, async () => {
    return ctx.acpClient.connect();
  });

  ipcMain.handle(IPC_CHANNELS.ACP_DISCONNECT, async () => {
    return ctx.acpClient.disconnect();
  });

  ipcMain.handle(IPC_CHANNELS.ACP_RECONNECT, async () => {
    return ctx.acpClient.reconnect();
  });

  ipcMain.handle(IPC_CHANNELS.ACP_GET_STATUS, async () => {
    return ctx.acpClient.getStatus();
  });

  ipcMain.handle(IPC_CHANNELS.ACP_CREATE_SESSION, async (_event, raw) => {
    const body = raw ? assertRecord(raw, "createSession") : {};
    const projectId =
      body.projectId === null || body.projectId === undefined
        ? null
        : assertNonEmptyString(body.projectId, "projectId", 128);
    let cwd = optionalString(body.cwd, 512);

    if (projectId && !cwd) {
      const project = ctx.projectManager.getProject(projectId);
      if (!project) {
        throw new Error(`Project not found: ${projectId}`);
      }
      ctx.projectManager.ensureProjectDirectories(project);
      cwd = project.workspacePath;
    }

    const title = optionalString(body.title, 200);
    return ctx.acpClient.createSession({ projectId, cwd, title });
  });

  ipcMain.handle(IPC_CHANNELS.ACP_SELECT_SESSION, async (_event, rawSessionId) => {
    const sessionId = assertNonEmptyString(rawSessionId, "sessionId", 128);
    return ctx.acpClient.selectSession(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.ACP_SEND_PROMPT, async (_event, raw) => {
    const body = assertRecord(raw, "sendPrompt");
    const sessionId = assertNonEmptyString(body.sessionId, "sessionId", 128);
    const text = assertNonEmptyString(body.text, "prompt text", 64000);
    return ctx.acpClient.sendPrompt(sessionId, text);
  });

  ipcMain.handle(IPC_CHANNELS.ACP_CANCEL_TURN, async (_event, rawSessionId) => {
    const sessionId = assertNonEmptyString(rawSessionId, "sessionId", 128);
    await ctx.acpClient.cancelTurn(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.ACP_SET_MODE, async (_event, raw) => {
    const body = assertRecord(raw, "setMode");
    const sessionId = assertNonEmptyString(body.sessionId, "sessionId", 128);
    const modeId = assertNonEmptyString(body.modeId, "modeId", 64);
    return ctx.acpClient.setMode(sessionId, modeId);
  });

  ipcMain.handle(IPC_CHANNELS.ACP_SET_CONFIG_OPTION, async (_event, raw) => {
    const body = assertRecord(raw, "setConfigOption");
    const sessionId = assertNonEmptyString(body.sessionId, "sessionId", 128);
    const configId = assertNonEmptyString(body.configId, "configId", 64);
    if (typeof body.value !== "string" && typeof body.value !== "boolean") {
      throw new Error("Invalid config option value.");
    }
    return ctx.acpClient.setConfigOption(sessionId, configId, body.value);
  });

  ipcMain.handle(IPC_CHANNELS.ACP_RESPOND_PERMISSION, async (_event, raw) => {
    const body = assertRecord(raw, "permissionDecision");
    const requestId = assertNonEmptyString(body.requestId, "requestId", 128);
    const outcome = assertNonEmptyString(body.outcome, "outcome", 32);

    let decision: PermissionDecision;
    if (outcome === "selected") {
      const optionId = assertNonEmptyString(body.optionId, "optionId", 128);
      decision = { requestId, outcome: "selected", optionId };
    } else if (outcome === "cancelled") {
      decision = { requestId, outcome: "cancelled" };
    } else {
      throw new Error(`Unsupported permission outcome: ${outcome}`);
    }

    ctx.acpClient.respondPermission(decision);
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_LIST, async () => {
    return ctx.projectManager.listProjects();
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_CREATE, async (_event, raw) => {
    const body = assertRecord(raw, "createProject");
    const input: CreateProjectInput = {
      name: assertNonEmptyString(body.name, "project name", 160),
      topic: assertNonEmptyString(body.topic, "project topic", 500),
      category: assertNonEmptyString(body.category, "project category", 128),
      notes: optionalString(body.notes, 8000) ?? ""
    };
    const project = ctx.projectManager.createProject(input);
    ctx.setActiveProjectId(project.id);
    return project;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_OPEN, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    const project = ctx.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    ctx.projectManager.ensureProjectDirectories(project);
    ctx.setActiveProjectId(project.id);
    const structure = ctx.projectManager.getProjectStructure(project.id);
    const sessions = ctx.db.listSessions(project.id);
    const bundle = ctx.contentService.getProjectBundle(project.id);
    return { project, structure, sessions, bundle };
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_UPDATE, async (_event, raw) => {
    const body = assertRecord(raw, "updateProject");
    const id = assertNonEmptyString(body.id, "project id", 128);
    const allowedStatuses = ["draft", "active", "completed", "archived"];
    if (
      body.status !== undefined &&
      (typeof body.status !== "string" || !allowedStatuses.includes(body.status))
    ) {
      throw new Error("Invalid project status.");
    }

    const input: UpdateProjectInput = {
      id,
      name: body.name !== undefined ? assertNonEmptyString(body.name, "name", 160) : undefined,
      topic: body.topic !== undefined ? assertNonEmptyString(body.topic, "topic", 500) : undefined,
      category:
        body.category !== undefined ? assertNonEmptyString(body.category, "category", 128) : undefined,
      status: body.status as UpdateProjectInput["status"],
      notes: optionalString(body.notes, 8000)
    };
    return ctx.projectManager.updateProject(input);
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_GET_STRUCTURE, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    return ctx.projectManager.getProjectStructure(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_GENERATE_IDEAS, async (_event, raw) => {
    const body = assertRecord(raw, "generateIdeas");
    const countRaw = typeof body.count === "number" ? body.count : 6;
    const durRaw =
      typeof body.targetDurationSeconds === "number" ? body.targetDurationSeconds : 40;
    const input: GenerateIdeasInput = {
      category: assertNonEmptyString(body.category, "category", 128),
      count: Math.max(5, Math.min(10, Math.round(countRaw))),
      targetDurationSeconds: Math.max(15, Math.min(90, Math.round(durRaw))),
      focusPrompt: optionalString(body.focusPrompt, 1000)
    };
    return ctx.contentService.generateIdeas(input);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_LIST_IDEAS, async () => {
    return ctx.contentService.listIdeas();
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_DEVELOP_IDEA, async (_event, rawId) => {
    const ideaId = assertNonEmptyString(rawId, "ideaId", 128);
    const result = ctx.contentService.developIdeaToProject(ideaId);
    ctx.setActiveProjectId(result.project.id);
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_GET_PROJECT_BUNDLE, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    return ctx.contentService.getProjectBundle(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_RUN_RESEARCH, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    return ctx.contentService.runResearch(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_GENERATE_SCRIPT, async (_event, raw) => {
    const body = assertRecord(raw, "generateScript");
    const durRaw =
      typeof body.targetDurationSeconds === "number" ? body.targetDurationSeconds : 40;
    const input: GenerateScriptInput = {
      projectId: assertNonEmptyString(body.projectId, "projectId", 128),
      targetDurationSeconds: Math.max(15, Math.min(90, Math.round(durRaw))),
      toneNotes: optionalString(body.toneNotes, 1000)
    };
    return ctx.contentService.generateScript(input);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_SAVE_SCRIPT, async (_event, raw) => {
    const body = assertRecord(raw, "saveScript");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const script = assertRecord(body.script, "script") as unknown as NarrationScript;
    return ctx.contentService.saveScript(projectId, script);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_GENERATE_STORYBOARD, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    return ctx.contentService.generateStoryboard(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_SAVE_STORYBOARD, async (_event, raw) => {
    const body = assertRecord(raw, "saveStoryboard");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const storyboard = assertRecord(body.storyboard, "storyboard") as unknown as StoryboardDocument;
    return ctx.contentService.saveStoryboard(projectId, storyboard);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_BUILD_PRODUCTION_PACKAGE, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    return ctx.contentService.buildProductionPackage(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_GENERATE_BLUEPRINT, async (_event, raw) => {
    const body = assertRecord(raw, "generateAnimationBlueprint");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const stylePresetId =
      optionalString(body.stylePresetId, 128) ?? optionalString(body.presetId, 128);
    const useAi = typeof body.useAi === "boolean" ? body.useAi : true;
    return ctx.contentService.generateAnimationBlueprint({
      projectId,
      stylePresetId,
      useAi
    });
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_SAVE_BLUEPRINT, async (_event, raw) => {
    const body = assertRecord(raw, "saveAnimationBlueprint");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const blueprint = assertRecord(body.blueprint, "blueprint") as unknown as AnimationBlueprintDocument;
    return ctx.contentService.saveAnimationBlueprint(projectId, blueprint);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_APPROVE_BLUEPRINT, async (_event, raw) => {
    const body = assertRecord(raw, "approveAnimationBlueprint");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const approved = typeof body.approved === "boolean" ? body.approved : true;
    return ctx.contentService.approveAnimationBlueprint(projectId, approved);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_VALIDATE_BLUEPRINT, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    return ctx.contentService.validateAnimationBlueprintForProject(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_SAVE_STYLE_BIBLE, async (_event, raw) => {
    const body = assertRecord(raw, "saveVisualStyleBible");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const styleBible = assertRecord(body.styleBible, "styleBible") as unknown as VisualStyleBible;
    return ctx.contentService.saveVisualStyleBible(projectId, styleBible);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_LIST_STYLE_PRESETS, async () => {
    return ctx.contentService.listVisualStylePresets();
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_SAVE_STYLE_PRESET, async (_event, raw) => {
    const preset = assertRecord(raw, "saveVisualStylePreset") as unknown as VisualStylePreset;
    return ctx.contentService.saveVisualStylePreset(preset);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_DELETE_STYLE_PRESET, async (_event, rawId) => {
    const presetId = assertNonEmptyString(rawId, "presetId", 128);
    return ctx.contentService.deleteVisualStylePreset(presetId);
  });

  ipcMain.handle(IPC_CHANNELS.CONTENT_SAVE_ASSET_REGISTRY, async (_event, raw) => {
    const body = assertRecord(raw, "saveAssetRegistry");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const registry = assertRecord(body.registry, "registry") as unknown as AssetRegistryDocument;
    return ctx.contentService.saveAssetRegistry(projectId, registry);
  });

  const parseBlenderOptions = (raw: unknown): BlenderExecutionOptions => {
    const body = assertRecord(raw, "blenderOptions");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const deviceRaw = optionalString(body.device, 16);
    const device: BlenderComputeDevicePref =
      deviceRaw === "GPU" ||
      deviceRaw === "CPU" ||
      deviceRaw === "AUTO" ||
      deviceRaw === "OPTIX" ||
      deviceRaw === "CUDA" ||
      deviceRaw === "HIP"
        ? deviceRaw
        : "CPU";
    const selectedDeviceIds = Array.isArray(body.selectedDeviceIds)
      ? body.selectedDeviceIds
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .slice(0, 16)
      : undefined;
    const engineRaw = optionalString(body.engine, 32);
    const engine =
      engineRaw === "CYCLES" || engineRaw === "BLENDER_EEVEE" ? engineRaw : undefined;
    return {
      projectId,
      device,
      selectedDeviceIds,
      engine,
      samples: typeof body.samples === "number" ? Math.max(1, Math.min(512, Math.round(body.samples))) : undefined,
      resScale: typeof body.resScale === "number" ? Math.max(0.25, Math.min(2.0, body.resScale)) : undefined,
      startFrame: typeof body.startFrame === "number" ? Math.max(1, Math.round(body.startFrame)) : undefined,
      endFrame: typeof body.endFrame === "number" ? Math.max(1, Math.round(body.endFrame)) : undefined
    };
  };

  ipcMain.handle(IPC_CHANNELS.BLENDER_PROBE_COMPUTE, async () => {
    return ctx.blenderService.probeComputeDevices();
  });

  ipcMain.handle(IPC_CHANNELS.BLENDER_GET_GPU_HEALTH, async () => {
    return ctx.blenderService.getGpuHealth();
  });

  ipcMain.handle(IPC_CHANNELS.BLENDER_RUN_GPU_PREFLIGHT, async (_event, raw) => {
    if (!raw || typeof raw !== "object") {
      return ctx.blenderService.runGpuPreflight();
    }
    const body = raw as Record<string, unknown>;
    const backendRaw = optionalString(body.backend, 16);
    const backend =
      backendRaw === "OPTIX" || backendRaw === "CUDA" || backendRaw === "HIP"
        ? backendRaw
        : undefined;
    const selectedDeviceIds = Array.isArray(body.selectedDeviceIds)
      ? body.selectedDeviceIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : undefined;
    return ctx.blenderService.runGpuPreflight({ backend, selectedDeviceIds });
  });

  ipcMain.handle(IPC_CHANNELS.BLENDER_GET_PROJECT_STATUS, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    return ctx.blenderService.getProjectStatus(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.BLENDER_GET_JOB_STATE, async () => {
    return ctx.blenderService.getJobState();
  });

  ipcMain.handle(IPC_CHANNELS.BLENDER_GENERATE_SCENES, async (_event, raw) => {
    return ctx.blenderService.generateScenes(parseBlenderOptions(raw));
  });

  ipcMain.handle(IPC_CHANNELS.BLENDER_RENDER_PREVIEWS, async (_event, raw) => {
    return ctx.blenderService.renderPreviews(parseBlenderOptions(raw));
  });

  ipcMain.handle(IPC_CHANNELS.BLENDER_RENDER_ANIMATION, async (_event, raw) => {
    return ctx.blenderService.renderAnimation(parseBlenderOptions(raw));
  });

  ipcMain.handle(IPC_CHANNELS.BLENDER_CANCEL_JOB, async () => {
    await ctx.blenderService.cancelActiveJob();
  });

  ipcMain.handle(IPC_CHANNELS.BLENDER_LIST_JOBS, async (_event, rawProjectId) => {
    const projectId =
      rawProjectId === undefined || rawProjectId === null
        ? undefined
        : assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.db.listJobs(projectId);
  });

  const assertProviderId = (val: unknown): TtsProviderId => {
    if (val === "elevenlabs" || val === "google_cloud") {
      return val;
    }
    throw new Error(`Unsupported TTS provider: ${String(val)}`);
  };

  ipcMain.handle(IPC_CHANNELS.TTS_LIST_CREDENTIALS, async () => {
    return ctx.ttsService.getCredentialStatuses();
  });

  ipcMain.handle(IPC_CHANNELS.TTS_SAVE_CREDENTIAL, async (_event, raw) => {
    const body = assertRecord(raw, "saveCredential");
    const providerId = assertProviderId(body.providerId);
    const secret = assertNonEmptyString(body.secret, "credential secret", 16384);
    const sessionOnly = Boolean(body.sessionOnly);
    return ctx.ttsService.saveCredential(providerId, secret, sessionOnly);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_CLEAR_CREDENTIAL, async (_event, rawProviderId) => {
    return ctx.ttsService.clearCredential(assertProviderId(rawProviderId));
  });

  ipcMain.handle(IPC_CHANNELS.TTS_TEST_CONNECTION, async (_event, rawProviderId) => {
    return ctx.ttsService.testConnection(assertProviderId(rawProviderId));
  });

  ipcMain.handle(IPC_CHANNELS.TTS_LIST_VOICES, async (_event, rawProviderId) => {
    return ctx.ttsService.listVoices(assertProviderId(rawProviderId));
  });

  ipcMain.handle(IPC_CHANNELS.TTS_GET_PROJECT_STATUS, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.ttsService.getProjectStatus(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_SAVE_VOICE_SETTINGS, async (_event, raw) => {
    const body = assertRecord(raw, "saveVoiceSettings");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const settings = assertRecord(body.settings, "settings") as unknown as SavedVoiceSettings;
    return ctx.ttsService.saveVoiceSettings(projectId, settings);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_GENERATE_NARRATION, async (_event, raw) => {
    const body = assertRecord(raw, "generateNarration");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const settings = assertRecord(body.settings, "settings") as unknown as SavedVoiceSettings;
    const mode = body.mode === "scene_by_scene" ? "scene_by_scene" : "continuous_full";
    const autoFit = typeof body.autoFit === "boolean" ? body.autoFit : undefined;
    const toleranceSeconds =
      typeof body.toleranceSeconds === "number" && Number.isFinite(body.toleranceSeconds)
        ? Math.max(0.25, Math.min(5, body.toleranceSeconds))
        : undefined;
    const maxRegenerations =
      typeof body.maxRegenerations === "number" && Number.isFinite(body.maxRegenerations)
        ? Math.max(0, Math.min(2, Math.round(body.maxRegenerations)))
        : undefined;
    return ctx.ttsService.generateFullNarration({
      projectId,
      settings,
      mode,
      autoFit,
      toleranceSeconds,
      maxRegenerations
    });
  });

  ipcMain.handle(IPC_CHANNELS.TTS_REGENERATE_SCENE, async (_event, raw) => {
    const body = assertRecord(raw, "regenerateScene");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const sceneNumber = typeof body.sceneNumber === "number" ? Math.round(body.sceneNumber) : 0;
    if (sceneNumber < 1) throw new Error("Invalid sceneNumber");
    const settings = assertRecord(body.settings, "settings") as unknown as SavedVoiceSettings;
    return ctx.ttsService.regenerateSingleScene({ projectId, sceneNumber, settings });
  });

  ipcMain.handle(IPC_CHANNELS.TTS_CONVERT_WAV, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.ttsService.convertNarrationToWav(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_SAVE_SUBTITLES, async (_event, raw) => {
    const body = assertRecord(raw, "saveSubtitles");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    if (!Array.isArray(body.cues)) throw new Error("Invalid cues array.");
    return ctx.ttsService.saveSubtitleCues(projectId, body.cues as SubtitleCue[]);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_REGENERATE_SUBTITLES, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.ttsService.regenerateSubtitles(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_READ_AUDIO_BYTES, async (_event, raw) => {
    const body = assertRecord(raw, "readAudioBytes");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const relativeAudioPath = assertNonEmptyString(body.relativeAudioPath, "relativeAudioPath", 512);
    return ctx.ttsService.readProjectAudioBytes(projectId, relativeAudioPath);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_REVEAL_AUDIO_FILE, async (_event, raw) => {
    const body = assertRecord(raw, "revealAudioFile");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const relativeAudioPath = assertNonEmptyString(body.relativeAudioPath, "relativeAudioPath", 512);
    const project = ctx.projectManager.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const audioRoot = path.resolve(project.workspacePath, "08_audio");
    const resolved = path.resolve(project.workspacePath, relativeAudioPath);
    if (!resolved.startsWith(audioRoot + path.sep) && resolved !== audioRoot) {
      throw new Error("Path outside project 08_audio directory.");
    }
    shell.showItemInFolder(resolved);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_CANCEL, async () => {
    ctx.ttsService.cancelGeneration();
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_PROBE_ENCODERS, async () => {
    return ctx.videoService.probeEncoders();
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_GET_PROJECT_STATUS, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.videoService.getProjectStatus(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_SAVE_CONFIG, async (_event, raw) => {
    const body = assertRecord(raw, "saveVideoConfig");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const config = assertRecord(body.config, "config") as unknown as VideoAssemblyConfig;
    return ctx.videoService.saveConfig(projectId, config);
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_IMPORT_AUDIO_ASSET, async (_event, raw) => {
    const body = assertRecord(raw, "importVideoAudioAsset");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const kind = body.kind === "sfx" ? "sfx" : "music";
    let sourceFilePath = optionalString(body.sourceFilePath, 2048);
    if (!sourceFilePath) {
      const win = ctx.getWindow();
      const picker = await dialog.showOpenDialog(win ?? undefined!, {
        title: kind === "music" ? "Select Background Music" : "Select Sound Effect",
        properties: ["openFile"],
        filters: [
          {
            name: "Audio Files",
            extensions: ["mp3", "wav", "ogg", "flac", "m4a", "aac"]
          }
        ]
      });
      if (picker.canceled || !picker.filePaths[0]) {
        return ctx.videoService.getProjectStatus(projectId);
      }
      sourceFilePath = picker.filePaths[0];
    }
    return ctx.videoService.importAudioAsset({ projectId, kind, sourceFilePath });
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_REMOVE_AUDIO_ASSET, async (_event, raw) => {
    const body = assertRecord(raw, "removeVideoAudioAsset");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const relativePath = assertNonEmptyString(body.relativePath, "relativePath", 512);
    return ctx.videoService.removeAudioAsset(projectId, relativePath);
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_ASSEMBLE_FINAL, async (_event, raw) => {
    const config = assertRecord(raw, "assembleFinalVideo") as unknown as VideoAssemblyConfig;
    assertNonEmptyString(config.projectId, "projectId", 128);
    return ctx.videoService.assembleFinalVideo(config);
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_CANCEL_ASSEMBLY, async () => {
    await ctx.videoService.cancelAssembly();
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_GET_JOB_STATE, async () => {
    return ctx.videoService.getJobState();
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_OPEN_FOLDER, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    const project = ctx.projectManager.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const outDir = path.resolve(project.workspacePath, "11_video");
    await shell.openPath(outDir);
  });

  ipcMain.handle(IPC_CHANNELS.VIDEO_REVEAL_FILE, async (_event, raw) => {
    const body = assertRecord(raw, "revealVideoFile");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const relativePath = assertNonEmptyString(body.relativePath, "relativePath", 512);
    const project = ctx.projectManager.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const videoRoot = path.resolve(project.workspacePath, "11_video");
    const resolved = path.resolve(project.workspacePath, relativePath);
    if (!resolved.startsWith(videoRoot + path.sep) && resolved !== videoRoot) {
      throw new Error("Path outside project 11_video directory.");
    }
    shell.showItemInFolder(resolved);
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_GET_STATUS, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.thumbnailService.getProjectStatus(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_GET_BRANDING, async () => {
    return ctx.thumbnailService.getBranding();
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_SAVE_BRANDING, async (_event, raw) => {
    const branding = assertRecord(raw, "branding") as unknown as ChannelBrandingConfig;
    return ctx.thumbnailService.saveBranding(branding);
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_IMPORT_LOGO, async (_event, rawPath) => {
    let sourceFilePath = optionalString(rawPath, 2048);
    if (!sourceFilePath) {
      const win = ctx.getWindow();
      const picker = await dialog.showOpenDialog(win ?? undefined!, {
        title: "Select Channel Logo Image",
        properties: ["openFile"],
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }]
      });
      if (picker.canceled || !picker.filePaths[0]) {
        return ctx.thumbnailService.getBranding();
      }
      sourceFilePath = picker.filePaths[0];
    }
    return ctx.thumbnailService.importBrandingLogo(sourceFilePath);
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_GENERATE_CONCEPTS, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.thumbnailService.generateThumbnailConcepts(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_GENERATE_VARIATIONS, async (_event, raw) => {
    const cfg = assertRecord(raw, "thumbnailConfig") as unknown as ThumbnailGenerationConfig;
    assertNonEmptyString(cfg.projectId, "projectId", 128);
    return ctx.thumbnailService.generateThumbnails(cfg);
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_IMPORT_MANUAL, async (_event, raw) => {
    const body = assertRecord(raw, "importManualThumbnail");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    let sourceFilePath = optionalString(body.sourceFilePath, 2048);
    if (!sourceFilePath) {
      const win = ctx.getWindow();
      const picker = await dialog.showOpenDialog(win ?? undefined!, {
        title: "Select Source Image for Thumbnail",
        properties: ["openFile"],
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }]
      });
      if (picker.canceled || !picker.filePaths[0]) {
        return ctx.thumbnailService.getProjectStatus(projectId);
      }
      sourceFilePath = picker.filePaths[0];
    }
    return ctx.thumbnailService.importManualSource({ projectId, sourceFilePath });
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_SELECT_FINAL, async (_event, raw) => {
    const body = assertRecord(raw, "selectFinalThumbnail");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const variationIndex = typeof body.variationIndex === "number" ? Math.round(body.variationIndex) : 0;
    if (variationIndex < 1) throw new Error("Invalid variationIndex");
    return ctx.thumbnailService.selectFinalThumbnail({ projectId, variationIndex });
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_CANCEL, async () => {
    await ctx.thumbnailService.cancelGeneration();
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_OPEN_FOLDER, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    const project = ctx.projectManager.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    await shell.openPath(path.resolve(project.workspacePath, "12_thumbnail"));
  });

  ipcMain.handle(IPC_CHANNELS.THUMBNAIL_REVEAL_FILE, async (_event, raw) => {
    const body = assertRecord(raw, "revealThumbnailFile");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const relativePath = assertNonEmptyString(body.relativePath, "relativePath", 512);
    const project = ctx.projectManager.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const thumbRoot = path.resolve(project.workspacePath, "12_thumbnail");
    const resolved = path.resolve(project.workspacePath, relativePath);
    if (!resolved.startsWith(thumbRoot + path.sep) && resolved !== thumbRoot) {
      throw new Error("Path outside project 12_thumbnail directory.");
    }
    shell.showItemInFolder(resolved);
  });

  ipcMain.handle(IPC_CHANNELS.METADATA_GENERATE, async (_event, raw) => {
    const body = assertRecord(raw, "generateMetadata");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const field = optionalString(body.field, 64) as
      | "all"
      | "titles"
      | "description"
      | "hashtags"
      | "tags"
      | "pinnedComment"
      | "promotionalDescription"
      | undefined;
    const existingDraft =
      body.existingDraft && typeof body.existingDraft === "object"
        ? (body.existingDraft as YoutubeMetadataDocument)
        : null;
    return ctx.thumbnailService.generateYoutubeMetadata({
      projectId,
      field,
      existingDraft
    });
  });

  ipcMain.handle(IPC_CHANNELS.METADATA_SAVE, async (_event, raw) => {
    const body = assertRecord(raw, "saveMetadata");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const metadata = assertRecord(body.metadata, "metadata") as unknown as YoutubeMetadataDocument;
    return ctx.thumbnailService.saveYoutubeMetadata(projectId, metadata);
  });

  ipcMain.handle(IPC_CHANNELS.METADATA_RESTORE_VERSION, async (_event, raw) => {
    const body = assertRecord(raw, "restoreMetadataVersion");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const versionId = assertNonEmptyString(body.versionId, "versionId", 128);
    return ctx.thumbnailService.restoreMetadataVersion(projectId, versionId);
  });

  ipcMain.handle(IPC_CHANNELS.PUBLISHING_SAVE_PACKAGE, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.thumbnailService.savePublishingPackage(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_GET_STATE, async () => {
    return ctx.automationService.getDashboardState();
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_SAVE_CONFIG, async (_event, rawConfig) => {
    const config = assertRecord(rawConfig, "automationConfig") as unknown as AutomationConfig;
    return ctx.automationService.saveConfig(config);
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_START, async () => {
    return ctx.automationService.startAutomation();
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_PAUSE, async () => {
    return ctx.automationService.pauseAutomation();
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_RESUME, async () => {
    return ctx.automationService.resumeAutomation();
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_STOP, async () => {
    return ctx.automationService.stopAutomation();
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_GENERATE_ONE, async (_event, rawInput) => {
    const body = rawInput ? assertRecord(rawInput, "generateOne") : {};
    const topicPrompt = optionalString(body.topicPrompt, 1000);
    const category = optionalString(body.category, 128);
    const priority = typeof body.priority === "number" ? Math.round(body.priority) : undefined;
    return ctx.automationService.generateOneVideo({ topicPrompt, category, priority });
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_GENERATE_BATCH, async (_event, rawInput) => {
    const body = assertRecord(rawInput, "generateBatch");
    const count =
      typeof body.count === "number" ? Math.max(1, Math.min(10, Math.round(body.count))) : 1;
    const category = optionalString(body.category, 128);
    const focusPrompt = optionalString(body.focusPrompt, 1000);
    return ctx.automationService.generateBatchVideos({ count, category, focusPrompt });
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_APPROVE_JOB, async (_event, rawJobId) => {
    const jobId = assertNonEmptyString(rawJobId, "jobId", 128);
    return ctx.automationService.approveJob(jobId);
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_RETRY_JOB, async (_event, rawJobId) => {
    const jobId = assertNonEmptyString(rawJobId, "jobId", 128);
    return ctx.automationService.retryJob(jobId);
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_RETRY_FAILED, async () => {
    return ctx.automationService.retryAllFailedJobs();
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_CANCEL_JOB, async (_event, rawJobId) => {
    const jobId = assertNonEmptyString(rawJobId, "jobId", 128);
    return ctx.automationService.cancelJob(jobId);
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_RUN_RECOVERY, async () => {
    return ctx.automationService.runRecoveryCheck();
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_UPDATE_TOPIC_STATUS, async (_event, rawInput) => {
    const body = assertRecord(rawInput, "updateTopicStatus");
    const topicId = assertNonEmptyString(body.topicId, "topicId", 256);
    const statusRaw = assertNonEmptyString(body.status, "status", 32);
    if (
      statusRaw !== "generated" &&
      statusRaw !== "selected" &&
      statusRaw !== "rejected" &&
      statusRaw !== "completed"
    ) {
      throw new Error(`Invalid topic history status: ${statusRaw}`);
    }
    const notes = optionalString(body.notes, 2000);
    return ctx.automationService.updateTopicHistoryStatus(
      topicId,
      statusRaw as TopicHistoryStatus,
      notes
    );
  });

  ipcMain.handle(IPC_CHANNELS.AUTOMATION_LIST_LOGS, async (_event, rawLimit) => {
    const limit = typeof rawLimit === "number" && rawLimit > 0 && rawLimit <= 1000 ? rawLimit : 200;
    return ctx.db.listAutomationLogs(limit);
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_GET_STATE, async () => {
    return ctx.youtubeService.getDashboardState();
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_IMPORT_OAUTH_CLIENT, async (_event, rawInput) => {
    const body = assertRecord(rawInput, "importYoutubeOAuthClient");
    const sessionOnly = Boolean(body.sessionOnly);
    let jsonContent = optionalString(body.jsonContent, 65536);

    if (!jsonContent) {
      const win = ctx.getWindow();
      const dialogOpts: Electron.OpenDialogOptions = {
        title: "Select Google OAuth Desktop Client JSON",
        properties: ["openFile"],
        filters: [{ name: "JSON Credentials", extensions: ["json"] }]
      };
      const result = win
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      if (result.canceled || result.filePaths.length === 0) {
        return ctx.youtubeService.getDashboardState();
      }
      const chosenPath = result.filePaths[0]!;
      if (!chosenPath.toLowerCase().endsWith(".json")) {
        throw new Error("OAuth credentials file must be a .json file.");
      }
      jsonContent = fs.readFileSync(chosenPath, "utf8");
    }

    return ctx.youtubeService.importOAuthClientJson(jsonContent, sessionOnly);
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_CLEAR_OAUTH_CLIENT, async () => {
    return ctx.youtubeService.clearOAuthClient();
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_CONNECT, async () => {
    return ctx.youtubeService.connectAccount();
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_DISCONNECT, async () => {
    return ctx.youtubeService.disconnectAccount();
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_REFRESH_ACCOUNT, async () => {
    await ctx.youtubeService.refreshAccount();
    return ctx.youtubeService.getDashboardState();
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_PREPARE_DRAFT, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.youtubeService.prepareUploadDraft(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_ENQUEUE_UPLOAD, async (_event, rawInput) => {
    const body = assertRecord(rawInput, "enqueueYoutubeUpload");
    const privacy = assertNonEmptyString(body.privacyStatus, "privacyStatus", 32);
    if (privacy !== "private" && privacy !== "unlisted" && privacy !== "public") {
      throw new Error("Invalid privacyStatus: expected private, unlisted, or public.");
    }
    const req: YoutubeUploadRequest = {
      projectId: assertNonEmptyString(body.projectId, "projectId", 128),
      title: assertNonEmptyString(body.title, "title", 200),
      description: typeof body.description === "string" ? body.description.slice(0, 5000) : "",
      tags: Array.isArray(body.tags)
        ? body.tags.filter((t): t is string => typeof t === "string").slice(0, 50)
        : [],
      categoryId: assertNonEmptyString(body.categoryId || "27", "categoryId", 32),
      thumbnailRelativePath: optionalString(body.thumbnailRelativePath, 512) ?? null,
      privacyStatus: privacy as YoutubePrivacyStatus,
      publishAt: optionalString(body.publishAt, 64) ?? null,
      madeForKids: Boolean(body.madeForKids),
      allowReupload: Boolean(body.allowReupload)
    };
    return ctx.youtubeService.enqueueUpload(req);
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_RETRY_UPLOAD, async (_event, rawJobId) => {
    const jobId = assertNonEmptyString(rawJobId, "jobId", 128);
    return ctx.youtubeService.retryUploadJob(jobId);
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_REMOVE_UPLOAD, async (_event, rawJobId) => {
    const jobId = assertNonEmptyString(rawJobId, "jobId", 128);
    return ctx.youtubeService.removeUploadJob(jobId);
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_REFRESH_UPLOAD_STATUS, async (_event, rawJobId) => {
    const jobId = assertNonEmptyString(rawJobId, "jobId", 128);
    return ctx.youtubeService.refreshUploadStatus(jobId);
  });

  ipcMain.handle(IPC_CHANNELS.YOUTUBE_SAVE_AUTOMATION_CONFIG, async (_event, rawCfg) => {
    const cfg = assertRecord(rawCfg, "youtubeAutomationConfig") as unknown as YoutubeAutomationConfig;
    return ctx.youtubeService.saveAutomationConfig(cfg);
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_VALIDATE_QUALITY, async (_event, rawInput) => {
    const body = assertRecord(rawInput, "validateProjectQuality");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const project = ctx.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    const thresholds =
      body.thresholds && typeof body.thresholds === "object"
        ? (body.thresholds as QualityControlThresholdConfig)
        : undefined;
    return runFinalQualityValidation({
      project,
      configuredFfmpegPath: ctx.db.getSettings().ffmpegBinaryPath,
      thresholds
    });
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_CLEANUP_TEMP, async (_event, rawProjectId) => {
    const projectId = assertNonEmptyString(rawProjectId, "projectId", 128);
    const project = ctx.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    const res = cleanupProjectTemporaryFiles(project);
    ctx.logger.info("cleanup", res.notes[0] ?? `Cleaned project ${project.name}`);
    return res;
  });

  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_GET_SNAPSHOT, async () => {
    return buildDiagnosticsSnapshot({
      appVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      db: ctx.db,
      dbPath: ctx.dbPath,
      userDataDir: ctx.userDataDir,
      logger: ctx.logger,
      environment: ctx.getCachedEnvironment(),
      ttsService: ctx.ttsService,
      automationService: ctx.automationService,
      youtubeService: ctx.youtubeService
    });
  });

  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_EXPORT_REPORT, async () => {
    const snapshot = buildDiagnosticsSnapshot({
      appVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      db: ctx.db,
      dbPath: ctx.dbPath,
      userDataDir: ctx.userDataDir,
      logger: ctx.logger,
      environment: ctx.getCachedEnvironment(),
      ttsService: ctx.ttsService,
      automationService: ctx.automationService,
      youtubeService: ctx.youtubeService
    });
    const sanitizedJson = formatSanitizedDiagnosticsExport(snapshot);
    const win = ctx.getWindow();
    const saveOpts: Electron.SaveDialogOptions = {
      title: "Export Sanitized Diagnostic Report",
      defaultPath: `shortsfactory-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON Report", extensions: ["json"] }]
    };
    const res = win
      ? await dialog.showSaveDialog(win, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { savedPath: null };
    }
    fs.writeFileSync(res.filePath, sanitizedJson, "utf8");
    return { savedPath: res.filePath };
  });

  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_PRUNE_LOGS, async (_event, rawKeep) => {
    const keep =
      typeof rawKeep === "number" && rawKeep >= 50 && rawKeep <= 5000
        ? Math.round(rawKeep)
        : 500;
    return ctx.db.pruneOldLogs(keep);
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_EXTERNAL_URL, async (_event, rawUrl) => {
    const safeUrl = validateSafeExternalUrl(assertNonEmptyString(rawUrl, "url", 2048));
    await shell.openExternal(safeUrl);
  });

  // Free 3D Asset Library & Automatic Downloader
  ipcMain.handle(IPC_CHANNELS.ASSET_GET_LIBRARY_STATE, async () => {
    return ctx.assetLibraryService.getDashboardState();
  });

  ipcMain.handle(IPC_CHANNELS.ASSET_SEARCH, async (_event, raw) => {
    const body = assertRecord(raw, "assetSearch");
    const query = typeof body.query === "string" ? body.query.trim() : "";
    const req: AssetSearchRequest = {
      query,
      providers: Array.isArray(body.providers)
        ? (body.providers.filter(
            (p) => p === "shep3d" || p === "polyhaven" || p === "grab3d"
          ) as AssetSearchRequest["providers"])
        : undefined,
      category:
        typeof body.category === "string"
          ? (body.category as AssetSearchRequest["category"])
          : "all",
      assetType:
        body.assetType === "model" ||
        body.assetType === "hdri" ||
        body.assetType === "material" ||
        body.assetType === "texture" ||
        body.assetType === "all"
          ? body.assetType
          : "model",
      allowCcBy: typeof body.allowCcBy === "boolean" ? body.allowCcBy : undefined,
      limit: typeof body.limit === "number" ? Math.max(1, Math.min(40, Math.round(body.limit))) : 18
    };
    return ctx.assetLibraryService.searchRemoteAssets(req);
  });

  ipcMain.handle(IPC_CHANNELS.ASSET_DOWNLOAD_AND_VALIDATE, async (_event, raw) => {
    const body = assertRecord(raw, "downloadAsset");
    const candidate = assertRecord(body.candidate, "candidate") as unknown as RemoteAssetCandidate;
    const projectId =
      body.projectId === null || body.projectId === undefined
        ? null
        : assertNonEmptyString(body.projectId, "projectId", 128);
    const preferredFormat = optionalString(body.preferredFormat, 32);
    const allowCcBy = typeof body.allowCcBy === "boolean" ? body.allowCcBy : undefined;
    return ctx.assetLibraryService.downloadAndValidateAsset({
      candidate,
      projectId,
      preferredFormat,
      allowCcBy
    });
  });

  ipcMain.handle(IPC_CHANNELS.ASSET_DISCOVER_FOR_PROJECT, async (_event, raw) => {
    const body = assertRecord(raw, "discoverAssets");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const allowCcBy = typeof body.allowCcBy === "boolean" ? body.allowCcBy : undefined;
    return ctx.assetLibraryService.discoverAssetsForProject({ projectId, allowCcBy });
  });

  ipcMain.handle(IPC_CHANNELS.ASSET_REUSE_IN_PROJECT, async (_event, raw) => {
    const body = assertRecord(raw, "reuseAsset");
    const localAssetId = assertNonEmptyString(body.localAssetId, "localAssetId", 128);
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const persistentAssetId = optionalString(body.persistentAssetId, 128) ?? null;
    return ctx.assetLibraryService.reuseLocalAssetInProject({
      localAssetId,
      projectId,
      persistentAssetId
    });
  });

  ipcMain.handle(IPC_CHANNELS.ASSET_TOGGLE_FAVORITE, async (_event, rawId) => {
    const localAssetId = assertNonEmptyString(rawId, "localAssetId", 128);
    return ctx.assetLibraryService.toggleFavorite(localAssetId);
  });

  ipcMain.handle(IPC_CHANNELS.ASSET_REMOVE, async (_event, rawId) => {
    const localAssetId = assertNonEmptyString(rawId, "localAssetId", 128);
    return ctx.assetLibraryService.removeLocalAsset(localAssetId);
  });

  ipcMain.handle(IPC_CHANNELS.ASSET_RETRY_VALIDATION, async (_event, rawId) => {
    const localAssetId = assertNonEmptyString(rawId, "localAssetId", 128);
    return ctx.assetLibraryService.retryValidation(localAssetId);
  });

  ipcMain.handle(IPC_CHANNELS.ASSET_IMPORT_LOCAL, async (_event, raw) => {
    const body = raw ? assertRecord(raw, "importLocalCharacterOrAnimation") : {};
    const projectId =
      body.projectId === null || body.projectId === undefined
        ? null
        : assertNonEmptyString(body.projectId, "projectId", 128);
    const win = ctx.getWindow();
    const dialogOpts: Electron.OpenDialogOptions = {
      title: "Import Local Character or Animation (Mixamo FBX / GLB)",
      properties: ["openFile"],
      filters: [
        { name: "3D Characters & Animations", extensions: ["fbx", "glb", "gltf", "blend"] },
        { name: "All Files", extensions: ["*"] }
      ]
    };
    const picker = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (picker.canceled || picker.filePaths.length === 0) {
      return null;
    }
    return ctx.assetLibraryService.importLocalCharacterOrAnimation({
      filePath: picker.filePaths[0]!,
      projectId,
      assetType: optionalString(body.assetType, 32) as never
    });
  });

  ipcMain.handle(IPC_CHANNELS.ASSET_OPEN_FOLDER, async (_event, rawId) => {
    const localAssetId = assertNonEmptyString(rawId, "localAssetId", 128);
    const asset = ctx.db.getLocalAssetById(localAssetId);
    if (!asset || !asset.directoryPath || !fs.existsSync(asset.directoryPath)) {
      throw new Error("Local asset directory not found.");
    }
    await shell.openPath(asset.directoryPath);
  });

  // Step 4: Animation Inspection & Automatic Quality Control
  ipcMain.handle(IPC_CHANNELS.INSPECTION_GET_SUMMARY, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    return ctx.animationInspectionService.getSummary(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_GET_JOB_STATE, async () => {
    return ctx.animationInspectionService.getJobState();
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_RUN_PROJECT, async (_event, raw) => {
    const body = assertRecord(raw, "runProjectInspection");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const autoRepair = typeof body.autoRepair === "boolean" ? body.autoRepair : undefined;
    const renderPreviews = typeof body.renderPreviews === "boolean" ? body.renderPreviews : true;
    return ctx.animationInspectionService.inspectProject({
      projectId,
      autoRepair,
      renderPreviews
    });
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_RUN_SHOT, async (_event, raw) => {
    const body = assertRecord(raw, "runShotInspection");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const shotId = assertNonEmptyString(body.shotId, "shotId", 128);
    const renderPreviews = typeof body.renderPreviews === "boolean" ? body.renderPreviews : true;
    return ctx.animationInspectionService.inspectProject({
      projectId,
      shotId,
      autoRepair: false,
      renderPreviews
    });
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_APPLY_REPAIR, async (_event, raw) => {
    const body = assertRecord(raw, "applyShotRepair");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const shotId = assertNonEmptyString(body.shotId, "shotId", 128);
    const actionType = optionalString(body.actionType, 64) as InspectionRepairActionType | undefined;
    const targetObject = optionalString(body.targetObject, 200) ?? null;
    return ctx.animationInspectionService.applyManualRepair({
      projectId,
      shotId,
      actionType,
      targetObject
    });
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_REJECT_REPAIR, async (_event, raw) => {
    const body = assertRecord(raw, "rejectShotRepair");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const shotId = assertNonEmptyString(body.shotId, "shotId", 128);
    return ctx.animationInspectionService.rejectLastRepair({ projectId, shotId });
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_APPROVE_SHOT, async (_event, raw) => {
    const body = assertRecord(raw, "approveShot");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const shotId = assertNonEmptyString(body.shotId, "shotId", 128);
    const approved = typeof body.approved === "boolean" ? body.approved : true;
    return ctx.animationInspectionService.approveShot({ projectId, shotId, approved });
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_APPROVE_ALL, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    return ctx.animationInspectionService.approveAllShots(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_MARK_INTENTIONAL, async (_event, raw) => {
    const body = assertRecord(raw, "markIssueIntentional");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const shotId = assertNonEmptyString(body.shotId, "shotId", 128);
    const issueId = assertNonEmptyString(body.issueId, "issueId", 128);
    const reason = assertNonEmptyString(body.reason, "reason", 500);
    return ctx.animationInspectionService.markIssueIntentional({
      projectId,
      shotId,
      issueId,
      reason
    });
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_CANCEL, async () => {
    await ctx.animationInspectionService.cancelActiveJob();
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_OPEN_BLEND, async (_event, rawId) => {
    const projectId = assertNonEmptyString(rawId, "projectId", 128);
    const project = ctx.projectManager.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    if (!fs.existsSync(blendPath)) throw new Error("scene.blend does not exist yet.");
    await shell.openPath(blendPath);
  });

  ipcMain.handle(IPC_CHANNELS.INSPECTION_READ_IMAGE, async (_event, rawPath) => {
    const filePath = assertNonEmptyString(rawPath, "filePath", 1024);
    const resolved = path.resolve(filePath);
    if (!resolved.includes(path.join("10_renders", "inspection")) || !fs.existsSync(resolved)) {
      return null;
    }
    const bytes = fs.readFileSync(resolved);
    return `data:image/png;base64,${bytes.toString("base64")}`;
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_LIST, async (_event, rawProjectId) => {
    const projectId =
      rawProjectId === undefined || rawProjectId === null
        ? undefined
        : assertNonEmptyString(rawProjectId, "projectId", 128);
    return ctx.db.listSessions(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_MESSAGES, async (_event, rawSessionId) => {
    const sessionId = assertNonEmptyString(rawSessionId, "sessionId", 128);
    return ctx.db.listMessages(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.LOGS_LIST, async (_event, rawLimit) => {
    const limit = typeof rawLimit === "number" && rawLimit > 0 && rawLimit <= 1000 ? rawLimit : 200;
    return ctx.db.listAppLogs(limit);
  });

  ipcMain.handle(IPC_CHANNELS.ENV_DIRECTOR_LIST_PRESETS, async () => {
    return ctx.environmentDirectorService.listPresets();
  });

  ipcMain.handle(IPC_CHANNELS.ENV_DIRECTOR_GET_BLUEPRINT, async (_event, raw) => {
    const body = assertRecord(raw, "getEnvironmentBlueprint");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    return ctx.environmentDirectorService.getEnvironmentBlueprint(projectId);
  });

  ipcMain.handle(IPC_CHANNELS.ENV_DIRECTOR_GENERATE, async (_event, raw) => {
    const body = assertRecord(raw, "generateEnvironmentBlueprint");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    return ctx.environmentDirectorService.generateEnvironmentBlueprint({
      projectId,
      defaultPresetId: optionalString(body.defaultPresetId, 64) as never,
      constructionMethod: optionalString(body.constructionMethod, 32) as never,
      styleParams: (body.styleParams as Record<string, unknown> | undefined) as never,
      autoGenerateEnabled:
        typeof body.autoGenerateEnabled === "boolean" ? body.autoGenerateEnabled : undefined
    });
  });

  ipcMain.handle(IPC_CHANNELS.ENV_DIRECTOR_SAVE, async (_event, raw) => {
    const body = assertRecord(raw, "saveEnvironmentBlueprint");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    if (!body.doc || typeof body.doc !== "object") {
      throw new Error("Environment Blueprint document is required.");
    }
    return ctx.environmentDirectorService.saveEnvironmentBlueprint(projectId, body.doc as never);
  });

  ipcMain.handle(IPC_CHANNELS.ENV_DIRECTOR_APPROVE, async (_event, raw) => {
    const body = assertRecord(raw, "approveEnvironmentBlueprint");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const approved = Boolean(body.approved);
    return ctx.environmentDirectorService.approveEnvironmentBlueprint(projectId, approved);
  });

  ipcMain.handle(IPC_CHANNELS.ENV_DIRECTOR_REGENERATE_SHOT, async (_event, raw) => {
    const body = assertRecord(raw, "regenerateShotEnvironment");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    const sceneNumber = Number(body.sceneNumber);
    if (!Number.isInteger(sceneNumber) || sceneNumber < 1) {
      throw new Error("Invalid sceneNumber.");
    }
    return ctx.environmentDirectorService.regenerateShotEnvironment({
      projectId,
      sceneNumber,
      presetId: optionalString(body.presetId, 64) as never,
      constructionMethod: optionalString(body.constructionMethod, 32) as never
    });
  });

  ipcMain.handle(IPC_CHANNELS.ENV_DIRECTOR_AUTO_DIRECT, async (_event, raw) => {
    const body = assertRecord(raw, "autoDirectEnvironmentWithAi");
    const projectId = assertNonEmptyString(body.projectId, "projectId", 128);
    return ctx.environmentDirectorService.autoDirectEnvironmentWithAiDiagnostics({
      projectId,
      useAi: typeof body.useAi === "boolean" ? body.useAi : true,
      autoDownloadHdri: typeof body.autoDownloadHdri === "boolean" ? body.autoDownloadHdri : true,
      autoApprove: typeof body.autoApprove === "boolean" ? body.autoApprove : false
    });
  });

  ipcMain.handle(IPC_CHANNELS.PERMISSION_LOGS_LIST, async (_event, rawLimit) => {
    const limit = typeof rawLimit === "number" && rawLimit > 0 && rawLimit <= 500 ? rawLimit : 100;
    return ctx.db.listPermissionLogs(limit);
  });
}

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AnimationBlueprintDocument,
  AssetDiscoveryReport,
  AutomationActivityLog,
  AutomationCompletedVideoItem,
  AutomationConfig,
  AutomationDashboardState,
  AutomationEngineStatus,
  AutomationJobRecord,
  AutomationMode,
  AutomationProgressEvent,
  AutomationStageName,
  BlenderProjectStatus,
  IdeaItem,
  NarrationScript,
  ProductionPackageV2,
  ProjectContentBundle,
  ProjectDirectoryEntry,
  ProjectInspectionSummary,
  ProjectRecord,
  PublishingPackageDocument,
  RecoveryInspectionItem,
  ResearchReport,
  ResourceSnapshot,
  SavedVoiceSettings,
  StoryboardDocument,
  ThumbnailConcept,
  ThumbnailGenerationConfig,
  ThumbnailProjectStatus,
  TopicHistoryEntry,
  TopicHistoryStatus,
  TtsProjectStatus,
  TtsProviderId,
  TtsVoiceInfo,
  VideoAssemblyConfig,
  VideoAssemblyReport,
  VideoProjectStatus
} from "../../shared/domainTypes.js";
import type { BlenderExecutionOptions } from "../../shared/ipcTypes.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import { inspectFramesDirectory } from "../video/inputDiscovery.js";
import { runFinalQualityValidation } from "./qualityValidator.js";
import { evaluateLocalSchedule, LocalAutomationScheduler } from "./scheduler.js";
import {
  normalizeTopicKey,
  pickNextRotationCategory,
  selectDistinctIdea
} from "./topicDeduplicator.js";
import {
  AUTOMATION_STAGES,
  createInitialStageResults,
  getLocalDateKey,
  getStageIndex
} from "./types.js";

export interface AutomationContentAdapter {
  generateIdeas(input: {
    category: string;
    count: number;
    targetDurationSeconds: number;
    focusPrompt?: string;
  }): Promise<IdeaItem[]>;
  developIdeaToProject(ideaId: string): {
    project: ProjectRecord;
    structure: ProjectDirectoryEntry[];
    bundle: ProjectContentBundle;
  };
  runResearch(projectId: string): Promise<ResearchReport>;
  generateScript(input: {
    projectId: string;
    targetDurationSeconds: number;
    toneNotes?: string;
  }): Promise<NarrationScript>;
  generateStoryboard(projectId: string): Promise<StoryboardDocument>;
  generateAnimationBlueprint?(input: {
    projectId: string;
    stylePresetId?: string | null;
    useAi?: boolean;
  }): Promise<{
    blueprint: AnimationBlueprintDocument;
  }>;
  approveAnimationBlueprint?(projectId: string, approved: boolean): AnimationBlueprintDocument;
  buildProductionPackage(projectId: string): ProductionPackageV2;
}

export interface AutomationBlenderAdapter {
  getProjectStatus(projectId: string): BlenderProjectStatus;
  generateScenes(options: BlenderExecutionOptions): Promise<BlenderProjectStatus>;
  renderAnimation(options: BlenderExecutionOptions): Promise<BlenderProjectStatus>;
  cancelActiveJob(): Promise<void>;
}

export interface AutomationTtsAdapter {
  getProjectStatus(projectId: string): TtsProjectStatus;
  listVoices(providerId: TtsProviderId): Promise<TtsVoiceInfo[]>;
  generateFullNarration(params: {
    projectId: string;
    settings: SavedVoiceSettings;
    mode?: "continuous_full" | "scene_by_scene";
    autoFit?: boolean;
    toleranceSeconds?: number;
    maxRegenerations?: number;
  }): Promise<TtsProjectStatus>;
  cancelGeneration(): void;
}

export interface AutomationVideoAdapter {
  getProjectStatus(projectId: string): Promise<VideoProjectStatus>;
  assembleFinalVideo(config: VideoAssemblyConfig): Promise<VideoAssemblyReport>;
  cancelAssembly(): Promise<void>;
}

export interface AutomationThumbnailAdapter {
  getProjectStatus(projectId: string): ThumbnailProjectStatus;
  generateThumbnailConcepts(projectId: string): Promise<ThumbnailConcept[]>;
  generateThumbnails(config: ThumbnailGenerationConfig): Promise<ThumbnailProjectStatus>;
  generateYoutubeMetadata(params: {
    projectId: string;
    field?:
      | "all"
      | "titles"
      | "description"
      | "hashtags"
      | "tags"
      | "pinnedComment"
      | "promotionalDescription";
  }): Promise<ThumbnailProjectStatus>;
  savePublishingPackage(projectId: string): PublishingPackageDocument;
  cancelGeneration(): Promise<void>;
}

export interface AutomationInspectionAdapter {
  inspectProject(input: {
    projectId: string;
    autoRepair?: boolean;
    renderPreviews?: boolean;
  }): Promise<ProjectInspectionSummary>;
  getSummary(projectId: string): ProjectInspectionSummary | null;
}

export interface AutomationAssetAdapter {
  discoverAssetsForProject(input: {
    projectId: string;
    allowCcBy?: boolean;
  }): Promise<AssetDiscoveryReport>;
}

export interface AutomationEnvironmentAdapter {
  getEnvironmentBlueprint(projectId: string): { autoGenerateEnabled?: boolean } | null;
  generateEnvironmentBlueprint(input: { projectId: string }): unknown;
  autoDirectEnvironmentWithAiDiagnostics?(input: {
    projectId: string;
    useAi?: boolean;
    autoDownloadHdri?: boolean;
    autoApprove?: boolean;
  }): Promise<{
    shots: unknown[];
    aiDiagnostics?: {
      method: string;
      selectedHdriMaps: Array<{ hdriName: string }>;
    } | null;
  }>;
}

export interface AutomationServiceDeps {
  db: ShortsDatabase;
  projectManager: ProjectManager;
  logger: AppLogger;
  contentService: AutomationContentAdapter;
  blenderService: AutomationBlenderAdapter;
  ttsService: AutomationTtsAdapter;
  videoService: AutomationVideoAdapter;
  thumbnailService: AutomationThumbnailAdapter;
  animationInspectionService?: AutomationInspectionAdapter;
  assetLibraryService?: AutomationAssetAdapter;
  environmentDirectorService?: AutomationEnvironmentAdapter;
  getFfmpegPath: () => string;
  getProjectsRootDir: () => string;
  emitProgress?: (evt: AutomationProgressEvent) => void;
  onProjectCompleted?: (projectId: string) => Promise<void>;
  schedulerIntervalMs?: number;
  resourceProbeOverride?: () => { freeDiskBytes: number; freeMemoryMb: number; totalMemoryMb: number };
}

interface TtsCacheMarker {
  scriptHash: string;
  providerId: TtsProviderId;
  voiceId: string;
  updatedAt: string;
}

function groupConsecutiveFrames(
  frames: number[]
): Array<{ startFrame: number; endFrame: number }> {
  if (frames.length === 0) return [];
  const sorted = [...frames].sort((a, b) => a - b);
  const ranges: Array<{ startFrame: number; endFrame: number }> = [];
  let start = sorted[0]!;
  let prev = sorted[0]!;

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    if (cur === prev + 1) {
      prev = cur;
    } else {
      ranges.push({ startFrame: start, endFrame: prev });
      start = cur;
      prev = cur;
    }
  }
  ranges.push({ startFrame: start, endFrame: prev });
  return ranges;
}

function estimateTtsUsd(providerId: TtsProviderId, chars: number): number {
  const ratePerChar = providerId === "elevenlabs" ? 0.00018 : 0.000016;
  return Number((chars * ratePerChar).toFixed(5));
}

function hashScriptForTtsCache(script: NarrationScript): string {
  const normalized = script.fullNarrationText.trim().replace(/\s+/g, " ");
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

/**
 * Coordinates end-to-end Phase 1–6 execution with persistent SQLite queue state,
 * approval gates, resource & cost limits, duplicate-topic checks, crash recovery,
 * and local time-window scheduling.
 */
export class AutomationService {
  private engineStatus: AutomationEngineStatus = "idle";
  private activeJobId: string | null = null;
  private activeStage: AutomationStageName | null = null;
  private activeBlenderProcesses = 0;
  private cancelRequested = false;
  private pauseRequested = false;
  private workerPromise: Promise<void> | null = null;
  private readonly scheduler: LocalAutomationScheduler;
  private readonly jobTopicHints = new Map<string, string>();
  private readonly jobFocusHints = new Map<string, string>();

  constructor(private readonly deps: AutomationServiceDeps) {
    this.scheduler = new LocalAutomationScheduler(
      async () => {
        await this.onSchedulerTick();
      },
      deps.schedulerIntervalMs ?? 60_000
    );
  }

  initializeOnStartup(): AutomationDashboardState {
    const config = this.deps.db.getAutomationConfig();
    this.inspectAndPrepareRecoveryOnStartup(config);

    if (config.autoEnabled && config.scheduleEnabled && config.mode !== "manual") {
      this.scheduler.start();
      this.log("info", "scheduler", "Local automation scheduler armed from saved config");
    }

    if (config.autoEnabled && config.mode !== "manual") {
      const runnable = this.findNextRunnableJob();
      if (runnable) {
        this.kickQueueWorker();
      }
    }

    return this.getDashboardState();
  }

  getDashboardState(): AutomationDashboardState {
    const config = this.deps.db.getAutomationConfig();
    const jobs = this.deps.db.listAutomationJobs(150);
    const topicHistory = this.deps.db.listTopicHistory(200);
    const dateKey = getLocalDateKey();
    const ttsUsage = this.deps.db.getTtsUsageSummary(config.dailyCharacterBudget, dateKey);
    const resources = this.getResourceSnapshot(config);
    const recoveryItems = this.buildRecoveryInspections(jobs);
    const completedVideos = this.buildCompletedVideosList(jobs);
    const logs = this.deps.db.listAutomationLogs(150);

    const todayCompletedCount = jobs.filter(
      (job) => job.status === "completed" && (job.completedAt ?? "").startsWith(dateKey)
    ).length;

    return {
      engineStatus: this.engineStatus,
      config,
      jobs,
      topicHistory,
      ttsUsage,
      resources,
      recoveryItems,
      completedVideos,
      logs,
      schedulerNextCheckAt: this.scheduler.computeNextCheckIso(),
      lastRunDateKey: this.deps.db.getLatestScheduleDateKey(),
      todayCompletedCount,
      todayCreatedCount: this.deps.db.countAutomationJobsCreatedOnDate(dateKey)
    };
  }

  saveConfig(nextConfig: AutomationConfig): AutomationDashboardState {
    const saved = this.deps.db.saveAutomationConfig(nextConfig);
    this.log("info", "system", `Automation config updated (mode=${saved.mode}, autoEnabled=${saved.autoEnabled})`);

    if (saved.autoEnabled && saved.scheduleEnabled && saved.mode !== "manual") {
      this.scheduler.start();
    } else {
      this.scheduler.stop();
    }

    this.emitCurrentProgress("Automation settings updated.");
    return this.getDashboardState();
  }

  startAutomation(): AutomationDashboardState {
    const currentConfig = this.deps.db.getAutomationConfig();
    if (currentConfig.mode === "manual") {
      throw new Error(
        "Automation mode is set to Manual. Switch to Assisted, Semi-Automatic, or Full Automation before starting autonomous processing."
      );
    }
    this.saveConfig({ ...currentConfig, autoEnabled: true });
    this.cancelRequested = false;
    this.pauseRequested = false;
    this.log("info", "system", `Automation engine started in ${currentConfig.mode} mode`);
    this.kickQueueWorker();
    return this.getDashboardState();
  }

  pauseAutomation(): AutomationDashboardState {
    this.pauseRequested = true;
    const config = this.deps.db.getAutomationConfig();
    if (config.autoEnabled) {
      this.deps.db.saveAutomationConfig({ ...config, autoEnabled: false });
    }
    this.engineStatus = "paused";
    this.log("info", "system", "Automation engine pause requested");
    this.emitCurrentProgress("Automation paused.");
    return this.getDashboardState();
  }

  resumeAutomation(): AutomationDashboardState {
    const config = this.deps.db.getAutomationConfig();
    if (config.mode === "manual") {
      throw new Error("Cannot resume automation while mode is Manual.");
    }
    this.pauseRequested = false;
    this.cancelRequested = false;
    this.deps.db.saveAutomationConfig({ ...config, autoEnabled: true });
    if (config.scheduleEnabled) {
      this.scheduler.start();
    }

    // Re-queue any paused jobs so they continue smoothly
    for (const job of this.deps.db.listAutomationJobs()) {
      if (job.status === "paused") {
        this.deps.db.upsertAutomationJob({
          ...job,
          status: "queued",
          errorMessage: null,
          updatedAt: new Date().toISOString()
        });
      }
    }

    this.log("info", "system", "Automation engine resumed");
    this.kickQueueWorker();
    return this.getDashboardState();
  }

  async stopAutomation(options?: { isShutdown?: boolean }): Promise<AutomationDashboardState> {
    const isShutdown = Boolean(options?.isShutdown);
    this.cancelRequested = true;
    this.pauseRequested = false;
    this.engineStatus = "stopping";
    this.scheduler.stop();
    if (!isShutdown) {
      const config = this.deps.db.getAutomationConfig();
      if (config.autoEnabled) {
        this.deps.db.saveAutomationConfig({ ...config, autoEnabled: false });
      }
      this.emitCurrentProgress("Stopping automation and active subprocesses...");
    }

    await Promise.allSettled([
      this.deps.blenderService.cancelActiveJob(),
      Promise.resolve().then(() => this.deps.ttsService.cancelGeneration()),
      this.deps.videoService.cancelAssembly(),
      this.deps.thumbnailService.cancelGeneration()
    ]);

    if (this.workerPromise) {
      await this.workerPromise.catch(() => undefined);
    }

    this.engineStatus = "idle";
    this.activeJobId = null;
    this.activeStage = null;
    if (!isShutdown) {
      this.log("info", "system", "Automation engine stopped");
      this.emitCurrentProgress("Automation stopped.");
    }
    return this.getDashboardState();
  }

  async generateOneVideo(input?: {
    topicPrompt?: string;
    category?: string;
    priority?: number;
    batchId?: string | null;
    modeOverride?: AutomationMode;
  }): Promise<AutomationJobRecord> {
    const config = this.deps.db.getAutomationConfig();
    const effectiveMode =
      input?.modeOverride ??
      (config.mode === "manual" ? "semi_automatic" : config.mode);

    const recentCategories = this.deps.db
      .listAutomationJobs(10)
      .map((item) => item.category);
    const category =
      input?.category?.trim() || pickNextRotationCategory(config, recentCategories);

    const now = new Date().toISOString();
    const titleHint = input?.topicPrompt?.trim() || `Autonomous ${category} Short`;
    const job: AutomationJobRecord = {
      id: crypto.randomUUID(),
      projectId: null,
      batchId: input?.batchId ?? null,
      title: titleHint,
      category,
      mode: effectiveMode,
      priority: input?.priority ?? 100,
      currentStage: "idea_generation",
      status: "queued",
      retryCount: 0,
      maxRetries: config.maxRetriesPerStage,
      awaitingApproval: false,
      stageResults: createInitialStageResults(),
      qualityReport: null,
      errorMessage: null,
      createdAt: now,
      startedAt: null,
      completedAt: null,
      updatedAt: now
    };

    if (input?.topicPrompt?.trim()) {
      this.jobFocusHints.set(job.id, input.topicPrompt.trim());
    }
    this.deps.db.upsertAutomationJob(job);
    this.log("info", "idea_generation", `Queued automation job "${job.title}" (${effectiveMode})`, undefined, job.id);
    this.cancelRequested = false;
    this.pauseRequested = false;
    this.kickQueueWorker();
    return job;
  }

  async generateBatchVideos(input: {
    count: number;
    category?: string;
    focusPrompt?: string;
  }): Promise<AutomationJobRecord[]> {
    const count = Math.max(1, Math.min(10, Math.round(input.count || 1)));
    const batchId = `batch-${Date.now().toString(36)}`;
    const config = this.deps.db.getAutomationConfig();
    const created: AutomationJobRecord[] = [];
    const pool = config.categories.length > 0 ? config.categories : ["science", "engineering", "technology"];

    for (let i = 0; i < count; i++) {
      const cat = input.category?.trim() || pool[i % pool.length]!;
      const job = await this.generateOneVideo({
        category: cat,
        topicPrompt: input.focusPrompt,
        priority: 100 + i,
        batchId
      });
      if (input.focusPrompt) {
        this.jobTopicHints.set(job.id, input.focusPrompt);
      }
      created.push(job);
    }

    this.log("info", "system", `Queued batch ${batchId} with ${created.length} video job(s)`);
    return created;
  }

  approveJob(jobId: string): AutomationDashboardState {
    const job = this.deps.db.getAutomationJob(jobId);
    if (!job) {
      throw new Error(`Automation job not found: ${jobId}`);
    }
    if (!job.awaitingApproval && job.status !== "awaiting_approval") {
      return this.getDashboardState();
    }

    const updated: AutomationJobRecord = {
      ...job,
      awaitingApproval: false,
      status: "queued",
      errorMessage: null,
      updatedAt: new Date().toISOString()
    };
    this.deps.db.upsertAutomationJob(updated);
    this.log("info", job.currentStage, `Approved job "${job.title}" to proceed past ${job.currentStage}`, undefined, job.id, job.projectId);
    this.cancelRequested = false;
    this.pauseRequested = false;
    this.kickQueueWorker();
    return this.getDashboardState();
  }

  retryJob(jobId: string): AutomationDashboardState {
    const job = this.deps.db.getAutomationJob(jobId);
    if (!job) {
      throw new Error(`Automation job not found: ${jobId}`);
    }
    const updated: AutomationJobRecord = {
      ...job,
      status: "queued",
      errorMessage: null,
      awaitingApproval: false,
      updatedAt: new Date().toISOString()
    };
    this.deps.db.upsertAutomationJob(updated);
    this.log("info", job.currentStage, `Retrying job "${job.title}" from stage ${job.currentStage}`, undefined, job.id, job.projectId);
    this.cancelRequested = false;
    this.pauseRequested = false;
    this.kickQueueWorker();
    return this.getDashboardState();
  }

  retryAllFailedJobs(): AutomationDashboardState {
    const failedJobs = this.deps.db
      .listAutomationJobs()
      .filter((job) => job.status === "failed" || job.status === "paused");
    for (const job of failedJobs) {
      this.deps.db.upsertAutomationJob({
        ...job,
        status: "queued",
        errorMessage: null,
        awaitingApproval: false,
        updatedAt: new Date().toISOString()
      });
    }
    if (failedJobs.length > 0) {
      this.log("info", "system", `Queued retry for ${failedJobs.length} failed/paused job(s)`);
      this.cancelRequested = false;
      this.pauseRequested = false;
      this.kickQueueWorker();
    }
    return this.getDashboardState();
  }

  async cancelJob(jobId: string): Promise<AutomationDashboardState> {
    const job = this.deps.db.getAutomationJob(jobId);
    if (!job) {
      return this.getDashboardState();
    }
    const isCurrentlyRunning = this.activeJobId === jobId;
    if (isCurrentlyRunning) {
      this.cancelRequested = true;
      await Promise.allSettled([
        this.deps.blenderService.cancelActiveJob(),
        Promise.resolve().then(() => this.deps.ttsService.cancelGeneration()),
        this.deps.videoService.cancelAssembly(),
        this.deps.thumbnailService.cancelGeneration()
      ]);
    }
    this.deps.db.upsertAutomationJob({
      ...job,
      status: "cancelled",
      awaitingApproval: false,
      errorMessage: "Cancelled by user",
      updatedAt: new Date().toISOString()
    });
    this.log("warn", job.currentStage, `Cancelled job "${job.title}"`, undefined, job.id, job.projectId);
    this.emitCurrentProgress(`Cancelled ${job.title}`);
    return this.getDashboardState();
  }

  updateTopicHistoryStatus(
    topicId: string,
    status: TopicHistoryStatus,
    notes?: string
  ): TopicHistoryEntry[] {
    this.deps.db.updateTopicHistoryStatus(topicId, status, notes);
    return this.deps.db.listTopicHistory(200);
  }

  runRecoveryCheck(): AutomationDashboardState {
    const config = this.deps.db.getAutomationConfig();
    this.inspectAndPrepareRecoveryOnStartup(config);
    return this.getDashboardState();
  }

  async evaluateSchedulerNow(now = new Date()): Promise<boolean> {
    return this.onSchedulerTick(now);
  }

  async waitForIdle(): Promise<void> {
    if (this.workerPromise) {
      await this.workerPromise;
    }
  }

  getResourceSnapshot(config = this.deps.db.getAutomationConfig()): ResourceSnapshot {
    const warnings: string[] = [];
    let freeDiskBytes = 0;
    let freeMemoryMb = 0;
    let totalMemoryMb = 0;

    if (this.deps.resourceProbeOverride) {
      const probed = this.deps.resourceProbeOverride();
      freeDiskBytes = probed.freeDiskBytes;
      freeMemoryMb = probed.freeMemoryMb;
      totalMemoryMb = probed.totalMemoryMb;
    } else {
      const rootDir = this.deps.getProjectsRootDir();
      fs.mkdirSync(rootDir, { recursive: true });
      const stats = fs.statfsSync(rootDir);
      freeDiskBytes = Number(stats.bavail) * Number(stats.bsize);
      freeMemoryMb = Math.round(os.freemem() / (1024 * 1024));
      totalMemoryMb = Math.round(os.totalmem() / (1024 * 1024));
    }

    const freeDiskGb = Number((freeDiskBytes / (1024 ** 3)).toFixed(2));
    const diskOk = freeDiskGb >= config.minFreeDiskGb;
    const memoryOk = freeMemoryMb >= config.minFreeMemoryMb;

    if (!diskOk) {
      warnings.push(
        `Low free disk space: ${freeDiskGb} GB available (minimum ${config.minFreeDiskGb} GB required).`
      );
    }
    if (!memoryOk) {
      warnings.push(
        `Low free system memory: ${freeMemoryMb} MB available (minimum ${config.minFreeMemoryMb} MB required).`
      );
    }

    return {
      freeDiskBytes,
      freeDiskGb,
      freeMemoryMb,
      totalMemoryMb,
      activeBlenderProcesses: this.activeBlenderProcesses,
      diskOk,
      memoryOk,
      warnings
    };
  }

  private async onSchedulerTick(now = new Date()): Promise<boolean> {
    const config = this.deps.db.getAutomationConfig();
    const dateKey = getLocalDateKey(now);
    const evalResult = evaluateLocalSchedule({
      config,
      now,
      hasScheduleRunForKey: (runKey) => this.deps.db.hasScheduleRunForKey(runKey),
      todayCreatedCount: this.deps.db.countAutomationJobsCreatedOnDate(dateKey)
    });

    if (!evalResult.shouldTrigger || !evalResult.runKey || evalResult.jobsToCreate <= 0) {
      return false;
    }

    this.deps.db.markScheduleRunKey(evalResult.runKey, dateKey, evalResult.jobsToCreate);
    this.log(
      "info",
      "scheduler",
      `${evalResult.reason}; queuing ${evalResult.jobsToCreate} scheduled video(s)`
    );
    await this.generateBatchVideos({ count: evalResult.jobsToCreate });
    return true;
  }

  private kickQueueWorker(): void {
    if (this.workerPromise) return;
    this.workerPromise = this.processQueueLoop().finally(() => {
      this.workerPromise = null;
      if (this.engineStatus === "stopping" || this.cancelRequested) {
        this.engineStatus = "idle";
      } else if (this.pauseRequested) {
        this.engineStatus = "paused";
      } else if (this.engineStatus !== "error") {
        this.engineStatus = "idle";
      }
      this.activeJobId = null;
      this.activeStage = null;
      this.emitCurrentProgress("Queue worker idle.");
    });
  }

  private findNextRunnableJob(): AutomationJobRecord | null {
    return (
      this.deps.db
        .listAutomationJobs(150)
        .find((job) => job.status === "queued" && !job.awaitingApproval) ?? null
    );
  }

  private async processQueueLoop(): Promise<void> {
    this.engineStatus = "running";
    while (!this.cancelRequested && !this.pauseRequested) {
      const nextJob = this.findNextRunnableJob();
      if (!nextJob) break;
      await this.executeJob(nextJob);
    }
  }

  private async executeJob(initialJob: AutomationJobRecord): Promise<void> {
    let job = this.deps.db.upsertAutomationJob({
      ...initialJob,
      status: "running",
      startedAt: initialJob.startedAt ?? new Date().toISOString(),
      errorMessage: null,
      updatedAt: new Date().toISOString()
    });
    this.activeJobId = job.id;

    let stageIdx = Math.max(0, getStageIndex(job.currentStage));

    while (stageIdx < AUTOMATION_STAGES.length) {
      if (this.cancelRequested) {
        this.deps.db.upsertAutomationJob({
          ...job,
          status: "cancelled",
          errorMessage: "Cancelled while stopping automation",
          updatedAt: new Date().toISOString()
        });
        return;
      }

      if (this.pauseRequested) {
        this.deps.db.upsertAutomationJob({
          ...job,
          status: "paused",
          updatedAt: new Date().toISOString()
        });
        return;
      }

      const stage = AUTOMATION_STAGES[stageIdx]!;
      this.activeStage = stage;
      job = this.updateStageStatus(job, stage, "running", null, false);
      this.emitCurrentProgress(`Running ${stage} for "${job.title}"`);

      try {
        const result = await this.executeSingleStage(job, stage);
        job = result.job;
        job = this.updateStageStatus(
          job,
          stage,
          result.recovered ? "recovered" : "completed",
          result.notes,
          result.recovered
        );

        const nextStage = AUTOMATION_STAGES[stageIdx + 1];
        if (!nextStage) {
          // Completed final stage ready_for_publishing
          job = this.deps.db.upsertAutomationJob({
            ...job,
            status: "completed",
            completedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          });
          this.emitCurrentProgress(`Completed "${job.title}" (ready for publishing).`);
          return;
        }

        // Check approval gate before next stage according to AutomationMode
        const gateReason = this.checkApprovalGateBeforeNextStage(job, stage, nextStage);
        if (gateReason) {
          job = this.deps.db.upsertAutomationJob({
            ...job,
            currentStage: nextStage,
            status: "awaiting_approval",
            awaitingApproval: true,
            updatedAt: new Date().toISOString()
          });
          this.log("info", nextStage, gateReason, undefined, job.id, job.projectId);
          this.emitCurrentProgress(gateReason);
          return;
        }

        job = this.deps.db.upsertAutomationJob({
          ...job,
          currentStage: nextStage,
          updatedAt: new Date().toISOString()
        });
        stageIdx += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const recoveredState = this.deps.db.getAutomationJob(job.id);
        if (recoveredState?.status === "cancelled" || this.cancelRequested) {
          return;
        }

        job = this.updateStageStatus(job, stage, "failed", message, false, message);
        const canRetry =
          job.retryCount < job.maxRetries && !this.isNonRetryableError(message);

        if (canRetry) {
          const nextRetry = job.retryCount + 1;
          job = this.deps.db.upsertAutomationJob({
            ...job,
            retryCount: nextRetry,
            errorMessage: `Retry ${nextRetry}/${job.maxRetries} on ${stage}: ${message}`,
            updatedAt: new Date().toISOString()
          });
          this.log(
            "warn",
            stage,
            `Stage ${stage} failed; retrying (${nextRetry}/${job.maxRetries}): ${message}`,
            undefined,
            job.id,
            job.projectId
          );
          continue;
        }

        this.deps.db.upsertAutomationJob({
          ...job,
          status: "failed",
          errorMessage: message,
          updatedAt: new Date().toISOString()
        });
        this.log("error", stage, `Job failed at ${stage}: ${message}`, undefined, job.id, job.projectId);
        this.emitCurrentProgress(`Job "${job.title}" failed at ${stage}.`);
        return;
      }
    }
  }

  private checkApprovalGateBeforeNextStage(
    job: AutomationJobRecord,
    completedStage: AutomationStageName,
    nextStage: AutomationStageName
  ): string | null {
    if (job.mode === "full_automation") {
      return null;
    }
    if (job.mode === "assisted") {
      if (completedStage === "idea_generation") {
        return `Assisted mode paused after idea selection ("${job.title}") for user approval before ${nextStage}.`;
      }
      if (completedStage === "production_package") {
        return `Assisted mode paused after storyboard & production package for user approval before expensive 3D/TTS production.`;
      }
    }
    if (job.mode === "semi_automatic" && completedStage === "production_package") {
      return `Semi-automatic mode completed AI package and paused before Blender 3D rendering (${nextStage}).`;
    }
    return null;
  }

  private isNonRetryableError(message: string): boolean {
    return (
      message.includes("character budget") ||
      message.includes("Insufficient disk") ||
      message.includes("Insufficient memory") ||
      message.includes("No distinct non-duplicate") ||
      message.includes("Cancelled")
    );
  }

  private async executeSingleStage(
    job: AutomationJobRecord,
    stage: AutomationStageName
  ): Promise<{ job: AutomationJobRecord; recovered: boolean; notes: string }> {
    const config = this.deps.db.getAutomationConfig();

    switch (stage) {
      case "idea_generation": {
        if (job.projectId) {
          const existing = this.deps.projectManager.getProject(job.projectId);
          if (existing) {
            return { job, recovered: true, notes: `Reused existing project "${existing.name}"` };
          }
        }

        const focusPrompt = this.jobFocusHints.get(job.id) || this.jobTopicHints.get(job.id);
        const generated = await this.deps.contentService.generateIdeas({
          category: job.category,
          count: 5,
          targetDurationSeconds: config.targetDurationSeconds,
          focusPrompt
        });

        const history = this.deps.db.listTopicHistory(500);
        const existingProjects = this.deps.projectManager.listProjects();
        const selection = selectDistinctIdea({
          ideas: generated,
          history,
          existingProjects,
          config
        });

        for (const idea of generated) {
          if (selection.selected?.id !== idea.id) {
            this.deps.db.recordTopicHistory({
              id: `topic-${idea.id}`,
              title: idea.title,
              normalizedKey: normalizeTopicKey(idea.title),
              category: idea.category || job.category,
              status: "generated",
              projectId: null,
              notes: "Generated candidate",
              createdAt: new Date().toISOString()
            });
          }
        }

        if (!selection.selected) {
          throw new Error(
            `No distinct non-duplicate idea available (${selection.skippedReasons.map((r) => r.title).join(", ")})`
          );
        }

        const developed = this.deps.contentService.developIdeaToProject(selection.selected.id);
        this.deps.db.recordTopicHistory({
          id: `topic-${selection.selected.id}`,
          title: selection.selected.title,
          normalizedKey: normalizeTopicKey(selection.selected.title),
          category: selection.selected.category || job.category,
          status: "selected",
          projectId: developed.project.id,
          notes: "Developed into Shorts Factory project",
          createdAt: new Date().toISOString()
        });

        const updatedJob = this.deps.db.upsertAutomationJob({
          ...job,
          projectId: developed.project.id,
          title: selection.selected.title,
          category: selection.selected.category || job.category,
          updatedAt: new Date().toISOString()
        });
        return {
          job: updatedJob,
          recovered: false,
          notes: `Selected distinct idea "${selection.selected.title}"`
        };
      }

      case "research": {
        const project = this.requireProject(this.requireJobProjectId(job));
        const bundle = this.deps.db.getProjectContentBundle(project);
        if (bundle.research && bundle.research.claims?.length > 0) {
          return { job, recovered: true, notes: "Reused existing research.json" };
        }
        const report = await this.deps.contentService.runResearch(project.id);
        return {
          job,
          recovered: false,
          notes: `Researched ${report.claims.length} claims with ${report.sources.length} sources`
        };
      }

      case "script_generation": {
        const project = this.requireProject(this.requireJobProjectId(job));
        const bundle = this.deps.db.getProjectContentBundle(project);
        if (bundle.script && bundle.script.fullNarrationText?.trim().length > 20) {
          return { job, recovered: true, notes: "Reused existing script.json" };
        }
        const script = await this.deps.contentService.generateScript({
          projectId: project.id,
          targetDurationSeconds: config.targetDurationSeconds
        });
        return {
          job,
          recovered: false,
          notes: `Generated narration script (${script.wordCount} words)`
        };
      }

      case "storyboard_generation": {
        const project = this.requireProject(this.requireJobProjectId(job));
        const bundle = this.deps.db.getProjectContentBundle(project);
        if (bundle.storyboard && bundle.storyboard.scenes?.length > 0) {
          return { job, recovered: true, notes: "Reused existing storyboard.json" };
        }
        const storyboard = await this.deps.contentService.generateStoryboard(project.id);
        return {
          job,
          recovered: false,
          notes: `Generated storyboard with ${storyboard.scenes.length} scenes`
        };
      }

      case "production_package": {
        const project = this.requireProject(this.requireJobProjectId(job));
        const bundle = this.deps.db.getProjectContentBundle(project);
        if (bundle.productionPackage && bundle.productionPackage.sceneDescriptions?.length > 0) {
          return { job, recovered: true, notes: "Reused existing production.json" };
        }
        let blueprintNote = "";
        if (!bundle.animationBlueprint && this.deps.contentService.generateAnimationBlueprint) {
          let bp: AnimationBlueprintDocument;
          try {
            const generated = await this.deps.contentService.generateAnimationBlueprint({
              projectId: project.id,
              useAi: true
            });
            bp = generated.blueprint;
          } catch {
            const generated = await this.deps.contentService.generateAnimationBlueprint({
              projectId: project.id,
              useAi: false
            });
            bp = generated.blueprint;
          }
          if (!bp.validation.valid) {
            const firstErr = bp.validation.errors[0]?.message ?? "Invalid animation blueprint.";
            throw new Error(`Animation Blueprint validation failed: ${firstErr}`);
          }
          if (
            config.mode === "full_automation" &&
            this.deps.contentService.approveAnimationBlueprint
          ) {
            bp = this.deps.contentService.approveAnimationBlueprint(project.id, true);
          }
          blueprintNote = ` + blueprint (${bp.shots.length} shots, ${bp.approvalStatus})`;
        }
        // Optional Stage 4: Free 3D Asset Acquisition (non-blocking; procedural fallback if unavailable)
        if (this.deps.assetLibraryService) {
          try {
            const disc = await this.deps.assetLibraryService.discoverAssetsForProject({
              projectId: project.id
            });
            blueprintNote += ` + assets (${disc.acquiredCount} downloaded, ${disc.reusedCount} cached, ${disc.proceduralFallbackCount} procedural)`;
          } catch (assetErr) {
            this.deps.logger.warn("automation", "Optional free 3D asset discovery skipped; using procedural fallback", {
              projectId: project.id,
              error: assetErr instanceof Error ? assetErr.message : String(assetErr)
            });
          }
        }
        // Automatic AI-Diagnosed Environment Director + Free CC0 HDRI Map resolution
        if (this.deps.environmentDirectorService) {
          try {
            const existingEnv = this.deps.environmentDirectorService.getEnvironmentBlueprint(project.id);
            if (!existingEnv) {
              if (this.deps.environmentDirectorService.autoDirectEnvironmentWithAiDiagnostics) {
                const envDoc =
                  await this.deps.environmentDirectorService.autoDirectEnvironmentWithAiDiagnostics({
                    projectId: project.id,
                    useAi: true,
                    autoDownloadHdri: true,
                    autoApprove: config.mode === "full_automation"
                  });
                const hdriCount = envDoc.aiDiagnostics?.selectedHdriMaps.length ?? 0;
                const method = envDoc.aiDiagnostics?.method ?? "deterministic";
                blueprintNote += ` + environments (${envDoc.shots.length} shots, ${hdriCount} CC0 HDRI maps via ${method})`;
              } else {
                this.deps.environmentDirectorService.generateEnvironmentBlueprint({
                  projectId: project.id
                });
                blueprintNote += " + environments";
              }
            }
          } catch (envErr) {
            this.deps.logger.warn(
              "automation",
              "Environment Director AI diagnostics warning; continuing with fallback",
              {
                projectId: project.id,
                error: envErr instanceof Error ? envErr.message : String(envErr)
              }
            );
          }
        }
        const pkg = this.deps.contentService.buildProductionPackage(project.id);
        return {
          job,
          recovered: false,
          notes: `Built production.json (${pkg.sceneDescriptions.length} scenes${blueprintNote})`
        };
      }

      case "blender_scene_generation": {
        const projectId = this.requireJobProjectId(job);
        this.assertResourceHeadroom(config);
        const status = this.deps.blenderService.getProjectStatus(projectId);
        if (status.hasBlendFile && status.scriptPath && (status.report?.objectsBuilt?.length ?? 0) > 0) {
          return { job, recovered: true, notes: "Reused existing scene.blend and generate_scene.py" };
        }
        // Safety net: ensure AI-directed cinematic environments exist before building scene.blend
        if (this.deps.environmentDirectorService) {
          const existingEnv = this.deps.environmentDirectorService.getEnvironmentBlueprint(projectId);
          if (!existingEnv) {
            if (this.deps.environmentDirectorService.autoDirectEnvironmentWithAiDiagnostics) {
              await this.deps.environmentDirectorService.autoDirectEnvironmentWithAiDiagnostics({
                projectId,
                useAi: true,
                autoDownloadHdri: true,
                autoApprove: config.mode === "full_automation"
              });
            } else {
              this.deps.environmentDirectorService.generateEnvironmentBlueprint({ projectId });
            }
          }
        }
        const blenderEngine = config.blender.engine === "CYCLES" ? "CYCLES" : "BLENDER_EEVEE";
        await this.withBlenderPermit(config, () =>
          this.deps.blenderService.generateScenes({
            projectId,
            device: config.blender.device,
            engine: blenderEngine,
            samples: config.blender.samples,
            resScale: config.blender.resScale
          })
        );
        return {
          job,
          recovered: false,
          notes: `Generated 3D Blender scene (device=${config.blender.device})`
        };
      }

      case "blender_full_render": {
        const project = this.requireProject(this.requireJobProjectId(job));
        const projectId = project.id;
        this.assertResourceHeadroom(config);

        // Step 4 Animation Inspection & Safe Repair Gate before committing to final render
        if (this.deps.animationInspectionService) {
          let summary = this.deps.animationInspectionService.getSummary(projectId);
          if (!summary || !summary.canProceedToFinalRender) {
            summary = await this.deps.animationInspectionService.inspectProject({
              projectId,
              autoRepair: true,
              renderPreviews: true
            });
          }
          if (!summary.canProceedToFinalRender) {
            throw new Error(
              `Animation Inspection blocked final render: ${summary.blockingReason ?? "Unresolved critical defects."}`
            );
          }
        }

        const bundle = this.deps.db.getProjectContentBundle(project);
        const expectedTotalFrames = this.computeExpectedFrames(bundle);
        const framesDir = path.join(project.workspacePath, "10_renders", "frames");
        const blenderEngine = config.blender.engine === "CYCLES" ? "CYCLES" : "BLENDER_EEVEE";
        const inspected = inspectFramesDirectory({
          framesDir,
          expectedStartFrame: 1,
          expectedEndFrame: expectedTotalFrames,
          fps: bundle.productionPackage?.renderingSettings?.fps ?? 30
        });

        if (inspected && inspected.missingFrames.length === 0 && inspected.count >= expectedTotalFrames) {
          return {
            job,
            recovered: true,
            notes: `Recovered all ${inspected.count} rendered frames without re-rendering`
          };
        }

        if (inspected && inspected.count > 0 && inspected.missingFrames.length > 0) {
          const ranges = groupConsecutiveFrames(inspected.missingFrames);
          for (const range of ranges) {
            await this.withBlenderPermit(config, () =>
              this.deps.blenderService.renderAnimation({
                projectId,
                device: config.blender.device,
                engine: blenderEngine,
                samples: config.blender.samples,
                resScale: config.blender.resScale,
                startFrame: range.startFrame,
                endFrame: range.endFrame
              })
            );
          }
          return {
            job,
            recovered: true,
            notes: `Resumed partial render cleanly (${inspected.count} existing + ${inspected.missingFrames.length} missing frames across ${ranges.length} range(s))`
          };
        }

        await this.withBlenderPermit(config, () =>
          this.deps.blenderService.renderAnimation({
            projectId,
            device: config.blender.device,
            engine: blenderEngine,
            samples: config.blender.samples,
            resScale: config.blender.resScale
          })
        );
        return {
          job,
          recovered: false,
          notes: `Rendered full animation on ${config.blender.device} (${config.blender.samples} samples)`
        };
      }

      case "tts_generation": {
        const project = this.requireProject(this.requireJobProjectId(job));
        const projectId = project.id;
        const bundle = this.deps.db.getProjectContentBundle(project);
        if (!bundle.script) {
          throw new Error("Missing narration script for TTS generation.");
        }

        const effectiveVoiceId = await this.resolveVoiceId(config, projectId);
        const scriptHash = hashScriptForTtsCache(bundle.script);
        const cachePath = path.join(project.workspacePath, "08_audio", ".automation_tts_cache.json");
        const ttsStatus = this.deps.ttsService.getProjectStatus(projectId);

        if (this.hasValidTtsCache(project, ttsStatus, cachePath, scriptHash, config.ttsProviderId, effectiveVoiceId)) {
          return {
            job,
            recovered: true,
            notes: "Reused cached TTS narration audio matching script & voice (0 characters billed)"
          };
        }

        const charCount = bundle.script.fullNarrationText.trim().length;
        if (charCount > config.perVideoCharacterLimit) {
          throw new Error(
            `Script length (${charCount} chars) exceeds per-video TTS character budget (${config.perVideoCharacterLimit}).`
          );
        }

        const usage = this.deps.db.getTtsUsageSummary(config.dailyCharacterBudget);
        if (usage.dailyCharactersUsed + charCount > config.dailyCharacterBudget) {
          throw new Error(
            `Daily TTS character budget exceeded (${usage.dailyCharactersUsed}/${config.dailyCharacterBudget} used, need ${charCount}).`
          );
        }

        const voiceSettings = this.buildVoiceSettings(config, effectiveVoiceId, ttsStatus.voiceSettings);
        const afterTts = await this.deps.ttsService.generateFullNarration({
          projectId,
          settings: voiceSettings,
          mode: "continuous_full",
          autoFit: true,
          toleranceSeconds: config.durationToleranceSeconds,
          maxRegenerations: config.maxAutoRegenerations
        });

        const attempts = Math.max(1, afterTts.metadata?.autoFit?.attempts.length ?? 1);
        const billedChars = charCount * attempts;
        this.deps.db.recordTtsUsage({
          id: crypto.randomUUID(),
          projectId,
          providerId: config.ttsProviderId,
          charactersUsed: billedChars,
          estimatedCostUsd: estimateTtsUsd(config.ttsProviderId, billedChars),
          dateKey: getLocalDateKey(),
          createdAt: new Date().toISOString()
        });

        const marker: TtsCacheMarker = {
          scriptHash,
          providerId: config.ttsProviderId,
          voiceId: effectiveVoiceId,
          updatedAt: new Date().toISOString()
        };
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        fs.writeFileSync(cachePath, JSON.stringify(marker, null, 2), "utf8");

        return {
          job,
          recovered: false,
          notes: `Generated TTS narration (${billedChars} chars across ${attempts} pass(es))`
        };
      }

      case "audio_alignment": {
        const projectId = this.requireJobProjectId(job);
        const ttsStatus = this.deps.ttsService.getProjectStatus(projectId);
        if (!ttsStatus.alignment || ttsStatus.subtitleCues.length === 0) {
          throw new Error(
            "Audio alignment or subtitle cues missing after TTS generation."
          );
        }
        return {
          job,
          recovered: false,
          notes: `Verified ${ttsStatus.subtitleCues.length} subtitle cues (${ttsStatus.alignment.timingPrecision})`
        };
      }

      case "ffmpeg_assembly": {
        const projectId = this.requireJobProjectId(job);
        this.assertResourceHeadroom(config);
        const project = this.requireProject(projectId);
        const videoStatus = await this.deps.videoService.getProjectStatus(projectId);
        const saved = videoStatus.savedConfig;
        const report = await this.deps.videoService.assembleFinalVideo({
          ...saved,
          projectId,
          outputFilename: saved.outputFilename || "final_short.mp4"
        });
        if (!report.ffprobe?.valid) {
          throw new Error(
            report.ffprobe?.error || "FFmpeg assembly completed without a valid MP4 report."
          );
        }
        return {
          job,
          recovered: false,
          notes: `Assembled ${path.basename(report.outputMp4RelativePath)} (${report.ffprobe.durationSeconds}s)`
        };
      }

      case "thumbnail_generation": {
        const projectId = this.requireJobProjectId(job);
        const thumbStatus = this.deps.thumbnailService.getProjectStatus(projectId);
        const existingThumb =
          thumbStatus.report?.finalJpgRelativePath ?? thumbStatus.report?.finalPngRelativePath;
        if (existingThumb) {
          const project = this.requireProject(projectId);
          const full = path.join(project.workspacePath, existingThumb);
          if (fs.existsSync(full) && fs.statSync(full).size > 0) {
            return { job, recovered: true, notes: "Reused existing selected thumbnail" };
          }
        }
        if (!thumbStatus.concepts || thumbStatus.concepts.length === 0) {
          await this.deps.thumbnailService.generateThumbnailConcepts(projectId);
        }
        const cfg = thumbStatus.savedConfig;
        await this.deps.thumbnailService.generateThumbnails({
          ...cfg,
          projectId,
          samples: Math.min(cfg.samples || 24, config.blender.samples)
        });
        return { job, recovered: false, notes: "Generated thumbnail variants and selected primary asset" };
      }

      case "metadata_generation": {
        const projectId = this.requireJobProjectId(job);
        const thumbStatus = this.deps.thumbnailService.getProjectStatus(projectId);
        if (
          thumbStatus.metadata?.selectedTitle?.trim() &&
          thumbStatus.metadata?.description?.trim() &&
          thumbStatus.publishingPackage?.validationPassed
        ) {
          return {
            job,
            recovered: true,
            notes: "Preserved existing YouTube metadata and publishing package"
          };
        }
        if (!thumbStatus.metadata?.selectedTitle?.trim()) {
          await this.deps.thumbnailService.generateYoutubeMetadata({
            projectId,
            field: "all"
          });
        }
        this.deps.thumbnailService.savePublishingPackage(projectId);
        return { job, recovered: false, notes: "Generated YouTube metadata and saved publishing package" };
      }

      case "quality_validation": {
        const projectId = this.requireJobProjectId(job);
        const project = this.requireProject(projectId);
        const qc = await runFinalQualityValidation({
          project,
          configuredFfmpegPath: this.deps.getFfmpegPath(),
          durationToleranceSeconds: config.durationToleranceSeconds,
          expectedTargetDurationSeconds: config.targetDurationSeconds,
          requireSubtitles: true
        });
        const updatedJob = this.deps.db.upsertAutomationJob({
          ...job,
          qualityReport: qc,
          updatedAt: new Date().toISOString()
        });
        if (!qc.passed) {
          throw new Error(`Quality control gate failed: ${qc.errors.join("; ")}`);
        }
        return {
          job: updatedJob,
          recovered: false,
          notes: `Passed all ${qc.checks.length} quality control checks`
        };
      }

      case "ready_for_publishing": {
        const projectId = this.requireJobProjectId(job);
        const project = this.requireProject(projectId);
        this.deps.projectManager.updateProject({
          id: project.id,
          status: "completed"
        });
        const historyEntries = this.deps.db.listTopicHistory(200);
        const matchingTopic = historyEntries.find((t) => t.projectId === project.id);
        if (matchingTopic) {
          this.deps.db.updateTopicHistoryStatus(matchingTopic.id, "completed", "Ready for publishing");
        }
        let extraNote = "";
        if (this.deps.onProjectCompleted) {
          try {
            await this.deps.onProjectCompleted(project.id);
            extraNote = " (checked optional post-completion hook)";
          } catch (hookErr) {
            this.log(
              "warn",
              "ready_for_publishing",
              `Optional post-completion hook warning (local video preserved): ${
                hookErr instanceof Error ? hookErr.message : String(hookErr)
              }`,
              undefined,
              job.id,
              project.id
            );
          }
        }
        return {
          job,
          recovered: false,
          notes: `Project marked completed and staged cleanly in Ready for Publishing${extraNote}`
        };
      }
    }
  }

  private async resolveVoiceId(config: AutomationConfig, projectId: string): Promise<string> {
    if (config.ttsVoiceId.trim()) return config.ttsVoiceId.trim();
    const ttsStatus = this.deps.ttsService.getProjectStatus(projectId);
    if (ttsStatus.voiceSettings?.voiceId) return ttsStatus.voiceSettings.voiceId;
    const voices = await this.deps.ttsService.listVoices(config.ttsProviderId);
    if (voices.length === 0) {
      throw new Error(`No TTS voices available for provider ${config.ttsProviderId}.`);
    }
    return voices[0]!.voiceId;
  }

  private buildVoiceSettings(
    config: AutomationConfig,
    voiceId: string,
    existing: SavedVoiceSettings | null
  ): SavedVoiceSettings {
    return {
      providerId: config.ttsProviderId,
      voiceId,
      voiceName: existing?.voiceName || voiceId,
      elevenlabs: existing?.elevenlabs ?? {
        modelId: "eleven_multilingual_v2",
        stability: 0.5,
        similarityBoost: 0.75,
        style: 0.15,
        useSpeakerBoost: true,
        speed: 1.0,
        outputFormat: "mp3_44100_128"
      },
      googleCloud: existing?.googleCloud ?? {
        languageCode: "en-US",
        speakingRate: 1.0,
        pitch: 0.0,
        audioEncoding: "MP3"
      },
      updatedAt: new Date().toISOString()
    };
  }

  private hasValidTtsCache(
    project: ProjectRecord,
    ttsStatus: TtsProjectStatus,
    cachePath: string,
    scriptHash: string,
    providerId: TtsProviderId,
    voiceId: string
  ): boolean {
    if (!ttsStatus.primaryAudioRelativePath || !ttsStatus.alignment || !fs.existsSync(cachePath)) {
      return false;
    }
    const audioFull = path.join(project.workspacePath, ttsStatus.primaryAudioRelativePath);
    if (!fs.existsSync(audioFull) || fs.statSync(audioFull).size === 0) {
      return false;
    }
    try {
      const marker = JSON.parse(fs.readFileSync(cachePath, "utf8")) as TtsCacheMarker;
      return (
        marker.scriptHash === scriptHash &&
        marker.providerId === providerId &&
        marker.voiceId === voiceId
      );
    } catch {
      return false;
    }
  }

  private computeExpectedFrames(bundle: ProjectContentBundle): number {
    const fps = bundle.productionPackage?.renderingSettings?.fps ?? 30;
    const dur =
      bundle.productionPackage?.videoMetadata?.estimatedDurationSeconds ??
      bundle.productionPackage?.videoMetadata?.targetDurationSeconds ??
      38;
    return Math.max(1, Math.round(fps * dur));
  }

  private async withBlenderPermit<T>(
    config: AutomationConfig,
    fn: () => Promise<T>
  ): Promise<T> {
    if (this.activeBlenderProcesses >= config.blender.maxConcurrentProcesses) {
      throw new Error(
        `Maximum concurrent Blender processes (${config.blender.maxConcurrentProcesses}) reached.`
      );
    }
    this.activeBlenderProcesses += 1;
    try {
      return await fn();
    } finally {
      this.activeBlenderProcesses = Math.max(0, this.activeBlenderProcesses - 1);
    }
  }

  private assertResourceHeadroom(config: AutomationConfig): void {
    const snap = this.getResourceSnapshot(config);
    if (!snap.diskOk) {
      throw new Error(
        `Insufficient disk space (${snap.freeDiskGb} GB free < ${config.minFreeDiskGb} GB required).`
      );
    }
    if (!snap.memoryOk) {
      throw new Error(
        `Insufficient memory headroom (${snap.freeMemoryMb} MB free < ${config.minFreeMemoryMb} MB required).`
      );
    }
  }

  private requireJobProjectId(job: AutomationJobRecord): string {
    if (!job.projectId) {
      throw new Error(`Automation job ${job.id} has no linked projectId at stage ${job.currentStage}.`);
    }
    return job.projectId;
  }

  private requireProject(projectId: string): ProjectRecord {
    const project = this.deps.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Linked project not found: ${projectId}`);
    }
    return project;
  }

  private updateStageStatus(
    job: AutomationJobRecord,
    stage: AutomationStageName,
    status: "running" | "completed" | "recovered" | "failed",
    notes: string | null,
    recovered: boolean,
    error: string | null = null
  ): AutomationJobRecord {
    const now = new Date().toISOString();
    const results = job.stageResults.map((entry) => {
      if (entry.stage !== stage) return entry;
      const startedAt = status === "running" ? entry.startedAt ?? now : entry.startedAt;
      const completedAt =
        status === "completed" || status === "recovered" || status === "failed" ? now : null;
      const durationMs =
        startedAt && completedAt
          ? Math.max(0, new Date(completedAt).getTime() - new Date(startedAt).getTime())
          : entry.durationMs;
      return {
        ...entry,
        status,
        startedAt,
        completedAt,
        durationMs,
        recovered: recovered || entry.recovered,
        notes: notes ?? entry.notes,
        error
      };
    });
    return this.deps.db.upsertAutomationJob({
      ...job,
      stageResults: results,
      updatedAt: now
    });
  }

  private inspectAndPrepareRecoveryOnStartup(config: AutomationConfig): void {
    const jobs = this.deps.db.listAutomationJobs(150);
    for (const job of jobs) {
      if (job.status === "running") {
        const nextStatus =
          config.autoResumeInterruptedOnStartup && config.autoEnabled && config.mode !== "manual"
            ? "queued"
            : "paused";
        this.deps.db.upsertAutomationJob({
          ...job,
          status: nextStatus,
          errorMessage:
            nextStatus === "paused"
              ? "Interrupted on previous shutdown; awaiting manual resume or auto-resume setting"
              : null,
          updatedAt: new Date().toISOString()
        });
        this.log(
          "warn",
          "recovery",
          `Recovered interrupted job "${job.title}" at stage ${job.currentStage} -> ${nextStatus}`,
          undefined,
          job.id,
          job.projectId
        );
      }
    }
  }

  private buildRecoveryInspections(jobs: AutomationJobRecord[]): RecoveryInspectionItem[] {
    const items: RecoveryInspectionItem[] = [];
    for (const job of jobs) {
      if (job.status === "completed" || job.status === "cancelled") continue;
      if (!job.projectId) continue;
      const project = this.deps.projectManager.getProject(job.projectId);
      if (!project) continue;

      const bundle = this.deps.db.getProjectContentBundle(project);
      const expectedFrames = this.computeExpectedFrames(bundle);
      const framesDir = path.join(project.workspacePath, "10_renders", "frames");
      const inspected = inspectFramesDirectory({
        framesDir,
        expectedStartFrame: 1,
        expectedEndFrame: expectedFrames,
        fps: bundle.productionPackage?.renderingSettings?.fps ?? 30
      });

      const ttsStatus = this.deps.ttsService.getProjectStatus(project.id);
      const thumbStatus = this.deps.thumbnailService.getProjectStatus(project.id);
      const hasValidVideo = fs.existsSync(
        path.join(project.workspacePath, "11_video", "final_short.mp4")
      );
      const missingRanges = inspected ? groupConsecutiveFrames(inspected.missingFrames) : [];

      let recommendation = `Resume from ${job.currentStage}`;
      if (inspected && inspected.count > 0 && missingRanges.length > 0) {
        recommendation = `Reuse ${inspected.count} frames and render ${inspected.missingFrames.length} missing frame(s)`;
      } else if (ttsStatus.primaryAudioRelativePath && ttsStatus.alignment) {
        recommendation = `Cached narration available; resume from ${job.currentStage}`;
      }

      items.push({
        jobId: job.id,
        projectId: project.id,
        title: job.title,
        currentStage: job.currentStage,
        status: job.status,
        renderedFramesCount: inspected?.count ?? 0,
        totalExpectedFrames: expectedFrames,
        missingFrameRanges: missingRanges,
        hasValidTtsCache: Boolean(ttsStatus.primaryAudioRelativePath && ttsStatus.alignment),
        hasValidVideo,
        hasThumbnails: Boolean(
          thumbStatus.report?.finalJpgRelativePath ?? thumbStatus.report?.finalPngRelativePath
        ),
        hasMetadata: Boolean(thumbStatus.metadata?.selectedTitle),
        recommendation
      });
    }
    return items;
  }

  private buildCompletedVideosList(jobs: AutomationJobRecord[]): AutomationCompletedVideoItem[] {
    const out: AutomationCompletedVideoItem[] = [];
    for (const job of jobs) {
      if (job.status !== "completed" || !job.projectId) continue;
      const project = this.deps.projectManager.getProject(job.projectId);
      if (!project) continue;
      const thumbStatus = this.deps.thumbnailService.getProjectStatus(project.id);
      out.push({
        jobId: job.id,
        projectId: project.id,
        projectName: project.name,
        title: job.title,
        category: job.category,
        durationSeconds: job.qualityReport?.videoDurationSeconds ?? null,
        videoRelativePath:
          thumbStatus.finalVideoRelativePath ?? path.join("11_video", "final_short.mp4"),
        thumbnailJpgRelativePath:
          thumbStatus.report?.finalJpgRelativePath ??
          thumbStatus.report?.finalPngRelativePath ??
          thumbStatus.publishingPackage?.thumbnailJpgRelativePath ??
          null,
        completedAt: job.completedAt ?? job.updatedAt,
        qualityPassed: Boolean(job.qualityReport?.passed)
      });
    }
    return out;
  }

  private log(
    level: "info" | "warn" | "error",
    stage: AutomationActivityLog["stage"],
    message: string,
    details?: string,
    jobId?: string | null,
    projectId?: string | null
  ): void {
    this.deps.db.recordAutomationLog({
      jobId: jobId ?? null,
      projectId: projectId ?? null,
      level,
      stage,
      message,
      details: details ?? null
    });
    this.deps.logger.log(level, `automation:${stage}`, message, details);
  }

  private emitCurrentProgress(message: string): void {
    this.deps.emitProgress?.({
      engineStatus: this.engineStatus,
      activeJobId: this.activeJobId,
      activeStage: this.activeStage,
      message,
      updatedAt: new Date().toISOString()
    });
  }
}

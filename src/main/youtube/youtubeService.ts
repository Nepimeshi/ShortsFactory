import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ProjectRecord,
  PublishingPackageDocument,
  YoutubeAccountInfo,
  YoutubeAutomationConfig,
  YoutubeDashboardState,
  YoutubeMetadataDocument,
  YoutubePrivacyStatus,
  YoutubeUploadDraft,
  YoutubeUploadJobRecord,
  YoutubeUploadProgressEvent,
  YoutubeUploadRequest
} from "../../shared/domainTypes.js";
import { readImageDimensions } from "../automation/qualityValidator.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import type { YoutubeCredentialStore } from "./credentialStore.js";
import { YoutubeAuthError, type YoutubeOAuthClient } from "./oauthClient.js";
import { YoutubeApiError, YoutubeDataApiClient } from "./youtubeApiClient.js";

export interface YoutubeServiceDeps {
  db: ShortsDatabase;
  projectManager: ProjectManager;
  credentialStore: YoutubeCredentialStore;
  oauthClient: YoutubeOAuthClient;
  apiClient: YoutubeDataApiClient;
  logger: AppLogger;
  emitProgress?: (evt: YoutubeUploadProgressEvent) => void;
  processingPollIntervalMs?: number;
  processingMaxPolls?: number;
}

export function validatePublishSchedule(params: {
  privacyStatus: YoutubePrivacyStatus;
  publishAt: string | null;
  now?: Date;
}): string | null {
  if (!params.publishAt) return null;
  const parsed = Date.parse(params.publishAt);
  if (!Number.isFinite(parsed)) {
    throw new Error("Invalid scheduled publish date/time format. Expected ISO-8601 date-time.");
  }
  const nowMs = (params.now ?? new Date()).getTime();
  if (parsed <= nowMs + 60_000) {
    throw new Error(
      "Scheduled publish date and time must be at least 1 minute in the future."
    );
  }
  if (params.privacyStatus !== "private") {
    throw new Error(
      "YouTube Data API requires privacyStatus to be 'private' when scheduling publishAt. Change visibility to Private to schedule publishing."
    );
  }
  return new Date(parsed).toISOString();
}

export function computeNextScheduledPublishIso(params: {
  preferredDays: number[];
  preferredTime: string;
  now?: Date;
}): string {
  const now = params.now ?? new Date();
  const [hStr, mStr] = (params.preferredTime || "15:00").split(":");
  const hours = Math.max(0, Math.min(23, Number.parseInt(hStr ?? "15", 10) || 15));
  const mins = Math.max(0, Math.min(59, Number.parseInt(mStr ?? "0", 10) || 0));
  const days = params.preferredDays.length > 0 ? params.preferredDays : [1, 3, 5];

  for (let offset = 0; offset <= 14; offset++) {
    const candidate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + offset,
      hours,
      mins,
      0,
      0
    );
    if (
      days.includes(candidate.getDay()) &&
      candidate.getTime() > now.getTime() + 120_000
    ) {
      return candidate.toISOString();
    }
  }

  // Fallback: 24 hours from now at configured hour/min
  return new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
}

function readJsonSafe<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

/**
 * High-level YouTube Data API v3 publishing orchestrator managing OAuth account state,
 * draft preparation, explicit privacy & schedule validation, resumable uploads,
 * post-processing custom thumbnails, and optional Phase 7 auto-enqueueing.
 */
export class YoutubePublisherService {
  private workerPromise: Promise<void> | null = null;
  private cancelRequested = false;
  private activeJobId: string | null = null;
  private readonly processingPollIntervalMs: number;
  private readonly processingMaxPolls: number;

  constructor(private readonly deps: YoutubeServiceDeps) {
    this.processingPollIntervalMs = deps.processingPollIntervalMs ?? 3000;
    this.processingMaxPolls = deps.processingMaxPolls ?? 40;
  }

  getDashboardState(): YoutubeDashboardState {
    return {
      oauthStatus: this.deps.credentialStore.getStatus(),
      account: this.deps.db.getActiveYoutubeAccount(),
      readyProjects: this.listReadyProjectDrafts(),
      uploadJobs: this.deps.db.listYoutubeUploadJobs(150),
      automationConfig: this.deps.db.getYoutubeAutomationConfig()
    };
  }

  importOAuthClientJson(rawJson: string, sessionOnly = false): YoutubeDashboardState {
    this.deps.credentialStore.importOAuthClient(rawJson, sessionOnly);
    return this.getDashboardState();
  }

  clearOAuthClient(): YoutubeDashboardState {
    this.deps.credentialStore.clearOAuthClient();
    this.deps.db.deleteAllYoutubeAccounts();
    return this.getDashboardState();
  }

  async connectAccount(): Promise<YoutubeDashboardState> {
    await this.deps.oauthClient.connectInteractive();
    return this.getDashboardState();
  }

  async disconnectAccount(): Promise<YoutubeDashboardState> {
    await this.deps.oauthClient.disconnect();
    return this.getDashboardState();
  }

  async refreshAccount(): Promise<YoutubeAccountInfo> {
    return this.deps.oauthClient.fetchAndPersistChannelInfo();
  }

  saveAutomationConfig(config: YoutubeAutomationConfig): YoutubeDashboardState {
    const saved = this.deps.db.saveYoutubeAutomationConfig(config);
    this.deps.logger.info(
      "youtube:automation",
      `Saved YouTube publishing automation settings (autoUpload=${saved.autoUploadCompletedVideos}, defaultPrivacy=${saved.defaultPrivacyStatus}, autoSchedule=${saved.autoScheduleUploads})`
    );
    return this.getDashboardState();
  }

  listReadyProjectDrafts(): YoutubeUploadDraft[] {
    const projects = this.deps.projectManager.listProjects();
    const out: YoutubeUploadDraft[] = [];
    for (const p of projects) {
      const videoRel = this.findProjectVideoRelativePath(p);
      if (videoRel || p.status === "completed") {
        out.push(this.prepareUploadDraft(p.id));
      }
    }
    return out;
  }

  prepareUploadDraft(projectId: string): YoutubeUploadDraft {
    const project = this.requireProject(projectId);
    const pkg =
      readJsonSafe<PublishingPackageDocument>(
        path.join(project.workspacePath, "09_metadata", "publishing_package.json")
      ) ?? readJsonSafe<PublishingPackageDocument>(path.join(project.workspacePath, "publishing_package.json"));
    const meta =
      readJsonSafe<YoutubeMetadataDocument>(
        path.join(project.workspacePath, "09_metadata", "metadata.json")
      ) ??
      readJsonSafe<YoutubeMetadataDocument>(
        path.join(project.workspacePath, "09_metadata", "youtube_metadata.json")
      );

    const videoRel = pkg?.videoRelativePath ?? this.findProjectVideoRelativePath(project);
    const videoExists = Boolean(
      videoRel &&
        fs.existsSync(path.join(project.workspacePath, videoRel)) &&
        fs.statSync(path.join(project.workspacePath, videoRel)).size > 0
    );

    const availableThumbnails = this.listAvailableThumbnails(project);
    const preferredThumb =
      pkg?.thumbnailJpgRelativePath ??
      pkg?.thumbnailPngRelativePath ??
      availableThumbnails[0] ??
      null;
    const thumbExists = Boolean(
      preferredThumb &&
        fs.existsSync(path.join(project.workspacePath, preferredThumb)) &&
        fs.statSync(path.join(project.workspacePath, preferredThumb)).size > 0
    );

    const title = (pkg?.finalTitle || meta?.selectedTitle || project.name).trim();
    const description = (
      pkg?.description ||
      meta?.description ||
      `${project.topic}\n\n#Shorts`
    ).trim();
    const tags = Array.isArray(pkg?.tags)
      ? pkg.tags
      : Array.isArray(meta?.tags)
        ? meta.tags
        : [];
    const validationErrors: string[] = [];
    if (!videoExists) {
      validationErrors.push("Missing assembled MP4 video in 11_video/.");
    }
    if (!title) {
      validationErrors.push("Video title is empty.");
    }
    if (title.length > 100) {
      validationErrors.push(`Title exceeds YouTube 100-character limit (${title.length}).`);
    }

    const ytConfig = this.deps.db.getYoutubeAutomationConfig();
    return {
      projectId: project.id,
      projectName: project.name,
      videoRelativePath: videoRel,
      thumbnailRelativePath: thumbExists ? preferredThumb : null,
      availableThumbnails,
      title: title.slice(0, 100),
      description,
      tags,
      categoryId: ytConfig.defaultCategoryId || "27",
      privacyStatus: ytConfig.defaultPrivacyStatus || "private",
      publishAt: null,
      madeForKids: ytConfig.defaultMadeForKids,
      videoExists,
      thumbnailExists: thumbExists,
      validationErrors
    };
  }

  async enqueueUpload(request: YoutubeUploadRequest): Promise<YoutubeUploadJobRecord> {
    const project = this.requireProject(request.projectId);
    const account = this.deps.db.getActiveYoutubeAccount();
    if (!account || !this.deps.credentialStore.getTokens()) {
      throw new Error("Connect a YouTube account before queueing an upload.");
    }

    const privacyStatus: YoutubePrivacyStatus = request.privacyStatus;
    if (
      privacyStatus !== "private" &&
      privacyStatus !== "unlisted" &&
      privacyStatus !== "public"
    ) {
      throw new Error("Explicit privacyStatus ('private', 'unlisted', or 'public') is required.");
    }

    const cleanTitle = request.title.trim();
    if (!cleanTitle) {
      throw new Error("Video title cannot be empty.");
    }
    if (cleanTitle.length > 100) {
      throw new Error(`Title exceeds YouTube's 100-character limit (${cleanTitle.length}).`);
    }

    const normalizedPublishAt = validatePublishSchedule({
      privacyStatus,
      publishAt: request.publishAt
    });

    const videoRel = this.findProjectVideoRelativePath(project);
    if (!videoRel) {
      throw new Error(`No assembled MP4 video found for project "${project.name}" in 11_video/.`);
    }
    const videoAbs = path.join(project.workspacePath, videoRel);
    const videoStat = fs.statSync(videoAbs);
    if (!videoStat.isFile() || videoStat.size === 0) {
      throw new Error("Assembled video file is empty or invalid.");
    }

    let cleanThumbRel: string | null = request.thumbnailRelativePath
      ? request.thumbnailRelativePath.trim()
      : null;
    if (cleanThumbRel) {
      const thumbAbs = path.join(project.workspacePath, cleanThumbRel);
      if (!fs.existsSync(thumbAbs)) {
        throw new Error(`Selected thumbnail does not exist: ${cleanThumbRel}`);
      }
      const dims = readImageDimensions(thumbAbs);
      if (!dims) {
        throw new Error("Selected thumbnail is not a valid JPEG or PNG image.");
      }
    }

    // Duplicate upload prevention
    if (!request.allowReupload) {
      const existing = this.deps.db
        .listYoutubeUploadJobs(150)
        .find(
          (j) =>
            j.projectId === project.id &&
            (j.status === "waiting" ||
              j.status === "uploading" ||
              j.status === "processing" ||
              j.status === "scheduled" ||
              j.status === "published")
        );
      if (existing) {
        throw new Error(
          `Project "${project.name}" already has an active or completed YouTube upload (${existing.status}${existing.youtubeUrl ? `: ${existing.youtubeUrl}` : ""}).`
        );
      }
    }

    const now = new Date().toISOString();
    const job: YoutubeUploadJobRecord = {
      id: crypto.randomUUID(),
      projectId: project.id,
      projectName: project.name,
      title: cleanTitle,
      description: request.description.trim(),
      tags: request.tags.map((t) => t.trim()).filter(Boolean).slice(0, 30),
      categoryId: request.categoryId.trim() || "27",
      videoRelativePath: videoRel,
      thumbnailRelativePath: cleanThumbRel,
      privacyStatus,
      publishAt: normalizedPublishAt,
      madeForKids: Boolean(request.madeForKids),
      status: "waiting",
      thumbnailUploadStatus: cleanThumbRel ? "pending" : "skipped",
      progressPercent: 0,
      uploadedBytes: 0,
      totalBytes: videoStat.size,
      resumableSessionUri: null,
      youtubeVideoId: null,
      youtubeUrl: null,
      processingStatus: null,
      errorMessage: null,
      authError: false,
      retryCount: 0,
      createdAt: now,
      startedAt: null,
      completedAt: null,
      updatedAt: now
    };

    this.deps.db.upsertYoutubeUploadJob(job);
    this.deps.logger.info(
      "youtube:upload",
      `Queued YouTube upload "${job.title}" (privacy=${job.privacyStatus}${job.publishAt ? `, publishAt=${job.publishAt}` : ""})`
    );
    this.emitProgress(job.id, "waiting", 0, `Queued "${job.title}"`);
    this.cancelRequested = false;
    this.kickQueueWorker();
    return job;
  }

  /**
   * Called optionally by Phase 7 when a video completes automation.
   * Does nothing unless explicitly enabled by user settings AND an account is connected.
   */
  async onAutomationVideoCompleted(projectId: string): Promise<YoutubeUploadJobRecord | null> {
    const ytCfg = this.deps.db.getYoutubeAutomationConfig();
    if (!ytCfg.autoUploadCompletedVideos) {
      return null;
    }

    const account = this.deps.db.getActiveYoutubeAccount();
    if (!account || !this.deps.credentialStore.getTokens()) {
      this.deps.logger.warn(
        "youtube:automation",
        `Skipped auto-upload for project ${projectId}: no connected YouTube account. Local video preserved.`
      );
      return null;
    }

    const draft = this.prepareUploadDraft(projectId);
    if (draft.validationErrors.length > 0) {
      this.deps.logger.warn(
        "youtube:automation",
        `Skipped auto-upload for "${draft.projectName}": ${draft.validationErrors.join("; ")}`
      );
      return null;
    }

    let publishAt: string | null = null;
    let privacyStatus: YoutubePrivacyStatus = ytCfg.defaultPrivacyStatus;

    if (ytCfg.autoScheduleUploads) {
      privacyStatus = "private"; // Mandatory per YouTube publishAt rule
      publishAt = computeNextScheduledPublishIso({
        preferredDays: ytCfg.preferredPublishingDays,
        preferredTime: ytCfg.preferredPublishingTime
      });
    } else if (!ytCfg.autoPublishImmediately) {
      // Safe guard: when immediate publish is not enabled, force Private upload for manual review
      privacyStatus = "private";
    }

    return this.enqueueUpload({
      projectId,
      title: draft.title,
      description: draft.description,
      tags: draft.tags,
      categoryId: ytCfg.defaultCategoryId || draft.categoryId,
      thumbnailRelativePath: draft.thumbnailRelativePath,
      privacyStatus,
      publishAt,
      madeForKids: ytCfg.defaultMadeForKids
    });
  }

  retryUploadJob(jobId: string): YoutubeDashboardState {
    const job = this.deps.db.getYoutubeUploadJob(jobId);
    if (!job) {
      throw new Error(`Upload job not found: ${jobId}`);
    }
    this.deps.db.upsertYoutubeUploadJob({
      ...job,
      status: "waiting",
      errorMessage: null,
      authError: false,
      updatedAt: new Date().toISOString()
    });
    this.cancelRequested = false;
    this.kickQueueWorker();
    return this.getDashboardState();
  }

  removeUploadJob(jobId: string): YoutubeDashboardState {
    const job = this.deps.db.getYoutubeUploadJob(jobId);
    if (job && this.activeJobId === jobId) {
      this.cancelRequested = true;
    }
    this.deps.db.deleteYoutubeUploadJob(jobId);
    return this.getDashboardState();
  }

  async refreshUploadStatus(jobId: string): Promise<YoutubeDashboardState> {
    const job = this.deps.db.getYoutubeUploadJob(jobId);
    if (!job || !job.youtubeVideoId) {
      return this.getDashboardState();
    }
    const statusRes = await this.deps.apiClient.getVideoProcessingStatus({
      getAccessToken: () => this.deps.oauthClient.ensureValidAccessToken(),
      videoId: job.youtubeVideoId
    });
    if (statusRes) {
      this.deps.db.upsertYoutubeUploadJob({
        ...job,
        processingStatus: statusRes.processingStatus ?? job.processingStatus,
        updatedAt: new Date().toISOString()
      });
    }
    return this.getDashboardState();
  }

  recoverInterruptedUploadsOnStartup(): void {
    for (const job of this.deps.db.listYoutubeUploadJobs(150)) {
      if (job.status === "uploading" || job.status === "processing") {
        this.deps.db.upsertYoutubeUploadJob({
          ...job,
          status: "failed",
          errorMessage:
            job.resumableSessionUri || job.youtubeVideoId
              ? "Interrupted during previous session — click Retry to resume safely without duplicating upload."
              : "Interrupted during previous session.",
          updatedAt: new Date().toISOString()
        });
      }
    }
  }

  async cancelAll(): Promise<void> {
    this.cancelRequested = true;
    if (this.workerPromise) {
      await this.workerPromise.catch(() => undefined);
    }
  }

  async waitForIdle(): Promise<void> {
    if (this.workerPromise) {
      await this.workerPromise;
    }
  }

  private kickQueueWorker(): void {
    if (this.workerPromise) return;
    this.workerPromise = this.processQueueLoop().finally(() => {
      this.workerPromise = null;
      this.activeJobId = null;
      this.emitProgress(null, "idle", 0, "YouTube upload queue idle");
    });
  }

  private async processQueueLoop(): Promise<void> {
    while (!this.cancelRequested) {
      const next = this.deps.db
        .listYoutubeUploadJobs(150)
        .find((j) => j.status === "waiting");
      if (!next) break;
      await this.executeUploadJob(next);
    }
  }

  private async executeUploadJob(initialJob: YoutubeUploadJobRecord): Promise<void> {
    let job = this.deps.db.upsertYoutubeUploadJob({
      ...initialJob,
      status: "uploading",
      startedAt: initialJob.startedAt ?? new Date().toISOString(),
      errorMessage: null,
      authError: false,
      updatedAt: new Date().toISOString()
    });
    this.activeJobId = job.id;

    try {
      const project = this.requireProject(job.projectId);
      const videoAbs = path.join(project.workspacePath, job.videoRelativePath);
      if (!fs.existsSync(videoAbs)) {
        throw new Error(`Local video missing: ${job.videoRelativePath}`);
      }
      const totalBytes = fs.statSync(videoAbs).size;

      // Step 1: Resume or start resumable upload ONLY if videoId hasn't already been created!
      if (!job.youtubeVideoId) {
        let sessionUri = job.resumableSessionUri;
        let startByte = 0;

        if (sessionUri) {
          const offsetCheck = await this.deps.apiClient.queryResumableOffset({
            sessionUri,
            totalBytes
          });
          if (offsetCheck.completedVideo) {
            const vidId = offsetCheck.completedVideo.id;
            job = this.persistVideoCreated(job, vidId, totalBytes);
          } else if (offsetCheck.uploadedBytes >= 0) {
            startByte = offsetCheck.uploadedBytes;
          } else {
            sessionUri = null;
          }
        }

        if (!job.youtubeVideoId) {
          if (!sessionUri) {
            sessionUri = await this.deps.apiClient.initiateResumableUpload({
              getAccessToken: () => this.deps.oauthClient.ensureValidAccessToken(),
              totalBytes,
              mimeType: "video/mp4",
              payload: {
                title: job.title,
                description: job.description,
                tags: job.tags,
                categoryId: job.categoryId,
                privacyStatus: job.privacyStatus,
                publishAt: job.publishAt,
                madeForKids: job.madeForKids
              }
            });
            job = this.deps.db.upsertYoutubeUploadJob({
              ...job,
              resumableSessionUri: sessionUri,
              totalBytes,
              updatedAt: new Date().toISOString()
            });
          }

          this.emitProgress(
            job.id,
            "uploading",
            totalBytes > 0 ? Math.round((startByte / totalBytes) * 100) : 0,
            `Uploading "${job.title}"...`
          );

          const uploaded = await this.deps.apiClient.uploadFileChunks({
            filePath: videoAbs,
            mimeType: "video/mp4",
            sessionUri,
            startByte,
            totalBytes,
            shouldCancel: () => this.cancelRequested,
            onProgress: (uploadedBytes, total) => {
              const pct = total > 0 ? Number(((uploadedBytes / total) * 100).toFixed(1)) : 100;
              job = this.deps.db.upsertYoutubeUploadJob({
                ...job,
                uploadedBytes,
                totalBytes: total,
                progressPercent: pct,
                updatedAt: new Date().toISOString()
              });
              this.emitProgress(
                job.id,
                "uploading",
                pct,
                `Uploading "${job.title}" (${pct}%)`
              );
            }
          });

          job = this.persistVideoCreated(job, uploaded.id, totalBytes);
        }
      }

      // Step 2: Wait for YouTube video processing before custom thumbnail & final state
      job = this.deps.db.upsertYoutubeUploadJob({
        ...job,
        status: "processing",
        processingStatus: job.processingStatus ?? "processing",
        updatedAt: new Date().toISOString()
      });
      this.emitProgress(
        job.id,
        "processing",
        100,
        `Waiting for YouTube to process video ${job.youtubeVideoId}...`
      );

      const processed = await this.waitForProcessingSucceeded(job.youtubeVideoId!);
      job = this.deps.db.upsertYoutubeUploadJob({
        ...job,
        processingStatus: processed,
        updatedAt: new Date().toISOString()
      });

      // Step 3: Upload custom thumbnail via thumbnails.set (after processing confirmed)
      if (job.thumbnailRelativePath && job.thumbnailUploadStatus !== "uploaded") {
        const thumbAbs = path.join(project.workspacePath, job.thumbnailRelativePath);
        try {
          await this.deps.apiClient.uploadThumbnail({
            getAccessToken: () => this.deps.oauthClient.ensureValidAccessToken(),
            videoId: job.youtubeVideoId!,
            thumbnailPath: thumbAbs
          });
          job = this.deps.db.upsertYoutubeUploadJob({
            ...job,
            thumbnailUploadStatus: "uploaded",
            updatedAt: new Date().toISOString()
          });
        } catch (thumbErr) {
          const thumbMsg = thumbErr instanceof Error ? thumbErr.message : String(thumbErr);
          job = this.deps.db.upsertYoutubeUploadJob({
            ...job,
            thumbnailUploadStatus: "failed",
            errorMessage: `Video uploaded, but thumbnail upload failed: ${thumbMsg}`,
            updatedAt: new Date().toISOString()
          });
          this.deps.logger.warn(
            "youtube:thumbnail",
            `Thumbnail upload failed for video ${job.youtubeVideoId}: ${thumbMsg}`
          );
        }
      }

      const finalStatus = job.publishAt ? "scheduled" : "published";
      job = this.deps.db.upsertYoutubeUploadJob({
        ...job,
        status: finalStatus,
        progressPercent: 100,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      this.deps.logger.info(
        "youtube:upload",
        `Completed YouTube upload "${job.title}" -> ${job.youtubeUrl} (${finalStatus}, thumb=${job.thumbnailUploadStatus})`
      );
      this.emitProgress(
        job.id,
        finalStatus,
        100,
        `${finalStatus === "scheduled" ? "Scheduled" : "Published"} "${job.title}"`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAuthErr =
        err instanceof YoutubeAuthError ||
        (err instanceof YoutubeApiError && err.isAuthError);

      this.deps.db.upsertYoutubeUploadJob({
        ...job,
        status: "failed",
        authError: isAuthErr,
        errorMessage: msg,
        retryCount: job.retryCount + 1,
        updatedAt: new Date().toISOString()
      });
      this.deps.logger.error("youtube:upload", `Upload job ${job.id} failed: ${msg}`);
      this.emitProgress(job.id, "failed", job.progressPercent, msg);
    }
  }

  private persistVideoCreated(
    job: YoutubeUploadJobRecord,
    videoId: string,
    totalBytes: number
  ): YoutubeUploadJobRecord {
    const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
    return this.deps.db.upsertYoutubeUploadJob({
      ...job,
      youtubeVideoId: videoId,
      youtubeUrl,
      uploadedBytes: totalBytes,
      totalBytes,
      progressPercent: 100,
      updatedAt: new Date().toISOString()
    });
  }

  private async waitForProcessingSucceeded(videoId: string): Promise<string> {
    for (let poll = 0; poll < this.processingMaxPolls; poll++) {
      if (this.cancelRequested) {
        throw new Error("Processing poll cancelled.");
      }
      const res = await this.deps.apiClient.getVideoProcessingStatus({
        getAccessToken: () => this.deps.oauthClient.ensureValidAccessToken(),
        videoId
      });
      const proc = res?.processingStatus;
      if (proc === "succeeded") {
        return "succeeded";
      }
      if (proc === "failed" || proc === "terminated") {
        throw new Error(`YouTube video processing failed with status '${proc}'.`);
      }
      if (this.processingPollIntervalMs > 0) {
        await new Promise((r) => setTimeout(r, this.processingPollIntervalMs));
      }
    }
    throw new Error(
      `Timed out waiting for YouTube processing confirmation for video ${videoId}. Thumbnail was not applied yet.`
    );
  }

  private findProjectVideoRelativePath(project: ProjectRecord): string | null {
    const videoDir = path.join(project.workspacePath, "11_video");
    const preferred = path.join(videoDir, "final_short.mp4");
    if (fs.existsSync(preferred) && fs.statSync(preferred).size > 0) {
      return path.join("11_video", "final_short.mp4");
    }
    if (!fs.existsSync(videoDir)) return null;
    const candidates = fs
      .readdirSync(videoDir)
      .filter((f) => f.toLowerCase().endsWith(".mp4") && !f.includes("preview"))
      .sort();
    return candidates[0] ? path.join("11_video", candidates[0]) : null;
  }

  private listAvailableThumbnails(project: ProjectRecord): string[] {
    const thumbDir = path.join(project.workspacePath, "12_thumbnail");
    const results: string[] = [];
    for (const rel of [
      path.join("12_thumbnail", "final", "thumbnail.jpg"),
      path.join("12_thumbnail", "final", "thumbnail.png")
    ]) {
      if (fs.existsSync(path.join(project.workspacePath, rel))) {
        results.push(rel);
      }
    }
    const previewsDir = path.join(thumbDir, "previews");
    if (fs.existsSync(previewsDir)) {
      for (const f of fs.readdirSync(previewsDir).sort()) {
        if (/\.(png|jpe?g)$/i.test(f)) {
          results.push(path.join("12_thumbnail", "previews", f));
        }
      }
    }
    return results;
  }

  private requireProject(projectId: string): ProjectRecord {
    const project = this.deps.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    return project;
  }

  private emitProgress(
    jobId: string | null,
    status: YoutubeUploadProgressEvent["status"],
    progressPercent: number,
    message: string
  ): void {
    this.deps.emitProgress?.({
      jobId,
      status,
      progressPercent,
      message,
      updatedAt: new Date().toISOString()
    });
  }
}

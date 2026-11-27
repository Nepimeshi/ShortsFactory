import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  DiagnosticsSnapshot,
  EnvironmentStatus,
  ProjectRecord,
  TempCleanupResult
} from "../../shared/domainTypes.js";
import type { AutomationService } from "../automation/automationService.js";
import type { ShortsDatabase } from "../db/database.js";
import { sanitizeLogText, type AppLogger } from "../logging/logger.js";
import type { TtsService } from "../tts/ttsService.js";
import type { YoutubePublisherService } from "../youtube/youtubeService.js";

const SAFE_EXTERNAL_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "youtu.be",
  "studio.youtube.com",
  "console.cloud.google.com"
]);

export function validateSafeExternalUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid external URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only HTTPS external URLs are permitted.");
  }
  if (!SAFE_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Blocked unapproved external host: ${parsed.hostname}`);
  }
  return parsed.toString();
}

/**
 * Removes disposable temporary/scratch files inside a project directory without ever
 * deleting completed final videos (11_video/*.mp4), source narration/audio, subtitles,
 * metadata, thumbnails, .blend files, or project JSON records.
 */
export function cleanupProjectTemporaryFiles(project: ProjectRecord): TempCleanupResult {
  const ws = project.workspacePath;
  const notes: string[] = [];
  let removedFilesCount = 0;
  let reclaimedBytes = 0;
  let preservedFilesCount = 0;

  if (!fs.existsSync(ws)) {
    return {
      projectId: project.id,
      removedFilesCount: 0,
      reclaimedBytes: 0,
      preservedFilesCount: 0,
      notes: ["Project workspace directory does not exist."]
    };
  }

  const protectedRelPaths = new Set([
    path.join("11_video", "final_short.mp4"),
    path.join("11_video", "assembly_report.json"),
    path.join("11_video", "assembly_config.json"),
    path.join("07_blender", "scene.blend"),
    path.join("07_blender", "generate_scene.py")
  ]);

  // 1. Clean temporary files inside 11_video/ (.tmp*, concat_list*, intermediate segments)
  const videoDir = path.join(ws, "11_video");
  if (fs.existsSync(videoDir)) {
    for (const entry of fs.readdirSync(videoDir)) {
      const full = path.join(videoDir, entry);
      const rel = path.join("11_video", entry);
      const stat = fs.statSync(full);
      if (protectedRelPaths.has(rel) || entry.endsWith(".mp4")) {
        if (stat.isFile()) preservedFilesCount += 1;
        continue;
      }
      if (
        stat.isFile() &&
        (entry.includes(".tmp-") ||
          entry.startsWith("tmp_") ||
          entry.startsWith("concat_frames_") ||
          entry.endsWith(".part"))
      ) {
        reclaimedBytes += stat.size;
        fs.unlinkSync(full);
        removedFilesCount += 1;
      } else if (stat.isFile()) {
        preservedFilesCount += 1;
      }
    }
  }

  // 2. Clean any .tmp-* staging artifacts across project folders safely
  const subdirsToScan = [
    "01_research",
    "02_idea",
    "03_script",
    "04_storyboard",
    "07_blender",
    "08_audio",
    "09_metadata",
    "10_renders",
    "12_thumbnail"
  ];
  for (const sub of subdirsToScan) {
    const absSub = path.join(ws, sub);
    if (!fs.existsSync(absSub)) continue;
    for (const entry of fs.readdirSync(absSub)) {
      const full = path.join(absSub, entry);
      try {
        const stat = fs.statSync(full);
        if (stat.isFile() && (entry.includes(".tmp-") || entry.endsWith(".bak.tmp"))) {
          reclaimedBytes += stat.size;
          fs.unlinkSync(full);
          removedFilesCount += 1;
        }
      } catch {
        // ignore
      }
    }
  }

  notes.push(
    removedFilesCount > 0
      ? `Removed ${removedFilesCount} temporary scratch file(s) (${Math.round(reclaimedBytes / 1024)} KB reclaimed); preserved ${preservedFilesCount} final/project asset(s).`
      : `Workspace is already clean; preserved ${preservedFilesCount} final asset(s).`
  );

  return {
    projectId: project.id,
    removedFilesCount,
    reclaimedBytes,
    preservedFilesCount,
    notes
  };
}

export function buildDiagnosticsSnapshot(params: {
  appVersion: string;
  isPackaged: boolean;
  db: ShortsDatabase;
  dbPath: string;
  userDataDir: string;
  logger: AppLogger;
  environment: EnvironmentStatus;
  ttsService: TtsService;
  automationService: AutomationService;
  youtubeService: YoutubePublisherService;
}): DiagnosticsSnapshot {
  const settings = params.db.getSettings();
  const autoState = params.automationService.getDashboardState();
  const ytState = params.youtubeService.getDashboardState();
  const ttsCreds = params.ttsService.getCredentialStatuses();
  const logInfo = params.logger.getLogFileInfo();

  const recentAppErrors = params.db
    .listAppLogs(300)
    .filter((entry) => entry.level === "error" || entry.level === "warn")
    .slice(0, 50);

  const recentAutoErrors = params.db
    .listAutomationLogs(300)
    .filter((entry) => entry.level === "error" || entry.level === "warn")
    .slice(0, 50);

  const failedJobs = params.db
    .listJobs()
    .filter((j) => j.status === "failed")
    .slice(0, 25);

  const failedAutoJobs = autoState.jobs
    .filter((j) => j.status === "failed" || j.status === "paused")
    .slice(0, 25);

  const failedYoutubeUploads = ytState.uploadJobs
    .filter((j) => j.status === "failed")
    .slice(0, 25);

  return {
    checkedAt: new Date().toISOString(),
    appVersion: params.appVersion,
    isPackaged: params.isPackaged,
    platform: `${process.platform} (${process.arch})`,
    nodeVersion: process.versions.node,
    electronVersion: process.versions.electron || "unknown",
    environment: params.environment,
    databasePath: params.dbPath,
    userDataDir: params.userDataDir,
    projectsRootDir: settings.projectsRootDir,
    logFilePath: logInfo.path,
    logFileSizeBytes: logInfo.sizeBytes,
    freeDiskGb: autoState.resources.freeDiskGb,
    freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
    totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
    recentErrors: {
      appLogs: recentAppErrors,
      automationLogs: recentAutoErrors,
      failedJobs,
      failedAutomationJobs: failedAutoJobs,
      failedYoutubeUploads,
      recoveryItems: autoState.recoveryItems
    },
    ttsSummary: ttsCreds.map((c) => ({
      providerId: c.providerId,
      displayName: c.displayName,
      configured: c.configured,
      source: c.source
    })),
    youtubeSummary: {
      configured: ytState.oauthStatus.configured,
      connected: Boolean(ytState.account && ytState.account.authStatus === "connected"),
      authStatus: ytState.account?.authStatus ?? "disconnected",
      channelTitle: ytState.account?.channelTitle ?? null,
      autoUploadEnabled: ytState.automationConfig.autoUploadCompletedVideos
    }
  };
}

export function formatSanitizedDiagnosticsExport(snapshot: DiagnosticsSnapshot): string {
  return sanitizeLogText(JSON.stringify(snapshot, null, 2));
}

import { execFile, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AnimationInspectionSettings,
  InspectionIssue,
  InspectionJobState,
  InspectionRepairActionType,
  InspectionRepairRecord,
  InspectionStatus,
  ProjectInspectionSummary,
  ShotInspectionReport
} from "../../shared/domainTypes.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import { terminateChildProcess } from "../system/platform.js";

const execFileAsync = promisify(execFile);

export const DEFAULT_INSPECTION_SETTINGS: AnimationInspectionSettings = {
  previewResolutionPercent: 25,
  previewSamples: 4,
  samplingDensityFrames: 5,
  maxAutoRepairAttempts: 2,
  strictness: "standard",
  autoRepairEnabled: true,
  manualApprovalRequired: false,
  visualAiEnabled: true,
  generatePreviewClips: false
};

export interface InspectionVisionAdapter {
  supportsImagePrompt(): { supported: boolean; reason: string };
  getStatus(): { activeSessionId: string | null; status: string };
  createSession?(input: {
    projectId?: string | null;
    cwd?: string;
    title?: string;
  }): Promise<{ session: { id: string } }>;
  sendMultimodalPrompt(
    sessionId: string,
    text: string,
    images: Array<{ mimeType: string; base64: string }>
  ): Promise<{ stopReason: string; assistantText: string }>;
}

export interface AnimationInspectionServiceDeps {
  db: ShortsDatabase;
  projectManager: ProjectManager;
  logger: AppLogger;
  workspaceRoot: string;
  getBlenderBinaryPath: () => string;
  getFfmpegBinaryPath: () => string;
  acpClient?: InspectionVisionAdapter | null;
  emitProgress?: (state: InspectionJobState) => void;
}

const IDLE_JOB_STATE: InspectionJobState = {
  jobId: null,
  projectId: null,
  status: "idle",
  stage: "",
  currentShotId: null,
  percent: 0,
  message: "Idle",
  error: null,
  startedAt: null,
  finishedAt: null
};

interface RawBlenderShotResult {
  sceneId: number;
  shotId: string;
  shotTitle: string;
  narrationSegment: string;
  intendedAnimation: string;
  startFrame: number;
  endFrame: number;
  previewDir: string;
  keyframePaths: string[];
  inspectedFrames: number[];
  status: InspectionStatus;
  issues: InspectionIssue[];
}

interface RawBlenderInspectOutput {
  schemaVersion: "1.0.0";
  blendPath: string;
  expectedMaxFrame: number;
  engine: "CPU";
  shots: RawBlenderShotResult[];
}

export function resolveInspectionSettings(
  partial?: Partial<AnimationInspectionSettings> | null
): AnimationInspectionSettings {
  return {
    previewResolutionPercent: Math.max(
      10,
      Math.min(100, Math.round(partial?.previewResolutionPercent ?? DEFAULT_INSPECTION_SETTINGS.previewResolutionPercent))
    ),
    previewSamples: Math.max(
      1,
      Math.min(64, Math.round(partial?.previewSamples ?? DEFAULT_INSPECTION_SETTINGS.previewSamples))
    ),
    samplingDensityFrames: Math.max(
      1,
      Math.min(30, Math.round(partial?.samplingDensityFrames ?? DEFAULT_INSPECTION_SETTINGS.samplingDensityFrames))
    ),
    maxAutoRepairAttempts: Math.max(
      0,
      Math.min(5, Math.round(partial?.maxAutoRepairAttempts ?? DEFAULT_INSPECTION_SETTINGS.maxAutoRepairAttempts))
    ),
    strictness:
      partial?.strictness === "relaxed" ||
      partial?.strictness === "strict" ||
      partial?.strictness === "standard"
        ? partial.strictness
        : DEFAULT_INSPECTION_SETTINGS.strictness,
    autoRepairEnabled:
      typeof partial?.autoRepairEnabled === "boolean"
        ? partial.autoRepairEnabled
        : DEFAULT_INSPECTION_SETTINGS.autoRepairEnabled,
    manualApprovalRequired:
      typeof partial?.manualApprovalRequired === "boolean"
        ? partial.manualApprovalRequired
        : DEFAULT_INSPECTION_SETTINGS.manualApprovalRequired,
    visualAiEnabled:
      typeof partial?.visualAiEnabled === "boolean"
        ? partial.visualAiEnabled
        : DEFAULT_INSPECTION_SETTINGS.visualAiEnabled,
    generatePreviewClips:
      typeof partial?.generatePreviewClips === "boolean"
        ? partial.generatePreviewClips
        : DEFAULT_INSPECTION_SETTINGS.generatePreviewClips
  };
}

function activeIssuesOf(shot: ShotInspectionReport): InspectionIssue[] {
  return shot.issues.filter((i) => !i.intentionalOverride);
}

function recomputeShotStatus(
  shot: ShotInspectionReport,
  strictness: AnimationInspectionSettings["strictness"]
): InspectionStatus {
  const active = activeIssuesOf(shot);
  const critical = active.filter((i) => i.severity === "critical").length;
  const warnings = active.filter((i) => i.severity === "warning").length;

  if (critical > 0) return "FAIL";
  if (strictness === "strict" && warnings > 0) return "FAIL";
  if (warnings > 0) return "WARNING";
  if (shot.requiresUserAttention && !shot.approved) return "MANUAL_REVIEW_REQUIRED";
  return "PASS";
}

function buildProjectSummary(params: {
  projectId: string;
  blendPath: string;
  shots: ShotInspectionReport[];
  visualAiAvailable: boolean;
  visualAiCapabilityNote: string;
  settings: AnimationInspectionSettings;
}): ProjectInspectionSummary {
  const { projectId, blendPath, shots, visualAiAvailable, visualAiCapabilityNote, settings } = params;
  const recomputed = shots.map((s) => ({
    ...s,
    status: recomputeShotStatus(s, settings.strictness)
  }));

  const passedShots = recomputed.filter((s) => s.status === "PASS").length;
  const warningShots = recomputed.filter((s) => s.status === "WARNING").length;
  const failedShots = recomputed.filter((s) => s.status === "FAIL").length;
  const manualReviewShots = recomputed.filter((s) => s.status === "MANUAL_REVIEW_REQUIRED").length;
  const approvedShots = recomputed.filter((s) => s.approved).length;

  let canProceed = true;
  let blockingReason: string | null = null;

  const unresolvedFailed = recomputed.filter((s) => s.status === "FAIL" && !s.approved);
  const unresolvedManual = recomputed.filter(
    (s) => s.status === "MANUAL_REVIEW_REQUIRED" && !s.approved
  );

  if (unresolvedFailed.length > 0) {
    canProceed = false;
    blockingReason = `${unresolvedFailed.length} shot(s) have unresolved critical inspection failures (${unresolvedFailed.map((s) => s.shotId).join(", ")}).`;
  } else if (unresolvedManual.length > 0) {
    canProceed = false;
    blockingReason = `${unresolvedManual.length} shot(s) require manual review before final rendering.`;
  } else if (settings.manualApprovalRequired && approvedShots < recomputed.length) {
    canProceed = false;
    blockingReason = `Manual approval is required in Settings (${approvedShots}/${recomputed.length} shots approved).`;
  }

  return {
    schemaVersion: "1.0.0",
    projectId,
    blendPath,
    inspectedAt: new Date().toISOString(),
    visualAiAvailable,
    visualAiCapabilityNote,
    totalShots: recomputed.length,
    passedShots,
    warningShots,
    failedShots,
    manualReviewShots,
    approvedShots,
    canProceedToFinalRender: canProceed,
    blockingReason,
    shots: recomputed
  };
}

export class AnimationInspectionService {
  private jobState: InspectionJobState = { ...IDLE_JOB_STATE };
  private activeChild: ChildProcess | null = null;
  private cancelRequested = false;

  constructor(private readonly deps: AnimationInspectionServiceDeps) {
    this.deps.db.recoverInterruptedInspectionJobs();
  }

  getJobState(): InspectionJobState {
    return { ...this.jobState };
  }

  getSummary(projectId: string): ProjectInspectionSummary | null {
    const fromDb = this.deps.db.getInspectionSummary(projectId);
    if (fromDb) return fromDb;
    const project = this.deps.projectManager.getProject(projectId);
    if (!project) return null;
    const diskPath = path.join(project.workspacePath, "10_renders", "inspection", "inspection_report.json");
    if (fs.existsSync(diskPath)) {
      try {
        return JSON.parse(fs.readFileSync(diskPath, "utf8")) as ProjectInspectionSummary;
      } catch {
        return null;
      }
    }
    return null;
  }

  async cancelActiveJob(): Promise<void> {
    this.cancelRequested = true;
    if (this.activeChild && !this.activeChild.killed) {
      await terminateChildProcess(this.activeChild, { graceMs: 1200 });
    }
    if (this.jobState.status === "running") {
      this.updateJobState({
        status: "cancelled",
        message: "Animation inspection cancelled by user.",
        finishedAt: new Date().toISOString()
      });
    }
  }

  private updateJobState(patch: Partial<InspectionJobState>): void {
    this.jobState = { ...this.jobState, ...patch };
    if (this.jobState.jobId && this.jobState.projectId) {
      this.deps.db.upsertInspectionJob(this.jobState);
    }
    this.deps.emitProgress?.({ ...this.jobState });
  }

  private getSettings(): AnimationInspectionSettings {
    return resolveInspectionSettings(this.deps.db.getSettings().animationInspection);
  }

  private checkVisionCapability(): { supported: boolean; reason: string } {
    if (!this.deps.acpClient) {
      return {
        supported: false,
        reason: "No ACP vision client attached; running deterministic technical inspection only."
      };
    }
    return this.deps.acpClient.supportsImagePrompt();
  }

  /**
   * Runs CPU-only Blender deterministic inspection, generates isolated previews/contact sheets
   * under `10_renders/inspection/`, optionally runs honest multimodal visual AI inspection when
   * supported, and optionally runs bounded safe automatic repairs + reinspection.
   */
  async inspectProject(input: {
    projectId: string;
    autoRepair?: boolean;
    renderPreviews?: boolean;
    shotId?: string;
  }): Promise<ProjectInspectionSummary> {
    if (this.jobState.status === "running") {
      throw new Error("An animation inspection job is already running. Wait or cancel it first.");
    }

    const project = this.deps.projectManager.getProject(input.projectId);
    if (!project) {
      throw new Error(`Project not found: ${input.projectId}`);
    }
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    const prodPath = path.join(project.workspacePath, "production.json");
    if (!fs.existsSync(blendPath)) {
      throw new Error("scene.blend not found. Build the 3D scene in 3D Scene Builder first.");
    }

    const settings = this.getSettings();
    const shouldRenderPreviews = input.renderPreviews ?? true;
    const shouldAutoRepair =
      typeof input.autoRepair === "boolean" ? input.autoRepair : settings.autoRepairEnabled;
    const visionCap = this.checkVisionCapability();

    this.cancelRequested = false;
    const jobId = `insp-${crypto.randomUUID().slice(0, 8)}`;
    this.updateJobState({
      jobId,
      projectId: project.id,
      status: "running",
      stage: "deterministic_inspect",
      currentShotId: input.shotId ?? null,
      percent: 10,
      message: "Running CPU-only deterministic Blender inspection...",
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null
    });

    try {
      const inspectionRoot = path.join(project.workspacePath, "10_renders", "inspection");
      fs.mkdirSync(inspectionRoot, { recursive: true });

      const rawReport = await this.invokeBlenderInspect({
        blendPath,
        prodPath: fs.existsSync(prodPath) ? prodPath : "",
        outputDir: inspectionRoot,
        shotId: input.shotId ?? "",
        renderPreviews: shouldRenderPreviews,
        settings
      });

      if (this.cancelRequested) {
        throw new Error("Inspection cancelled.");
      }

      const existingSummary = this.getSummary(project.id);
      const existingByShotId = new Map(
        (existingSummary?.shots ?? []).map((s) => [s.shotId, s])
      );

      let shots: ShotInspectionReport[] = [];
      for (let i = 0; i < rawReport.shots.length; i += 1) {
        const rawShot = rawReport.shots[i]!;
        const prevShot = existingByShotId.get(rawShot.shotId);
        this.updateJobState({
          stage: "contact_sheets",
          currentShotId: rawShot.shotId,
          percent: Math.min(70, 30 + Math.round(((i + 1) / Math.max(1, rawReport.shots.length)) * 35)),
          message: `Processing preview contact sheet & visual check for ${rawShot.shotId}...`
        });

        const contactSheetPath = await this.buildContactSheet(
          rawShot.keyframePaths,
          path.join(rawShot.previewDir, `${rawShot.shotId}_contact_sheet.png`)
        );

        let previewClipPath: string | null = null;
        if (settings.generatePreviewClips && rawShot.keyframePaths.length >= 2) {
          previewClipPath = await this.buildPreviewClip(
            rawShot.keyframePaths,
            path.join(rawShot.previewDir, `${rawShot.shotId}_preview.mp4`)
          );
        }

        // Preserve any previous user intentional overrides matching the same issue code + objectName
        const mergedIssues: InspectionIssue[] = rawShot.issues.map((iss) => {
          const prevOverride = prevShot?.issues.find(
            (p) => p.code === iss.code && p.objectName === iss.objectName && p.intentionalOverride
          )?.intentionalOverride;
          return prevOverride ? { ...iss, intentionalOverride: prevOverride } : iss;
        });

        // Honest Visual AI Inspection (ONLY if ACP advertises image capability and actual images exist)
        let visualAiStatus: ShotInspectionReport["visualAiStatus"] = "unavailable";
        let visualAiReason = visionCap.reason;
        let inspectionMethod: ShotInspectionReport["inspectionMethod"] = "deterministic_only";

        if (!settings.visualAiEnabled) {
          visualAiStatus = "disabled";
          visualAiReason = "Visual AI inspection is disabled in Settings.";
        } else if (visionCap.supported && (contactSheetPath || rawShot.keyframePaths.length > 0)) {
          const imagePath = contactSheetPath || rawShot.keyframePaths[0]!;
          const aiRes = await this.runVisualAiCheckForShot(project.id, project.workspacePath, rawShot, imagePath);
          visualAiStatus = aiRes.status;
          visualAiReason = aiRes.reason;
          if (aiRes.status === "completed") {
            inspectionMethod = "deterministic_and_visual_ai";
            mergedIssues.push(...aiRes.issues);
          }
        }

        const shotReport: ShotInspectionReport = {
          schemaVersion: "1.0.0",
          projectId: project.id,
          sceneId: rawShot.sceneId,
          shotId: rawShot.shotId,
          shotTitle: rawShot.shotTitle,
          narrationSegment: rawShot.narrationSegment,
          intendedAnimation: rawShot.intendedAnimation,
          startFrame: rawShot.startFrame,
          endFrame: rawShot.endFrame,
          timestamp: new Date().toISOString(),
          previewDir: rawShot.previewDir,
          keyframePaths: rawShot.keyframePaths,
          contactSheetPath,
          previewClipPath,
          inspectedFrames: rawShot.inspectedFrames,
          inspectionMethod,
          visualAiStatus,
          visualAiReason,
          status: "PASS",
          issues: mergedIssues,
          repairAttempts: prevShot?.repairAttempts ?? [],
          approved: prevShot?.approved ?? false,
          approvedAt: prevShot?.approvedAt ?? null,
          requiresUserAttention: false
        };
        shotReport.status = recomputeShotStatus(shotReport, settings.strictness);
        if (shotReport.status === "FAIL") {
          shotReport.approved = false;
          shotReport.approvedAt = null;
        }
        shots.push(shotReport);
      }

      // If single-shot inspection, merge back into existing shots
      if (input.shotId && existingSummary) {
        const updatedMap = new Map(shots.map((s) => [s.shotId, s]));
        shots = existingSummary.shots.map((s) => updatedMap.get(s.shotId) ?? s);
      }

      // Controlled automatic safe repair loop (bounded by maxAutoRepairAttempts per shot)
      if (shouldAutoRepair && settings.maxAutoRepairAttempts > 0) {
        for (let idx = 0; idx < shots.length; idx += 1) {
          if (this.cancelRequested) break;
          let shot = shots[idx]!;
          if (input.shotId && shot.shotId !== input.shotId) continue;

          while (
            shot.status === "FAIL" &&
            shot.repairAttempts.length < settings.maxAutoRepairAttempts
          ) {
            const repairableIssue = activeIssuesOf(shot).find(
              (iss) => iss.severity === "critical" && iss.repairable && iss.repairActionType !== "none"
            );
            if (!repairableIssue) break;

            this.updateJobState({
              stage: "auto_repair",
              currentShotId: shot.shotId,
              percent: 82,
              message: `Attempting safe repair (${shot.repairAttempts.length + 1}/${settings.maxAutoRepairAttempts}) on ${shot.shotId}: ${repairableIssue.repairActionType}...`
            });

            const repairedShot = await this.performSafeRepairOnShot({
              projectId: project.id,
              blendPath,
              prodPath: fs.existsSync(prodPath) ? prodPath : "",
              inspectionRoot,
              shot,
              actionType: repairableIssue.repairActionType,
              targetObject: repairableIssue.objectName,
              renderPreviews: shouldRenderPreviews,
              settings,
              visionCap
            });
            shot = repairedShot;
            shots[idx] = shot;
            const lastAttempt = shot.repairAttempts[shot.repairAttempts.length - 1];
            if (lastAttempt?.rolledBack) {
              break;
            }
          }

          if (shot.status === "FAIL" && shot.repairAttempts.length >= settings.maxAutoRepairAttempts) {
            shot.requiresUserAttention = true;
          }
        }
      }

      const summary = buildProjectSummary({
        projectId: project.id,
        blendPath,
        shots,
        visualAiAvailable: visionCap.supported,
        visualAiCapabilityNote: visionCap.reason,
        settings
      });

      this.persistSummary(project.workspacePath, summary);

      this.updateJobState({
        status: "completed",
        stage: "done",
        currentShotId: null,
        percent: 100,
        message: summary.canProceedToFinalRender
          ? `Inspection complete: ${summary.passedShots}/${summary.totalShots} shots passed.`
          : `Inspection complete with blocking issues: ${summary.blockingReason}`,
        finishedAt: new Date().toISOString()
      });

      return summary;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateJobState({
        status: this.cancelRequested ? "cancelled" : "failed",
        error: msg,
        message: msg,
        finishedAt: new Date().toISOString()
      });
      throw err;
    }
  }

  async applyManualRepair(input: {
    projectId: string;
    shotId: string;
    actionType?: InspectionRepairActionType;
    targetObject?: string | null;
  }): Promise<ProjectInspectionSummary> {
    const project = this.deps.projectManager.getProject(input.projectId);
    if (!project) throw new Error(`Project not found: ${input.projectId}`);
    const summary = this.getSummary(project.id);
    if (!summary) throw new Error("Run Animation Inspection before applying repairs.");

    const shotIdx = summary.shots.findIndex((s) => s.shotId === input.shotId);
    if (shotIdx < 0) throw new Error(`Shot not found: ${input.shotId}`);
    const shot = summary.shots[shotIdx]!;

    const settings = this.getSettings();
    const issue = activeIssuesOf(shot).find(
      (i) =>
        (input.actionType ? i.repairActionType === input.actionType : i.repairable && i.repairActionType !== "none")
    );
    const chosenAction = input.actionType ?? issue?.repairActionType ?? "none";
    if (chosenAction === "none") {
      throw new Error(`No safe automatic repair action is available for shot ${input.shotId}.`);
    }

    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    const prodPath = path.join(project.workspacePath, "production.json");
    const inspectionRoot = path.join(project.workspacePath, "10_renders", "inspection");
    const visionCap = this.checkVisionCapability();

    const repairedShot = await this.performSafeRepairOnShot({
      projectId: project.id,
      blendPath,
      prodPath: fs.existsSync(prodPath) ? prodPath : "",
      inspectionRoot,
      shot,
      actionType: chosenAction,
      targetObject: input.targetObject ?? issue?.objectName ?? null,
      renderPreviews: true,
      settings,
      visionCap
    });

    const nextShots = summary.shots.map((s, i) => (i === shotIdx ? repairedShot : s));
    const nextSummary = buildProjectSummary({
      projectId: project.id,
      blendPath,
      shots: nextShots,
      visualAiAvailable: visionCap.supported,
      visualAiCapabilityNote: visionCap.reason,
      settings
    });
    return this.persistSummary(project.workspacePath, nextSummary);
  }

  async rejectLastRepair(input: {
    projectId: string;
    shotId: string;
  }): Promise<ProjectInspectionSummary> {
    const project = this.deps.projectManager.getProject(input.projectId);
    if (!project) throw new Error(`Project not found: ${input.projectId}`);
    const summary = this.getSummary(project.id);
    if (!summary) throw new Error("No inspection report found.");
    const shot = summary.shots.find((s) => s.shotId === input.shotId);
    if (!shot) throw new Error(`Shot not found: ${input.shotId}`);

    const lastAccepted = [...shot.repairAttempts].reverse().find((r) => r.accepted && !r.rolledBack);
    if (!lastAccepted || !fs.existsSync(lastAccepted.checkpointBlendPath)) {
      throw new Error("No reversible scene checkpoint found to reject/restore.");
    }

    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    fs.copyFileSync(lastAccepted.checkpointBlendPath, blendPath);
    lastAccepted.accepted = false;
    lastAccepted.rolledBack = true;
    lastAccepted.notes = `${lastAccepted.notes} (Rejected by user; original checkpoint restored.)`;
    this.persistSummary(project.workspacePath, summary);

    return this.inspectProject({
      projectId: project.id,
      shotId: input.shotId,
      autoRepair: false,
      renderPreviews: true
    });
  }

  approveShot(input: {
    projectId: string;
    shotId: string;
    approved: boolean;
  }): ProjectInspectionSummary {
    const project = this.deps.projectManager.getProject(input.projectId);
    if (!project) throw new Error(`Project not found: ${input.projectId}`);
    const summary = this.getSummary(project.id);
    if (!summary) throw new Error("No inspection summary found for project.");
    const settings = this.getSettings();
    const visionCap = this.checkVisionCapability();

    const nextShots = summary.shots.map((s) =>
      s.shotId === input.shotId
        ? {
            ...s,
            approved: input.approved,
            approvedAt: input.approved ? new Date().toISOString() : null,
            requiresUserAttention: input.approved ? false : s.requiresUserAttention
          }
        : s
    );

    const nextSummary = buildProjectSummary({
      projectId: project.id,
      blendPath: summary.blendPath,
      shots: nextShots,
      visualAiAvailable: visionCap.supported,
      visualAiCapabilityNote: visionCap.reason,
      settings
    });
    return this.persistSummary(project.workspacePath, nextSummary);
  }

  approveAllShots(projectId: string): ProjectInspectionSummary {
    const project = this.deps.projectManager.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const summary = this.getSummary(project.id);
    if (!summary) throw new Error("No inspection summary found for project.");
    const settings = this.getSettings();
    const visionCap = this.checkVisionCapability();

    const now = new Date().toISOString();
    const nextShots = summary.shots.map((s) =>
      s.status === "FAIL"
        ? s
        : { ...s, approved: true, approvedAt: now, requiresUserAttention: false }
    );
    const nextSummary = buildProjectSummary({
      projectId: project.id,
      blendPath: summary.blendPath,
      shots: nextShots,
      visualAiAvailable: visionCap.supported,
      visualAiCapabilityNote: visionCap.reason,
      settings
    });
    return this.persistSummary(project.workspacePath, nextSummary);
  }

  markIssueIntentional(input: {
    projectId: string;
    shotId: string;
    issueId: string;
    reason: string;
  }): ProjectInspectionSummary {
    const project = this.deps.projectManager.getProject(input.projectId);
    if (!project) throw new Error(`Project not found: ${input.projectId}`);
    const summary = this.getSummary(project.id);
    if (!summary) throw new Error("No inspection summary found for project.");
    const settings = this.getSettings();
    const visionCap = this.checkVisionCapability();

    const reason = input.reason.trim();
    if (!reason) throw new Error("A reason is required to mark an issue as intentionally designed.");

    const nextShots = summary.shots.map((s) => {
      if (s.shotId !== input.shotId) return s;
      const nextIssues = s.issues.map((iss) =>
        iss.id === input.issueId
          ? {
              ...iss,
              intentionalOverride: { reason, markedAt: new Date().toISOString() }
            }
          : iss
      );
      return { ...s, issues: nextIssues };
    });

    const nextSummary = buildProjectSummary({
      projectId: project.id,
      blendPath: summary.blendPath,
      shots: nextShots,
      visualAiAvailable: visionCap.supported,
      visualAiCapabilityNote: visionCap.reason,
      settings
    });
    return this.persistSummary(project.workspacePath, nextSummary);
  }

  private async performSafeRepairOnShot(params: {
    projectId: string;
    blendPath: string;
    prodPath: string;
    inspectionRoot: string;
    shot: ShotInspectionReport;
    actionType: InspectionRepairActionType;
    targetObject: string | null;
    renderPreviews: boolean;
    settings: AnimationInspectionSettings;
    visionCap: { supported: boolean; reason: string };
  }): Promise<ShotInspectionReport> {
    const {
      blendPath,
      prodPath,
      inspectionRoot,
      shot,
      actionType,
      targetObject,
      renderPreviews,
      settings
    } = params;

    const attemptNumber = shot.repairAttempts.length + 1;
    const checkpointsDir = path.join(inspectionRoot, "checkpoints");
    fs.mkdirSync(checkpointsDir, { recursive: true });
    const checkpointBlendPath = path.join(
      checkpointsDir,
      `${shot.shotId}_before_attempt_${attemptNumber}.blend`
    );

    // 1. Create reversible checkpoint of original scene.blend
    fs.copyFileSync(blendPath, checkpointBlendPath);

    const beforeStatus = shot.status;
    const beforeCriticalCount = activeIssuesOf(shot).filter((i) => i.severity === "critical").length;

    // 2. Apply repair in headless CPU Blender
    const repairReportPath = path.join(
      checkpointsDir,
      `${shot.shotId}_repair_attempt_${attemptNumber}.json`
    );
    const repairOut = await this.invokeBlenderRepair({
      blendPath,
      actionType,
      targetObject: targetObject ?? "",
      startFrame: shot.startFrame,
      endFrame: shot.endFrame,
      reportPath: repairReportPath
    });

    // 3. Reinspect affected shot
    const reRaw = await this.invokeBlenderInspect({
      blendPath,
      prodPath,
      outputDir: inspectionRoot,
      shotId: shot.shotId,
      renderPreviews,
      settings
    });
    const reShotRaw = reRaw.shots[0];
    const nextIssues: InspectionIssue[] = reShotRaw ? reShotRaw.issues : shot.issues;
    const afterCriticalCount = nextIssues.filter(
      (i) => !i.intentionalOverride && i.severity === "critical"
    ).length;

    const candidateShot: ShotInspectionReport = {
      ...shot,
      timestamp: new Date().toISOString(),
      keyframePaths: reShotRaw?.keyframePaths.length ? reShotRaw.keyframePaths : shot.keyframePaths,
      inspectedFrames: reShotRaw?.inspectedFrames ?? shot.inspectedFrames,
      issues: nextIssues,
      requiresUserAttention: false
    };
    const afterStatus = recomputeShotStatus(candidateShot, settings.strictness);

    // 4. Compare before vs after — rollback if repair failed or worsened the scene
    const improved =
      repairOut.applied &&
      (afterCriticalCount < beforeCriticalCount ||
        (afterCriticalCount === beforeCriticalCount && beforeStatus === "FAIL" && afterStatus !== "FAIL"));

    if (!improved) {
      fs.copyFileSync(checkpointBlendPath, blendPath);
      const record: InspectionRepairRecord = {
        attemptNumber,
        timestamp: new Date().toISOString(),
        actionType,
        targetObject,
        description: repairOut.notes,
        checkpointBlendPath,
        accepted: false,
        rolledBack: true,
        beforeStatus,
        afterStatus,
        beforeCriticalCount,
        afterCriticalCount,
        notes: "Repair did not reduce critical issues; original checkpoint restored."
      };
      return {
        ...shot,
        repairAttempts: [...shot.repairAttempts, record],
        requiresUserAttention: true
      };
    }

    const contactSheetPath = await this.buildContactSheet(
      candidateShot.keyframePaths,
      path.join(shot.previewDir, `${shot.shotId}_contact_sheet.png`)
    );
    const record: InspectionRepairRecord = {
      attemptNumber,
      timestamp: new Date().toISOString(),
      actionType,
      targetObject,
      description: repairOut.notes,
      checkpointBlendPath,
      accepted: true,
      rolledBack: false,
      beforeStatus,
      afterStatus,
      beforeCriticalCount,
      afterCriticalCount,
      notes: `Accepted: critical issues reduced ${beforeCriticalCount} → ${afterCriticalCount}.`
    };
    return {
      ...candidateShot,
      contactSheetPath: contactSheetPath ?? shot.contactSheetPath,
      status: afterStatus,
      repairAttempts: [...shot.repairAttempts, record],
      requiresUserAttention: afterStatus === "FAIL"
    };
  }

  private async runVisualAiCheckForShot(
    projectId: string,
    workspacePath: string,
    shot: RawBlenderShotResult,
    imagePath: string
  ): Promise<{
    status: ShotInspectionReport["visualAiStatus"];
    reason: string;
    issues: InspectionIssue[];
  }> {
    if (!this.deps.acpClient || !fs.existsSync(imagePath)) {
      return {
        status: "unavailable",
        reason: "Visual AI client or rendered preview image unavailable.",
        issues: []
      };
    }
    try {
      let sessionId = this.deps.acpClient.getStatus().activeSessionId;
      if (!sessionId && this.deps.acpClient.createSession) {
        const created = await this.deps.acpClient.createSession({
          projectId,
          cwd: workspacePath,
          title: `Animation Inspection: ${shot.shotId}`
        });
        sessionId = created.session.id;
      }
      if (!sessionId) {
        return {
          status: "unavailable",
          reason: "No active ACP session available for multimodal visual inspection.",
          issues: []
        };
      }
      const imgBytes = fs.readFileSync(imagePath);
      const base64 = imgBytes.toString("base64");
      const prompt = [
        `Inspect this rendered 3D animation contact sheet for shot ${shot.shotId} ("${shot.shotTitle}").`,
        `Narration: "${shot.narrationSegment}"`,
        `Intended animation: "${shot.intendedAnimation}"`,
        `Return ONLY valid JSON: {"issues":[{"code":"VISUAL_DEFECT","severity":"critical|warning","confidence":0.8,"explanation":"...","suggestedCorrection":"..."}]}`,
        `If the rendered visual looks coherent and matches the intended scene, return {"issues":[]}.`
      ].join("\n");

      const res = await this.deps.acpClient.sendMultimodalPrompt(sessionId, prompt, [
        { mimeType: "image/png", base64 }
      ]);

      const match = res.assistantText.match(/\{[\s\S]*\}/);
      if (!match) {
        return {
          status: "completed",
          reason: "Visual AI inspection completed (no structured defects reported).",
          issues: []
        };
      }
      const parsed = JSON.parse(match[0]) as { issues?: Array<Record<string, unknown>> };
      const aiIssues: InspectionIssue[] = (parsed.issues ?? []).map((raw, idx) => ({
        id: `${shot.shotId}-vai-${idx + 1}`,
        code: String(raw.code || "VISUAL_AI_DEFECT"),
        category: "visual_ai",
        severity: raw.severity === "critical" ? "critical" : "warning",
        confidence: typeof raw.confidence === "number" ? raw.confidence : 0.75,
        objectName: typeof raw.objectName === "string" ? raw.objectName : null,
        assetId: null,
        evidenceFrame: shot.startFrame,
        explanation: String(raw.explanation || "Visual defect detected by AI inspector."),
        suggestedCorrection: String(raw.suggestedCorrection || "Review preview and adjust scene."),
        repairable: false,
        repairActionType: "none",
        intentionalOverride: null
      }));
      return {
        status: "completed",
        reason: `Visual AI inspected rendered PNG (${Math.round(imgBytes.length / 1024)} KB) and found ${aiIssues.length} issue(s).`,
        issues: aiIssues
      };
    } catch (err) {
      return {
        status: "failed",
        reason: `Visual AI check failed: ${err instanceof Error ? err.message : String(err)}`,
        issues: []
      };
    }
  }

  private async invokeBlenderInspect(params: {
    blendPath: string;
    prodPath: string;
    outputDir: string;
    shotId: string;
    renderPreviews: boolean;
    settings: AnimationInspectionSettings;
  }): Promise<RawBlenderInspectOutput> {
    const blenderBin = this.deps.getBlenderBinaryPath() || "blender";
    const scriptPath = path.join(this.deps.workspaceRoot, "blender_engine", "animation_inspector.py");
    const reportPath = path.join(params.outputDir, `raw_inspect_${Date.now()}.json`);

    const args = [
      "--background",
      "--factory-startup",
      "--python",
      scriptPath,
      "--",
      "--mode",
      "inspect",
      "--blend",
      params.blendPath,
      "--output-dir",
      params.outputDir,
      "--report",
      reportPath,
      "--sampling-density",
      String(params.settings.samplingDensityFrames),
      "--res-percent",
      String(params.settings.previewResolutionPercent),
      "--samples",
      String(params.settings.previewSamples)
    ];
    if (params.prodPath) {
      args.push("--production", params.prodPath);
    }
    if (params.shotId) {
      args.push("--shot-id", params.shotId);
    }
    if (params.renderPreviews) {
      args.push("--render-previews");
    }

    await this.spawnBlenderCpu(blenderBin, args);
    if (!fs.existsSync(reportPath)) {
      throw new Error("Blender inspection finished without producing a report JSON.");
    }
    const parsed = JSON.parse(fs.readFileSync(reportPath, "utf8")) as RawBlenderInspectOutput;
    fs.rmSync(reportPath, { force: true });
    return parsed;
  }

  private async invokeBlenderRepair(params: {
    blendPath: string;
    actionType: InspectionRepairActionType;
    targetObject: string;
    startFrame: number;
    endFrame: number;
    reportPath: string;
  }): Promise<{ applied: boolean; notes: string }> {
    const blenderBin = this.deps.getBlenderBinaryPath() || "blender";
    const scriptPath = path.join(this.deps.workspaceRoot, "blender_engine", "animation_inspector.py");
    const args = [
      "--background",
      "--factory-startup",
      "--python",
      scriptPath,
      "--",
      "--mode",
      "repair",
      "--blend",
      params.blendPath,
      "--output-blend",
      params.blendPath,
      "--report",
      params.reportPath,
      "--repair-action",
      params.actionType,
      "--target-object",
      params.targetObject,
      "--start-frame",
      String(params.startFrame),
      "--end-frame",
      String(params.endFrame)
    ];
    await this.spawnBlenderCpu(blenderBin, args);
    if (!fs.existsSync(params.reportPath)) {
      return { applied: false, notes: "Repair script produced no output." };
    }
    return JSON.parse(fs.readFileSync(params.reportPath, "utf8")) as {
      applied: boolean;
      notes: string;
    };
  }

  private spawnBlenderCpu(blenderBin: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(blenderBin, args, {
        env: {
          ...process.env,
          SF_DISABLE_GPU_HIP: "1"
        },
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        windowsHide: true
      });
      this.activeChild = child;
      let stderr = "";
      child.stderr?.on("data", (buf: Buffer) => {
        stderr = (stderr + buf.toString("utf8")).slice(-4000);
      });
      child.on("error", (err) => {
        this.activeChild = null;
        reject(err);
      });
      child.on("close", (code) => {
        this.activeChild = null;
        if (this.cancelRequested) {
          reject(new Error("Animation inspection cancelled."));
        } else if (code !== 0) {
          reject(new Error(`Blender inspection exited with code ${code}: ${stderr.trim()}`));
        } else {
          resolve();
        }
      });
    });
  }

  private async buildContactSheet(framePaths: string[], outPath: string): Promise<string | null> {
    const valid = framePaths.filter((p) => fs.existsSync(p));
    if (valid.length === 0) return null;
    if (valid.length === 1) {
      fs.copyFileSync(valid[0]!, outPath);
      return outPath;
    }
    const ffmpegBin = this.deps.getFfmpegBinaryPath() || "ffmpeg";
    const inputs: string[] = [];
    for (const p of valid) {
      inputs.push("-i", p);
    }
    try {
      await execFileAsync(
        ffmpegBin,
        ["-y", ...inputs, "-filter_complex", `hstack=inputs=${valid.length}`, outPath],
        { timeout: 15_000 }
      );
      return fs.existsSync(outPath) ? outPath : null;
    } catch {
      return valid[0] ?? null;
    }
  }

  private async buildPreviewClip(framePaths: string[], outPath: string): Promise<string | null> {
    const valid = framePaths.filter((p) => fs.existsSync(p));
    if (valid.length < 2) return null;
    const ffmpegBin = this.deps.getFfmpegBinaryPath() || "ffmpeg";
    const listPath = `${outPath}.txt`;
    const listBody = valid.map((p) => `file '${p.replace(/'/g, "'\\''")}'\nduration 0.6`).join("\n") + "\n";
    fs.writeFileSync(listPath, listBody, "utf8");
    try {
      await execFileAsync(
        ffmpegBin,
        [
          "-y",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listPath,
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-r",
          "15",
          outPath
        ],
        { timeout: 20_000 }
      );
      return fs.existsSync(outPath) ? outPath : null;
    } catch {
      return null;
    } finally {
      fs.rmSync(listPath, { force: true });
    }
  }

  private persistSummary(
    workspacePath: string,
    summary: ProjectInspectionSummary
  ): ProjectInspectionSummary {
    const inspectionRoot = path.join(workspacePath, "10_renders", "inspection");
    const shotsDir = path.join(inspectionRoot, "shots");
    fs.mkdirSync(shotsDir, { recursive: true });
    fs.writeFileSync(
      path.join(inspectionRoot, "inspection_report.json"),
      JSON.stringify(summary, null, 2),
      "utf8"
    );
    for (const shot of summary.shots) {
      fs.writeFileSync(
        path.join(shotsDir, `${shot.shotId}.json`),
        JSON.stringify(shot, null, 2),
        "utf8"
      );
    }
    return this.deps.db.saveInspectionSummary(summary);
  }
}

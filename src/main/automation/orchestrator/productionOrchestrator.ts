import crypto from "node:crypto";
import type { ShortsDatabase } from "../../db/database.js";
import type { AppLogger } from "../../logging/logger.js";
import {
  classifyOrchestratorFailure,
  type ClassifiedFailure
} from "./failureClassifier.js";
import {
  PRODUCTION_WORKFLOW_STAGES,
  validateWorkflowDependencies,
  type OrchestratorStageId,
  type OrchestratorStageStatus,
  type StageDefinition
} from "./workflowDefinition.js";

export interface StageExecutionRecord {
  stageId: OrchestratorStageId;
  status: OrchestratorStageStatus;
  attempts: number;
  startedAt: string | null;
  finishedAt: string | null;
  recovered: boolean;
  outputs: string[];
  notes: string;
  failure: ClassifiedFailure | null;
}

export interface PersistedWorkflowRun {
  workflowId: string;
  projectId: string | null;
  status: "queued" | "running" | "paused" | "completed" | "failed" | "cancelled";
  currentStage: OrchestratorStageId | null;
  stages: Record<OrchestratorStageId, StageExecutionRecord>;
  finalOutputPaths: Record<string, string>;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

export interface StageRunContext {
  workflowId: string;
  projectId: string | null;
  run: PersistedWorkflowRun;
  isCancelled: () => boolean;
  isPaused: () => boolean;
  setProjectId: (projectId: string) => void;
  recordOutput: (key: string, value: string) => void;
}

export interface StageHandlerResult {
  status?: "completed" | "skipped" | "awaiting_approval";
  recovered?: boolean;
  outputs?: string[];
  notes: string;
}

export type StageHandler = (ctx: StageRunContext) => Promise<StageHandlerResult>;

export class StageRegistry {
  private readonly handlers = new Map<OrchestratorStageId, StageHandler>();

  register(stageId: OrchestratorStageId, handler: StageHandler): void {
    this.handlers.set(stageId, handler);
  }

  get(stageId: OrchestratorStageId): StageHandler | undefined {
    return this.handlers.get(stageId);
  }

  has(stageId: OrchestratorStageId): boolean {
    return this.handlers.has(stageId);
  }
}

const WORKFLOW_RUNS_KEY = "orchestratorWorkflowRuns";

export class ProductionOrchestrator {
  private paused = false;
  private cancelled = false;

  constructor(
    private readonly db: ShortsDatabase,
    private readonly logger: AppLogger,
    private readonly registry: StageRegistry,
    private readonly onRunUpdated?: (run: PersistedWorkflowRun) => void
  ) {
    const dagCheck = validateWorkflowDependencies(PRODUCTION_WORKFLOW_STAGES);
    if (!dagCheck.valid) {
      throw new Error(`Invalid production workflow DAG: ${dagCheck.errors.join("; ")}`);
    }
  }

  createRun(projectId: string | null = null): PersistedWorkflowRun {
    const now = new Date().toISOString();
    const stages = {} as Record<OrchestratorStageId, StageExecutionRecord>;
    for (const def of PRODUCTION_WORKFLOW_STAGES) {
      stages[def.id] = {
        stageId: def.id,
        status: "pending",
        attempts: 0,
        startedAt: null,
        finishedAt: null,
        recovered: false,
        outputs: [],
        notes: "",
        failure: null
      };
    }
    const run: PersistedWorkflowRun = {
      workflowId: `wf-${crypto.randomUUID().slice(0, 10)}`,
      projectId,
      status: "queued",
      currentStage: null,
      stages,
      finalOutputPaths: {},
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      updatedAt: now
    };
    this.saveRun(run);
    return run;
  }

  listRuns(): PersistedWorkflowRun[] {
    return this.db.getJsonSetting<PersistedWorkflowRun[]>(WORKFLOW_RUNS_KEY) ?? [];
  }

  getRun(workflowId: string): PersistedWorkflowRun | null {
    return this.listRuns().find((r) => r.workflowId === workflowId) ?? null;
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  cancel(): void {
    this.cancelled = true;
  }

  /**
   * Marks any runs left in `running` state after an unexpected shutdown as `paused`
   * so the user or scheduler can resume without losing completed stages.
   */
  recoverInterruptedRunsOnStartup(): number {
    const runs = this.listRuns();
    let recovered = 0;
    const now = new Date().toISOString();
    for (const run of runs) {
      if (run.status === "running") {
        run.status = "paused";
        run.updatedAt = now;
        for (const st of Object.values(run.stages)) {
          if (st.status === "running") {
            st.status = "pending";
            st.notes = "Recovered after restart; ready to resume.";
          }
        }
        recovered += 1;
      }
    }
    if (recovered > 0) {
      this.db.setJsonSetting(WORKFLOW_RUNS_KEY, runs.slice(-50));
    }
    return recovered;
  }

  /**
   * Executes the dependency-aware 13-stage workflow sequentially in topological order.
   * - Never runs a stage before all required dependencies have completed.
   * - Never regenerates already-completed stages on resume/retry.
   * - Handles optional stages gracefully without failing the run.
   * - Enforces classified retry policy and preserves all intermediate outputs.
   */
  async executeRun(workflowId: string): Promise<PersistedWorkflowRun> {
    const run = this.getRun(workflowId);
    if (!run) {
      throw new Error(`Workflow run not found: ${workflowId}`);
    }

    this.paused = false;
    this.cancelled = false;
    run.status = "running";
    run.startedAt = run.startedAt ?? new Date().toISOString();
    this.saveRun(run);

    const ctx: StageRunContext = {
      workflowId: run.workflowId,
      projectId: run.projectId,
      run,
      isCancelled: () => this.cancelled,
      isPaused: () => this.paused,
      setProjectId: (pid: string) => {
        run.projectId = pid;
        ctx.projectId = pid;
        this.saveRun(run);
      },
      recordOutput: (key: string, value: string) => {
        run.finalOutputPaths[key] = value;
        this.saveRun(run);
      }
    };

    for (const def of PRODUCTION_WORKFLOW_STAGES) {
      if (this.cancelled) {
        run.status = "cancelled";
        run.finishedAt = new Date().toISOString();
        this.saveRun(run);
        return run;
      }
      if (this.paused) {
        run.status = "paused";
        this.saveRun(run);
        return run;
      }

      const rec = run.stages[def.id];
      if (rec.status === "completed" || rec.status === "skipped") {
        continue;
      }

      // Enforce dependency gate: every prerequisite must be completed (or skipped if optional)
      const unmetDep = this.findUnmetDependency(def, run);
      if (unmetDep) {
        const failure = classifyOrchestratorFailure(
          def.id,
          new Error(`Cannot execute stage "${def.id}": required dependency "${unmetDep}" has not completed.`)
        );
        rec.status = "failed";
        rec.failure = failure;
        rec.notes = failure.message;
        run.status = "failed";
        run.currentStage = def.id;
        this.saveRun(run);
        return run;
      }

      const handler = this.registry.get(def.id);
      if (!handler) {
        if (!def.required) {
          rec.status = "skipped";
          rec.notes = "Optional stage not configured; skipped.";
          rec.finishedAt = new Date().toISOString();
          this.saveRun(run);
          continue;
        }
        const failure = classifyOrchestratorFailure(
          def.id,
          new Error(`Required stage "${def.id}" has no registered handler.`)
        );
        rec.status = "failed";
        rec.failure = failure;
        rec.notes = failure.message;
        run.status = "failed";
        run.currentStage = def.id;
        this.saveRun(run);
        return run;
      }

      run.currentStage = def.id;
      rec.status = "running";
      rec.startedAt = rec.startedAt ?? new Date().toISOString();
      rec.failure = null;
      this.saveRun(run);

      const maxAttempts = Math.max(1, def.maxRetries + 1);
      let succeeded = false;

      while (rec.attempts < maxAttempts && !succeeded) {
        rec.attempts += 1;
        this.saveRun(run);

        try {
          const result = await handler(ctx);
          rec.status = result.status ?? "completed";
          rec.recovered = Boolean(result.recovered);
          rec.outputs = result.outputs ?? [];
          rec.notes = result.notes;
          rec.finishedAt = new Date().toISOString();
          rec.failure = null;
          succeeded = true;

          if (rec.status === "awaiting_approval") {
            run.status = "paused";
            this.saveRun(run);
            return run;
          }
          this.saveRun(run);
        } catch (err) {
          const classified = classifyOrchestratorFailure(def.id, err);
          rec.failure = classified;
          rec.notes = classified.message;
          this.logger.warn("orchestrator", `Stage ${def.id} attempt ${rec.attempts} failed`, {
            workflowId: run.workflowId,
            category: classified.category,
            retryable: classified.retryable,
            message: classified.message
          });

          if (!def.required && !classified.blocksCompletion) {
            rec.status = "skipped";
            rec.finishedAt = new Date().toISOString();
            rec.notes = `Optional stage skipped after failure: ${classified.message}`;
            succeeded = true;
            this.saveRun(run);
            break;
          }

          if (!classified.retryable || rec.attempts >= maxAttempts) {
            rec.status = "failed";
            rec.finishedAt = new Date().toISOString();
            run.status = "failed";
            this.saveRun(run);
            return run;
          }
        }
      }
    }

    run.status = "completed";
    run.currentStage = null;
    run.finishedAt = new Date().toISOString();
    this.saveRun(run);
    return run;
  }

  /**
   * Resets only failed stages back to `pending` while preserving all completed stages,
   * then re-executes the workflow from the first incomplete stage.
   */
  async retryFailedStages(workflowId: string): Promise<PersistedWorkflowRun> {
    const run = this.getRun(workflowId);
    if (!run) throw new Error(`Workflow run not found: ${workflowId}`);
    for (const st of Object.values(run.stages)) {
      if (st.status === "failed" || st.status === "cancelled") {
        st.status = "pending";
        st.attempts = 0;
        st.failure = null;
      }
    }
    run.status = "queued";
    run.finishedAt = null;
    this.saveRun(run);
    return this.executeRun(workflowId);
  }

  private findUnmetDependency(
    def: StageDefinition,
    run: PersistedWorkflowRun
  ): OrchestratorStageId | null {
    for (const depId of def.dependencies) {
      const depDef = PRODUCTION_WORKFLOW_STAGES.find((s) => s.id === depId);
      const depRec = run.stages[depId];
      if (!depRec) return depId;
      if (depRec.status === "completed") continue;
      if (depRec.status === "skipped" && depDef && !depDef.required) continue;
      return depId;
    }
    return null;
  }

  private saveRun(run: PersistedWorkflowRun): void {
    run.updatedAt = new Date().toISOString();
    const runs = this.listRuns();
    const idx = runs.findIndex((r) => r.workflowId === run.workflowId);
    if (idx >= 0) {
      runs[idx] = run;
    } else {
      runs.push(run);
    }
    this.db.setJsonSetting(WORKFLOW_RUNS_KEY, runs.slice(-50));
    this.onRunUpdated?.(run);
  }
}

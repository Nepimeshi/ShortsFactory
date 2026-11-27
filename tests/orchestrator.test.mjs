import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { classifyOrchestratorFailure } from "../dist-electron/main/main/automation/orchestrator/failureClassifier.js";
import { runOrchestratorPreflight } from "../dist-electron/main/main/automation/orchestrator/preflightService.js";
import {
  ProductionOrchestrator,
  StageRegistry
} from "../dist-electron/main/main/automation/orchestrator/productionOrchestrator.js";
import {
  PRODUCTION_WORKFLOW_STAGES,
  validateWorkflowDependencies
} from "../dist-electron/main/main/automation/orchestrator/workflowDefinition.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";

function createTestDb(prefix = "sf-orch-") {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const db = new ShortsDatabase(dbPath, {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: path.join(tmpRoot, "projects"),
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Science",
    disableGpuHip: true
  });
  return { tmpRoot, db, logger: new AppLogger() };
}

test("13-stage workflow DAG is valid and Preflight separates required tools from optional integrations", () => {
  assert.equal(PRODUCTION_WORKFLOW_STAGES.length, 13);
  const dag = validateWorkflowDependencies(PRODUCTION_WORKFLOW_STAGES);
  assert.equal(dag.valid, true, dag.errors.join("; "));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-preflight-"));
  try {
    // All required present, all optional offline -> preflight MUST PASS with warnings
    const okRes = runOrchestratorPreflight({
      projectsRootDir: tmpDir,
      minFreeDiskGb: 0.01,
      blenderInstalled: true,
      blenderVersion: "Blender 5.3.0",
      ffmpegInstalled: true,
      acpConnected: false,
      ttsConfigured: false,
      freeAssetProvidersEnabled: false,
      gpuBackendSummary: "CPU (safe default)",
      youtubeConnected: false
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.blockingErrors.length, 0);
    assert.ok(okRes.warnings.length >= 3);

    // Missing Blender -> preflight MUST FAIL
    const failRes = runOrchestratorPreflight({
      projectsRootDir: tmpDir,
      minFreeDiskGb: 0.01,
      blenderInstalled: false,
      ffmpegInstalled: true,
      acpConnected: true,
      ttsConfigured: true,
      freeAssetProvidersEnabled: true,
      gpuBackendSummary: "CPU",
      youtubeConnected: false
    });
    assert.equal(failRes.ok, false);
    assert.ok(failRes.blockingErrors.some((e) => e.includes("Blender")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Failure classifier accurately classifies network, credentials, QC rejection, GPU, disk, and optional stage failures", () => {
  const net = classifyOrchestratorFailure("idea_and_research", new Error("ETIMEDOUT fetch failed"));
  assert.equal(net.category, "retryable_network");
  assert.equal(net.retryable, true);

  const auth = classifyOrchestratorFailure("narration", new Error("HTTP 401 Invalid API key"));
  assert.equal(auth.category, "invalid_credentials");
  assert.equal(auth.retryable, false);

  const qc = classifyOrchestratorFailure("animation_inspection", new Error("Animation Inspection blocked final render: unresolved critical defects"));
  assert.equal(qc.category, "animation_quality_rejection");
  assert.equal(qc.retryable, false);
  assert.equal(qc.blocksCompletion, true);

  const gpu = classifyOrchestratorFailure("final_rendering", new Error("CUDA_ERROR_OUT_OF_MEMORY"));
  assert.equal(gpu.category, "gpu_initialization_failure");
  assert.equal(gpu.retryable, false);

  const assets = classifyOrchestratorFailure("asset_acquisition", new Error("No suitable model found"));
  assert.equal(assets.category, "insufficient_assets");
  assert.equal(assets.blocksCompletion, false);

  const yt = classifyOrchestratorFailure("optional_youtube_upload", new Error("Upload quota exceeded"));
  assert.equal(yt.category, "youtube_upload_failure");
  assert.equal(yt.blocksCompletion, false);
});

test("ProductionOrchestrator executes 13 stages with retries, skips optional failures, blocks on QC fail, resumes without duplicating work, and recovers on restart", async () => {
  const { tmpRoot, db, logger } = createTestDb();
  try {
    const executionCounts = new Map();
    let failInspectionOnce = true;
    let failNetworkOnce = true;

    const registry = new StageRegistry();
    for (const def of PRODUCTION_WORKFLOW_STAGES) {
      registry.register(def.id, async (ctx) => {
        executionCounts.set(def.id, (executionCounts.get(def.id) ?? 0) + 1);
        if (def.id === "idea_and_research" && failNetworkOnce) {
          failNetworkOnce = false;
          throw new Error("ETIMEDOUT transient network glitch");
        }
        if (def.id === "asset_acquisition") {
          throw new Error("All free asset providers offline — fallback to procedural");
        }
        if (def.id === "animation_inspection" && failInspectionOnce) {
          failInspectionOnce = false;
          throw new Error("Animation Inspection blocked final render: critical camera defect");
        }
        if (def.id === "optional_youtube_upload") {
          return { status: "skipped", notes: "YouTube not connected; local package complete." };
        }
        if (def.id === "video_assembly") {
          ctx.recordOutput("finalVideo", "/tmp/final_short.mp4");
        }
        return { status: "completed", notes: `${def.title} completed` };
      });
    }

    const orchestrator = new ProductionOrchestrator(db, logger, registry);
    const run = orchestrator.createRun("proj-123");

    // 1. First execution: idea_and_research retries transient network error; asset_acquisition skips cleanly; animation_inspection blocks before final_rendering!
    const failedRun = await orchestrator.executeRun(run.workflowId);
    assert.equal(failedRun.status, "failed");
    assert.equal(failedRun.currentStage, "animation_inspection");
    assert.equal(failedRun.stages.idea_and_research.status, "completed");
    assert.equal(executionCounts.get("idea_and_research"), 2, "Transient network error should have retried once");
    assert.equal(failedRun.stages.asset_acquisition.status, "skipped", "Optional asset stage must not fail run");
    assert.equal(failedRun.stages.final_rendering.status, "pending", "Final rendering must NOT run while inspection fails");

    // 2. Retry failed stages: must NOT re-run already completed earlier stages!
    const completedRun = await orchestrator.retryFailedStages(run.workflowId);
    assert.equal(completedRun.status, "completed");
    assert.equal(executionCounts.get("preparation"), 1, "Completed stage must not re-run on retry");
    assert.equal(executionCounts.get("blender_scene_construction"), 1, "Completed scene build must not re-run");
    assert.equal(completedRun.stages.final_rendering.status, "completed");
    assert.equal(completedRun.stages.final_quality_control.status, "completed");
    assert.equal(completedRun.stages.optional_youtube_upload.status, "skipped");
    assert.equal(completedRun.finalOutputPaths.finalVideo, "/tmp/final_short.mp4");

    // 3. Restart recovery marks interrupted running workflow as paused
    const crashedRun = orchestrator.createRun("proj-crash");
    crashedRun.status = "running";
    crashedRun.stages.preparation.status = "completed";
    crashedRun.stages.idea_and_research.status = "running";
    db.setJsonSetting("orchestratorWorkflowRuns", [completedRun, crashedRun]);

    const recoveredCount = orchestrator.recoverInterruptedRunsOnStartup();
    assert.equal(recoveredCount, 1);
    const afterRecovery = orchestrator.getRun(crashedRun.workflowId);
    assert.equal(afterRecovery?.status, "paused");
    assert.equal(afterRecovery?.stages.preparation.status, "completed");
    assert.equal(afterRecovery?.stages.idea_and_research.status, "pending");
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

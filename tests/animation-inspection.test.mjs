import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AutomationService } from "../dist-electron/main/main/automation/automationService.js";
import { createDefaultAutomationConfig } from "../dist-electron/main/main/automation/types.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AnimationInspectionService } from "../dist-electron/main/main/inspection/animationInspectionService.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

function createTestEnv(prefix = "sf-inspect-") {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Science",
    disableGpuHip: true,
    animationInspection: {
      previewResolutionPercent: 20,
      previewSamples: 2,
      samplingDensityFrames: 5,
      maxAutoRepairAttempts: 2,
      strictness: "standard",
      autoRepairEnabled: true,
      manualApprovalRequired: false,
      visualAiEnabled: true,
      generatePreviewClips: false
    }
  };
  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  return { tmpRoot, projectsRoot, db, pm, logger };
}

function buildTestBlend(blendPath, variant = "valid") {
  fs.mkdirSync(path.dirname(blendPath), { recursive: true });
  const py = `
import bpy, math, sys
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.render.resolution_x = 540
scene.render.resolution_y = 960
scene.render.fps = 30
scene.frame_start = 1
scene.frame_end = 30

# Studio light
light_data = bpy.data.lights.new(name="KeyLight", type="AREA")
light_data.energy = 80
light = bpy.data.objects.new(name="KeyLight", object_data=light_data)
light.location = (2.0, -2.5, 3.0)
scene.collection.objects.link(light)

# Camera
cam_data = bpy.data.cameras.new("MainCamera")
cam_data.lens = 50.0
cam_data.clip_start = 0.01
cam_data.clip_end = 100.0
cam = bpy.data.objects.new("MainCamera", cam_data)
cam.location = (0.0, -4.0, 0.8)
cam.rotation_euler = (math.radians(85.0), 0.0, 0.0)
scene.collection.objects.link(cam)
scene.camera = cam

# Hero cube with material
bpy.ops.mesh.primitive_cube_add(size=0.8, location=(0.0, 0.0, 0.5))
hero = bpy.context.active_object
hero.name = "HeroInstrument"
hero["sf_asset_id"] = "asset_hero_instrument"
mat = bpy.data.materials.new(name="StudioSteel")
mat.use_nodes = True
hero.data.materials.append(mat)
hero.location = (0.0, 0.0, 0.5)
hero.keyframe_insert(data_path="location", frame=1)
hero.location = (0.2, 0.0, 0.5)
hero.keyframe_insert(data_path="location", frame=30)

variant = sys.argv[-2]
if variant == "defective":
    # 1. Hidden throughout shot
    hero.hide_render = True
    hero.keyframe_insert(data_path="hide_render", frame=1)
    hero.keyframe_insert(data_path="hide_render", frame=30)
    # 2. Broken empty material slot
    hero.data.materials[0] = None
    # 3. Invalid camera clipping
    cam.data.clip_end = 0.05
elif variant == "scale_jump":
    hero.scale = (1.0, 1.0, 1.0)
    hero.keyframe_insert(data_path="scale", frame=1)
    hero.scale = (6.0, 6.0, 6.0)
    hero.keyframe_insert(data_path="scale", frame=15)
    hero.scale = (1.0, 1.0, 1.0)
    hero.keyframe_insert(data_path="scale", frame=30)
elif variant == "scientific_overlap":
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.12, location=(0.0, 0.0, 0.5))
    electron = bpy.context.active_object
    electron.name = "ElectronParticle"
    electron.data.materials.append(mat)

bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])
`;
  execFileSync(
    "/usr/bin/blender",
    ["--background", "--factory-startup", "--python-expr", py, "--", variant, blendPath],
    { stdio: "ignore" }
  );
}

function writeProductionJson(project, extraObjects = [], narration = "Inspecting the hero instrument.") {
  const pkg = {
    schemaVersion: "2.0.0",
    projectId: project.id,
    renderingSettings: { fps: 30, resolutionX: 540, resolutionY: 960, engine: "CYCLES" },
    sceneDescriptions: [
      {
        sceneNumber: 1,
        sectionId: "hook",
        durationSeconds: 1,
        narration,
        visualSummary: "Hero instrument close-up"
      }
    ],
    objectSpecifications: [
      {
        name: "HeroInstrument",
        role: "hero",
        geometryType: "beveled_box",
        dimensionsMeters: [0.8, 0.8, 0.8],
        positionMeters: [0, 0, 0.5],
        sceneNumbers: [1]
      },
      ...extraObjects
    ],
    animationTimings: [
      {
        sceneNumber: 1,
        startSecond: 0,
        endSecond: 1,
        startFrame: 1,
        endFrame: 30,
        durationSeconds: 1,
        actions: []
      }
    ]
  };
  fs.writeFileSync(path.join(project.workspacePath, "production.json"), JSON.stringify(pkg, null, 2), "utf8");
}

test("Valid scene passes CPU-only inspection, generates isolated previews/contact sheet, and honestly reports unavailable Visual AI", async () => {
  const { tmpRoot, db, pm, logger } = createTestEnv("sf-insp-valid-");
  try {
    const project = pm.createProject({
      name: "Valid Inspection Scene",
      topic: "Clean optical bench",
      category: "Science"
    });
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    buildTestBlend(blendPath, "valid");
    writeProductionJson(project);

    const service = new AnimationInspectionService({
      db,
      projectManager: pm,
      logger,
      workspaceRoot: path.resolve("."),
      getBlenderBinaryPath: () => "/usr/bin/blender",
      getFfmpegBinaryPath: () => "ffmpeg",
      acpClient: {
        supportsImagePrompt: () => ({
          supported: false,
          reason: "ACP disconnected in test"
        }),
        getStatus: () => ({ activeSessionId: null, status: "disconnected" }),
        sendMultimodalPrompt: async () => {
          throw new Error("Should never be called when unsupported");
        }
      }
    });

    const summary = await service.inspectProject({
      projectId: project.id,
      autoRepair: false,
      renderPreviews: true
    });

    assert.equal(summary.totalShots, 1);
    assert.equal(summary.passedShots, 1);
    assert.equal(summary.failedShots, 0);
    assert.equal(summary.canProceedToFinalRender, true);
    assert.equal(summary.visualAiAvailable, false);
    assert.equal(summary.shots[0].inspectionMethod, "deterministic_only");
    assert.equal(summary.shots[0].visualAiStatus, "unavailable");
    assert.equal(summary.shots[0].keyframePaths.length, 3);
    assert.ok(summary.shots[0].contactSheetPath && fs.existsSync(summary.shots[0].contactSheetPath));

    // Verify previews live strictly in 10_renders/inspection/ and NEVER touch 10_renders/frames/
    assert.ok(summary.shots[0].previewDir.includes(path.join("10_renders", "inspection")));
    const finalFramesDir = path.join(project.workspacePath, "10_renders", "frames");
    const finalFiles = fs.existsSync(finalFramesDir) ? fs.readdirSync(finalFramesDir) : [];
    assert.equal(finalFiles.length, 0, "Inspection must never write into 10_renders/frames/");
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Defective scene is detected, safely repaired with reversible checkpoints, passes reinspection, and supports rollback", async () => {
  const { tmpRoot, db, pm, logger } = createTestEnv("sf-insp-defect-");
  try {
    const project = pm.createProject({
      name: "Defective Scene Repair",
      topic: "Broken scene test",
      category: "Science"
    });
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    buildTestBlend(blendPath, "defective");
    writeProductionJson(project);

    // Allow 3 auto-repairs so all 3 injected critical defects (visibility, material, clipping) are repaired cleanly
    db.updateSettings({
      animationInspection: {
        previewResolutionPercent: 20,
        previewSamples: 2,
        samplingDensityFrames: 5,
        maxAutoRepairAttempts: 3,
        strictness: "standard",
        autoRepairEnabled: true,
        manualApprovalRequired: false,
        visualAiEnabled: false,
        generatePreviewClips: false
      }
    });

    const service = new AnimationInspectionService({
      db,
      projectManager: pm,
      logger,
      workspaceRoot: path.resolve("."),
      getBlenderBinaryPath: () => "/usr/bin/blender",
      getFfmpegBinaryPath: () => "ffmpeg"
    });

    // 1. Inspect without repair -> must FAIL and detect all 3 exact defects
    const before = await service.inspectProject({
      projectId: project.id,
      autoRepair: false,
      renderPreviews: false
    });
    assert.equal(before.canProceedToFinalRender, false);
    assert.equal(before.failedShots, 1);
    const codes = new Set(before.shots[0].issues.map((i) => i.code));
    assert.ok(codes.has("MISSING_VISIBILITY_KEYFRAME"), `Expected MISSING_VISIBILITY_KEYFRAME in ${[...codes]}`);
    assert.ok(codes.has("BROKEN_MATERIAL_ASSIGNMENT"), `Expected BROKEN_MATERIAL_ASSIGNMENT in ${[...codes]}`);
    assert.ok(codes.has("INVALID_CAMERA_CLIPPING"), `Expected INVALID_CAMERA_CLIPPING in ${[...codes]}`);

    // 2. Run inspection with automatic safe repair -> repairs all 3 defects & passes reinspection!
    const after = await service.inspectProject({
      projectId: project.id,
      autoRepair: true,
      renderPreviews: false
    });
    assert.equal(after.passedShots, 1, JSON.stringify(after.shots[0].issues));
    assert.equal(after.canProceedToFinalRender, true);
    assert.ok(after.shots[0].repairAttempts.length >= 1);
    assert.ok(after.shots[0].repairAttempts.every((r) => r.accepted && fs.existsSync(r.checkpointBlendPath)));

    // 3. Reject last repair -> restores checkpoint .blend cleanly
    const rolledBack = await service.rejectLastRepair({
      projectId: project.id,
      shotId: "shot-01"
    });
    assert.equal(rolledBack.shots[0].status, "FAIL", "Restoring checkpoint should bring back the pre-repair defect");
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Intentional scientific intersections are not falsely rejected, and Vision-capable ACP receives real PNG bytes", async () => {
  const { tmpRoot, db, pm, logger } = createTestEnv("sf-insp-sci-vai-");
  try {
    const project = pm.createProject({
      name: "Scientific Particle Pass-Through",
      topic: "Electron passing through tube",
      category: "Physics"
    });
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    buildTestBlend(blendPath, "scientific_overlap");
    writeProductionJson(
      project,
      [
        {
          name: "ElectronParticle",
          role: "particle",
          geometryType: "uv_sphere",
          dimensionsMeters: [0.2, 0.2, 0.2],
          positionMeters: [0, 0, 0.5],
          sceneNumbers: [1]
        }
      ],
      "An ionizing electron passes through the cutaway chamber."
    );

    let receivedImageBase64Len = 0;
    const mockedVisionAcp = {
      supportsImagePrompt: () => ({
        supported: true,
        reason: "Mocked multimodal ACP supports images"
      }),
      getStatus: () => ({ activeSessionId: "sess-vision", status: "connected" }),
      sendMultimodalPrompt: async (_sid, _text, images) => {
        assert.ok(images.length >= 1);
        assert.equal(images[0].mimeType, "image/png");
        receivedImageBase64Len = images[0].base64.length;
        return {
          stopReason: "end_turn",
          assistantText: JSON.stringify({
            issues: [
              {
                code: "VISUAL_LIGHTING_FLAT",
                severity: "warning",
                confidence: 0.8,
                explanation: "Key light contrast is slightly flat on the front face.",
                suggestedCorrection: "Increase rim light intensity slightly."
              }
            ]
          })
        };
      }
    };

    const service = new AnimationInspectionService({
      db,
      projectManager: pm,
      logger,
      workspaceRoot: path.resolve("."),
      getBlenderBinaryPath: () => "/usr/bin/blender",
      getFfmpegBinaryPath: () => "ffmpeg",
      acpClient: mockedVisionAcp
    });

    const summary = await service.inspectProject({
      projectId: project.id,
      autoRepair: false,
      renderPreviews: true
    });

    // Scientific particle overlap must NOT be flagged
    assert.equal(
      summary.shots[0].issues.some((i) => i.code === "UNEXPECTED_GEOMETRY_INTERSECTION"),
      false
    );
    // Vision AI received real PNG bytes and recorded its finding
    assert.ok(receivedImageBase64Len > 100, "Expected actual PNG base64 payload sent to Vision ACP");
    assert.equal(summary.shots[0].visualAiStatus, "completed");
    assert.equal(summary.shots[0].inspectionMethod, "deterministic_and_visual_ai");
    assert.ok(summary.shots[0].issues.some((i) => i.code === "VISUAL_LIGHTING_FLAT"));

    // Mark issue as intentionally designed -> status becomes PASS
    const visualIssue = summary.shots[0].issues.find((i) => i.code === "VISUAL_LIGHTING_FLAT");
    const updated = service.markIssueIntentional({
      projectId: project.id,
      shotId: "shot-01",
      issueId: visualIssue.id,
      reason: "Flat even studio lighting is intentional for scientific diagram readability."
    });
    assert.equal(updated.shots[0].status, "PASS");
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Restart recovery cleans interrupted jobs, and Full Automation blocks blender_full_render on unresolved failures", async () => {
  const { tmpRoot, projectsRoot, db, pm, logger } = createTestEnv("sf-insp-auto-");
  try {
    const project = pm.createProject({
      name: "Automation Gate Project",
      topic: "Automated inspection gate",
      category: "Science"
    });
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    buildTestBlend(blendPath, "scale_jump");
    writeProductionJson(project, [
      // Missing object that cannot be auto-repaired -> forces FAIL
      {
        name: "NonExistentRequiredGear",
        role: "mechanism",
        geometryType: "gear",
        dimensionsMeters: [0.5, 0.5, 0.2],
        positionMeters: [1, 0, 0.5],
        sceneNumbers: [1]
      }
    ]);

    // Simulate an interrupted job in SQLite before startup
    db.upsertInspectionJob({
      jobId: "insp-interrupted",
      projectId: project.id,
      status: "running",
      stage: "deterministic_inspect",
      currentShotId: "shot-01",
      percent: 40,
      message: "In progress before crash",
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null
    });

    const inspectionService = new AnimationInspectionService({
      db,
      projectManager: pm,
      logger,
      workspaceRoot: path.resolve("."),
      getBlenderBinaryPath: () => "/usr/bin/blender",
      getFfmpegBinaryPath: () => "ffmpeg"
    });

    const recoveredJobs = db.listInspectionJobs(project.id);
    assert.equal(recoveredJobs[0].status, "cancelled", "Interrupted job must recover cleanly on startup");

    let fullRenderCalled = false;
    const auto = new AutomationService({
      db,
      projectManager: pm,
      logger,
      getProjectsRootDir: () => projectsRoot,
      onProgress: () => {},
      animationInspectionService: inspectionService,
      contentService: {
        generateIdeas: async () => [],
        developIdeaToProject: () => ({ project, structure: [], bundle: {} }),
        runResearch: async () => ({}),
        generateScript: async () => ({}),
        generateStoryboard: async () => ({}),
        buildProductionPackage: () => ({})
      },
      blenderService: {
        getProjectStatus: () => ({ hasBlendFile: true, hasProductionJson: true }),
        generateScenes: async () => ({ hasBlendFile: true }),
        renderAnimation: async () => {
          fullRenderCalled = true;
          return { hasBlendFile: true };
        },
        cancelActiveJob: async () => {}
      },
      ttsService: {
        getProjectStatus: () => ({}),
        listVoices: async () => [],
        generateFullNarration: async () => ({}),
        cancelGeneration: () => {}
      },
      videoService: {
        getProjectStatus: async () => ({}),
        assembleFinalVideo: async () => ({}),
        cancelAssembly: async () => {}
      },
      thumbnailService: {
        getProjectStatus: () => ({}),
        generateThumbnailConcepts: async () => [],
        generateThumbnails: async () => ({}),
        generateYoutubeMetadata: async () => ({}),
        savePublishingPackage: () => ({}),
        cancelGeneration: async () => {}
      }
    });

    const cfg = createDefaultAutomationConfig();
    cfg.mode = "full_automation";
    auto.saveConfig(cfg);

    const fakeJob = {
      id: "job-gate-1",
      projectId: project.id,
      title: project.name,
      category: project.category,
      status: "running",
      currentStage: "blender_full_render"
    };

    // Must block final render because NonExistentRequiredGear is MISSING_OBJECT (unrepairable critical failure)
    await assert.rejects(
      () => auto.executeSingleStage(fakeJob, "blender_full_render"),
      /Animation Inspection blocked final render/i
    );
    assert.equal(fullRenderCalled, false, "Final render must NEVER start while critical inspection failures remain");

    const savedSummary = inspectionService.getSummary(project.id);
    assert.ok(savedSummary);
    assert.equal(savedSummary.canProceedToFinalRender, false);
    assert.ok(
      savedSummary.shots[0].repairAttempts.length <= 2,
      "Must respect maxAutoRepairAttempts=2 limit"
    );
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AutomationService } from "../dist-electron/main/main/automation/automationService.js";
import { createDefaultAutomationConfig } from "../dist-electron/main/main/automation/types.js";
import { BlenderService, isPngValid } from "../dist-electron/main/main/blender/blenderService.js";
import { AiContentService } from "../dist-electron/main/main/content/aiContentService.js";
import {
  BUILT_IN_STYLE_PRESETS,
  buildAssetRegistryFromStoryboard,
  createStyleBibleFromPreset,
  parseAndValidateDirectorResponse,
  synthesizeAnimationBlueprintFromStoryboard,
  validateAnimationBlueprint
} from "../dist-electron/main/main/content/animationDirector.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

const SAMPLE_PROJECT_DIR = path.resolve(
  "projects/how-one-invisible-particle-triggers-a-lightning--beb29823"
);
const SAMPLE_PROD_PATH = path.join(SAMPLE_PROJECT_DIR, "production.json");

function createTestEnv(prefix = "sf-anim-dir-") {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Science",
    disableGpuHip: true
  };
  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  return { tmpRoot, projectsRoot, db, pm, logger };
}

function loadSampleFixtures() {
  const pkg = JSON.parse(fs.readFileSync(SAMPLE_PROD_PATH, "utf8"));
  const storyboard = JSON.parse(
    fs.readFileSync(path.join(SAMPLE_PROJECT_DIR, "04_storyboard", "storyboard.json"), "utf8")
  );
  const research = JSON.parse(
    fs.readFileSync(path.join(SAMPLE_PROJECT_DIR, "01_research", "research.json"), "utf8")
  );
  const script = JSON.parse(
    fs.readFileSync(path.join(SAMPLE_PROJECT_DIR, "03_script", "script.json"), "utf8")
  );
  return { pkg, storyboard, research, script };
}

test("AI Animation Director: deterministic synthesis, asset continuity, and AI JSON parsing", () => {
  const { storyboard, research } = loadSampleFixtures();
  const fakeProject = {
    id: "fixture-proj",
    name: "Geiger Fixture",
    topic: "How a Geiger-Müller tube detects radiation",
    category: "Physics"
  };
  const styleBible = createStyleBibleFromPreset(BUILT_IN_STYLE_PRESETS[0]);
  const registry = buildAssetRegistryFromStoryboard({ projectId: fakeProject.id, storyboard });

  // Verify persistent asset registry assigns stable IDs and tracks multi-scene reuse
  assert.ok(registry.assets.length > 0, "Expected persistent assets");
  const ids = new Set(registry.assets.map((a) => a.assetId));
  assert.equal(ids.size, registry.assets.length, "Asset IDs must be unique");
  for (const asset of registry.assets) {
    assert.ok(asset.assetId.startsWith("asset_"), `Expected asset_ prefix: ${asset.assetId}`);
    assert.ok(asset.sceneNumbers.length >= 1, "Asset must record scene usage");
  }

  // Synthesize frame-accurate blueprint
  const blueprint = synthesizeAnimationBlueprintFromStoryboard({
    project: fakeProject,
    storyboard,
    research,
    styleBible,
    assetRegistry: registry
  });

  assert.equal(blueprint.shots.length, storyboard.scenes.length);
  assert.equal(blueprint.fps, 30);
  assert.equal(blueprint.validation.valid, true, JSON.stringify(blueprint.validation.errors));
  assert.equal(blueprint.approvalStatus, "draft");

  // Frame continuity check: shot[0] starts at 1, each shot[i].startFrame === shot[i-1].endFrame + 1
  assert.equal(blueprint.shots[0].startFrame, 1);
  for (let i = 1; i < blueprint.shots.length; i += 1) {
    assert.equal(
      blueprint.shots[i].startFrame,
      blueprint.shots[i - 1].endFrame + 1,
      `Expected contiguous frames between shot ${i} and ${i + 1}`
    );
  }
  assert.equal(blueprint.shots[blueprint.shots.length - 1].endFrame, blueprint.totalFrames);

  for (const shot of blueprint.shots) {
    assert.ok(shot.shotId.toLowerCase().startsWith("shot"));
    assert.ok(shot.requiredAssetIds.length > 0);
    assert.ok(shot.mustNeverHappen.length > 0);
    assert.ok(shot.physicalAndScientificConstraints.length > 0);
    assert.ok(shot.camera.lensMm >= 16 && shot.camera.lensMm <= 200);
    assert.ok(
      shot.scaleRepresentation === "literal_physical_scale" ||
        shot.scaleRepresentation === "explanatory_visualization"
    );
  }

  // Verify mocked AI Director parsed JSON response & strict validation
  const mockedAiParsed = {
    shots: blueprint.shots.map((s) => ({
      ...s,
      mainAction: `AI-directed: ${s.mainAction}`
    }))
  };
  const parsed = parseAndValidateDirectorResponse({
    rawParsed: mockedAiParsed,
    project: fakeProject,
    storyboard,
    research,
    styleBible,
    assetRegistry: registry
  });
  assert.equal(parsed.validation.valid, true, JSON.stringify(parsed.validation.errors));
  assert.ok(parsed.shots[0].mainAction.startsWith("AI-directed:"));

  // Verify malformed/empty AI response throws rather than silently succeeding
  assert.throws(
    () =>
      parseAndValidateDirectorResponse({
        rawParsed: { notShots: true },
        project: fakeProject,
        storyboard,
        research,
        styleBible,
        assetRegistry: registry
      }),
    /shots|blueprint/i
  );
});

test("Pre-Blender validator catches all 7 required error classes without silent fallback", () => {
  const { storyboard, research } = loadSampleFixtures();
  const fakeProject = {
    id: "fixture-proj",
    name: "Geiger Fixture",
    topic: "How a Geiger-Müller tube detects radiation",
    category: "Physics"
  };
  const styleBible = createStyleBibleFromPreset(BUILT_IN_STYLE_PRESETS[1]);
  const registry = buildAssetRegistryFromStoryboard({ projectId: fakeProject.id, storyboard });
  const validBp = synthesizeAnimationBlueprintFromStoryboard({
    project: fakeProject,
    storyboard,
    research,
    styleBible,
    assetRegistry: registry
  });

  // 1. MISSING_OBJECT_REFERENCE
  const bpMissingRef = structuredClone(validBp);
  bpMissingRef.shots[0].requiredAssetIds.push("asset_nonexistent_ghost");
  const r1 = validateAnimationBlueprint({ blueprint: bpMissingRef, assetRegistry: registry, styleBible });
  assert.equal(r1.valid, false);
  assert.ok(r1.errors.some((e) => e.code === "MISSING_OBJECT_REFERENCE"));

  // 2. INVALID_FRAME_RANGE
  const bpBadFrames = structuredClone(validBp);
  bpBadFrames.shots[0].endFrame = bpBadFrames.shots[0].startFrame - 5;
  const r2 = validateAnimationBlueprint({ blueprint: bpBadFrames, assetRegistry: registry, styleBible });
  assert.equal(r2.valid, false);
  assert.ok(r2.errors.some((e) => e.code === "INVALID_FRAME_RANGE"));

  // 3. CONFLICTING_OBJECT_POSITIONS (two solid non-cutaway/non-environment objects colliding)
  const bpConflictPos = structuredClone(validBp);
  bpConflictPos.shots[0].mainAction = "Place two separate solid instruments side by side on the bench";
  bpConflictPos.shots[0].secondaryMovement = "Subtle studio rim reflection";
  bpConflictPos.shots[0].visualPurpose = "Compare two separate solid instruments";
  const roleById = new Map(registry.assets.map((a) => [a.assetId, a.role]));
  const solidPlans = bpConflictPos.shots[0].objectPlans.filter((p) => {
    const r = roleById.get(p.assetId);
    return r !== "environment" && r !== "cutaway" && r !== "label";
  });
  assert.ok(solidPlans.length >= 2, "Expected at least 2 solid objects in shot 1");
  solidPlans[0].startPositionMeters = [1, 1, 1];
  solidPlans[0].endPositionMeters = [1, 1, 1];
  solidPlans[0].parentAssetId = null;
  solidPlans[1].startPositionMeters = [1, 1, 1];
  solidPlans[1].endPositionMeters = [1, 1, 1];
  solidPlans[1].parentAssetId = null;
  const r3 = validateAnimationBlueprint({ blueprint: bpConflictPos, assetRegistry: registry, styleBible });
  assert.equal(r3.valid, false);
  assert.ok(r3.errors.some((e) => e.code === "CONFLICTING_OBJECT_POSITIONS"));

  // 4. IMPOSSIBLE_ACTION_DEPENDENCY (self-parent + circular parent)
  const bpSelfParent = structuredClone(validBp);
  bpSelfParent.shots[0].objectPlans[0].parentAssetId = bpSelfParent.shots[0].objectPlans[0].assetId;
  const r4 = validateAnimationBlueprint({ blueprint: bpSelfParent, assetRegistry: registry, styleBible });
  assert.equal(r4.valid, false);
  assert.ok(r4.errors.some((e) => e.code === "IMPOSSIBLE_ACTION_DEPENDENCY"));

  const bpCircular = structuredClone(validBp);
  bpCircular.shots[0].objectPlans[0].parentAssetId = bpCircular.shots[0].objectPlans[1].assetId;
  bpCircular.shots[0].objectPlans[1].parentAssetId = bpCircular.shots[0].objectPlans[0].assetId;
  const r4b = validateAnimationBlueprint({ blueprint: bpCircular, assetRegistry: registry, styleBible });
  assert.equal(r4b.valid, false);
  assert.ok(r4b.errors.some((e) => e.code === "IMPOSSIBLE_ACTION_DEPENDENCY"));

  // 5. MISSING_CAMERA_INSTRUCTIONS
  const bpNoCam = structuredClone(validBp);
  bpNoCam.shots[0].camera.lensMm = 0;
  const r5 = validateAnimationBlueprint({ blueprint: bpNoCam, assetRegistry: registry, styleBible });
  assert.equal(r5.valid, false);
  assert.ok(r5.errors.some((e) => e.code === "MISSING_CAMERA_INSTRUCTIONS"));

  // 6. MISSING_SCENE_TRANSITION
  const bpNoTrans = structuredClone(validBp);
  bpNoTrans.shots[0].exitTransition = "";
  const r6 = validateAnimationBlueprint({ blueprint: bpNoTrans, assetRegistry: registry, styleBible });
  assert.equal(r6.valid, false);
  assert.ok(r6.errors.some((e) => e.code === "MISSING_SCENE_TRANSITION"));

  // 7. CONTINUITY_VIOLATION (shared asset teleports across non-cut continuous transition)
  const bpCont = structuredClone(validBp);
  if (bpCont.shots.length >= 2) {
    const sharedAssetId = bpCont.shots[0].objectPlans[0].assetId;
    const secondPlan = structuredClone(bpCont.shots[0].objectPlans[0]);
    secondPlan.startPositionMeters = [50, 50, 50];
    secondPlan.endPositionMeters = [50, 50, 50];
    secondPlan.startFrame = bpCont.shots[1].startFrame;
    secondPlan.endFrame = bpCont.shots[1].endFrame;
    bpCont.shots[1].requiredAssetIds = Array.from(
      new Set([...bpCont.shots[1].requiredAssetIds, sharedAssetId])
    );
    bpCont.shots[1].objectPlans = [
      secondPlan,
      ...bpCont.shots[1].objectPlans.filter((p) => p.assetId !== sharedAssetId)
    ];
    bpCont.shots[0].exitTransition = "Continuous unbroken camera glide";
    bpCont.shots[1].entryTransition = "Continuous unbroken camera glide";
    const r7 = validateAnimationBlueprint({ blueprint: bpCont, assetRegistry: registry, styleBible });
    assert.equal(r7.valid, false);
    assert.ok(r7.errors.some((e) => e.code === "CONTINUITY_VIOLATION"));
  }
});

test("Visual Style Presets CRUD, manual edit/approve flow, and Blender pre-gate", async () => {
  const { tmpRoot, projectsRoot, db, pm, logger } = createTestEnv("sf-anim-service-");
  try {
    const fakeAcp = {
      getRuntimeInfo: () => ({ status: "disconnected" }),
      ensureConnected: async () => {
        throw new Error("ACP offline in unit test");
      }
    };
    const contentService = new AiContentService(
      db,
      pm,
      fakeAcp,
      logger,
      () => projectsRoot,
      () => {}
    );
    const blenderService = new BlenderService(
      db,
      pm,
      logger,
      path.resolve("."),
      () => db.getSettings().blenderBinaryPath,
      () => {}
    );

    // Style presets: multiple built-in styles + save/delete custom preset
    const initialPresets = contentService.listVisualStylePresets();
    assert.ok(initialPresets.length >= 4, "Expected at least 4 distinct built-in style presets");
    const uniqueBackgrounds = new Set(initialPresets.map((p) => p.colorPalette.backgroundHex));
    assert.ok(uniqueBackgrounds.size >= 3, "Style presets must not hardcode a single visual style");

    const customPreset = {
      ...initialPresets[0],
      id: "custom-forensic-lab",
      presetId: "custom-forensic-lab",
      presetName: "Forensic Lab Custom",
      description: "Custom test preset",
      isBuiltIn: false,
      colorPalette: {
        ...initialPresets[0].colorPalette,
        backgroundHex: "#101820"
      }
    };
    const afterSave = contentService.saveVisualStylePreset(customPreset);
    assert.ok(afterSave.some((p) => p.id === "custom-forensic-lab"));
    const afterDelete = contentService.deleteVisualStylePreset("custom-forensic-lab");
    assert.ok(!afterDelete.some((p) => p.id === "custom-forensic-lab"));

    // Create project and seed storyboard + research + script
    const project = pm.createProject({
      name: "Geiger Blueprint Test",
      topic: "How a Geiger-Müller tube detects radiation",
      category: "Physics"
    });
    const { storyboard, research, script } = loadSampleFixtures();
    storyboard.projectId = project.id;
    research.projectId = project.id;
    script.projectId = project.id;
    db.saveProjectArtifact(project.id, "research", research);
    db.saveProjectArtifact(project.id, "script", script);
    db.saveProjectArtifact(project.id, "storyboard", storyboard);

    // Generate deterministic blueprint
    const generated = await contentService.generateAnimationBlueprint({
      projectId: project.id,
      stylePresetId: initialPresets[2].id,
      useAi: false
    });
    assert.equal(generated.blueprint.validation.valid, true);
    assert.equal(generated.blueprint.approvalStatus, "draft");
    assert.equal(generated.styleBible.presetId, initialPresets[2].id);

    // Verify files persisted on disk
    assert.ok(fs.existsSync(path.join(project.workspacePath, "05_scene_plans", "animation_blueprint.json")));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "05_scene_plans", "visual_style_bible.json")));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "06_assets", "asset_registry.json")));

    // Break blueprint manually -> approval must fail AND Blender pre-gate must block
    const broken = structuredClone(generated.blueprint);
    broken.shots[0].requiredAssetIds.push("asset_missing_xyz");
    const savedBroken = contentService.saveAnimationBlueprint(project.id, broken);
    assert.equal(savedBroken.validation.valid, false);
    assert.throws(
      () => contentService.approveAnimationBlueprint(project.id, true),
      /validation errors|MISSING_OBJECT_REFERENCE/i
    );

    // Sync broken blueprint into production.json and verify BlenderService rejects before spawning Blender
    const pkgBroken = contentService.buildProductionPackage(project.id);
    assert.ok(pkgBroken.animationBlueprint);
    await assert.rejects(
      () => blenderService.generateScenes({ projectId: project.id, device: "CPU" }),
      /validation failed|MISSING_OBJECT_REFERENCE/i
    );

    // Fix blueprint, save, approve, and verify approval persists
    const fixed = structuredClone(generated.blueprint);
    fixed.shots[0].mainAction = "Manually refined primary action";
    const savedFixed = contentService.saveAnimationBlueprint(project.id, fixed);
    assert.equal(savedFixed.validation.valid, true);
    const approved = contentService.approveAnimationBlueprint(project.id, true);
    assert.equal(approved.approvalStatus, "approved");
    assert.ok(approved.approvedAt);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("AutomationService generates and approves Animation Blueprint during production_package stage", async () => {
  const { tmpRoot, projectsRoot, db, pm, logger } = createTestEnv("sf-anim-auto-");
  try {
    const { storyboard, research, script } = loadSampleFixtures();
    const project = pm.createProject({
      name: "Automated Blueprint Project",
      topic: "How a Geiger-Müller tube detects radiation",
      category: "Physics"
    });
    storyboard.projectId = project.id;
    research.projectId = project.id;
    script.projectId = project.id;
    db.saveProjectArtifact(project.id, "research", research);
    db.saveProjectArtifact(project.id, "script", script);
    db.saveProjectArtifact(project.id, "storyboard", storyboard);

    const fakeAcp = {
      getRuntimeInfo: () => ({ status: "disconnected" }),
      ensureConnected: async () => {
        throw new Error("Offline");
      }
    };
    const contentService = new AiContentService(
      db,
      pm,
      fakeAcp,
      logger,
      () => projectsRoot,
      () => {}
    );

    const auto = new AutomationService({
      db,
      projectManager: pm,
      logger,
      getProjectsRootDir: () => projectsRoot,
      onProgress: () => {},
      contentService,
      blenderService: {
        getProjectStatus: () => ({ hasBlendFile: false, hasProductionJson: false }),
        generateScenes: async () => ({ hasBlendFile: true }),
        renderAnimation: async () => ({ hasBlendFile: true }),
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

    // Invoke production_package stage directly via internal executeStage helper
    const fakeJob = {
      id: "job-bp-test",
      projectId: project.id,
      topic: project.topic,
      category: project.category,
      status: "running",
      currentStage: "production_package"
    };
    const res = await auto.executeSingleStage(fakeJob, "production_package");
    assert.equal(res.recovered, false);
    assert.ok(res.notes.includes("blueprint"), `Expected blueprint note, got: ${res.notes}`);

    const bundle = db.getProjectContentBundle(project);
    assert.ok(bundle.animationBlueprint);
    assert.equal(bundle.animationBlueprint.validation.valid, true);
    assert.equal(bundle.animationBlueprint.approvalStatus, "approved");
    assert.ok(bundle.productionPackage?.animationBlueprint);
    assert.ok(bundle.productionPackage?.visualStyleBible);
    assert.ok(bundle.productionPackage?.assetRegistry);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Blender CPU-only integration: legacy compatibility + blueprint keyframes, asset IDs, and 1-frame CPU smoke render", async () => {
  const { tmpRoot, projectsRoot, db, pm, logger } = createTestEnv("sf-anim-blender-cpu-");
  try {
    const blenderService = new BlenderService(
      db,
      pm,
      logger,
      path.resolve("."),
      () => db.getSettings().blenderBinaryPath,
      () => {}
    );

    // 1. Legacy production.json (no animationBlueprint) still builds cleanly on CPU
    const legacyProject = pm.createProject({
      name: "Legacy Compat Project",
      topic: "Legacy Geiger Tube",
      category: "Physics"
    });
    const legacyPkg = JSON.parse(fs.readFileSync(SAMPLE_PROD_PATH, "utf8"));
    delete legacyPkg.animationBlueprint;
    delete legacyPkg.visualStyleBible;
    delete legacyPkg.assetRegistry;
    fs.writeFileSync(
      path.join(legacyProject.workspacePath, "production.json"),
      JSON.stringify(legacyPkg, null, 2),
      "utf8"
    );
    const legacyStatus = await blenderService.generateScenes({
      projectId: legacyProject.id,
      device: "CPU"
    });
    assert.equal(legacyStatus.hasBlendFile, true);

    // 2. Upgraded production.json WITH Animation Blueprint + Visual Style Bible + Asset Registry
    const upgradedProject = pm.createProject({
      name: "Blueprint CPU Project",
      topic: "Geiger Tube Blueprint",
      category: "Physics"
    });
    const { storyboard, research, script } = loadSampleFixtures();
    storyboard.projectId = upgradedProject.id;
    research.projectId = upgradedProject.id;
    script.projectId = upgradedProject.id;
    db.saveProjectArtifact(upgradedProject.id, "research", research);
    db.saveProjectArtifact(upgradedProject.id, "script", script);
    db.saveProjectArtifact(upgradedProject.id, "storyboard", storyboard);

    const fakeAcp = {
      getRuntimeInfo: () => ({ status: "disconnected" }),
      ensureConnected: async () => {
        throw new Error("Offline");
      }
    };
    const contentService = new AiContentService(
      db,
      pm,
      fakeAcp,
      logger,
      () => projectsRoot,
      () => {}
    );
    await contentService.generateAnimationBlueprint({
      projectId: upgradedProject.id,
      stylePresetId: BUILT_IN_STYLE_PRESETS[0].id,
      useAi: false
    });
    contentService.approveAnimationBlueprint(upgradedProject.id, true);
    contentService.buildProductionPackage(upgradedProject.id);

    const upStatus = await blenderService.generateScenes({
      projectId: upgradedProject.id,
      device: "CPU"
    });
    assert.equal(upStatus.hasBlendFile, true);
    assert.ok(upStatus.blendPath && fs.existsSync(upStatus.blendPath));

    // Inspect scene.blend in headless Blender to confirm persistent sf_asset_id, keyframes, and Style Bible exposure
    const inspectPy = `
import bpy, json
tagged = [o.get("sf_asset_id") for o in bpy.data.objects if o.get("sf_asset_id")]
cam = bpy.context.scene.camera or bpy.data.objects.get("MainCamera")
cam_has_action = bool(cam and cam.animation_data and cam.animation_data.action)
animated_objs = [o.name for o in bpy.data.objects if o.get("sf_asset_id") and o.animation_data and o.animation_data.action]
print("INSPECT_JSON:" + json.dumps({
    "taggedCount": len(tagged),
    "camName": cam.name if cam else None,
    "camHasAction": cam_has_action,
    "animatedCount": len(animated_objs),
    "exposure": float(bpy.context.scene.view_settings.exposure),
    "look": str(bpy.context.scene.view_settings.look)
}))
`;
    const inspectOut = execFileSync(
      "/usr/bin/blender",
      ["--background", upStatus.blendPath, "--python-expr", inspectPy],
      { encoding: "utf8" }
    );
    const line = inspectOut.split(/\r?\n/).find((l) => l.startsWith("INSPECT_JSON:"));
    assert.ok(line, `Expected INSPECT_JSON in Blender output:\n${inspectOut}`);
    const parsed = JSON.parse(line.slice("INSPECT_JSON:".length));
    assert.ok(parsed.taggedCount > 0, "Expected objects tagged with persistent sf_asset_id");
    assert.equal(parsed.camHasAction, true, "Expected animated SF_MainCamera action");
    assert.ok(parsed.animatedCount > 0, "Expected blueprint-animated objects with F-curve actions");

    // 3. Single-frame CPU smoke render (2 samples, 0.25 scale, frame 1 only — NO HIP)
    await blenderService.renderAnimation({
      projectId: upgradedProject.id,
      device: "CPU",
      engine: "CYCLES",
      samples: 2,
      resScale: 0.25,
      startFrame: 1,
      endFrame: 1
    });
    const frame1Path = path.join(
      upgradedProject.workspacePath,
      "10_renders",
      "frames",
      "frame_0001.png"
    );
    assert.equal(isPngValid(frame1Path), true, `Expected valid CPU smoke render PNG at ${frame1Path}`);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

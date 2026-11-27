import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  BlenderService,
  buildMissingFrameRanges,
  extractGpuErrorFromText,
  isPngValid,
  resolveDiscreteKfdIsolation
} from "../dist-electron/main/main/blender/blenderService.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

const SAMPLE_PROD_PATH = path.resolve(
  "projects/how-one-invisible-particle-triggers-a-lightning--beb29823/production.json"
);

test("Phase 3 BlenderService builds scenes, isolates scene visibility, renders previews/frames, rejects unsupported geometry, and supports cancellation", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p3-blender-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Science"
  };

  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);

  const progressEvents = [];
  const blender = new BlenderService(
    db,
    pm,
    logger,
    path.resolve("."),
    () => db.getSettings().blenderBinaryPath,
    (state) => progressEvents.push(state)
  );

  try {
    // 1. Compute device probe (RX 6900 XT HIP discrete GPU filtering)
    const compute = await blender.probeComputeDevices();
    assert.ok(["HIP", "CUDA", "OPTIX", "ONEAPI", "CPU"].includes(compute.backend));
    if (compute.backend === "HIP") {
      assert.equal(compute.gpuAvailable, true);
      assert.ok(compute.deviceName.includes("RX 6900 XT"), `Expected RX 6900 XT, got ${compute.deviceName}`);
      const discrete = compute.devices.filter((d) => d.name.includes("RX 6900 XT"));
      const apu = compute.devices.filter((d) => /processor|ryzen/i.test(d.name));
      assert.ok(discrete.some((d) => d.use === true), "Discrete RX 6900 XT should be enabled");
      assert.ok(apu.every((d) => d.use === false), "CPU / integrated APU HIP device must remain disabled");
    }

    // 2. Unsupported geometry test
    const badProject = pm.createProject({
      name: "Unsupported Geometry Test",
      topic: "Test unsupported geometry reporting",
      category: "Science"
    });
    const basePkg = JSON.parse(fs.readFileSync(SAMPLE_PROD_PATH, "utf8"));
    const badPkg = structuredClone(basePkg);
    badPkg.projectId = badProject.id;
    badPkg.objectSpecifications[0].geometryType = "unknown_alien_hyperdrive_widget";
    delete badPkg.objectSpecifications[0].localModelPath;
    if (badPkg.assetRegistry?.assets) {
      for (const a of badPkg.assetRegistry.assets) {
        if (a.objectName === badPkg.objectSpecifications[0].name) {
          a.localModelPath = null;
        }
      }
    }
    fs.writeFileSync(
      path.join(badProject.workspacePath, "production.json"),
      JSON.stringify(badPkg, null, 2),
      "utf8"
    );

    await assert.rejects(
      () => blender.generateScenes({ projectId: badProject.id, device: "AUTO" }),
      /Unsupported geometryType/
    );

    // 3. Full scene generation on real Phase 2 Geiger-Muller production.json
    const goodProject = pm.createProject({
      name: "How One Invisible Particle Triggers a Lightning Avalanche",
      topic: basePkg.videoMetadata.topic,
      category: "Science"
    });
    const goodPkg = structuredClone(basePkg);
    goodPkg.projectId = goodProject.id;
    // Clear external downloaded GLB paths so Phase 3 procedural geometry & sub-part rig checks are deterministic
    if (goodPkg.assetRegistry?.assets) {
      for (const a of goodPkg.assetRegistry.assets) {
        a.localModelPath = null;
      }
    }
    for (const spec of goodPkg.objectSpecifications ?? []) {
      delete spec.localModelPath;
    }
    fs.writeFileSync(
      path.join(goodProject.workspacePath, "production.json"),
      JSON.stringify(goodPkg, null, 2),
      "utf8"
    );

    const statusAfterGen = await blender.generateScenes({
      projectId: goodProject.id,
      device: "AUTO"
    });
    assert.equal(statusAfterGen.hasBlendFile, true);
    assert.ok(statusAfterGen.blendPath && fs.existsSync(statusAfterGen.blendPath));
    assert.ok(statusAfterGen.scriptPath && fs.existsSync(statusAfterGen.scriptPath));
    assert.ok(statusAfterGen.report);
    assert.equal(statusAfterGen.report.objectsBuilt.length, 24);
    assert.deepEqual(statusAfterGen.report.frameRange, { start: 1, end: 1200, fps: 30 });
    for (const col of [
      "Scene 1",
      "Scene 2",
      "Scene 3",
      "Scene 4",
      "Scene 5",
      "Scene 6",
      "Cameras",
      "Lights",
      "Shared Assets"
    ]) {
      assert.ok(statusAfterGen.report.collections.includes(col), `Missing collection ${col}`);
    }

    // 4. Verify scene visibility isolation & scene-relative -> global keyframes inside scene.blend
    const verifyOut = execFileSync(
      "/usr/bin/blender",
      [
        "--background",
        statusAfterGen.blendPath,
        "--python-expr",
        `
import bpy, json
sc = bpy.context.scene
sc.frame_set(75)
s1_housing_vis = not bpy.data.objects["handheld_geiger_housing"].hide_render
s1_argon_vis = not bpy.data.objects["argon_gas_atom_cluster"].hide_render
sc.frame_set(270)
s2_housing_vis = not bpy.data.objects["handheld_geiger_housing"].hide_render
s2_argon_vis = not bpy.data.objects["argon_gas_atom_cluster"].hide_render
needle = bpy.data.objects["analog_voltage_gauge_assembly_Needle"]
from bpy_extras import anim_utils
bag = anim_utils.action_get_channelbag_for_slot(needle.animation_data.action, needle.animation_data.action_slot)
needle_frames = sorted({round(kp.co.x) for fc in bag.fcurves if fc.data_path == "rotation_euler" for kp in fc.keyframe_points})
print("VERIFY:" + json.dumps({
  "s1_housing_vis": s1_housing_vis,
  "s1_argon_vis": s1_argon_vis,
  "s2_housing_vis": s2_housing_vis,
  "s2_argon_vis": s2_argon_vis,
  "needle_frames": needle_frames
}))
`
      ],
      { encoding: "utf8" }
    );
    const verifyLine = verifyOut.split(/\r?\n/).find((l) => l.startsWith("VERIFY:"));
    assert.ok(verifyLine, "Expected VERIFY output from Blender");
    const verified = JSON.parse(verifyLine.slice("VERIFY:".length));
    assert.equal(verified.s1_housing_vis, true);
    assert.equal(verified.s1_argon_vis, false);
    assert.equal(verified.s2_housing_vis, false);
    assert.equal(verified.s2_argon_vis, true);
    assert.ok(
      verified.needle_frames.every((f) => f >= 1021 && f <= 1200),
      `Expected Scene 6 global frames 1021..1200, got ${verified.needle_frames}`
    );

    // 5. Render 6 scene previews via isolated per-scene processes on CPU
    const statusAfterPrev = await blender.renderPreviews({
      projectId: goodProject.id,
      device: "CPU",
      engine: "CYCLES",
      samples: 4,
      resScale: 0.25
    });
    assert.equal(statusAfterPrev.previews.length, 6);
    for (const p of statusAfterPrev.previews) {
      assert.ok(p.dataUrl && p.dataUrl.startsWith("data:image/png;base64,"), `Scene ${p.sceneNumber} missing PNG dataUrl`);
      assert.ok(fs.statSync(p.path).size > 5000, `Scene ${p.sceneNumber} preview image too small`);
      assert.equal(p.usedGpu, false, `Scene ${p.sceneNumber} should render safely on CPU`);
      assert.equal(p.backend, "CPU");
      assert.equal(p.attempts, 1);
      assert.equal(p.failureReason, null);
    }

    // 6. Render animation frame slice (frames 1..2 on CPU to test multi-frame animation deterministically)
    const statusAfterAnim = await blender.renderAnimation({
      projectId: goodProject.id,
      device: "CPU",
      engine: "CYCLES",
      samples: 4,
      resScale: 0.25,
      startFrame: 1,
      endFrame: 2
    });
    assert.equal(statusAfterAnim.renderedFramesCount, 2);

    // 7. Job cancellation test (run on CPU so SIGTERM/SIGKILL never hits an active KFD GPU queue)
    const renderPromise = blender.renderAnimation({
      projectId: goodProject.id,
      device: "CPU",
      engine: "CYCLES",
      samples: 16,
      resScale: 0.5,
      startFrame: 1,
      endFrame: 20
    });
    await new Promise((r) => setTimeout(r, 400));
    await blender.cancelActiveJob();
    await assert.rejects(() => renderPromise, /cancelled/i);

    const jobs = db.listJobs(goodProject.id);
    assert.ok(jobs.some((j) => j.status === "completed"));
    assert.ok(jobs.some((j) => j.status === "cancelled"));
    assert.ok(progressEvents.length > 0);
  } finally {
    await blender.cancelActiveJob();
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Phase 3 BlenderService retries failed GPU preview scene and falls back to CPU only for that scene", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p3-fallback-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const mockBlender = path.join(tmpRoot, "mock-blender.mjs");

  const onePxPngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  fs.writeFileSync(
    mockBlender,
    `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const getArg = (flag) => {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
};
const sceneNum = Number(getArg("--scene-number"));
const device = getArg("--device");
const outputDir = getArg("--output-dir");

if (sceneNum === 2 && device !== "CPU") {
  console.error("HSA_STATUS_ERROR_MEMORY_FAULT: GPU memory access fault on scene 2");
  process.exit(1);
}

const pngPath = path.join(outputDir, \`scene_\${String(sceneNum).padStart(2, "0")}_f_001.png\`);
fs.writeFileSync(pngPath, Buffer.from("${onePxPngBase64}", "base64"));
const resPath = path.join(outputDir, \`scene_\${String(sceneNum).padStart(2, "0")}_result.json\`);
const usedGpu = device !== "CPU";
fs.writeFileSync(
  resPath,
  JSON.stringify({
    sceneNumber: sceneNum,
    frame: sceneNum * 100,
    path: pngPath,
    deviceUsed: usedGpu ? "HIP: AMD Radeon RX 6900 XT" : "CPU",
    backend: usedGpu ? "HIP" : "CPU",
    deviceName: usedGpu ? "AMD Radeon RX 6900 XT" : "CPU",
    usedGpu
  })
);
`,
    { mode: 0o755 }
  );

  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: mockBlender,
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Science"
  };

  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  const blender = new BlenderService(
    db,
    pm,
    logger,
    path.resolve("."),
    () => db.getSettings().blenderBinaryPath,
    () => {}
  );

  try {
    const project = pm.createProject({
      name: "Fallback Test",
      topic: "Per-scene GPU fallback test",
      category: "Science"
    });
    const basePkg = JSON.parse(fs.readFileSync(SAMPLE_PROD_PATH, "utf8"));
    const pkg = structuredClone(basePkg);
    pkg.projectId = project.id;
    pkg.animationTimings = pkg.animationTimings.slice(0, 3);
    pkg.sceneDescriptions = pkg.sceneDescriptions.slice(0, 3);
    fs.writeFileSync(path.join(project.workspacePath, "production.json"), JSON.stringify(pkg, null, 2));
    fs.mkdirSync(path.join(project.workspacePath, "07_blender"), { recursive: true });
    fs.writeFileSync(path.join(project.workspacePath, "07_blender", "scene.blend"), "dummy-blend");
    fs.writeFileSync(path.join(project.workspacePath, "07_blender", "generate_scene.py"), "# dummy");

    const status = await blender.renderPreviews({
      projectId: project.id,
      device: "AUTO",
      engine: "CYCLES",
      samples: 4,
      resScale: 0.25
    });

    assert.equal(status.previews.length, 3);
    const [p1, p2, p3] = status.previews;
    assert.equal(p1.usedGpu, true);
    assert.equal(p1.fallbackUsed, false);
    assert.equal(p1.attempts, 1);

    assert.equal(p2.usedGpu, false);
    assert.equal(p2.fallbackUsed, true);
    assert.equal(p2.deviceUsed, "CPU (fallback)");
    assert.equal(p2.attempts, 3);
    assert.match(p2.failureReason ?? "", /HSA_STATUS_ERROR_MEMORY_FAULT/);

    assert.equal(p3.usedGpu, true);
    assert.equal(p3.fallbackUsed, false);
    assert.equal(p3.attempts, 1);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Stage 6 GPU hardening: global HIP disable, crash/restart invalidation, frame preservation on GPU fallback, and KFD isolation", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-s6-gpu-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const mockBlender = path.join(tmpRoot, "mock-blender-anim.mjs");
  const validPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
  );

  fs.writeFileSync(
    mockBlender,
    `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const getArg = (flag) => {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
};
const mode = getArg("--mode");
const device = getArg("--device");
const outputDir = getArg("--output-dir");
const startFrame = Number(getArg("--start-frame") ?? 1);
const endFrame = Number(getArg("--end-frame") ?? 1);
const pngBytes = Buffer.from("${validPng.toString("base64")}", "base64");

if (mode === "preflight") {
  fs.mkdirSync(outputDir, { recursive: true });
  const p = path.join(outputDir, "preflight_64x64.png");
  fs.writeFileSync(p, pngBytes);
  console.log("SF_PREFLIGHT:" + JSON.stringify({ ok: true, backend: "HIP", deviceName: "Mock RX 6900 XT", hipRtEnabled: false }));
  process.exit(0);
}

if (mode === "render" && device !== "CPU") {
  fs.mkdirSync(outputDir, { recursive: true });
  // Simulate frames 1..2 succeeding, frame 3 corrupted mid-write, then KFD reset failure
  fs.writeFileSync(path.join(outputDir, "frame_0001.png"), pngBytes);
  fs.writeFileSync(path.join(outputDir, "frame_0002.png"), pngBytes);
  fs.writeFileSync(path.join(outputDir, "frame_0003.png"), Buffer.from("CORRUPT_PARTIAL"));
  console.error("amdgpu 0000:03:00.0: Queue preemption failed for queue with doorbell_id: 80004008");
  console.error("HSA_STATUS_ERROR_MEMORY_FAULT: simulated GPU hang at frame 3");
  process.exit(1);
}

if (mode === "render" && device === "CPU") {
  fs.mkdirSync(outputDir, { recursive: true });
  for (let f = startFrame; f <= endFrame; f++) {
    fs.writeFileSync(path.join(outputDir, \`frame_\${String(f).padStart(4, "0")}.png\`), pngBytes);
  }
  fs.writeFileSync(path.join(outputDir, "cpu_ranges.log"), \`\${startFrame}-\${endFrame}\\n\`, { flag: "a" });
  process.exit(0);
}
process.exit(0);
`,
    { mode: 0o755 }
  );

  // Unit checks for helpers
  assert.match(
    extractGpuErrorFromText("normal line\nQueue preemption failed for queue with doorbell_id: 80004008\n") ?? "",
    /Queue preemption failed/
  );
  assert.deepEqual(buildMissingFrameRanges(new Set([1, 2]), 1, 5), [{ start: 3, end: 5 }]);

  const kfdIso = resolveDiscreteKfdIsolation();
  if (fs.existsSync("/sys/class/kfd/kfd/topology/nodes/2")) {
    assert.equal(kfdIso.rocrVisibleDevices, "0");
    assert.equal(kfdIso.detectedApuSkipped, true);
  }

  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: mockBlender,
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Science",
    disableGpuHip: false,
    enableHipRt: false
  });
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  const blender = new BlenderService(
    db,
    pm,
    logger,
    path.resolve("."),
    () => db.getSettings().blenderBinaryPath,
    () => {}
  );

  try {
    const project = pm.createProject({
      name: "Stage 6 Fallback Project",
      topic: "GPU fallback & recovery test",
      category: "Science"
    });
    const basePkg = JSON.parse(fs.readFileSync(SAMPLE_PROD_PATH, "utf8"));
    const pkg = structuredClone(basePkg);
    pkg.projectId = project.id;
    fs.writeFileSync(path.join(project.workspacePath, "production.json"), JSON.stringify(pkg, null, 2));
    fs.mkdirSync(path.join(project.workspacePath, "07_blender"), { recursive: true });
    fs.writeFileSync(path.join(project.workspacePath, "07_blender", "scene.blend"), "dummy-blend");
    fs.writeFileSync(path.join(project.workspacePath, "07_blender", "generate_scene.py"), "# dummy");

    // 1. Simulated interrupted GPU job recovered on startup locks GPU until preflight
    db.createJob({
      id: "crashed-gpu-job",
      projectId: project.id,
      stage: "blender_render",
      status: "running",
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    db.setJsonSetting("gpuActiveRunMarker", {
      jobId: "crashed-gpu-job",
      projectId: project.id,
      mode: "render",
      device: "GPU",
      startedAt: new Date().toISOString()
    });
    blender.recoverInterruptedGpuStateOnStartup();
    const healthAfterCrash = blender.getGpuHealth();
    assert.equal(healthAfterCrash.status, "interrupted");
    assert.equal(healthAfterCrash.requiresPreflight, true);
    const crashedJobRow = db.listJobs(project.id).find((j) => j.id === "crashed-gpu-job");
    assert.equal(crashedJobRow?.status, "failed");

    // Forcing GPU while interrupted must reject cleanly
    await assert.rejects(
      () =>
        blender.renderAnimation({
          projectId: project.id,
          device: "GPU",
          startFrame: 1,
          endFrame: 4
        }),
      /interrupted/i
    );

    // 2. Preflight clears interrupted lock -> healthy
    const preflighted = await blender.runGpuPreflight();
    assert.equal(preflighted.status, "healthy");
    assert.equal(preflighted.requiresPreflight, false);

    // 3. GPU renderAnimation failure preserves valid frames 1..2, removes corrupt frame 3, falls back to CPU for 3..5, and marks GPU failed
    const statusAfterFallback = await blender.renderAnimation({
      projectId: project.id,
      device: "AUTO",
      startFrame: 1,
      endFrame: 5
    });
    assert.equal(statusAfterFallback.renderedFramesCount, 5);
    const framesDir = statusAfterFallback.framesDir;
    for (let f = 1; f <= 5; f++) {
      assert.equal(isPngValid(path.join(framesDir, `frame_${String(f).padStart(4, "0")}.png`)), true);
    }
    const cpuRanges = fs.readFileSync(path.join(framesDir, "cpu_ranges.log"), "utf8").trim();
    assert.equal(cpuRanges, "3-5");
    assert.equal(blender.getGpuHealth().status, "failed");

    // 4. Global disableGpuHip blocks GPU completely and returns CPU probe
    db.updateSettings({ disableGpuHip: true });
    assert.equal(blender.getGpuHealth().status, "disabled");
    const probeDisabled = await blender.probeComputeDevices();
    assert.equal(probeDisabled.backend, "CPU");
    assert.equal(probeDisabled.gpuAvailable, false);
    await assert.rejects(
      () =>
        blender.renderAnimation({
          projectId: project.id,
          device: "GPU",
          startFrame: 1,
          endFrame: 2
        }),
      /globally disabled/i
    );
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

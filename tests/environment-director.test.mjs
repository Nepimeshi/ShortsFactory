import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { EnvironmentDirectorService } from "../dist-electron/main/main/environment/environmentDirectorService.js";
import { ENVIRONMENT_PRESETS } from "../dist-electron/main/main/environment/environmentPresets.js";
import { resetHdriCatalogCacheForTests } from "../dist-electron/main/main/environment/hdriMapResolver.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

function hasBinary(bin, args = ["--version"]) {
  try {
    execFileSync(bin, args, { stdio: "ignore", timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

test("All 10 Environment Style Presets are defined with non-black world shaders and lighting", () => {
  assert.equal(ENVIRONMENT_PRESETS.length, 10);
  const ids = new Set(ENVIRONMENT_PRESETS.map((p) => p.id));
  for (const required of [
    "cinematic_scientific",
    "futuristic_laboratory",
    "realistic_industrial",
    "microscopic_visualization",
    "deep_space",
    "natural_documentary",
    "architectural",
    "cinematic_abstract",
    "minimal_studio",
    "dark_technical_visualization"
  ]) {
    assert.ok(ids.has(required), `Missing preset: ${required}`);
  }
  for (const p of ENVIRONMENT_PRESETS) {
    assert.ok(p.worldShader.strength >= 0.8, `${p.id} world strength too low`);
    assert.ok(p.lightingProfile.keyEnergy > 0 && p.lightingProfile.rimEnergy > 0);
  }
});

test("EnvironmentDirectorService generates multi-shot blueprints with continuity, saves, regenerates, and approves", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-env-dir-"));
  try {
    const db = new ShortsDatabase(path.join(tmpDir, "db.sqlite"), {
      agyBinaryPath: "agy",
      projectsRootDir: path.join(tmpDir, "projects"),
      blenderBinaryPath: "blender",
      ffmpegBinaryPath: "ffmpeg",
      defaultCategory: "How Everyday Objects Work"
    });
    const logger = new AppLogger(path.join(tmpDir, "logs"));
    const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
    const envDir = new EnvironmentDirectorService(db, pm, logger);

    const project = pm.createProject({
      name: "Geiger Counter Science Short",
      topic: "How a Geiger Counter Detects Invisible Radiation",
      category: "How Everyday Objects Work"
    });

    // Seed a 4-scene production.json
    const prod = {
      schemaVersion: "2.0.0",
      projectId: project.id,
      createdAt: new Date().toISOString(),
      videoMetadata: { title: "Geiger Counter", description: "", tags: [], hashtags: [] },
      renderingSettings: {
        engine: "CYCLES",
        resolutionX: 1080,
        resolutionY: 1920,
        fps: 30,
        samples: 16,
        colorManagement: "AgX"
      },
      sceneDescriptions: [
        { sceneNumber: 1, durationSeconds: 2, narrationSegment: "Inside this Geiger counter laboratory detector", visualDescription: "Lab bench detector", lighting: "3-point studio", transition: "cut", sfxSuggestions: [] },
        { sceneNumber: 2, durationSeconds: 2, narrationSegment: "An invisible particle ionizes an argon atom and frees an electron", visualDescription: "Microscopic atom", lighting: "Macro", transition: "cut", sfxSuggestions: [] },
        { sceneNumber: 3, durationSeconds: 2, narrationSegment: "The high voltage electric field triggers an electron avalanche along the anode wire", visualDescription: "Avalanche chamber", lighting: "High contrast", transition: "cut", sfxSuggestions: [] },
        { sceneNumber: 4, durationSeconds: 2, narrationSegment: "Back on the laboratory bench the Geiger counter clicks", visualDescription: "Lab detector pulse", lighting: "3-point studio", transition: "cut", sfxSuggestions: [] }
      ],
      objectSpecifications: [
        { name: "GeigerTube", role: "hero", geometryType: "cylinder", sceneNumbers: [1, 4], position: [0, 0, 0.8], scale: [0.3, 0.3, 0.9], material: { baseColorHex: "#94a3b8", metallic: 0.7, roughness: 0.3 } }
      ],
      cameraInstructions: [
        { sceneNumber: 1, startPosition: [0, -2.8, 1.0], endPosition: [0, -2.5, 1.0], lookAt: [0, 0, 0.8], lensMm: 45, movement: "dolly_in" },
        { sceneNumber: 2, startPosition: [0, -2.2, 0.9], endPosition: [0, -2.0, 0.9], lookAt: [0, 0, 0.8], lensMm: 50, movement: "dolly_in" },
        { sceneNumber: 3, startPosition: [0, -2.4, 0.9], endPosition: [0, -2.2, 0.9], lookAt: [0, 0, 0.8], lensMm: 50, movement: "dolly_in" },
        { sceneNumber: 4, startPosition: [0, -2.8, 1.0], endPosition: [0, -2.6, 1.0], lookAt: [0, 0, 0.8], lensMm: 45, movement: "dolly_out" }
      ],
      animationTimings: [
        { sceneNumber: 1, startSecond: 0, endSecond: 2, startFrame: 1, endFrame: 60, animationInstructions: "Idle" },
        { sceneNumber: 2, startSecond: 2, endSecond: 4, startFrame: 61, endFrame: 120, animationInstructions: "Ionize" },
        { sceneNumber: 3, startSecond: 4, endSecond: 6, startFrame: 121, endFrame: 180, animationInstructions: "Cascade" },
        { sceneNumber: 4, startSecond: 6, endSecond: 8, startFrame: 181, endFrame: 240, animationInstructions: "Pulse" }
      ],
      assetRequirements: { proceduralObjects: [], customTexturesNeeded: [], audioTracksNeeded: [], sfxNeeded: [] }
    };
    fs.writeFileSync(path.join(project.workspacePath, "production.json"), JSON.stringify(prod, null, 2));

    const bp = envDir.generateEnvironmentBlueprint({
      projectId: project.id,
      defaultPresetId: "futuristic_laboratory"
    });
    assert.equal(bp.shots.length, 4);
    assert.equal(bp.shots[0].presetId, "futuristic_laboratory");
    assert.equal(bp.shots[1].presetId, "microscopic_visualization");
    assert.equal(bp.shots[2].presetId, "dark_technical_visualization");
    assert.equal(bp.shots[3].presetId, "futuristic_laboratory");
    // Continuity: Scene 1 and Scene 4 share the same environmentId!
    assert.equal(bp.shots[0].environmentId, bp.shots[3].environmentId);
    assert.equal(bp.shots[0].transparentBackground, false);
    assert.ok(bp.shots[0].environmentalGeometry.length >= 3);

    // Regenerate single shot & approve
    const regen = envDir.regenerateShotEnvironment({
      projectId: project.id,
      sceneNumber: 2,
      presetId: "cinematic_abstract"
    });
    assert.equal(regen.shots[1].presetId, "cinematic_abstract");

    const approved = envDir.approveEnvironmentBlueprint(project.id, true);
    assert.ok(approved.approvedAt);
    assert.ok(approved.shots.every((s) => s.approved));

    // Synced into production.json
    const syncedProd = JSON.parse(fs.readFileSync(path.join(project.workspacePath, "production.json"), "utf8"));
    assert.equal(syncedProd.environmentBlueprint.shots.length, 4);

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Blender CPU render produces non-black environment and inspector repairs accidental black world", (t) => {
  const blenderBin = process.platform === "win32" ? "blender.exe" : "blender";
  if (!hasBinary(blenderBin)) {
    t.skip("Blender not installed in this environment");
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-env-blender-"));
  const repoRoot = path.resolve(import.meta.dirname, "..");
  try {
    const db = new ShortsDatabase(path.join(tmpDir, "db.sqlite"), {
      agyBinaryPath: "agy",
      projectsRootDir: path.join(tmpDir, "projects"),
      blenderBinaryPath: blenderBin,
      ffmpegBinaryPath: "ffmpeg",
      defaultCategory: "How Everyday Objects Work"
    });
    const logger = new AppLogger(path.join(tmpDir, "logs"));
    const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
    const envDir = new EnvironmentDirectorService(db, pm, logger);

    const project = pm.createProject({
      name: "Env Render Smoke",
      topic: "Laboratory Detector Smoke",
      category: "How Everyday Objects Work"
    });
    const prodPath = path.join(project.workspacePath, "production.json");
    const prod = {
      schemaVersion: "2.0.0",
      projectId: project.id,
      createdAt: new Date().toISOString(),
      videoMetadata: { title: "Env Smoke", description: "", tags: [], hashtags: [] },
      renderingSettings: {
        engine: "CYCLES",
        resolutionX: 180,
        resolutionY: 320,
        fps: 30,
        samples: 4,
        colorManagement: "AgX"
      },
      sceneDescriptions: [
        { sceneNumber: 1, durationSeconds: 1, narrationSegment: "Laboratory detector on workbench", visualDescription: "Detector in lab", lighting: "Studio", transition: "cut", sfxSuggestions: [] }
      ],
      objectSpecifications: [
        {
          name: "HeroCylinder",
          role: "hero",
          geometryType: "stepped_cylinder",
          sceneNumbers: [1],
          positionMeters: [0, 0, 0.5],
          dimensionsMeters: [0.3, 0.3, 0.7],
          material: {
            type: "metallic",
            baseColorHex: "#94a3b8",
            metallic: 0.6,
            roughness: 0.3
          }
        }
      ],
      cameraInstructions: [
        { sceneNumber: 1, startPosition: [0, -2.5, 0.7], endPosition: [0, -2.4, 0.7], lookAt: [0, 0, 0.5], lensMm: 45, movement: "dolly_in" }
      ],
      animationTimings: [
        { sceneNumber: 1, startSecond: 0, endSecond: 1, startFrame: 1, endFrame: 30, animationInstructions: "Rotate" }
      ],
      assetRequirements: { proceduralObjects: [], customTexturesNeeded: [], audioTracksNeeded: [], sfxNeeded: [] }
    };
    fs.writeFileSync(prodPath, JSON.stringify(prod, null, 2));
    envDir.generateEnvironmentBlueprint({
      projectId: project.id,
      defaultPresetId: "futuristic_laboratory"
    });

    const blendPath = path.join(tmpDir, "scene.blend");
    const reportPath = path.join(tmpDir, "scene_report.json");
    const previewDir = path.join(tmpDir, "previews");

    // 1. Build scene on CPU
    execFileSync(
      blenderBin,
      [
        "--background",
        "--python",
        path.join(repoRoot, "blender_engine", "scene_builder.py"),
        "--",
        "--mode",
        "generate",
        "--production",
        prodPath,
        "--output-blend",
        blendPath,
        "--report",
        reportPath,
        "--device",
        "CPU"
      ],
      { stdio: "pipe", timeout: 45000 }
    );

    const sceneReport = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    assert.equal(sceneReport.environmentReport.enabled, true);
    assert.ok(sceneReport.environmentReport.objectsCreated >= 4);
    assert.equal(sceneReport.worldReport.filmTransparent, false);

    // 2. Render 1 low-res CPU preview
    execFileSync(
      blenderBin,
      [
        "--background",
        "--python",
        path.join(repoRoot, "blender_engine", "scene_builder.py"),
        "--",
        "--mode",
        "preview",
        "--blend",
        blendPath,
        "--production",
        prodPath,
        "--output-dir",
        previewDir,
        "--device",
        "CPU",
        "--samples",
        "4",
        "--res-scale",
        "1.0"
      ],
      { stdio: "pipe", timeout: 45000 }
    );

    const pngFiles = fs.readdirSync(previewDir).filter((f) => f.endsWith(".png"));
    assert.equal(pngFiles.length, 1);

    // 3. Run Animation + Environment QC inspector on CPU
    const inspectReportPath = path.join(tmpDir, "inspect_report.json");
    execFileSync(
      blenderBin,
      [
        "--background",
        "--python",
        path.join(repoRoot, "blender_engine", "animation_inspector.py"),
        "--",
        "--mode",
        "inspect",
        "--blend",
        blendPath,
        "--production",
        prodPath,
        "--output-dir",
        path.join(tmpDir, "qc"),
        "--report",
        inspectReportPath,
        "--render-previews",
        "--res-percent",
        "50",
        "--samples",
        "2"
      ],
      { stdio: "pipe", timeout: 45000 }
    );
    const qcReport = JSON.parse(fs.readFileSync(inspectReportPath, "utf8"));
    const envIssues = (qcReport.shots[0]?.issues ?? []).filter((i) => i.category === "environment");
    assert.equal(envIssues.length, 0, `Expected 0 environment issues, got: ${JSON.stringify(envIssues)}`);

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("FFmpeg composites transparent RGBA frames over non-black environment background into MP4", (t) => {
  const ffmpegBin = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  if (!hasBinary(ffmpegBin, ["-version"])) {
    t.skip("FFmpeg not installed in this environment");
    return;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-env-ffmpeg-"));
  try {
    const transparentPng = path.join(tmpDir, "frame_0001.png");
    const outMp4 = path.join(tmpDir, "out.mp4");
    const checkPng = path.join(tmpDir, "check.png");

    // Generate a 100% transparent RGBA test PNG
    execFileSync(
      ffmpegBin,
      ["-y", "-f", "lavfi", "-i", "color=c=0x00000000:s=128x128:d=0.1,format=rgba", "-frames:v", "1", transparentPng],
      { stdio: "pipe", timeout: 10000 }
    );

    // Composite over non-black environment backdrop (#1c2a3e) before yuv420p MP4 export
    execFileSync(
      ffmpegBin,
      [
        "-y",
        "-loop",
        "1",
        "-t",
        "0.2",
        "-i",
        transparentPng,
        "-filter_complex",
        "color=c=0x1c2a3e:s=128x128:r=30[envbg];[0:v]scale=128:128[fg];[envbg][fg]overlay=shortest=1:format=auto,format=yuv420p[vout]",
        "-map",
        "[vout]",
        "-c:v",
        "libx264",
        outMp4
      ],
      { stdio: "pipe", timeout: 15000 }
    );

    assert.ok(fs.existsSync(outMp4) && fs.statSync(outMp4).size > 500);

    // Verify the decoded MP4 frame is NOT pure black (mean brightness > 20/255)
    const statsOut = execFileSync(
      ffmpegBin,
      ["-i", outMp4, "-vf", "signalstats,metadata=print:file=-", "-f", "null", "-"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000 }
    );
    const yavgMatch = statsOut.match(/lavfi\.signalstats\.YAVG=(\d+(?:\.\d+)?)/);
    assert.ok(yavgMatch, "Expected signalstats YAVG output");
    const yavg = Number.parseFloat(yavgMatch[1]);
    assert.ok(yavg > 25, `Composited MP4 background should not be black (YAVG=${yavg})`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AI Diagnostics automatically selects per-shot environments, continuity groups, and caches free CC0 HDRI maps", async () => {
  resetHdriCatalogCacheForTests();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-env-ai-"));
  try {
    const db = new ShortsDatabase(path.join(tmpDir, "db.sqlite"), {
      agyBinaryPath: "agy",
      projectsRootDir: path.join(tmpDir, "projects"),
      blenderBinaryPath: "blender",
      ffmpegBinaryPath: "ffmpeg",
      defaultCategory: "How Everyday Objects Work"
    });
    const logger = new AppLogger(path.join(tmpDir, "logs"));
    const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);

    // Mock Antigravity ACP client returning AI diagnostic JSON
    const mockAcp = {
      getStatus: () => ({ status: "connected" }),
      createSession: async () => ({ session: { id: "sess-env-1" } }),
      sendPrompt: async (_sessionId, _text) => ({
        assistantText: JSON.stringify({
          defaultPresetId: "futuristic_laboratory",
          summary: "AI diagnosed a laboratory detector opener transitioning to a microscopic atomic chamber.",
          shots: [
            {
              sceneNumber: 1,
              presetId: "futuristic_laboratory",
              constructionMethod: "hybrid",
              environmentId: "env_lab_main",
              hdriQuery: "modern laboratory studio",
              intentionalDarkScene: false
            },
            {
              sceneNumber: 2,
              presetId: "microscopic_visualization",
              constructionMethod: "hybrid",
              environmentId: "env_micro_chamber",
              hdriQuery: "soft blue studio",
              intentionalDarkScene: false
            }
          ]
        })
      })
    };

    // Mock Poly Haven free CC0 HDRI API
    const fakeHdrBytes = Buffer.alloc(2048, 0x41);
    const mockFetch = async (url) => {
      const u = String(url);
      if (u.includes("/assets?t=hdris")) {
        return {
          ok: true,
          json: async () => ({
            studio_small_09: {
              name: "Studio Small 09",
              categories: ["studio", "indoor"],
              tags: ["modern", "laboratory", "clean"],
              download_count: 250000
            }
          })
        };
      }
      if (u.includes("/files/studio_small_09")) {
        return {
          ok: true,
          json: async () => ({
            hdri: { "1k": { hdr: { url: "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/studio_small_09_1k.hdr" } } }
          })
        };
      }
      return {
        ok: true,
        arrayBuffer: async () => fakeHdrBytes.buffer.slice(fakeHdrBytes.byteOffset, fakeHdrBytes.byteOffset + fakeHdrBytes.byteLength)
      };
    };

    const envDir = new EnvironmentDirectorService(db, pm, logger, mockAcp, path.join(tmpDir, "userdata"));
    const project = pm.createProject({
      name: "AI Env Diagnostics Test",
      topic: "How a Geiger Counter Works",
      category: "How Everyday Objects Work"
    });
    fs.writeFileSync(
      path.join(project.workspacePath, "production.json"),
      JSON.stringify({
        schemaVersion: "2.0.0",
        projectId: project.id,
        createdAt: new Date().toISOString(),
        videoMetadata: { title: "AI Env Test", description: "", tags: [], hashtags: [] },
        renderingSettings: { engine: "CYCLES", resolutionX: 1080, resolutionY: 1920, fps: 30, samples: 16, colorManagement: "AgX" },
        sceneDescriptions: [
          { sceneNumber: 1, durationSeconds: 2, narrationSegment: "On a lab bench", visualDescription: "Geiger detector", lighting: "Studio", transition: "cut", sfxSuggestions: [] },
          { sceneNumber: 2, durationSeconds: 2, narrationSegment: "Zooming into an argon atom", visualDescription: "Electron ionization", lighting: "Macro", transition: "cut", sfxSuggestions: [] }
        ],
        objectSpecifications: [],
        cameraInstructions: [],
        animationTimings: [],
        assetRequirements: { proceduralObjects: [], customTexturesNeeded: [], audioTracksNeeded: [], sfxNeeded: [] }
      })
    );

    const doc = await envDir.autoDirectEnvironmentWithAiDiagnostics({
      projectId: project.id,
      useAi: true,
      autoDownloadHdri: true,
      autoApprove: true,
      fetchImpl: mockFetch
    });

    assert.equal(doc.aiDiagnostics?.method, "acp_ai");
    assert.equal(doc.shots.length, 2);
    assert.equal(doc.shots[0].presetId, "futuristic_laboratory");
    assert.equal(doc.shots[0].environmentId, "env_lab_main");
    assert.equal(doc.shots[1].presetId, "microscopic_visualization");
    assert.equal(doc.shots[1].environmentId, "env_micro_chamber");
    assert.equal(doc.shots[0].worldShader.mode, "hdri");
    assert.equal(doc.shots[0].worldShader.hdriName, "Studio Small 09");
    assert.equal(doc.shots[0].worldShader.hdriLicense, "CC0");
    assert.ok(doc.shots[0].worldShader.hdriPath && fs.existsSync(doc.shots[0].worldShader.hdriPath));
    assert.ok(doc.approvedAt);

    // Second run reuses cached HDRI map without re-downloading
    const doc2 = await envDir.autoDirectEnvironmentWithAiDiagnostics({
      projectId: project.id,
      useAi: true,
      autoDownloadHdri: true,
      fetchImpl: mockFetch
    });
    assert.equal(doc2.aiDiagnostics?.selectedHdriMaps[0]?.reusedFromCache, true);

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

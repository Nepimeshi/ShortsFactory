import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AutomationService } from "../dist-electron/main/main/automation/automationService.js";
import { runFinalQualityValidation } from "../dist-electron/main/main/automation/qualityValidator.js";
import { evaluateLocalSchedule } from "../dist-electron/main/main/automation/scheduler.js";
import {
  computeTopicSimilarity,
  isTopicDuplicateOrExcluded,
  pickNextRotationCategory,
  selectDistinctIdea
} from "../dist-electron/main/main/automation/topicDeduplicator.js";
import { createDefaultAutomationConfig, getLocalDateKey } from "../dist-electron/main/main/automation/types.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

function createTestPngBuffer(width = 1080, height = 1920) {
  const buf = Buffer.alloc(33, 0);
  // PNG magic
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR chunk
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 2; // color type
  return buf;
}

function createSyntheticVerticalVideo(mp4Path, durationSec = 1.5, width = 360, height = 640) {
  fs.mkdirSync(path.dirname(mp4Path), { recursive: true });
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=navy:s=${width}x${height}:r=30:d=${durationSec}`,
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:duration=${durationSec}`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      mp4Path
    ],
    { stdio: "ignore" }
  );
}

function setupTempEnv() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-phase7-"));
  const projectsDir = path.join(rootDir, "projects");
  const dbPath = path.join(rootDir, "shorts.db");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsDir,
    blenderBinaryPath: "blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "science",
    autoFitNarrationToStoryboard: true
  };
  const db = new ShortsDatabase(dbPath, settings);
  const logger = new AppLogger(path.join(rootDir, "logs"));
  logger.attachStore((level, source, message, details) =>
    db.recordAppLog(level, source, message, details)
  );
  const projectManager = new ProjectManager(
    db,
    logger,
    () => db.getSettings().projectsRootDir
  );
  return { rootDir, projectsDir, db, logger, projectManager };
}

function makeIdea(id, title, category = "science", score = 88) {
  return {
    id,
    title,
    category,
    targetDurationSeconds: 1.5,
    openingHook: `Hook about ${title}`,
    summary: `Summary explaining ${title}`,
    visualConcept: `3D diagram of ${title}`,
    storytellingPotentialScore: score,
    storytellingRationale: "Strong visual metaphor",
    keyClaimsToVerify: [`Claim for ${title}`],
    noveltyAngle: "Macro mechanism view",
    createdAt: new Date().toISOString()
  };
}

function createMockAdapters(env, opts = {}) {
  const renderCalls = [];
  const ttsCalls = [];
  let transientFailStage = opts.transientFailStage ?? null;
  let ideaCounter = 0;

  const contentService = {
    async generateIdeas(input) {
      ideaCounter += 1;
      const baseTitle =
        input.focusPrompt || `Quantum Magnet Sensor #${ideaCounter}`;
      return [
        makeIdea(`idea-${ideaCounter}-a`, baseTitle, input.category, 92),
        makeIdea(`idea-${ideaCounter}-b`, `${baseTitle} Alternative`, input.category, 80)
      ];
    },
    developIdeaToProject(ideaId) {
      const title = opts.fixedProjectTitle || `Project for ${ideaId}`;
      const project = env.projectManager.createProject({
        name: title,
        topic: title,
        category: "science"
      });
      const structure = env.projectManager.getProjectStructure(project.id);
      const idea = makeIdea(ideaId, title);
      fs.writeFileSync(
        path.join(project.workspacePath, "02_idea", "idea.json"),
        JSON.stringify(idea, null, 2)
      );
      env.db.saveProjectArtifact(project.id, "idea", idea);
      return {
        project,
        structure,
        bundle: env.db.getProjectContentBundle(project)
      };
    },
    async runResearch(projectId) {
      const p = env.projectManager.getProject(projectId);
      const report = {
        schemaVersion: "2.0.0",
        ideaId: "idea-1",
        topic: p.topic,
        researchStatus: "completed",
        limitations: [],
        claims: [
          {
            id: "c1",
            claim: "Factual verified claim",
            verdict: "verified",
            confidence: 0.95,
            explanation: "Verified",
            sourceIds: ["s1"]
          }
        ],
        sources: [
          {
            id: "s1",
            title: "NIST Reference",
            url: "https://nist.gov",
            publisher: "NIST",
            authorityTier: "primary_official",
            notes: ""
          }
        ],
        contradictions: [],
        keyTakeaways: ["Key insight"],
        generatedAt: new Date().toISOString()
      };
      fs.writeFileSync(
        path.join(p.workspacePath, "01_research", "research.json"),
        JSON.stringify(report, null, 2)
      );
      env.db.saveProjectArtifact(p.id, "research", report);
      return report;
    },
    async generateScript(input) {
      const p = env.projectManager.getProject(input.projectId);
      const text =
        opts.scriptText ||
        "Inside every modern smartphone lies a microscopic silicon pendulum oscillating thousands of times per second.";
      const script = {
        schemaVersion: "2.0.0",
        projectId: p.id,
        title: p.name,
        targetDurationSeconds: input.targetDurationSeconds,
        estimatedDurationSeconds: 1.5,
        wordCount: text.split(/\s+/).length,
        hook: text.slice(0, 40),
        sections: [
          {
            id: "sec1",
            sectionNumber: 1,
            role: "hook",
            startSecond: 0,
            endSecond: 1.5,
            narrationText: text,
            visualCue: "Zoom to silicon spring"
          }
        ],
        fullNarrationText: text,
        createdAt: new Date().toISOString()
      };
      fs.writeFileSync(
        path.join(p.workspacePath, "03_script", "script.json"),
        JSON.stringify(script, null, 2)
      );
      env.db.saveProjectArtifact(p.id, "script", script);
      return script;
    },
    async generateStoryboard(projectId) {
      const p = env.projectManager.getProject(projectId);
      const sb = {
        schemaVersion: "2.0.0",
        projectId: p.id,
        aspectRatio: "9:16",
        fps: 30,
        totalDurationSeconds: 1.5,
        scenes: [
          {
            sceneNumber: 1,
            title: "Core Mechanism",
            startSecond: 0,
            endSecond: 1.5,
            durationSeconds: 1.5,
            narrationSegment: "Oscillating resonator",
            visualDescription: "Micro-scale silicon beam",
            cameraMovement: "push_in",
            cameraLensMm: 50,
            lightingNotes: "Rim studio",
            transitionToNext: "cut",
            sfxSuggestions: [],
            objects: []
          }
        ],
        generatedAt: new Date().toISOString()
      };
      fs.writeFileSync(
        path.join(p.workspacePath, "04_storyboard", "storyboard.json"),
        JSON.stringify(sb, null, 2)
      );
      env.db.saveProjectArtifact(p.id, "storyboard", sb);
      return sb;
    },
    buildProductionPackage(projectId) {
      const p = env.projectManager.getProject(projectId);
      const pkg = {
        schemaVersion: "2.0.0",
        generatedBy: "shorts-factory-phase-2",
        projectId: p.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        videoMetadata: {
          title: p.name,
          topic: p.topic,
          category: p.category,
          aspectRatio: "9:16",
          targetDurationSeconds: opts.targetDurationSeconds ?? 1.5,
          estimatedDurationSeconds: opts.targetDurationSeconds ?? 1.5,
          tagsSuggested: ["science", "engineering"]
        },
        researchReferences: {
          researchStatus: "completed",
          limitations: [],
          verifiedClaimsCount: 1,
          uncertainClaimsCount: 0,
          contradictions: [],
          sources: []
        },
        narration: env.db.getProjectContentBundle(p).script,
        sceneDescriptions: [
          {
            sceneNumber: 1,
            durationSeconds: 1.5,
            narrationSegment: "Oscillating resonator",
            visualDescription: "3D beam",
            lighting: "Studio",
            transition: "cut",
            sfxSuggestions: []
          }
        ],
        objectSpecifications: [],
        cameraInstructions: [],
        animationTimings: [],
        renderingSettings: {
          engine: "CYCLES",
          resolutionX: 360,
          resolutionY: 640,
          fps: opts.fps ?? 10,
          samples: 16,
          colorManagement: "AgX"
        },
        assetRequirements: {
          proceduralObjects: [],
          customTexturesNeeded: [],
          audioTracksNeeded: [],
          sfxNeeded: []
        }
      };
      fs.writeFileSync(
        path.join(p.workspacePath, "production.json"),
        JSON.stringify(pkg, null, 2)
      );
      env.db.saveProjectArtifact(p.id, "productionPackage", pkg);
      return pkg;
    }
  };

  const blenderService = {
    getProjectStatus(projectId) {
      const p = env.projectManager.getProject(projectId);
      const blendPath = path.join(p.workspacePath, "07_blender", "scene.blend");
      const scriptPath = path.join(p.workspacePath, "07_blender", "generate_scene.py");
      const framesDir = path.join(p.workspacePath, "10_renders", "frames");
      const count = fs.existsSync(framesDir)
        ? fs.readdirSync(framesDir).filter((f) => f.endsWith(".png")).length
        : 0;
      return {
        hasProductionJson: fs.existsSync(path.join(p.workspacePath, "production.json")),
        hasBlendFile: fs.existsSync(blendPath),
        blendPath: fs.existsSync(blendPath) ? blendPath : null,
        scriptPath: fs.existsSync(scriptPath) ? scriptPath : null,
        report: fs.existsSync(blendPath) ? { objectsBuilt: [{ name: "Beam" }] } : null,
        previews: [],
        renderedFramesCount: count,
        framesDir
      };
    },
    async generateScenes(options) {
      if (transientFailStage === "blender_scene_generation") {
        transientFailStage = null;
        throw new Error("Simulated transient Blender generation hiccup");
      }
      const p = env.projectManager.getProject(options.projectId);
      fs.mkdirSync(path.join(p.workspacePath, "07_blender"), { recursive: true });
      fs.writeFileSync(path.join(p.workspacePath, "07_blender", "scene.blend"), "MOCK_BLEND");
      fs.writeFileSync(path.join(p.workspacePath, "07_blender", "generate_scene.py"), "# mock\n");
      return this.getProjectStatus(options.projectId);
    },
    async renderAnimation(options) {
      renderCalls.push(options);
      const p = env.projectManager.getProject(options.projectId);
      const framesDir = path.join(p.workspacePath, "10_renders", "frames");
      fs.mkdirSync(framesDir, { recursive: true });
      const start = options.startFrame ?? 1;
      const end = options.endFrame ?? 10;
      const png = createTestPngBuffer(64, 64);
      for (let f = start; f <= end; f++) {
        fs.writeFileSync(
          path.join(framesDir, `frame_${String(f).padStart(4, "0")}.png`),
          png
        );
      }
      return this.getProjectStatus(options.projectId);
    },
    async cancelActiveJob() {}
  };

  const ttsService = {
    getProjectStatus(projectId) {
      const p = env.projectManager.getProject(projectId);
      const audioRel = path.join("08_audio", "narration", "narration_voiceover.mp3");
      const hasAudio = fs.existsSync(path.join(p.workspacePath, audioRel));
      const alignPath = path.join(p.workspacePath, "08_audio", "alignment", "alignment.json");
      const alignment = fs.existsSync(alignPath)
        ? JSON.parse(fs.readFileSync(alignPath, "utf8"))
        : null;
      return {
        projectId,
        hasScript: fs.existsSync(path.join(p.workspacePath, "03_script", "script.json")),
        voiceSettings: null,
        metadata: null,
        alignment,
        subtitlesSrt: hasAudio ? "1\n00:00:00,000 --> 00:00:01,500\nTest caption\n" : "",
        subtitlesVtt: "",
        subtitleCues: alignment
          ? [{ index: 1, startSeconds: 0, endSeconds: 1.5, text: "Test caption" }]
          : [],
        primaryAudioRelativePath: hasAudio ? audioRel : null,
        wavAudioRelativePath: null,
        sceneAudioFiles: []
      };
    },
    async listVoices() {
      return [{ voiceId: "voice-mock-1", name: "Studio Voice", category: "premade", labels: {} }];
    },
    async generateFullNarration(params) {
      ttsCalls.push(params);
      const p = env.projectManager.getProject(params.projectId);
      fs.mkdirSync(path.join(p.workspacePath, "08_audio", "narration"), { recursive: true });
      fs.mkdirSync(path.join(p.workspacePath, "08_audio", "alignment"), { recursive: true });
      fs.writeFileSync(
        path.join(p.workspacePath, "08_audio", "narration", "narration_voiceover.mp3"),
        Buffer.from("FAKE_MP3_STREAM_BYTES")
      );
      fs.writeFileSync(
        path.join(p.workspacePath, "08_audio", "subtitles.srt"),
        "1\n00:00:00,000 --> 00:00:01,500\nSimulated caption line\n"
      );
      fs.writeFileSync(
        path.join(p.workspacePath, "08_audio", "alignment", "alignment.json"),
        JSON.stringify({ timingPrecision: "word_exact", durationSeconds: 1.5 })
      );
      return this.getProjectStatus(params.projectId);
    },
    cancelGeneration() {}
  };

  const videoService = {
    async getProjectStatus(projectId) {
      return {
        projectId,
        validation: {
          valid: true,
          framesSequence: null,
          narrationAudioRelativePath: path.join("08_audio", "narration", "narration_voiceover.mp3"),
          narrationDurationSeconds: 1.5,
          subtitlesRelativePath: path.join("08_audio", "subtitles.srt"),
          subtitlesFormat: "srt",
          subtitleCuesCount: 1,
          availableMusicAssets: [],
          availableSfxAssets: [],
          durationMismatchScenes: [],
          warnings: [],
          errors: []
        },
        encoderCapabilities: {
          ffmpegInstalled: true,
          ffprobeInstalled: true,
          ffmpegPath: "ffmpeg",
          ffprobePath: "ffprobe",
          availableVideoEncoders: ["libx264"],
          hardwareEncodersAvailable: [],
          assFilterAvailable: true,
          subtitlesFilterAvailable: true,
          loudnormAvailable: true,
          volumedetectAvailable: true
        },
        savedConfig: {
          projectId,
          width: 360,
          height: 640,
          fps: 30,
          videoCodec: "libx264",
          crf: 20,
          preset: "ultrafast",
          audioBitrate: "128k",
          pixelFormat: "yuv420p",
          faststart: true,
          outputFilename: "final_short.mp4",
          generatePreviewClip: false,
          cleanupTempFiles: true,
          sceneTransition: "none",
          durationMismatchStrategy: "preserve_full",
          subtitleStyle: {
            enabled: true,
            fontName: "DejaVu Sans",
            fontSize: 18,
            primaryColorHex: "#FFFFFF",
            outlineColorHex: "#000000",
            outlineWidth: 2,
            shadowDepth: 1,
            position: "bottom",
            marginV: 60
          },
          audioMix: {
            narrationVolume: 1,
            musicRelativePath: null,
            musicVolume: 0.2,
            duckingEnabled: false,
            duckingAmount: 0.3,
            sfxPlacements: [],
            loudnessNormalize: false,
            targetLufs: -14
          }
        },
        lastReport: null,
        finalVideoRelativePath: null,
        previewVideoRelativePath: null,
        externalSubtitleRelativePaths: []
      };
    },
    async assembleFinalVideo(config) {
      const p = env.projectManager.getProject(config.projectId);
      const rel = path.join("11_video", config.outputFilename || "final_short.mp4");
      const full = path.join(p.workspacePath, rel);
      createSyntheticVerticalVideo(full, 1.5, opts.videoWidth ?? 360, opts.videoHeight ?? 640);
      return {
        schemaVersion: "5.0.0",
        projectId: p.id,
        jobId: "vid-1",
        generatedAt: new Date().toISOString(),
        jobDurationMs: 120,
        config,
        validation: {},
        ffprobe: {
          valid: true,
          containerFormat: "mov,mp4,m4a,3gp,3g2,mj2",
          durationSeconds: 1.5,
          width: opts.videoWidth ?? 360,
          height: opts.videoHeight ?? 640,
          fps: 30,
          videoCodec: "h264",
          audioCodec: "aac",
          pixelFormat: "yuv420p",
          hasVideoStream: true,
          hasAudioStream: true,
          videoDurationSeconds: 1.5,
          audioDurationSeconds: 1.5,
          expectedDurationSeconds: 1.5,
          durationDifferenceSeconds: 0,
          fileSizeBytes: fs.statSync(full).size,
          decodeVerified: true,
          error: null
        },
        audioCheck: {
          meanVolumeDb: -16,
          maxVolumeDb: -2,
          clippingDetected: false,
          musicBalanceRatio: null,
          warning: null
        },
        outputMp4RelativePath: rel,
        previewMp4RelativePath: null,
        externalSubtitlesRelativePaths: [],
        commandMetadataRelativePath: "11_video/ffmpeg_command_metadata.json"
      };
    },
    async cancelAssembly() {}
  };

  const thumbnailService = {
    getProjectStatus(projectId) {
      const p = env.projectManager.getProject(projectId);
      const thumbRel = path.join("12_thumbnail", "final", "thumbnail.png");
      const hasThumb = fs.existsSync(path.join(p.workspacePath, thumbRel));
      const metaPath = path.join(p.workspacePath, "09_metadata", "metadata.json");
      const pkgPath = path.join(p.workspacePath, "09_metadata", "publishing_package.json");
      return {
        projectId,
        concepts: [],
        report: hasThumb
          ? {
              schemaVersion: "6.0.0",
              projectId,
              selectedVariationIndex: 1,
              finalJpgRelativePath: null,
              finalPngRelativePath: thumbRel,
              finalValidation: null,
              variations: [],
              versions: [],
              generatedAt: new Date().toISOString()
            }
          : null,
        metadata: fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : null,
        metadataVersions: [],
        publishingPackage: fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, "utf8")) : null,
        savedConfig: {
          projectId,
          selectedConceptNumber: 1,
          resolutionPreset: "portrait_1080x1920",
          format: "png",
          sourceMode: "blender_assets",
          customHeadlineText: "HOW IT WORKS",
          customSupportingText: "",
          textPlacement: "top",
          fontFamily: "DejaVu Sans Bold",
          primaryColorHex: "#111827",
          textColorHex: "#FFFFFF",
          outlineColorHex: "#000000",
          textTreatment: "bold_outline",
          contrastBoost: 1.15,
          lightingPreset: "studio_high_key",
          dofFstop: 2.8,
          samples: 16,
          variationsCount: 1
        },
        branding: { channelName: "ShortsFactory", handle: "@shortsfactory", accentColorHex: "#ef4444", logoRelativePath: null },
        hasBlendFile: true,
        availableRenderedFrames: [],
        hasResearch: true,
        hasScript: true,
        finalVideoRelativePath: path.join("11_video", "final_short.mp4")
      };
    },
    async generateThumbnailConcepts() {
      return [];
    },
    async generateThumbnails(config) {
      const p = env.projectManager.getProject(config.projectId);
      const full = path.join(p.workspacePath, "12_thumbnail", "final", "thumbnail.png");
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, createTestPngBuffer(1080, 1920));
      return this.getProjectStatus(config.projectId);
    },
    async generateYoutubeMetadata(params) {
      const p = env.projectManager.getProject(params.projectId);
      fs.mkdirSync(path.join(p.workspacePath, "09_metadata"), { recursive: true });
      const meta = {
        schemaVersion: "6.0.0",
        projectId: p.id,
        selectedTitle: `${p.name} Explained`,
        titleOptions: [{ id: "t1", title: `${p.name} Explained`, angle: "curiosity", estimatedCtrScore: 88 }],
        description: "Accurate explanation backed by verified technical research.",
        hashtags: ["#science", "#shorts"],
        tags: ["science", "engineering", "shorts"],
        pinnedComment: "Which mechanism should we animate next?",
        promotionalDescription: "Micro-scale 3D science explainer.",
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(
        path.join(p.workspacePath, "09_metadata", "metadata.json"),
        JSON.stringify(meta, null, 2)
      );
      return this.getProjectStatus(params.projectId);
    },
    savePublishingPackage(projectId) {
      const p = env.projectManager.getProject(projectId);
      const pkg = {
        schemaVersion: "6.0.0",
        projectId: p.id,
        projectName: p.name,
        finalTitle: `${p.name} Explained`,
        description: "Accurate explanation",
        hashtags: ["#science", "#shorts"],
        tags: ["science"],
        pinnedComment: "Discuss below",
        promotionalDescription: "Promo",
        thumbnailJpgRelativePath: null,
        thumbnailPngRelativePath: "12_thumbnail/final/thumbnail.png",
        thumbnailDimensions: { width: 1080, height: 1920 },
        videoRelativePath: "11_video/final_short.mp4",
        videoDurationSeconds: 1.5,
        researchReferences: [],
        channelBranding: { channelName: "ShortsFactory", handle: "@shortsfactory", accentColorHex: "#ef4444", logoRelativePath: null },
        publishingNotes: [],
        validationPassed: true,
        validationErrors: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(
        path.join(p.workspacePath, "09_metadata", "publishing_package.json"),
        JSON.stringify(pkg, null, 2)
      );
      return pkg;
    },
    async cancelGeneration() {}
  };

  return {
    contentService,
    blenderService,
    ttsService,
    videoService,
    thumbnailService,
    renderCalls,
    ttsCalls
  };
}

test("Phase 7 DB defaults preserve Manual Mode and redact sensitive logs", () => {
  const env = setupTempEnv();
  try {
    const cfg = env.db.getAutomationConfig();
    assert.equal(cfg.mode, "manual");
    assert.equal(cfg.autoEnabled, false);
    assert.equal(cfg.scheduleEnabled, false);
    assert.equal(cfg.blender.device, "CPU");

    env.db.recordAutomationLog({
      level: "error",
      stage: "system",
      message: "Auth failed xi-api-key=sk_1234567890abcdef1234567890abcdef",
      details: "Bearer secret-token-value"
    });
    const logs = env.db.listAutomationLogs(10);
    assert.equal(logs.length, 1);
    assert.ok(!logs[0].message.includes("sk_1234567890"));
    assert.ok(!logs[0].details.includes("secret-token-value"));
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Topic deduplicator rejects near-duplicates and supports category rotation", () => {
  const config = createDefaultAutomationConfig();
  config.excludedTopics = ["bitcoin", "crypto"];
  config.preferredTopics = ["piezoelectric"];

  const sim = computeTopicSimilarity(
    "How Piezoelectric Crystals Spark Lighters",
    "How A Piezoelectric Crystal Sparks Lighters"
  );
  assert.ok(sim > 0.7);

  const dup = isTopicDuplicateOrExcluded({
    candidateTitle: "How Bitcoin Mining Consumes Power",
    history: [],
    existingProjects: [],
    excludedTopics: config.excludedTopics
  });
  assert.equal(dup.duplicate, true);

  const selection = selectDistinctIdea({
    ideas: [
      makeIdea("i1", "Why Quartz Clocks Keep Perfect Time", "science", 95),
      makeIdea("i2", "How Piezoelectric Igniters Create 3000V Sparks", "engineering", 82)
    ],
    history: [
      {
        id: "h1",
        title: "Why Quartz Crystal Clocks Keep Accurate Time",
        normalizedKey: "accurate-clock-crystal-keep-quartz-time",
        category: "science",
        status: "completed",
        projectId: null,
        notes: "",
        createdAt: new Date().toISOString()
      }
    ],
    existingProjects: [],
    config
  });
  assert.equal(selection.selected?.id, "i2");
  assert.equal(selection.skippedReasons.length, 1);

  assert.equal(
    pickNextRotationCategory(config, ["science"]),
    "engineering"
  );
});

test("Local persistent scheduler obeys timezone window, missed policy, and deduplication", () => {
  const config = createDefaultAutomationConfig();
  config.mode = "full_automation";
  config.autoEnabled = true;
  config.scheduleEnabled = true;
  config.dailyTargetCount = 2;
  config.scheduleStartTime = "09:00";
  config.scheduleEndTime = "17:00";
  config.activeDays = [0, 1, 2, 3, 4, 5, 6];

  const fired = new Set();
  const inWindow = new Date(2026, 4, 15, 11, 30, 0);
  const res1 = evaluateLocalSchedule({
    config,
    now: inWindow,
    hasScheduleRunForKey: (k) => fired.has(k),
    todayCreatedCount: 0
  });
  assert.equal(res1.shouldTrigger, true);
  assert.equal(res1.jobsToCreate, 2);

  fired.add(res1.runKey);
  const res2 = evaluateLocalSchedule({
    config,
    now: inWindow,
    hasScheduleRunForKey: (k) => fired.has(k),
    todayCreatedCount: 2
  });
  assert.equal(res2.shouldTrigger, false);

  // Missed window with run_one_catchup triggers exactly once
  const afterWindow = new Date(2026, 4, 16, 19, 30, 0);
  config.missedRunPolicy = "run_one_catchup";
  const catchup = evaluateLocalSchedule({
    config,
    now: afterWindow,
    hasScheduleRunForKey: (k) => fired.has(k),
    todayCreatedCount: 0
  });
  assert.equal(catchup.shouldTrigger, true);
  assert.equal(catchup.jobsToCreate, 1);
  assert.equal(catchup.isCatchup, true);
});

test("Full automation executes all 14 stages, retries transient error, and passes FFprobe QC gate", async () => {
  const env = setupTempEnv();
  const adapters = createMockAdapters(env, {
    transientFailStage: "blender_scene_generation",
    fps: 10,
    targetDurationSeconds: 1.0
  });

  const service = new AutomationService({
    db: env.db,
    projectManager: env.projectManager,
    logger: env.logger,
    ...adapters,
    getFfmpegPath: () => "ffmpeg",
    getProjectsRootDir: () => env.projectsDir
  });

  try {
    service.saveConfig({
      ...env.db.getAutomationConfig(),
      mode: "full_automation",
      autoEnabled: true,
      maxRetriesPerStage: 2,
      minFreeDiskGb: 0,
      minFreeMemoryMb: 1
    });

    const job = await service.generateOneVideo({
      topicPrompt: "Ultrasonic MEMS Gyroscope",
      category: "engineering"
    });
    await service.waitForIdle();

    const finished = env.db.getAutomationJob(job.id);
    assert.equal(finished.status, "completed");
    assert.equal(finished.currentStage, "ready_for_publishing");
    assert.equal(finished.retryCount, 1);
    assert.equal(finished.qualityReport?.passed, true);
    assert.ok(finished.projectId);

    const project = env.projectManager.getProject(finished.projectId);
    assert.equal(project.status, "completed");
    assert.equal(adapters.ttsCalls.length, 1);
    assert.ok(env.db.getTtsUsageSummary(20000).dailyCharactersUsed > 0);
  } finally {
    await service.stopAutomation();
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Assisted & Semi-Automatic modes enforce approval gates before expensive steps", async () => {
  const env = setupTempEnv();
  const adapters = createMockAdapters(env, { fps: 10, targetDurationSeconds: 1.0 });
  const service = new AutomationService({
    db: env.db,
    projectManager: env.projectManager,
    logger: env.logger,
    ...adapters,
    getFfmpegPath: () => "ffmpeg",
    getProjectsRootDir: () => env.projectsDir
  });

  try {
    service.saveConfig({
      ...env.db.getAutomationConfig(),
      mode: "assisted",
      autoEnabled: true,
      minFreeDiskGb: 0,
      minFreeMemoryMb: 1
    });

    const job = await service.generateOneVideo({ topicPrompt: "Magnetic Levitation Coil" });
    await service.waitForIdle();

    let state = env.db.getAutomationJob(job.id);
    assert.equal(state.status, "awaiting_approval");
    assert.equal(state.currentStage, "research");

    service.approveJob(job.id);
    await service.waitForIdle();
    state = env.db.getAutomationJob(job.id);
    assert.equal(state.status, "awaiting_approval");
    assert.equal(state.currentStage, "blender_scene_generation");

    service.approveJob(job.id);
    await service.waitForIdle();
    state = env.db.getAutomationJob(job.id);
    assert.equal(state.status, "completed");
  } finally {
    await service.stopAutomation();
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Crash recovery resumes partial Blender frame ranges and reuses valid TTS cache without rebilling", async () => {
  const env = setupTempEnv();
  const adapters = createMockAdapters(env, { fps: 10, targetDurationSeconds: 1.0 });
  const service = new AutomationService({
    db: env.db,
    projectManager: env.projectManager,
    logger: env.logger,
    ...adapters,
    getFfmpegPath: () => "ffmpeg",
    getProjectsRootDir: () => env.projectsDir
  });

  try {
    // Prepare pre-existing project interrupted mid-render (frames 1..3 and 6..8 exist; 4..5 & 9..10 missing)
    const project = env.projectManager.createProject({
      name: "Interrupted Partial Render",
      topic: "Fiber Optic Total Internal Reflection",
      category: "science"
    });
    await adapters.contentService.runResearch(project.id);
    await adapters.contentService.generateScript({ projectId: project.id, targetDurationSeconds: 1.0 });
    await adapters.contentService.generateStoryboard(project.id);
    adapters.contentService.buildProductionPackage(project.id);
    await adapters.blenderService.generateScenes({ projectId: project.id, device: "CPU" });

    // Pre-seed frames 1..3 & 6..8
    const framesDir = path.join(project.workspacePath, "10_renders", "frames");
    fs.mkdirSync(framesDir, { recursive: true });
    for (const f of [1, 2, 3, 6, 7, 8]) {
      fs.writeFileSync(
        path.join(framesDir, `frame_${String(f).padStart(4, "0")}.png`),
        createTestPngBuffer(64, 64)
      );
    }

    // Seed valid TTS cache matching script
    await adapters.ttsService.generateFullNarration({ projectId: project.id, settings: {} });
    const bundle = env.db.getProjectContentBundle(project);
    const crypto = await import("node:crypto");
    const scriptHash = crypto
      .createHash("sha256")
      .update(bundle.script.fullNarrationText.trim().replace(/\s+/g, " "))
      .digest("hex");
    fs.writeFileSync(
      path.join(project.workspacePath, "08_audio", ".automation_tts_cache.json"),
      JSON.stringify({
        scriptHash,
        providerId: "elevenlabs",
        voiceId: "voice-mock-1",
        updatedAt: new Date().toISOString()
      })
    );
    adapters.ttsCalls.length = 0;

    // Persist an interrupted "running" job in SQLite to simulate process restart recovery
    const stages = (await import("../dist-electron/main/main/automation/types.js")).createInitialStageResults();
    env.db.upsertAutomationJob({
      id: "job-crashed-1",
      projectId: project.id,
      batchId: null,
      title: project.name,
      category: "science",
      mode: "full_automation",
      priority: 100,
      currentStage: "blender_full_render",
      status: "running",
      retryCount: 0,
      maxRetries: 2,
      awaitingApproval: false,
      stageResults: stages,
      qualityReport: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      completedAt: null,
      updatedAt: new Date().toISOString()
    });

    const startupState = service.initializeOnStartup();
    const crashed = env.db.getAutomationJob("job-crashed-1");
    assert.equal(crashed.status, "paused");
    assert.equal(startupState.recoveryItems.length, 1);
    assert.equal(startupState.recoveryItems[0].renderedFramesCount, 6);
    assert.deepEqual(startupState.recoveryItems[0].missingFrameRanges, [
      { startFrame: 4, endFrame: 5 },
      { startFrame: 9, endFrame: 10 }
    ]);

    service.retryJob("job-crashed-1");
    await service.waitForIdle();

    const recovered = env.db.getAutomationJob("job-crashed-1");
    assert.equal(recovered.status, "completed");
    assert.equal(adapters.renderCalls.length, 2);
    assert.deepEqual(
      adapters.renderCalls.map((c) => [c.startFrame, c.endFrame]),
      [
        [4, 5],
        [9, 10]
      ]
    );
    // Cached TTS audio was reused with ZERO extra TTS billing calls
    assert.equal(adapters.ttsCalls.length, 0);
  } finally {
    await service.stopAutomation();
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Resource limits, TTS cost caps, and QC gate reject unsafe or invalid outputs", async () => {
  const env = setupTempEnv();
  const adapters = createMockAdapters(env, { fps: 10, targetDurationSeconds: 1.0 });

  // 1) Low disk guard blocks job before rendering
  const lowDiskService = new AutomationService({
    db: env.db,
    projectManager: env.projectManager,
    logger: env.logger,
    ...adapters,
    getFfmpegPath: () => "ffmpeg",
    getProjectsRootDir: () => env.projectsDir,
    resourceProbeOverride: () => ({
      freeDiskBytes: 500 * 1024 * 1024, // 0.5 GB
      freeMemoryMb: 8192,
      totalMemoryMb: 16384
    })
  });

  try {
    lowDiskService.saveConfig({
      ...env.db.getAutomationConfig(),
      mode: "full_automation",
      autoEnabled: true,
      minFreeDiskGb: 5
    });
    const blockedJob = await lowDiskService.generateOneVideo({ topicPrompt: "Disk Guard Check" });
    await lowDiskService.waitForIdle();
    const afterDisk = env.db.getAutomationJob(blockedJob.id);
    assert.equal(afterDisk.status, "failed");
    assert.match(afterDisk.errorMessage, /Insufficient disk space/);

    // 2) TTS daily character cap blocks TTS calls before hitting provider
    env.db.recordTtsUsage({
      id: "u1",
      projectId: null,
      providerId: "elevenlabs",
      charactersUsed: 19950,
      estimatedCostUsd: 3.59,
      dateKey: getLocalDateKey(),
      createdAt: new Date().toISOString()
    });
    const budgetService = new AutomationService({
      db: env.db,
      projectManager: env.projectManager,
      logger: env.logger,
      ...adapters,
      getFfmpegPath: () => "ffmpeg",
      getProjectsRootDir: () => env.projectsDir,
      resourceProbeOverride: () => ({
        freeDiskBytes: 50 * 1024 * 1024 * 1024,
        freeMemoryMb: 8192,
        totalMemoryMb: 16384
      })
    });
    budgetService.saveConfig({
      ...env.db.getAutomationConfig(),
      dailyCharacterBudget: 20000
    });
    const budgetJob = await budgetService.generateOneVideo({ topicPrompt: "TTS Budget Guard Check" });
    await budgetService.waitForIdle();
    const afterBudget = env.db.getAutomationJob(budgetJob.id);
    assert.equal(afterBudget.status, "failed");
    assert.match(afterBudget.errorMessage, /Daily TTS character budget exceeded/);
    assert.equal(adapters.ttsCalls.length, 0);

    // 3) Quality gate rejects non-vertical (16:9 landscape) video!
    const badProj = env.projectManager.createProject({
      name: "Bad Landscape Short",
      topic: "Landscape Failure Test",
      category: "science"
    });
    createSyntheticVerticalVideo(
      path.join(badProj.workspacePath, "11_video", "final_short.mp4"),
      1.0,
      640,
      360
    );
    const qcFail = await runFinalQualityValidation({
      project: badProj,
      configuredFfmpegPath: "ffmpeg",
      durationToleranceSeconds: 1.5
    });
    assert.equal(qcFail.passed, false);
    assert.ok(qcFail.errors.some((e) => e.includes("not vertical portrait")));
    await budgetService.stopAutomation();
  } finally {
    await lowDiskService.stopAutomation();
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

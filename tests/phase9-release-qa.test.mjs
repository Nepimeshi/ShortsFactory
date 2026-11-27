import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  runFinalQualityValidation,
  validateSrtTimestamps
} from "../dist-electron/main/main/automation/qualityValidator.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";
import { writeJsonAtomic } from "../dist-electron/main/main/system/atomicFile.js";
import {
  cleanupProjectTemporaryFiles,
  formatSanitizedDiagnosticsExport,
  validateSafeExternalUrl
} from "../dist-electron/main/main/system/diagnosticsService.js";

function createTestPng(width = 1080, height = 1920) {
  const buf = Buffer.alloc(33, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

function createSyntheticMp4(mp4Path, durationSec = 1.2, width = 360, height = 640, silent = false) {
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
      silent ? `anullsrc=r=44100:cl=stereo` : `sine=frequency=440:duration=${durationSec}`,
      "-t",
      String(durationSec),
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

function setupTempQaEnv() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-phase9-"));
  const projectsDir = path.join(rootDir, "projects");
  const logDir = path.join(rootDir, "logs");
  const dbPath = path.join(rootDir, "shorts.db");
  const db = new ShortsDatabase(dbPath, {
    agyBinaryPath: "agy",
    projectsRootDir: projectsDir,
    blenderBinaryPath: "blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "science",
    autoFitNarrationToStoryboard: true
  });
  const logger = new AppLogger(logDir, 64 * 1024, 2);
  logger.attachStore((lvl, src, msg, det) => db.recordAppLog(lvl, src, msg, det));
  const projectManager = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  return { rootDir, projectsDir, logDir, dbPath, db, logger, projectManager };
}

test("Atomic JSON writes, SQLite transaction rollback, and log pruning/rotation work cleanly", () => {
  const env = setupTempQaEnv();
  try {
    // 1. Atomic write removes temporary scratch files and persists valid JSON
    const outPath = path.join(env.rootDir, "atomic", "sample.json");
    writeJsonAtomic(outPath, { version: 9, ok: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(outPath, "utf8")), { version: 9, ok: true });
    assert.equal(fs.readdirSync(path.dirname(outPath)).length, 1);

    // 2. Transaction rollback leaves zero partial state
    assert.throws(() => {
      env.db.runInTransaction(() => {
        env.db.recordAppLog("info", "tx", "Should roll back", null);
        throw new Error("Forced failure inside transaction");
      });
    }, /Forced failure/);
    assert.equal(
      env.db.listAppLogs(20).some((l) => l.message === "Should roll back"),
      false
    );

    // 3. Log rotation & DB log pruning
    const bigPayload = "X".repeat(2048);
    for (let i = 0; i < 65; i++) {
      env.logger.info("qa:rotation", `Rotation message #${i} ${bigPayload}`);
    }
    const info = env.logger.getLogFileInfo();
    assert.ok(info.path && fs.existsSync(info.path));
    assert.ok(fs.existsSync(`${info.path}.1`));

    const pruned = env.db.pruneOldLogs(50);
    assert.equal(pruned.prunedAppLogs, 15);
    assert.equal(env.db.listAppLogs(100).length, 50);
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Video quality validation uses project config, validates SRT timestamps, rejects silent audio, and includes accuracy disclaimer", async (t) => {
  try {
    execFileSync(process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg", ["-version"], {
      stdio: "ignore",
      timeout: 4000
    });
  } catch {
    t.skip("FFmpeg not installed in this CI environment");
    return;
  }
  const env = setupTempQaEnv();
  try {
    // Bad & good SRT timestamp checks
    assert.equal(
      validateSrtTimestamps("1\n00:00:01,000 --> 00:00:02,000\nValid cue\n").valid,
      true
    );
    assert.equal(
      validateSrtTimestamps("1\n00:00:03,000 --> 00:00:01,000\nBackward duration\n").valid,
      false
    );

    // Non-hardcoded resolution/aspect ratio configured per project!
    const project = env.projectManager.createProject({
      name: "Custom Config Ratio QA",
      topic: "Laser Interferometer",
      category: "science"
    });
    const mp4Path = path.join(project.workspacePath, "11_video", "final_short.mp4");
    createSyntheticMp4(mp4Path, 1.2, 360, 640, false);

    // Seed matching project assembly_config.json, subtitles, thumbnail, and metadata
    fs.writeFileSync(
      path.join(project.workspacePath, "11_video", "assembly_config.json"),
      JSON.stringify({ width: 360, height: 640, fps: 30, outputFilename: "final_short.mp4" })
    );
    fs.mkdirSync(path.join(project.workspacePath, "08_audio"), { recursive: true });
    fs.writeFileSync(
      path.join(project.workspacePath, "08_audio", "subtitles.srt"),
      "1\n00:00:00,000 --> 00:00:01,100\nLaser waves interfere constructively.\n"
    );
    fs.mkdirSync(path.join(project.workspacePath, "12_thumbnail", "final"), { recursive: true });
    fs.writeFileSync(
      path.join(project.workspacePath, "12_thumbnail", "final", "thumbnail.png"),
      createTestPng(1080, 1920)
    );
    fs.mkdirSync(path.join(project.workspacePath, "09_metadata"), { recursive: true });
    fs.writeFileSync(
      path.join(project.workspacePath, "09_metadata", "metadata.json"),
      JSON.stringify({
        schemaVersion: "6.0.0",
        selectedTitle: "How Laser Interferometers Measure Space",
        description: "Verified explanation.",
        tags: ["physics", "laser"]
      })
    );

    const passReport = await runFinalQualityValidation({
      project,
      configuredFfmpegPath: "ffmpeg",
      expectedTargetDurationSeconds: 1.2
    });
    assert.equal(passReport.passed, true);
    assert.ok(passReport.accuracyDisclaimer?.includes("factual accuracy must be verified"));

    // Corrupt SRT timestamps + silent audio must fail critical checks cleanly
    createSyntheticMp4(mp4Path, 1.2, 360, 640, true);
    fs.writeFileSync(
      path.join(project.workspacePath, "08_audio", "subtitles.srt"),
      "1\n00:00:05,000 --> 00:00:01,000\nBroken cue\n"
    );
    const failReport = await runFinalQualityValidation({
      project,
      configuredFfmpegPath: "ffmpeg",
      expectedTargetDurationSeconds: 1.2
    });
    assert.equal(failReport.passed, false);
    assert.ok(failReport.errors.some((e) => e.includes("near-silent")));
    assert.ok(failReport.errors.some((e) => e.includes("Invalid SRT timestamps")));
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Safe temp cleanup preserves finished videos/metadata while removing scratch artifacts", () => {
  const env = setupTempQaEnv();
  try {
    const project = env.projectManager.createProject({
      name: "Cleanup Preservation QA",
      topic: "Fiber Optics",
      category: "engineering"
    });
    const finalMp4 = path.join(project.workspacePath, "11_video", "final_short.mp4");
    const scratchTmp = path.join(project.workspacePath, "11_video", "tmp_mux.mp4.tmp-123");
    const blendFile = path.join(project.workspacePath, "07_blender", "scene.blend");
    const subTmp = path.join(project.workspacePath, "08_audio", "sub.srt.tmp-999");

    fs.writeFileSync(finalMp4, "FINAL_MP4_DATA");
    fs.writeFileSync(scratchTmp, "SCRATCH_TMP_DATA");
    fs.writeFileSync(blendFile, "BLEND_DATA");
    fs.writeFileSync(subTmp, "TMP_SUB");

    const res = cleanupProjectTemporaryFiles(project);
    assert.equal(res.removedFilesCount, 2);
    assert.equal(fs.existsSync(scratchTmp), false);
    assert.equal(fs.existsSync(subTmp), false);
    assert.equal(fs.existsSync(finalMp4), true);
    assert.equal(fs.existsSync(blendFile), true);
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Security allowlist rejects unsafe external URLs and diagnostic export redacts secrets", () => {
  assert.equal(
    validateSafeExternalUrl("https://www.youtube.com/watch?v=abc123"),
    "https://www.youtube.com/watch?v=abc123"
  );
  assert.throws(() => validateSafeExternalUrl("http://www.youtube.com/watch?v=1"), /HTTPS/i);
  assert.throws(() => validateSafeExternalUrl("file:///etc/passwd"), /HTTPS/i);
  assert.throws(() => validateSafeExternalUrl("https://evil.example.com/phish"), /unapproved/i);

  const sanitized = formatSanitizedDiagnosticsExport({
    checkedAt: new Date().toISOString(),
    appVersion: "1.0.0",
    isPackaged: false,
    platform: "linux",
    nodeVersion: process.versions.node,
    electronVersion: "45.5.0",
    environment: {
      antigravityCli: { installed: true, path: "agy", version: "1.0", error: null },
      blender: { installed: true, path: "blender", version: "5.3", error: null },
      ffmpeg: { installed: true, path: "ffmpeg", version: "9.1", error: null },
      pythonVenv: { installed: true, path: "python", version: "3.14", error: null },
      ttsProvider: { status: "configured", providerName: "ElevenLabs", detail: "ok" },
      nodeVersion: process.versions.node,
      platform: "linux",
      checkedAt: new Date().toISOString()
    },
    databasePath: "/tmp/db.sqlite",
    userDataDir: "/tmp/userData",
    projectsRootDir: "/tmp/projects",
    logFilePath: "/tmp/logs/shortsfactory.log",
    logFileSizeBytes: 100,
    freeDiskGb: 20,
    freeMemoryMb: 8192,
    totalMemoryMb: 16384,
    recentErrors: {
      appLogs: [
        {
          id: 1,
          level: "error",
          source: "test",
          message: "Leaked GOCSPX-secretValue_987654 and ya29.mock_access_token_abcdef",
          details: "xi-api-key=sk_0123456789abcdef0123456789abcdef",
          createdAt: new Date().toISOString()
        }
      ],
      automationLogs: [],
      failedJobs: [],
      failedAutomationJobs: [],
      failedYoutubeUploads: [],
      recoveryItems: []
    },
    ttsSummary: [],
    youtubeSummary: {
      configured: false,
      connected: false,
      authStatus: "disconnected",
      channelTitle: null,
      autoUploadEnabled: false
    }
  });

  assert.ok(!sanitized.includes("GOCSPX-"));
  assert.ok(!sanitized.includes("ya29.mock"));
  assert.ok(!sanitized.includes("sk_0123456789"));
});

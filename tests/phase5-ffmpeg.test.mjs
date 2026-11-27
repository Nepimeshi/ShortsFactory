import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";
import { validateAssembledMp4 } from "../dist-electron/main/main/video/ffprobeService.js";
import { buildStyledAssContent } from "../dist-electron/main/main/video/subtitleRenderer.js";
import { createDefaultVideoAssemblyConfig } from "../dist-electron/main/main/video/types.js";
import { VideoAssemblyService } from "../dist-electron/main/main/video/videoAssemblyService.js";

const FFMPEG = "/usr/bin/ffmpeg";
const FFPROBE = "/usr/bin/ffprobe";
const REAL_PROJECT_DIR = path.resolve(
  "projects/how-one-invisible-particle-triggers-a-lightning--beb29823"
);

function generateSyntheticPngFrames(dir, count, width = 360, height = 640) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync(
    FFMPEG,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=0x1e3a8a:s=${width}x${height}:d=${(count / 15).toFixed(3)}:r=15`,
      "-frames:v",
      String(count),
      path.join(dir, "frame_%04d.png")
    ],
    { stdio: "ignore" }
  );
}

function generateSyntheticAudio(filePath, durationSec, freqHz = 440) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  execFileSync(
    FFMPEG,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${freqHz}:duration=${durationSec}:sample_rate=44100`,
      "-q:a",
      "6",
      "-acodec",
      filePath.endsWith(".wav") ? "pcm_s16le" : "libmp3lame",
      filePath
    ],
    { stdio: "ignore" }
  );
}

test("Phase 5 detects FFmpeg/FFprobe capabilities, validates missing/preview/incomplete inputs, rejects bad imports, and verifies ASS subtitle styling", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p5-validate-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: FFMPEG,
    defaultCategory: "Science"
  };
  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  const videoSvc = new VideoAssemblyService(db, pm, logger, () => FFMPEG, () => {});

  try {
    // 1 & 2: Binary detection
    const caps = await videoSvc.probeEncoders();
    assert.equal(caps.ffmpegInstalled, true);
    assert.equal(caps.ffprobeInstalled, true);
    assert.equal(caps.defaultVideoCodec, "libx264");
    assert.ok(caps.availableVideoEncoders.includes("libx264"));
    assert.equal(caps.assFilterAvailable, true);

    // 3: Missing / preview-only detection
    const project = pm.createProject({
      name: "Input Validation Project",
      topic: "Validation checks",
      category: "Science"
    });
    const previewsDir = path.join(project.workspacePath, "10_renders", "previews");
    fs.mkdirSync(previewsDir, { recursive: true });
    fs.writeFileSync(path.join(previewsDir, "scene_01_frame_0010.png"), Buffer.from([137, 80, 78, 71]));

    const statusMissing = await videoSvc.getProjectStatus(project.id);
    assert.equal(statusMissing.validation.readyToAssemble, false);
    assert.equal(statusMissing.validation.blenderSourceType, "missing");
    assert.match(statusMissing.validation.previewOnlyWarning ?? "", /NOT the full Blender animation/i);

    // Incomplete frame sequence detection (missing frame #5)
    const framesDir = path.join(project.workspacePath, "10_renders", "frames");
    generateSyntheticPngFrames(framesDir, 8);
    fs.rmSync(path.join(framesDir, "frame_0005.png"));
    const statusIncomplete = await videoSvc.getProjectStatus(project.id);
    assert.equal(statusIncomplete.validation.blenderSourceType, "incomplete");
    assert.deepEqual(statusIncomplete.validation.framesSequence?.missingFrames, [5]);
    assert.equal(statusIncomplete.validation.readyToAssemble, false);

    // 11: Invalid audio import rejected + corrupt MP4 rejected by FFprobe validation
    const bogusFile = path.join(tmpRoot, "not_audio.mp3");
    fs.writeFileSync(bogusFile, "definitely not valid mp3 frames");
    await assert.rejects(
      () => videoSvc.importAudioAsset({ projectId: project.id, kind: "music", sourceFilePath: bogusFile }),
      /audio|invalid|failed/i
    );

    const corruptMp4 = path.join(tmpRoot, "corrupt.mp4");
    fs.writeFileSync(corruptMp4, Buffer.from("corrupt-bytes"));
    const badProbe = await validateAssembledMp4({
      ffmpegPath: FFMPEG,
      ffprobePath: FFPROBE,
      mp4Path: corruptMp4,
      expectedDurationSeconds: 2
    });
    assert.equal(badProbe.valid, false);

    // Styled ASS builder check
    const assText = buildStyledAssContent({
      cues: [{ index: 1, startSeconds: 0.2, endSeconds: 1.5, text: "Vertical readable captions test" }],
      style: createDefaultVideoAssemblyConfig(project.id).subtitleStyle,
      playResX: 1080,
      playResY: 1920
    });
    assert.ok(assText.includes("PlayResX: 1080"));
    assert.ok(assText.includes("PlayResY: 1920"));
    assert.ok(assText.includes("Dialogue: 0,0:00:00.20,0:00:01.50"));
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Phase 5 assembles full MP4 from PNG sequence + narration + music + SFX + burned subtitles, normalizes 9:16 video, validates via FFprobe, handles mismatch & cancellation, and records SQLite job history", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p5-assemble-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: FFMPEG,
    defaultCategory: "Science"
  };

  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  const progressEvents = [];
  const videoSvc = new VideoAssemblyService(db, pm, logger, () => FFMPEG, (s) => progressEvents.push(s));

  try {
    const project = pm.createProject({
      name: "Full FFmpeg Assembly Fixture",
      topic: "Synthetic CPU-safe MP4 assembly",
      category: "Science"
    });

    // 30 PNG frames at 15fps (= 2.0s video, non-standard 640x360 landscape to verify 1080x1920 scale+pad normalization!)
    const framesDir = path.join(project.workspacePath, "10_renders", "frames");
    generateSyntheticPngFrames(framesDir, 30, 640, 360);
    fs.mkdirSync(path.join(project.workspacePath, "10_renders"), { recursive: true });
    fs.writeFileSync(
      path.join(project.workspacePath, "10_renders", "render_metadata.json"),
      JSON.stringify({ fps: 15, frameStart: 1, frameEnd: 30 })
    );

    // 2.6s narration (> 2.0s video -> exercises duration mismatch + preserve_full tpad without cutting audio!)
    const narrationMp3 = path.join(project.workspacePath, "08_audio", "narration", "narration_voiceover.mp3");
    generateSyntheticAudio(narrationMp3, 2.6, 520);

    // Subtitles + Alignment data
    const srtContent = "1\n00:00:00,100 --> 00:00:01,200\nFirst vertical line\n\n2\n00:00:01,300 --> 00:00:02,500\nSecond vertical line\n";
    fs.writeFileSync(path.join(project.workspacePath, "08_audio", "subtitles.srt"), srtContent);
    fs.writeFileSync(
      path.join(project.workspacePath, "08_audio", "subtitles.vtt"),
      "WEBVTT\n\n1\n00:00:00.100 --> 00:00:01.200\nFirst vertical line\n\n2\n00:00:01.300 --> 00:00:02.500\nSecond vertical line\n"
    );
    fs.mkdirSync(path.join(project.workspacePath, "08_audio", "alignment"), { recursive: true });
    fs.writeFileSync(
      path.join(project.workspacePath, "08_audio", "alignment", "alignment.json"),
      JSON.stringify({
        schemaVersion: "4.0.0",
        providerId: "elevenlabs",
        voiceId: "v1",
        timingPrecision: "word_exact",
        totalAudioDurationSeconds: 2.6,
        targetDurationSeconds: 2.0,
        durationExceeded: false,
        words: [],
        scenes: [
          {
            sceneNumber: 1,
            sectionId: "s1",
            narrationSegment: "First",
            storyboardDurationSeconds: 1.0,
            audioStartSeconds: 0.0,
            audioEndSeconds: 1.25,
            actualAudioDurationSeconds: 1.25,
            deltaSeconds: 0.25,
            hasConflict: false,
            alignmentStatus: "word_aligned",
            sceneAudioPath: null
          },
          {
            sceneNumber: 2,
            sectionId: "s2",
            narrationSegment: "Second",
            storyboardDurationSeconds: 1.0,
            audioStartSeconds: 1.25,
            audioEndSeconds: 2.6,
            actualAudioDurationSeconds: 1.35,
            deltaSeconds: 0.35,
            hasConflict: false,
            alignmentStatus: "word_aligned",
            sceneAudioPath: null
          }
        ],
        generatedAt: new Date().toISOString()
      })
    );

    // Import optional music & SFX assets
    const musicSrc = path.join(tmpRoot, "bg_loop.mp3");
    const sfxSrc = path.join(tmpRoot, "click_sfx.wav");
    generateSyntheticAudio(musicSrc, 1.5, 220);
    generateSyntheticAudio(sfxSrc, 0.3, 880);
    await videoSvc.importAudioAsset({ projectId: project.id, kind: "music", sourceFilePath: musicSrc });
    const statusWithAssets = await videoSvc.importAudioAsset({
      projectId: project.id,
      kind: "sfx",
      sourceFilePath: sfxSrc
    });

    assert.equal(statusWithAssets.validation.readyToAssemble, true);
    assert.equal(statusWithAssets.validation.blenderSourceType, "image_sequence");
    assert.equal(statusWithAssets.validation.backgroundMusicAssets.length, 1);
    assert.equal(statusWithAssets.validation.sfxAssets.length, 1);

    // Missing music asset check
    const missingMusicCfg = createDefaultVideoAssemblyConfig(project.id);
    missingMusicCfg.audioMix.backgroundMusicRelativePath = "08_audio/music/nonexistent.mp3";
    await assert.rejects(() => videoSvc.assembleFinalVideo(missingMusicCfg), /missing/i);

    // Assemble real MP4 (scaled/padded to 1080x1920 @ 30fps, CRF 22, libx264, faststart, burned subtitles, mixed audio, preview proxy)
    const cfg = createDefaultVideoAssemblyConfig(project.id);
    cfg.fps = 30;
    cfg.crf = 22;
    cfg.preset = "ultrafast";
    cfg.generatePreviewClip = true;
    cfg.audioMix.backgroundMusicRelativePath = statusWithAssets.validation.backgroundMusicAssets[0].relativePath;
    cfg.audioMix.musicVolume = 0.2;
    cfg.audioMix.sfxCues = [
      {
        id: "sfx-1",
        relativePath: statusWithAssets.validation.sfxAssets[0].relativePath,
        label: "Click",
        startSeconds: 0.5,
        volume: 0.5,
        fadeInSeconds: 0.02,
        fadeOutSeconds: 0.05
      }
    ];

    const report = await videoSvc.assembleFinalVideo(cfg);
    assert.equal(report.ffprobe.valid, true);
    assert.equal(report.ffprobe.width, 1080);
    assert.equal(report.ffprobe.height, 1920);
    assert.equal(report.ffprobe.fps, 30);
    assert.equal(report.ffprobe.videoCodec, "h264");
    assert.equal(report.ffprobe.audioCodec, "aac");
    assert.equal(report.ffprobe.pixelFormat, "yuv420p");
    assert.equal(report.ffprobe.hasVideoStream, true);
    assert.equal(report.ffprobe.hasAudioStream, true);
    assert.equal(report.ffprobe.decodeVerified, true);
    // Preserve full narration (2.6s) instead of cutting at 2.0s!
    assert.ok(report.ffprobe.durationSeconds >= 2.5, `Expected full ~2.6s duration preserved, got ${report.ffprobe.durationSeconds}`);
    assert.ok(fs.existsSync(path.join(project.workspacePath, report.outputMp4RelativePath)));
    assert.ok(report.previewMp4RelativePath && fs.existsSync(path.join(project.workspacePath, report.previewMp4RelativePath)));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "11_video", "assembly_report.json")));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "11_video", "ffmpeg_command_metadata.json")));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "11_video", "final_short.srt")));
    assert.ok(progressEvents.some((e) => e.status === "completed" && e.progressPercent === 100));

    // Duration mismatch fail_on_mismatch strategy check
    const mismatchCfg = createDefaultVideoAssemblyConfig(project.id);
    mismatchCfg.durationMismatchStrategy = "fail_on_mismatch";
    // Trigger >1s mismatch with longer narration
    generateSyntheticAudio(narrationMp3, 4.0, 520);
    await assert.rejects(() => videoSvc.assembleFinalVideo(mismatchCfg), /differs|mismatch/i);

    // Cancellation check (longer audio + slow preset; wait until encoding starts or 350ms, then cancel)
    generateSyntheticAudio(narrationMp3, 18.0, 440);
    const cancelCfg = createDefaultVideoAssemblyConfig(project.id);
    cancelCfg.preset = "slow";
    cancelCfg.crf = 16;
    const cancelPromise = videoSvc.assembleFinalVideo(cancelCfg);
    await new Promise((r) => setTimeout(r, 350));
    await videoSvc.cancelAssembly();
    await assert.rejects(() => cancelPromise, /cancelled/i);

    // Verify SQLite job history & dashboard completedVideos count
    const jobs = db.listJobs(project.id);
    assert.ok(jobs.some((j) => j.stage === "video_assembly" && j.status === "completed"));
    assert.ok(jobs.some((j) => j.stage === "video_assembly" && j.status === "cancelled"));
    assert.ok(db.getDashboardSummary().completedVideos >= 1);
  } finally {
    await videoSvc.cancelAssembly();
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Phase 5 short real-project asset test pairs copied Phase 4 ElevenLabs narration & subtitles with a synthetic 4s video fixture", async () => {
  const realMp3 = path.join(REAL_PROJECT_DIR, "08_audio", "narration", "narration_voiceover.mp3");
  const realSrt = path.join(REAL_PROJECT_DIR, "08_audio", "subtitles.srt");
  const realAlign = path.join(REAL_PROJECT_DIR, "08_audio", "alignment", "alignment.json");
  if (!fs.existsSync(realMp3) || !fs.existsSync(realSrt) || !fs.existsSync(realAlign)) {
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p5-realcopy-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: FFMPEG,
    defaultCategory: "Science"
  };

  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  const videoSvc = new VideoAssemblyService(db, pm, logger, () => FFMPEG, () => {});

  try {
    const project = pm.createProject({
      name: "Geiger Real Audio Short Fixture Test",
      topic: "Phase 5 assembly verification using Phase 4 ElevenLabs narration and short test clip",
      category: "Science"
    });

    // Copy genuine Phase 4 ElevenLabs narration (trimmed to 4s copy for fast CPU test) + SRT + alignment
    fs.mkdirSync(path.join(project.workspacePath, "08_audio", "narration"), { recursive: true });
    fs.mkdirSync(path.join(project.workspacePath, "08_audio", "alignment"), { recursive: true });
    execFileSync(
      FFMPEG,
      [
        "-y",
        "-t",
        "4",
        "-i",
        realMp3,
        "-acodec",
        "copy",
        path.join(project.workspacePath, "08_audio", "narration", "narration_voiceover.mp3")
      ],
      { stdio: "ignore" }
    );
    fs.copyFileSync(realSrt, path.join(project.workspacePath, "08_audio", "subtitles.srt"));
    fs.copyFileSync(realAlign, path.join(project.workspacePath, "08_audio", "alignment", "alignment.json"));

    // Create clearly labeled 4s synthetic placeholder Blender animation MP4 (since real project has 6 previews only)
    const testFixtureMp4 = path.join(project.workspacePath, "10_renders", "animation.mp4");
    execFileSync(
      FFMPEG,
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=540x960:rate=30:duration=4",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        testFixtureMp4
      ],
      { stdio: "ignore" }
    );

    const status = await videoSvc.getProjectStatus(project.id);
    assert.equal(status.validation.blenderSourceType, "video");
    assert.equal(status.validation.alignmentAvailable, true);
    assert.equal(status.validation.timingPrecision, "word_exact");

    const cfg = createDefaultVideoAssemblyConfig(project.id);
    cfg.preset = "ultrafast";
    cfg.generatePreviewClip = false;
    const report = await videoSvc.assembleFinalVideo(cfg);
    assert.equal(report.ffprobe.valid, true);
    assert.equal(report.ffprobe.width, 1080);
    assert.equal(report.ffprobe.height, 1920);
    assert.equal(report.ffprobe.audioCodec, "aac");
    assert.ok(report.ffprobe.durationSeconds >= 3.8);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

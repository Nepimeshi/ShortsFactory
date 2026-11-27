import fs from "node:fs";
import path from "node:path";
import type {
  AlignmentDocument,
  BlenderSceneReport,
  FramesSequenceInfo,
  ProjectRecord,
  SubtitleCue,
  VideoAudioAssetInfo,
  VideoDurationMismatchScene,
  VideoInputValidationResult
} from "../../shared/domainTypes.js";
import { probeMediaRaw } from "./ffprobeService.js";

function readJsonSafe<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

async function listAudioAssetsInDir(
  workspacePath: string,
  relDir: string,
  kind: "music" | "sfx",
  ffprobePath: string
): Promise<VideoAudioAssetInfo[]> {
  const absDir = path.join(workspacePath, relDir);
  if (!fs.existsSync(absDir)) return [];
  const exts = new Set([".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac"]);
  const out: VideoAudioAssetInfo[] = [];

  for (const name of fs.readdirSync(absDir).sort()) {
    const ext = path.extname(name).toLowerCase();
    if (!exts.has(ext)) continue;
    const full = path.join(absDir, name);
    const stat = fs.statSync(full);
    if (!stat.isFile() || stat.size === 0) continue;

    let dur: number | null = null;
    try {
      const raw = await probeMediaRaw(ffprobePath, full);
      const d = Number.parseFloat(raw.format?.duration ?? "");
      if (Number.isFinite(d) && d > 0) dur = Number(d.toFixed(3));
    } catch {
      dur = null;
    }

    out.push({
      id: `${kind}-${name}`,
      kind,
      fileName: name,
      relativePath: path.join(relDir, name),
      sizeBytes: stat.size,
      durationSeconds: dur
    });
  }
  return out;
}

export function inspectFramesDirectory(params: {
  framesDir: string;
  expectedStartFrame?: number;
  expectedEndFrame?: number;
  fps: number;
}): FramesSequenceInfo | null {
  if (!fs.existsSync(params.framesDir)) return null;
  const files = fs.readdirSync(params.framesDir).sort();
  const parsed: Array<{ prefix: string; digits: number; num: number; ext: string; name: string }> = [];

  for (const f of files) {
    const m = f.match(/^(.*?)(\d+)\.(png|jpg|jpeg|exr)$/i);
    if (!m || !m[2] || !m[3]) continue;
    const full = path.join(params.framesDir, f);
    if (!fs.statSync(full).isFile() || fs.statSync(full).size === 0) continue;
    parsed.push({
      prefix: m[1] ?? "",
      digits: m[2].length,
      num: Number.parseInt(m[2], 10),
      ext: m[3].toLowerCase(),
      name: f
    });
  }

  if (parsed.length === 0) return null;
  parsed.sort((a, b) => a.num - b.num);

  const first = parsed[0]!;
  const startNumber = params.expectedStartFrame ?? first.num;
  const endNumber = params.expectedEndFrame ?? parsed[parsed.length - 1]!.num;
  const presentSet = new Set(parsed.map((p) => p.num));
  const missingFrames: number[] = [];

  for (let f = startNumber; f <= endNumber; f++) {
    if (!presentSet.has(f)) {
      missingFrames.push(f);
    }
  }

  const expectedFrames = Math.max(parsed.length, endNumber - startNumber + 1);
  const durationSeconds =
    params.fps > 0 ? Number((parsed.length / params.fps).toFixed(3)) : null;

  return {
    dir: params.framesDir,
    prefix: first.prefix,
    digits: first.digits,
    extension: first.ext,
    startNumber: first.num,
    endNumber: parsed[parsed.length - 1]!.num,
    count: parsed.length,
    expectedFrames,
    missingFrames,
    fps: params.fps,
    width: null,
    height: null,
    durationSeconds
  };
}

export async function discoverProjectVideoInputs(
  project: ProjectRecord,
  ffprobePath: string
): Promise<VideoInputValidationResult> {
  const ws = project.workspacePath;
  const prod = readJsonSafe<{
    renderingSettings?: { fps?: number; resolutionX?: number; resolutionY?: number };
    videoMetadata?: { targetDurationSeconds?: number };
    animationTimings?: Array<{ sceneNumber: number; startFrame: number; endFrame: number }>;
  }>(path.join(ws, "production.json"));

  const sceneReport = readJsonSafe<BlenderSceneReport>(
    path.join(ws, "07_blender", "scene_report.json")
  );
  const storyboard = readJsonSafe<{
    scenes?: Array<{ sceneNumber: number; durationSeconds: number }>;
    totalDurationSeconds?: number;
  }>(path.join(ws, "04_storyboard", "storyboard.json"));
  const renderMeta = readJsonSafe<{ fps?: number; frameStart?: number; frameEnd?: number }>(
    path.join(ws, "10_renders", "render_metadata.json")
  );

  const fps =
    renderMeta?.fps ??
    sceneReport?.frameRange.fps ??
    prod?.renderingSettings?.fps ??
    30;
  const expectedStart = renderMeta?.frameStart ?? sceneReport?.frameRange.start ?? 1;
  const expectedEnd =
    renderMeta?.frameEnd ??
    sceneReport?.frameRange.end ??
    (prod?.animationTimings && prod.animationTimings.length > 0
      ? Math.max(...prod.animationTimings.map((t) => t.endFrame))
      : undefined);

  const missingRequired: string[] = [];
  const warnings: string[] = [];

  // 1. Discover Blender animation (single rendered video or sequential PNG frames in 10_renders/frames)
  const rendersDir = path.join(ws, "10_renders");
  const candidateVideos = ["animation.mp4", "render.mp4", "rendered_animation.mp4", "scene_animation.mp4", "output.mp4"];
  let blenderVideoPath: string | null = null;
  let blenderVideoDurationSeconds: number | null = null;

  for (const vidName of candidateVideos) {
    const candidate = path.join(rendersDir, vidName);
    if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) {
      blenderVideoPath = candidate;
      break;
    }
  }
  if (!blenderVideoPath && fs.existsSync(rendersDir)) {
    const anyVid = fs
      .readdirSync(rendersDir)
      .find((f) => /\.(mp4|mov|mkv|webm)$/i.test(f) && fs.statSync(path.join(rendersDir, f)).size > 0);
    if (anyVid) {
      blenderVideoPath = path.join(rendersDir, anyVid);
    }
  }

  if (blenderVideoPath) {
    try {
      const raw = await probeMediaRaw(ffprobePath, blenderVideoPath);
      const dur = Number.parseFloat(raw.format?.duration ?? "0");
      if (Number.isFinite(dur) && dur > 0) {
        blenderVideoDurationSeconds = Number(dur.toFixed(3));
      }
    } catch {
      blenderVideoDurationSeconds = null;
    }
  }

  const framesDir = path.join(rendersDir, "frames");
  const framesSequence = inspectFramesDirectory({
    framesDir,
    expectedStartFrame: expectedStart,
    expectedEndFrame: expectedEnd,
    fps
  });

  if (framesSequence) {
    const firstFramePath = path.join(
      framesDir,
      `${framesSequence.prefix}${String(framesSequence.startNumber).padStart(
        framesSequence.digits,
        "0"
      )}.${framesSequence.extension}`
    );
    try {
      const raw = await probeMediaRaw(ffprobePath, firstFramePath);
      const vs = raw.streams?.find((s) => s.codec_type === "video");
      if (vs) {
        framesSequence.width = vs.width ?? null;
        framesSequence.height = vs.height ?? null;
      }
    } catch {
      // keep null dimensions if probe fails
    }
  }

  const previewsDir = path.join(rendersDir, "previews");
  const previewCount = fs.existsSync(previewsDir)
    ? fs.readdirSync(previewsDir).filter((f) => /\.png$/i.test(f)).length
    : 0;

  let blenderSourceType: VideoInputValidationResult["blenderSourceType"] = "missing";
  let previewOnlyWarning: string | null = null;

  if (blenderVideoPath) {
    blenderSourceType = "video";
  } else if (framesSequence) {
    if (framesSequence.missingFrames.length > 0) {
      blenderSourceType = "incomplete";
      missingRequired.push(
        `Incomplete Blender frame sequence in 10_renders/frames/: ${framesSequence.count}/${framesSequence.expectedFrames} frames found (${framesSequence.missingFrames.length} missing, first missing frame #${framesSequence.missingFrames[0]}). Render the remaining frames in Render Queue.`
      );
    } else {
      blenderSourceType = "image_sequence";
    }
  } else {
    blenderSourceType = "missing";
    if (previewCount > 0) {
      previewOnlyWarning = `Only ${previewCount} storyboard preview images were found in 10_renders/previews/. Preview stills are NOT the full Blender animation — render the complete frame sequence into 10_renders/frames/ using the Render Queue first.`;
    }
    missingRequired.push(
      "Missing rendered Blender animation (no video in 10_renders/ and no image sequence in 10_renders/frames/)."
    );
  }

  // 2. Discover narration audio (prefer lossless WAV if available, otherwise primary MP3/OGG)
  const wavPath = path.join(ws, "08_audio", "narration", "narration_voiceover.wav");
  const mp3Path = path.join(ws, "08_audio", "narration", "narration_voiceover.mp3");
  let narrationSourcePath: string | null = null;
  let narrationRelativePath: string | null = null;

  if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 0) {
    narrationSourcePath = wavPath;
    narrationRelativePath = path.join("08_audio", "narration", "narration_voiceover.wav");
  } else if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 0) {
    narrationSourcePath = mp3Path;
    narrationRelativePath = path.join("08_audio", "narration", "narration_voiceover.mp3");
  } else {
    missingRequired.push(
      "Missing narration audio (expected 08_audio/narration/narration_voiceover.mp3 or .wav). Generate voiceover in Voice Studio first."
    );
  }

  let narrationDurationSeconds: number | null = null;
  if (narrationSourcePath) {
    try {
      const raw = await probeMediaRaw(ffprobePath, narrationSourcePath);
      const d = Number.parseFloat(raw.format?.duration ?? "0");
      if (Number.isFinite(d) && d > 0) {
        narrationDurationSeconds = Number(d.toFixed(3));
      }
    } catch {
      warnings.push("Failed to probe narration audio duration cleanly via FFprobe.");
    }
  }

  // 3. Subtitles & Alignment
  const srtPath = path.join(ws, "08_audio", "subtitles.srt");
  const vttPath = path.join(ws, "08_audio", "subtitles.vtt");
  const cuesJson = readJsonSafe<SubtitleCue[]>(
    path.join(ws, "08_audio", "alignment", "subtitle_cues.json")
  );
  const alignment = readJsonSafe<AlignmentDocument>(
    path.join(ws, "08_audio", "alignment", "alignment.json")
  );
  if (!fs.existsSync(srtPath) && !fs.existsSync(vttPath)) {
    warnings.push("No subtitles.srt or subtitles.vtt found in 08_audio/; assembly can proceed without burned subtitles.");
  }

  // 4. Optional Background Music & SFX assets
  const [backgroundMusicAssets, sfxAssets] = await Promise.all([
    listAudioAssetsInDir(ws, path.join("08_audio", "music"), "music", ffprobePath),
    listAudioAssetsInDir(ws, path.join("08_audio", "sfx"), "sfx", ffprobePath)
  ]);

  // 5. Duration & Scene Boundary Mismatch Analysis
  const videoDurationSeconds =
    blenderVideoDurationSeconds ?? framesSequence?.durationSeconds ?? null;
  const targetDurationSeconds =
    prod?.videoMetadata?.targetDurationSeconds ??
    storyboard?.totalDurationSeconds ??
    alignment?.targetDurationSeconds ??
    null;

  const affectedScenes: VideoDurationMismatchScene[] = [];
  if (alignment?.scenes) {
    for (const sc of alignment.scenes) {
      if (sc.hasConflict || Math.abs(sc.deltaSeconds) > 0.75 || Math.abs(sc.startOffsetSeconds ?? 0) > 1.0) {
        affectedScenes.push({
          sceneNumber: sc.sceneNumber,
          storyboardDurationSeconds: sc.storyboardDurationSeconds,
          actualAudioDurationSeconds: sc.actualAudioDurationSeconds,
          deltaSeconds: sc.deltaSeconds,
          startOffsetSeconds: sc.startOffsetSeconds ?? 0
        });
      }
    }
  }

  const refVideoDur = videoDurationSeconds ?? targetDurationSeconds;
  const diffSeconds =
    refVideoDur !== null && narrationDurationSeconds !== null
      ? Number((narrationDurationSeconds - refVideoDur).toFixed(3))
      : null;

  const mismatchDetected =
    (diffSeconds !== null && Math.abs(diffSeconds) > 1.0) || affectedScenes.length > 0;

  let mismatchExplanation: string | null = null;
  if (mismatchDetected) {
    const parts: string[] = [];
    if (diffSeconds !== null && Math.abs(diffSeconds) > 1.0) {
      parts.push(
        `Narration duration (${narrationDurationSeconds?.toFixed(2)}s) differs from ${
          videoDurationSeconds !== null ? "rendered video" : "storyboard target"
        } (${refVideoDur?.toFixed(2)}s) by ${diffSeconds >= 0 ? "+" : ""}${diffSeconds.toFixed(2)}s.`
      );
    }
    if (affectedScenes.length > 0) {
      parts.push(
        `Scene boundary/duration drift detected on Scene(s) ${affectedScenes
          .map((s) => `${s.sceneNumber} (${s.deltaSeconds >= 0 ? "+" : ""}${s.deltaSeconds.toFixed(2)}s)`)
          .join(", ")}.`
      );
    }
    mismatchExplanation = `${parts.join(" ")} Spoken words and Blender frames will not be silently cut.`;
    warnings.push(mismatchExplanation);
  }

  return {
    readyToAssemble: missingRequired.length === 0,
    blenderSourceType,
    blenderVideoPath,
    blenderVideoDurationSeconds,
    framesSequence,
    previewOnlyWarning,
    narrationSourcePath,
    narrationRelativePath,
    narrationDurationSeconds,
    subtitlesSrtPath: fs.existsSync(srtPath) ? srtPath : null,
    subtitlesVttPath: fs.existsSync(vttPath) ? vttPath : null,
    subtitleCuesCount: cuesJson?.length ?? 0,
    alignmentAvailable: Boolean(alignment),
    timingPrecision: alignment?.timingPrecision ?? null,
    storyboardScenesCount: storyboard?.scenes?.length ?? alignment?.scenes.length ?? 0,
    durationMismatch: {
      detected: mismatchDetected,
      videoDurationSeconds,
      narrationDurationSeconds,
      targetDurationSeconds,
      differenceSeconds: diffSeconds,
      affectedScenes,
      explanation: mismatchExplanation
    },
    backgroundMusicAssets,
    sfxAssets,
    missingRequired,
    warnings
  };
}

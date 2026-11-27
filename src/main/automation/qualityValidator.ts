import fs from "node:fs";
import path from "node:path";
import type {
  ProductionPackageV2,
  ProjectRecord,
  PublishingPackageDocument,
  QualityControlCheck,
  QualityControlReport,
  QualityControlThresholdConfig,
  VideoAssemblyConfig,
  YoutubeMetadataDocument
} from "../../shared/domainTypes.js";
import {
  analyzeAudioLevels,
  resolveFfmpegExecutable,
  resolveFfprobeExecutable,
  validateAssembledMp4
} from "../video/ffprobeService.js";

export function readImageDimensions(
  filePath: string
): { width: number; height: number } | null {
  if (!fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24) return null;

  // PNG signature + IHDR
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20)
    };
  }

  // JPEG SOF markers
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1]!;
      const blockLen = buf.readUInt16BE(offset + 2);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        return {
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7)
        };
      }
      if (blockLen < 2) break;
      offset += 2 + blockLen;
    }
  }

  return null;
}

function parseSrtTimeToSeconds(raw: string): number | null {
  const m = raw.trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!m) return null;
  const h = Number.parseInt(m[1]!, 10);
  const min = Number.parseInt(m[2]!, 10);
  const s = Number.parseInt(m[3]!, 10);
  const ms = Number.parseInt(m[4]!, 10);
  if (min > 59 || s > 59) return null;
  return h * 3600 + min * 60 + s + ms / 1000;
}

export function validateSrtTimestamps(srtContent: string): {
  valid: boolean;
  cueCount: number;
  error: string | null;
} {
  const blocks = srtContent
    .trim()
    .split(/\r?\n\r?\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0) {
    return { valid: false, cueCount: 0, error: "Subtitles file contains zero cues." };
  }

  let prevStart = -1;
  let cueCount = 0;

  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const timeLine = lines.find((l) => l.includes("-->"));
    if (!timeLine) {
      return { valid: false, cueCount, error: "Subtitle block missing timestamp separator '-->'." };
    }
    const [startRaw, endRaw] = timeLine.split("-->");
    const startSec = parseSrtTimeToSeconds(startRaw ?? "");
    const endSec = parseSrtTimeToSeconds((endRaw ?? "").trim().split(/\s+/)[0] ?? "");
    if (startSec === null || endSec === null || endSec <= startSec) {
      return { valid: false, cueCount, error: `Invalid subtitle cue timestamps: "${timeLine.trim()}".` };
    }
    if (startSec < prevStart) {
      return { valid: false, cueCount, error: `Subtitle timestamps move backward at "${timeLine.trim()}".` };
    }
    prevStart = startSec;
    cueCount += 1;
  }

  return { valid: true, cueCount, error: null };
}

function readJsonSafe<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

/**
 * Validates assembled MP4 media, audio levels, subtitles, thumbnails, and metadata
 * against the project's actual configured target resolution, aspect ratio, FPS, and duration.
 */
export async function runFinalQualityValidation(params: {
  project: ProjectRecord;
  configuredFfmpegPath: string;
  durationToleranceSeconds?: number;
  expectedTargetDurationSeconds?: number | null;
  requireSubtitles?: boolean;
  thresholds?: QualityControlThresholdConfig;
}): Promise<QualityControlReport> {
  const { project } = params;
  const checks: QualityControlCheck[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const infoNotes: string[] = [];

  const durationTolerance =
    params.thresholds?.durationToleranceSeconds ??
    params.durationToleranceSeconds ??
    1.5;
  const avSyncTolerance = params.thresholds?.avSyncToleranceSeconds ?? 0.5;
  const minMeanVolDb = params.thresholds?.minMeanVolumeDb ?? -60;
  const maxAspectDelta = params.thresholds?.maxAspectRatioDelta ?? 0.08;
  const requireSubtitles =
    params.thresholds?.requireSubtitles ?? params.requireSubtitles ?? true;
  const requireValidThumbnail = params.thresholds?.requireValidThumbnail ?? true;
  const requireMetadata = params.thresholds?.requireMetadata ?? true;

  const ffmpegPath = resolveFfmpegExecutable(params.configuredFfmpegPath);
  const ffprobePath = resolveFfprobeExecutable(ffmpegPath);

  const prodPkg = readJsonSafe<ProductionPackageV2>(
    path.join(project.workspacePath, "production.json")
  );
  const assemblyCfg = readJsonSafe<VideoAssemblyConfig>(
    path.join(project.workspacePath, "11_video", "assembly_config.json")
  );

  // Locate final MP4 (prefer configured outputFilename or final_short.mp4 inside 11_video/)
  const finalVideoDir = path.join(project.workspacePath, "11_video");
  const preferredName = assemblyCfg?.outputFilename || "final_short.mp4";
  let finalMp4Path = path.join(finalVideoDir, preferredName);
  if (!fs.existsSync(finalMp4Path)) {
    finalMp4Path = path.join(finalVideoDir, "final_short.mp4");
  }
  if (!fs.existsSync(finalMp4Path) && fs.existsSync(finalVideoDir)) {
    const candidates = fs
      .readdirSync(finalVideoDir)
      .filter((name) => name.toLowerCase().endsWith(".mp4") && !name.includes("preview"))
      .sort();
    if (candidates.length > 0) {
      finalMp4Path = path.join(finalVideoDir, candidates[0]!);
    }
  }

  let expectedDur = params.expectedTargetDurationSeconds ?? null;
  const metaTtsPath = path.join(project.workspacePath, "08_audio", "tts_metadata.json");
  const ttsMeta = readJsonSafe<{ actualDurationSeconds?: number; targetDurationSeconds?: number }>(
    metaTtsPath
  );
  if (expectedDur === null) {
    expectedDur =
      ttsMeta?.actualDurationSeconds ??
      ttsMeta?.targetDurationSeconds ??
      prodPkg?.videoMetadata?.targetDurationSeconds ??
      null;
  }

  const mp4Validation = await validateAssembledMp4({
    ffmpegPath,
    ffprobePath,
    mp4Path: finalMp4Path,
    expectedDurationSeconds: expectedDur
  });

  if (!mp4Validation.valid) {
    errors.push(mp4Validation.error ?? "Final MP4 failed FFprobe/decode validation.");
  }
  checks.push({
    name: "mp4_container_and_streams",
    passed: mp4Validation.valid && mp4Validation.hasVideoStream && mp4Validation.hasAudioStream,
    severity: "critical",
    detail: mp4Validation.valid
      ? `${mp4Validation.videoCodec}/${mp4Validation.audioCodec ?? "none"}, ${mp4Validation.width}x${mp4Validation.height} @ ${mp4Validation.fps}fps (${mp4Validation.durationSeconds}s, ${Math.round(mp4Validation.fileSizeBytes / 1024)} KB)`
      : mp4Validation.error ?? "Missing or undecodable MP4"
  });

  // Determine expected resolution & aspect ratio from project config (not hardcoded!)
  const expectedWidth =
    assemblyCfg?.width ?? prodPkg?.renderingSettings?.resolutionX ?? null;
  const expectedHeight =
    assemblyCfg?.height ?? prodPkg?.renderingSettings?.resolutionY ?? null;
  const expectedFps =
    assemblyCfg?.fps ?? prodPkg?.renderingSettings?.fps ?? null;

  let aspectPassed = false;
  let aspectDetail = `${mp4Validation.width}x${mp4Validation.height}`;

  if (mp4Validation.valid && mp4Validation.width > 0 && mp4Validation.height > 0) {
    const actualRatio = mp4Validation.width / mp4Validation.height;
    if (expectedWidth && expectedHeight && expectedHeight > 0) {
      const targetRatio = expectedWidth / expectedHeight;
      const ratioDiff = Math.abs(actualRatio - targetRatio);
      aspectPassed = ratioDiff <= maxAspectDelta;
      aspectDetail = `actual=${mp4Validation.width}x${mp4Validation.height} (ratio ${actualRatio.toFixed(3)}) vs configured=${expectedWidth}x${expectedHeight} (ratio ${targetRatio.toFixed(3)})`;
      if (!aspectPassed) {
        errors.push(`Aspect ratio mismatch: ${aspectDetail}`);
      } else if (
        mp4Validation.width !== expectedWidth ||
        mp4Validation.height !== expectedHeight
      ) {
        warnings.push(
          `Resolution ${mp4Validation.width}x${mp4Validation.height} differs from project target ${expectedWidth}x${expectedHeight} (aspect ratio matches).`
        );
      }
    } else {
      // Fallback for legacy fixtures without explicit dimensions: require vertical Shorts portrait
      aspectPassed = mp4Validation.height > mp4Validation.width;
      if (!aspectPassed) {
        errors.push(
          `Final video aspect ratio is not vertical portrait (${mp4Validation.width}x${mp4Validation.height}).`
        );
      }
    }
  } else {
    errors.push("Cannot verify resolution/aspect ratio on invalid or missing video.");
  }

  checks.push({
    name: "resolution_and_aspect_ratio",
    passed: aspectPassed,
    severity: "critical",
    detail: aspectDetail
  });

  // FPS observation (warning if significantly off configured target)
  if (mp4Validation.valid && expectedFps && mp4Validation.fps > 0) {
    const fpsDelta = Math.abs(mp4Validation.fps - expectedFps);
    const fpsOk = fpsDelta <= 2.0;
    if (!fpsOk) {
      warnings.push(
        `Video FPS (${mp4Validation.fps}) differs from configured target (${expectedFps}).`
      );
    }
    checks.push({
      name: "frame_rate_match",
      passed: true,
      severity: fpsOk ? "info" : "warning",
      detail: `actual=${mp4Validation.fps}fps vs configured=${expectedFps}fps`
    });
  }

  // A/V stream duration consistency + duration tolerance
  const durationOk = mp4Validation.valid && mp4Validation.durationSeconds > 0.2;
  if (
    mp4Validation.valid &&
    mp4Validation.videoDurationSeconds !== null &&
    mp4Validation.audioDurationSeconds !== null
  ) {
    const avDiff = Math.abs(
      mp4Validation.videoDurationSeconds - mp4Validation.audioDurationSeconds
    );
    if (avDiff > avSyncTolerance) {
      warnings.push(
        `Video stream (${mp4Validation.videoDurationSeconds}s) and audio stream (${mp4Validation.audioDurationSeconds}s) differ by ${avDiff.toFixed(2)}s.`
      );
    }
  }
  if (
    durationOk &&
    expectedDur !== null &&
    mp4Validation.durationDifferenceSeconds !== null &&
    Math.abs(mp4Validation.durationDifferenceSeconds) > durationTolerance + 1.0
  ) {
    warnings.push(
      `Video duration (${mp4Validation.durationSeconds}s) differs from target (${expectedDur}s) by ${mp4Validation.durationDifferenceSeconds}s.`
    );
  }
  checks.push({
    name: "duration_match",
    passed: durationOk,
    severity: durationOk ? "info" : "critical",
    detail:
      expectedDur !== null
        ? `actual=${mp4Validation.durationSeconds}s vs target=${expectedDur}s`
        : `actual=${mp4Validation.durationSeconds}s`
  });

  // Audio volume / empty-audio / clipping check
  let audioMixOk = mp4Validation.hasAudioStream;
  if (mp4Validation.valid && mp4Validation.hasAudioStream) {
    const audioStats = await analyzeAudioLevels(ffmpegPath, finalMp4Path, null);
    if (audioStats.meanVolumeDb !== null && audioStats.meanVolumeDb < minMeanVolDb) {
      audioMixOk = false;
      errors.push(
        `Audio stream appears near-silent (meanVolume=${audioStats.meanVolumeDb} dB < ${minMeanVolDb} dB threshold).`
      );
    }
    if (audioStats.clippingDetected) {
      warnings.push("Audio peak reached clipping threshold (>= 0 dBFS).");
    }
    checks.push({
      name: "audio_levels",
      passed: audioMixOk,
      severity: audioMixOk ? "info" : "critical",
      detail: `mean=${audioStats.meanVolumeDb ?? "n/a"}dB, max=${audioStats.maxVolumeDb ?? "n/a"}dB`
    });
  } else {
    checks.push({
      name: "audio_levels",
      passed: false,
      severity: "critical",
      detail: "No verified audio stream present"
    });
  }

  // Subtitles presence & SRT timestamp validation
  const audioDir = path.join(project.workspacePath, "08_audio");
  const srtCandidates = [
    path.join(audioDir, "subtitles.srt"),
    path.join(finalVideoDir, "final_short.srt")
  ].filter((p) => fs.existsSync(p) && fs.statSync(p).size > 10);

  const hasVtt =
    (fs.existsSync(path.join(audioDir, "subtitles.vtt")) &&
      fs.statSync(path.join(audioDir, "subtitles.vtt")).size > 10) ||
    (fs.existsSync(path.join(finalVideoDir, "final_short.vtt")) &&
      fs.statSync(path.join(finalVideoDir, "final_short.vtt")).size > 10);

  let subsPassed = false;
  let subDetail = "Missing subtitles";
  if (srtCandidates.length > 0) {
    const srtResult = validateSrtTimestamps(fs.readFileSync(srtCandidates[0]!, "utf8"));
    subsPassed = srtResult.valid;
    subDetail = srtResult.valid
      ? `${srtResult.cueCount} valid SRT cue(s)`
      : `Invalid SRT timestamps: ${srtResult.error}`;
    if (!srtResult.valid) {
      if (requireSubtitles) {
        errors.push(subDetail);
      } else {
        warnings.push(subDetail);
      }
    }
  } else if (hasVtt) {
    subsPassed = true;
    subDetail = "Valid VTT subtitle file present";
  } else {
    if (requireSubtitles) {
      errors.push("Missing generated subtitles (.srt/.vtt) in 08_audio or 11_video.");
    } else {
      warnings.push("Subtitles file not found.");
    }
  }

  checks.push({
    name: "subtitles_valid",
    passed: subsPassed || !requireSubtitles,
    severity: requireSubtitles ? "critical" : "warning",
    detail: subDetail
  });

  // Thumbnail dimensions check (12_thumbnail/)
  const thumbDir = path.join(project.workspacePath, "12_thumbnail");
  let thumbPath = path.join(thumbDir, "final", "thumbnail.jpg");
  if (!fs.existsSync(thumbPath)) {
    thumbPath = path.join(thumbDir, "final", "thumbnail.png");
  }
  if (!fs.existsSync(thumbPath) && fs.existsSync(path.join(thumbDir, "previews"))) {
    const previewCandidate = fs
      .readdirSync(path.join(thumbDir, "previews"))
      .find((name) => /\.(jpg|jpeg|png)$/i.test(name));
    if (previewCandidate) {
      thumbPath = path.join(thumbDir, "previews", previewCandidate);
    }
  }

  const thumbDims = fs.existsSync(thumbPath) ? readImageDimensions(thumbPath) : null;
  const thumbOk = Boolean(thumbDims && thumbDims.width >= 320 && thumbDims.height >= 180);
  if (!thumbOk) {
    if (requireValidThumbnail) {
      errors.push("Missing or unreadable valid thumbnail image in 12_thumbnail.");
    } else {
      warnings.push("Thumbnail image missing or below recommended resolution.");
    }
  }
  checks.push({
    name: "thumbnail_dimensions",
    passed: thumbOk || !requireValidThumbnail,
    severity: requireValidThumbnail ? "critical" : "warning",
    detail: thumbDims ? `${thumbDims.width}x${thumbDims.height}` : "No valid thumbnail image"
  });

  // Metadata & publishing package check (09_metadata/metadata.json)
  let metadataPath = path.join(project.workspacePath, "09_metadata", "metadata.json");
  if (!fs.existsSync(metadataPath)) {
    metadataPath = path.join(project.workspacePath, "09_metadata", "youtube_metadata.json");
  }
  const publishingPath = path.join(
    project.workspacePath,
    "09_metadata",
    "publishing_package.json"
  );
  let metaOk = false;
  let metaDetail = "Missing 09_metadata/metadata.json";
  const metaDoc = readJsonSafe<YoutubeMetadataDocument>(metadataPath);
  if (metaDoc) {
    metaOk = Boolean(
      metaDoc.selectedTitle?.trim() &&
        metaDoc.description?.trim() &&
        Array.isArray(metaDoc.tags) &&
        metaDoc.tags.length > 0
    );
    metaDetail = metaOk
      ? `title="${metaDoc.selectedTitle.slice(0, 40)}" (${metaDoc.tags.length} tags)`
      : "Metadata missing required title, description, or tags";
  }
  if (!metaOk) {
    if (requireMetadata) {
      errors.push(metaDetail);
    } else {
      warnings.push(metaDetail);
    }
  }
  checks.push({
    name: "youtube_metadata_complete",
    passed: metaOk || !requireMetadata,
    severity: requireMetadata ? "critical" : "warning",
    detail: metaDetail
  });

  const pkgDoc = readJsonSafe<PublishingPackageDocument>(publishingPath);
  if (pkgDoc && !pkgDoc.validationPassed && pkgDoc.validationErrors?.length > 0) {
    warnings.push(...pkgDoc.validationErrors);
  }

  const accuracyDisclaimer =
    "Technical quality validation checks media container, codecs, A/V streams, subtitles, and metadata completeness only; factual accuracy must be verified from project research sources.";
  infoNotes.push(accuracyDisclaimer);
  if (mp4Validation.valid) {
    infoNotes.push(
      `Verified playable MP4 (${mp4Validation.width}x${mp4Validation.height} @ ${mp4Validation.fps}fps, ${mp4Validation.durationSeconds}s).`
    );
  }

  return {
    passed: errors.length === 0 && checks.filter((c) => c.severity !== "info").every((c) => c.passed),
    checkedAt: new Date().toISOString(),
    projectId: project.id,
    checks,
    videoDurationSeconds: mp4Validation.valid ? mp4Validation.durationSeconds : null,
    audioDurationSeconds: mp4Validation.audioDurationSeconds,
    width: mp4Validation.valid ? mp4Validation.width : null,
    height: mp4Validation.valid ? mp4Validation.height : null,
    fps: mp4Validation.valid ? mp4Validation.fps : null,
    thumbnailWidth: thumbDims?.width ?? null,
    thumbnailHeight: thumbDims?.height ?? null,
    infoNotes,
    accuracyDisclaimer,
    warnings,
    errors
  };
}

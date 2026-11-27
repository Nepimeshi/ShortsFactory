import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AudioMixLevelCheck,
  FfmpegEncoderCapabilities,
  FfprobeValidationReport
} from "../../shared/domainTypes.js";

const execFileAsync = promisify(execFile);

export function resolveFfmpegExecutable(configuredPath: string): string {
  const cleaned = configuredPath.trim();
  if (cleaned) {
    if (!path.isAbsolute(cleaned) || fs.existsSync(cleaned)) {
      return cleaned;
    }
  }
  if (fs.existsSync("/usr/bin/ffmpeg")) {
    return "/usr/bin/ffmpeg";
  }
  return "ffmpeg";
}

export function resolveFfprobeExecutable(ffmpegPath: string): string {
  if (ffmpegPath && path.isAbsolute(ffmpegPath)) {
    const sibling = path.join(path.dirname(ffmpegPath), "ffprobe");
    if (fs.existsSync(sibling)) {
      return sibling;
    }
  }
  if (fs.existsSync("/usr/bin/ffprobe")) {
    return "/usr/bin/ffprobe";
  }
  return "ffprobe";
}

function parseFrameRate(raw: unknown): number {
  if (typeof raw !== "string" || !raw.includes("/")) {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Number(n.toFixed(3)) : 0;
  }
  const [numStr, denStr] = raw.split("/");
  const num = Number(numStr);
  const den = Number(denStr);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return 0;
  return Number((num / den).toFixed(3));
}

export async function probeFfmpegEncoders(
  configuredFfmpegPath: string
): Promise<FfmpegEncoderCapabilities> {
  const ffmpegPath = resolveFfmpegExecutable(configuredFfmpegPath);
  const ffprobePath = resolveFfprobeExecutable(ffmpegPath);

  let ffmpegInstalled = false;
  let ffprobeInstalled = false;
  const availableVideoEncoders: string[] = [];
  const hardwareEncodersAvailable: string[] = [];
  let assFilterAvailable = false;
  let subtitlesFilterAvailable = false;
  let loudnormAvailable = false;
  let volumedetectAvailable = false;

  try {
    await execFileAsync(ffprobePath, ["-version"], { timeout: 5000 });
    ffprobeInstalled = true;
  } catch {
    ffprobeInstalled = false;
  }

  try {
    const [{ stdout: encOut }, { stdout: fltOut }] = await Promise.all([
      execFileAsync(ffmpegPath, ["-hide_banner", "-encoders"], { timeout: 5000 }),
      execFileAsync(ffmpegPath, ["-hide_banner", "-filters"], { timeout: 5000 })
    ]);
    ffmpegInstalled = true;

    for (const candidate of ["libx264", "libx265"]) {
      if (new RegExp(`\\b${candidate}\\b`).test(encOut)) {
        availableVideoEncoders.push(candidate);
      }
    }
    for (const hw of ["h264_vaapi", "hevc_vaapi", "h264_amf", "hevc_amf", "h264_nvenc"]) {
      if (new RegExp(`\\b${hw}\\b`).test(encOut)) {
        hardwareEncodersAvailable.push(hw);
      }
    }

    assFilterAvailable = /\bass\b/.test(fltOut);
    subtitlesFilterAvailable = /\bsubtitles\b/.test(fltOut);
    loudnormAvailable = /\bloudnorm\b/.test(fltOut);
    volumedetectAvailable = /\bvolumedetect\b/.test(fltOut);
  } catch {
    ffmpegInstalled = false;
  }

  return {
    ffmpegInstalled,
    ffmpegPath,
    ffprobeInstalled,
    ffprobePath,
    availableVideoEncoders,
    hardwareEncodersAvailable,
    defaultVideoCodec: "libx264",
    assFilterAvailable,
    subtitlesFilterAvailable,
    loudnormAvailable,
    volumedetectAvailable
  };
}

interface RawFfprobeJson {
  format?: {
    format_name?: string;
    duration?: string;
    size?: string;
  };
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    pix_fmt?: string;
    r_frame_rate?: string;
    avg_frame_rate?: string;
    duration?: string;
  }>;
}

export async function probeMediaRaw(
  ffprobePath: string,
  filePath: string
): Promise<RawFfprobeJson> {
  const { stdout } = await execFileAsync(
    ffprobePath,
    [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath
    ],
    { timeout: 15000 }
  );
  return JSON.parse(stdout) as RawFfprobeJson;
}

export async function verifyMediaDecodable(
  ffmpegPath: string,
  filePath: string
): Promise<{ ok: boolean; error: string | null }> {
  try {
    await execFileAsync(
      ffmpegPath,
      ["-v", "error", "-i", filePath, "-f", "null", "-"],
      { timeout: 60000 }
    );
    return { ok: true, error: null };
  } catch (err) {
    const e = err as Error & { stderr?: string };
    return {
      ok: false,
      error: (e.stderr || e.message || "Decode verification failed").trim().slice(0, 500)
    };
  }
}

export async function validateAssembledMp4(params: {
  ffmpegPath: string;
  ffprobePath: string;
  mp4Path: string;
  expectedDurationSeconds: number | null;
}): Promise<FfprobeValidationReport> {
  if (!fs.existsSync(params.mp4Path) || fs.statSync(params.mp4Path).size === 0) {
    return {
      valid: false,
      containerFormat: "",
      durationSeconds: 0,
      width: 0,
      height: 0,
      fps: 0,
      videoCodec: "",
      audioCodec: null,
      pixelFormat: "",
      hasVideoStream: false,
      hasAudioStream: false,
      videoDurationSeconds: null,
      audioDurationSeconds: null,
      expectedDurationSeconds: params.expectedDurationSeconds,
      durationDifferenceSeconds: null,
      fileSizeBytes: 0,
      decodeVerified: false,
      error: "Output MP4 file is missing or empty."
    };
  }

  try {
    const raw = await probeMediaRaw(params.ffprobePath, params.mp4Path);
    const streams = raw.streams ?? [];
    const videoStream = streams.find((s) => s.codec_type === "video");
    const audioStream = streams.find((s) => s.codec_type === "audio");

    const formatDur = Number.parseFloat(raw.format?.duration ?? "0") || 0;
    const videoDur =
      videoStream?.duration !== undefined
        ? Number.parseFloat(videoStream.duration)
        : formatDur || null;
    const audioDur =
      audioStream?.duration !== undefined
        ? Number.parseFloat(audioStream.duration)
        : formatDur || null;

    const decode = await verifyMediaDecodable(params.ffmpegPath, params.mp4Path);
    const sizeBytes = fs.statSync(params.mp4Path).size;
    const fps = parseFrameRate(videoStream?.avg_frame_rate || videoStream?.r_frame_rate);
    const hasVideoStream = Boolean(videoStream);
    const hasAudioStream = Boolean(audioStream);

    const expected = params.expectedDurationSeconds;
    const durationDifferenceSeconds =
      expected !== null ? Number((formatDur - expected).toFixed(3)) : null;

    const valid =
      decode.ok &&
      hasVideoStream &&
      hasAudioStream &&
      formatDur > 0.05 &&
      (videoStream?.width ?? 0) > 0 &&
      (videoStream?.height ?? 0) > 0;

    return {
      valid,
      containerFormat: raw.format?.format_name ?? "unknown",
      durationSeconds: Number(formatDur.toFixed(3)),
      width: videoStream?.width ?? 0,
      height: videoStream?.height ?? 0,
      fps,
      videoCodec: videoStream?.codec_name ?? "unknown",
      audioCodec: audioStream?.codec_name ?? null,
      pixelFormat: videoStream?.pix_fmt ?? "unknown",
      hasVideoStream,
      hasAudioStream,
      videoDurationSeconds: videoDur !== null && Number.isFinite(videoDur) ? Number(videoDur.toFixed(3)) : null,
      audioDurationSeconds: audioDur !== null && Number.isFinite(audioDur) ? Number(audioDur.toFixed(3)) : null,
      expectedDurationSeconds: expected,
      durationDifferenceSeconds,
      fileSizeBytes: sizeBytes,
      decodeVerified: decode.ok,
      error: !decode.ok
        ? decode.error
        : !hasVideoStream || !hasAudioStream
          ? "Output MP4 is missing required video or audio stream."
          : null
    };
  } catch (err) {
    return {
      valid: false,
      containerFormat: "",
      durationSeconds: 0,
      width: 0,
      height: 0,
      fps: 0,
      videoCodec: "",
      audioCodec: null,
      pixelFormat: "",
      hasVideoStream: false,
      hasAudioStream: false,
      videoDurationSeconds: null,
      audioDurationSeconds: null,
      expectedDurationSeconds: params.expectedDurationSeconds,
      durationDifferenceSeconds: null,
      fileSizeBytes: fs.existsSync(params.mp4Path) ? fs.statSync(params.mp4Path).size : 0,
      decodeVerified: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export async function analyzeAudioLevels(
  ffmpegPath: string,
  mediaPath: string,
  musicVolumeRatio: number | null
): Promise<AudioMixLevelCheck> {
  let maxVolumeDb: number | null = null;
  let meanVolumeDb: number | null = null;
  let clippingDetected = false;

  try {
    const { stderr } = await execFileAsync(
      ffmpegPath,
      ["-hide_banner", "-i", mediaPath, "-vn", "-af", "volumedetect", "-f", "null", "-"],
      { timeout: 30000 }
    );
    const maxMatch = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
    const meanMatch = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
    if (maxMatch?.[1]) {
      maxVolumeDb = Number.parseFloat(maxMatch[1]);
      clippingDetected = maxVolumeDb >= -0.1;
    }
    if (meanMatch?.[1]) {
      meanVolumeDb = Number.parseFloat(meanMatch[1]);
    }
  } catch {
    // non-fatal diagnostics
  }

  const musicTooLoudWarning =
    musicVolumeRatio !== null && musicVolumeRatio > 0.4
      ? `Background music volume (${Math.round(musicVolumeRatio * 100)}%) is high relative to primary narration; consider lowering below 35%.`
      : null;

  return {
    clippingDetected,
    maxVolumeDb,
    meanVolumeDb,
    musicTooLoudWarning
  };
}

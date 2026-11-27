import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function resolveFfprobePath(ffmpegPath: string): string {
  if (!ffmpegPath || ffmpegPath === "ffmpeg") {
    return "ffprobe";
  }
  const dir = path.dirname(ffmpegPath);
  const candidate = path.join(dir, "ffprobe");
  return fs.existsSync(candidate) ? candidate : "ffprobe";
}

export function extractWavDurationSeconds(buf: Buffer): number | null {
  if (buf.length < 44) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  const byteRate = buf.readUInt32LE(28);
  const dataSize = buf.readUInt32LE(40);
  if (byteRate <= 0 || dataSize <= 0) return null;
  return Number((dataSize / byteRate).toFixed(3));
}

export async function measureAudioDurationSeconds(
  filePath: string,
  ffmpegPath: string
): Promise<number> {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
    throw new Error(`Audio file missing or empty: ${filePath}`);
  }

  if (filePath.toLowerCase().endsWith(".wav")) {
    const header = fs.readFileSync(filePath);
    const wavDur = extractWavDurationSeconds(header);
    if (wavDur !== null && wavDur > 0) {
      return wavDur;
    }
  }

  const ffprobePath = resolveFfprobePath(ffmpegPath);
  const { stdout } = await execFileAsync(
    ffprobePath,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath
    ],
    { timeout: 10000 }
  );

  const parsed = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Could not determine valid audio duration for ${path.basename(filePath)}`);
  }
  return Number(parsed.toFixed(3));
}

export async function convertAudioToWav(
  inputPath: string,
  outputWavPath: string,
  ffmpegPath: string
): Promise<string> {
  if (!fs.existsSync(inputPath) || fs.statSync(inputPath).size === 0) {
    throw new Error(`Source audio file missing or empty: ${inputPath}`);
  }
  fs.mkdirSync(path.dirname(outputWavPath), { recursive: true });
  await execFileAsync(
    ffmpegPath || "ffmpeg",
    ["-y", "-i", inputPath, "-acodec", "pcm_s16le", "-ar", "44100", "-ac", "1", outputWavPath],
    { timeout: 60000 }
  );
  if (!fs.existsSync(outputWavPath) || fs.statSync(outputWavPath).size === 0) {
    throw new Error("FFmpeg WAV conversion produced an empty file.");
  }
  return outputWavPath;
}

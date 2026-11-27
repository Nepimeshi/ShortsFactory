import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type {
  ChannelBrandingConfig,
  ThumbnailFontFamily,
  ThumbnailTextPlacement,
  ThumbnailTextTreatment
} from "../../shared/domainTypes.js";
import { escapeFfmpegFilterPath } from "../system/platform.js";
import { probeMediaRaw } from "../video/ffprobeService.js";
import { resolveFontFile } from "./types.js";

const execFileAsync = promisify(execFile);

function escapeDrawtextText(text: string): string {
  return text
    .replace(/\\/g, "\\\\\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/%/g, "\\%")
    .replace(/,/g, "\\,");
}

function escapeFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'");
}

function wrapHeadlineLines(text: string, maxCharsPerLine: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    const cand = current ? `${current} ${w}` : w;
    if (cand.length <= maxCharsPerLine) {
      current = cand;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

function hexToFfmpegColor(hex: string, alpha = 1.0): string {
  const cleaned = hex.replace("#", "").trim().slice(0, 6).padEnd(6, "F");
  return `0x${cleaned}@${Math.max(0, Math.min(1, alpha)).toFixed(2)}`;
}

export async function validateImageDimensions(params: {
  ffprobePath: string;
  imagePath: string;
  expectedWidth: number;
  expectedHeight: number;
}): Promise<{
  valid: boolean;
  width: number;
  height: number;
  fileSizeBytes: number;
  error: string | null;
}> {
  if (!fs.existsSync(params.imagePath)) {
    return {
      valid: false,
      width: 0,
      height: 0,
      fileSizeBytes: 0,
      error: `Output image missing: ${path.basename(params.imagePath)}`
    };
  }
  const size = fs.statSync(params.imagePath).size;
  if (size < 1024) {
    return {
      valid: false,
      width: 0,
      height: 0,
      fileSizeBytes: size,
      error: `Output image too small or corrupt (${size} bytes).`
    };
  }

  try {
    const raw = await probeMediaRaw(params.ffprobePath, params.imagePath);
    const vs = raw.streams?.find((s) => s.codec_type === "video");
    const w = vs?.width ?? 0;
    const h = vs?.height ?? 0;
    if (w !== params.expectedWidth || h !== params.expectedHeight) {
      return {
        valid: false,
        width: w,
        height: h,
        fileSizeBytes: size,
        error: `Dimension mismatch: got ${w}x${h}, expected ${params.expectedWidth}x${params.expectedHeight}.`
      };
    }
    return { valid: true, width: w, height: h, fileSizeBytes: size, error: null };
  } catch (err) {
    return {
      valid: false,
      width: 0,
      height: 0,
      fileSizeBytes: size,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export async function composeThumbnailWithTypography(params: {
  ffmpegPath: string;
  ffprobePath: string;
  rawImagePath: string;
  outputPngPath: string;
  outputJpgPath?: string;
  width: number;
  height: number;
  headlineText: string;
  supportingText: string;
  placement: ThumbnailTextPlacement;
  fontFamily: ThumbnailFontFamily;
  primaryColorHex: string;
  textColorHex: string;
  outlineColorHex: string;
  textTreatment: ThumbnailTextTreatment;
  contrastBoost: number;
  branding: ChannelBrandingConfig;
}): Promise<void> {
  if (!fs.existsSync(params.rawImagePath) || fs.statSync(params.rawImagePath).size === 0) {
    throw new Error(`Raw thumbnail source missing: ${params.rawImagePath}`);
  }

  fs.mkdirSync(path.dirname(params.outputPngPath), { recursive: true });
  const fontFile = escapeFilterPath(resolveFontFile(params.fontFamily));
  const { width, height } = params;
  const isVertical = height >= width;
  const maxChars = isVertical ? 14 : 24;
  const headlineLines = wrapHeadlineLines(params.headlineText.toUpperCase(), maxChars);
  const subText = params.supportingText.trim();

  const fontSize = Math.round(width * (isVertical ? 0.088 : 0.068));
  const subFontSize = Math.round(fontSize * 0.52);
  const lineGap = Math.round(fontSize * 1.18);

  // Safe zone Y coordinate anchored cleanly away from phone UI edges
  let baseY: number;
  if (params.placement === "top_safe") {
    baseY = Math.round(height * 0.085);
  } else if (params.placement === "upper_third") {
    baseY = Math.round(height * 0.22);
  } else if (params.placement === "center_bottom") {
    baseY = Math.round(height * 0.56);
  } else {
    baseY = Math.round(height * 0.72);
  }

  const contrast = Math.max(0.8, Math.min(1.5, params.contrastBoost));
  const filters: string[] = [
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    `eq=contrast=${contrast.toFixed(2)}:saturation=1.08`,
    "setsar=1"
  ];

  // Dark gradient/band backdrop behind headline for mobile readability
  if (headlineLines.length > 0 && params.textTreatment !== "bold_outline_shadow") {
    const bandH = headlineLines.length * lineGap + (subText ? subFontSize * 1.9 : Math.round(fontSize * 0.7));
    const bandY = Math.max(0, baseY - Math.round(fontSize * 0.32));
    filters.push(
      `drawbox=x=${Math.round(width * 0.05)}:y=${bandY}:w=${Math.round(width * 0.9)}:h=${bandH}:color=${hexToFfmpegColor(params.outlineColorHex, 0.72)}:t=fill`
    );
  }

  const borderW = params.textTreatment === "pill_backdrop" ? 4 : Math.max(6, Math.round(fontSize * 0.1));
  const textColor = hexToFfmpegColor(params.textColorHex, 1.0);
  const accentColor = hexToFfmpegColor(params.primaryColorHex, 1.0);
  const borderColor = hexToFfmpegColor(params.outlineColorHex, 1.0);

  const escapedFontFile = escapeFfmpegFilterPath(fontFile);

  headlineLines.forEach((line, idx) => {
    const lineColor =
      params.textTreatment === "split_highlight" && idx === headlineLines.length - 1
        ? accentColor
        : textColor;
    const yPos = baseY + idx * lineGap;
    filters.push(
      `drawtext=fontfile='${escapedFontFile}':text='${escapeDrawtextText(line)}':` +
        `fontsize=${fontSize}:fontcolor=${lineColor}:` +
        `borderw=${borderW}:bordercolor=${borderColor}:` +
        `shadowcolor=0x000000@0.75:shadowx=4:shadowy=4:` +
        `x=(w-text_w)/2:y=${yPos}`
    );
  });

  if (subText) {
    const subY = baseY + headlineLines.length * lineGap + Math.round(subFontSize * 0.35);
    filters.push(
      `drawtext=fontfile='${escapedFontFile}':text='${escapeDrawtextText(subText)}':` +
        `fontsize=${subFontSize}:fontcolor=${accentColor}:` +
        `borderw=${Math.max(3, Math.round(borderW * 0.6))}:bordercolor=${borderColor}:` +
        `x=(w-text_w)/2:y=${subY}`
    );
  }

  // Optional user-configured brand badge or channel signature (never invented!)
  const brandLabel = params.branding.recurringBadgeText.trim() || params.branding.channelName.trim();
  if (brandLabel) {
    const badgeSize = Math.max(20, Math.round(width * 0.028));
    filters.push(
      `drawtext=fontfile='${escapedFontFile}':text='${escapeDrawtextText(brandLabel)}':` +
        `fontsize=${badgeSize}:fontcolor=${textColor}:borderw=3:bordercolor=${borderColor}:` +
        `x=${Math.round(width * 0.06)}:y=${Math.round(height - badgeSize * 2.2)}`
    );
  }

  const hasLogo =
    Boolean(params.branding.logoPath) && fs.existsSync(params.branding.logoPath!);

  const args: string[] = ["-y", "-hide_banner", "-i", params.rawImagePath];
  if (hasLogo) {
    const logoW = Math.round(width * 0.14);
    args.push("-i", params.branding.logoPath!);
    args.push(
      "-filter_complex",
      `[0:v]${filters.join(",")}[base];[1:v]scale=${logoW}:-1[logo];[base][logo]overlay=W-w-${Math.round(width * 0.05)}:H-h-${Math.round(height * 0.04)}[vout]`,
      "-map",
      "[vout]"
    );
  } else {
    args.push("-vf", filters.join(","));
  }

  args.push("-frames:v", "1", params.outputPngPath);
  await execFileAsync(params.ffmpegPath, args, { timeout: 30000 });

  const checkPng = await validateImageDimensions({
    ffprobePath: params.ffprobePath,
    imagePath: params.outputPngPath,
    expectedWidth: width,
    expectedHeight: height
  });
  if (!checkPng.valid) {
    throw new Error(`Thumbnail PNG validation failed: ${checkPng.error}`);
  }

  if (params.outputJpgPath) {
    fs.mkdirSync(path.dirname(params.outputJpgPath), { recursive: true });
    await execFileAsync(
      params.ffmpegPath,
      ["-y", "-hide_banner", "-i", params.outputPngPath, "-q:v", "2", params.outputJpgPath],
      { timeout: 15000 }
    );
    const checkJpg = await validateImageDimensions({
      ffprobePath: params.ffprobePath,
      imagePath: params.outputJpgPath,
      expectedWidth: width,
      expectedHeight: height
    });
    if (!checkJpg.valid) {
      throw new Error(`Thumbnail JPG validation failed: ${checkJpg.error}`);
    }
  }
}

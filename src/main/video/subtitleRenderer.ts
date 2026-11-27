import fs from "node:fs";
import path from "node:path";
import type { SubtitleCue, SubtitleStyleSettings } from "../../shared/domainTypes.js";

function hexToAssColor(hex: string, alphaRatio = 1.0): string {
  const cleaned = hex.replace("#", "").trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split("")
          .map((c) => c + c)
          .join("")
      : cleaned.padEnd(6, "F").slice(0, 6);
  const r = full.slice(0, 2).toUpperCase();
  const g = full.slice(2, 4).toUpperCase();
  const b = full.slice(4, 6).toUpperCase();
  // ASS alpha: 00 = opaque, FF = transparent
  const aByte = Math.max(0, Math.min(255, Math.round((1 - Math.max(0, Math.min(1, alphaRatio))) * 255)));
  const a = aByte.toString(16).toUpperCase().padStart(2, "0");
  return `&H${a}${b}${g}${r}`;
}

function formatAssTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.min(99, Math.floor((safe - Math.floor(safe)) * 100));
  return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function mapAssAlignment(style: SubtitleStyleSettings): { assAlign: number; marginV: number } {
  const colOffset = style.alignment === "left" ? 1 : style.alignment === "right" ? 3 : 2;
  if (style.verticalPosition === "top") {
    return { assAlign: 6 + colOffset, marginV: 140 };
  }
  if (style.verticalPosition === "center") {
    return { assAlign: 3 + colOffset, marginV: 60 };
  }
  if (style.verticalPosition === "bottom") {
    return { assAlign: colOffset, marginV: 120 };
  }
  // lower_third (default safe zone above YouTube Shorts UI controls)
  return { assAlign: colOffset, marginV: 320 };
}

function wrapCueText(text: string, maxCharsPerLine: number): string {
  const words = text.replace(/\r?\n/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const limit = Math.max(14, maxCharsPerLine);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3).join("\\N");
}

function parseSrtTimestamp(ts: string): number {
  const m = ts.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!m) return 0;
  return (
    Number(m[1]) * 3600 +
    Number(m[2]) * 60 +
    Number(m[3]) +
    Number(m[4]!.padEnd(3, "0").slice(0, 3)) / 1000
  );
}

export function parseSrtOrVttToCues(rawText: string): SubtitleCue[] {
  const normalized = rawText.replace(/^WEBVTT[^\n]*\n+/i, "").trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\r?\n\s*\r?\n/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const arrowIdx = lines.findIndex((l) => l.includes("-->"));
    if (arrowIdx < 0) continue;
    const timingLine = lines[arrowIdx]!;
    const [startStr, endStr] = timingLine.split("-->").map((p) => p.trim().split(/\s+/)[0] ?? "");
    const textLines = lines.slice(arrowIdx + 1);
    if (!startStr || !endStr || textLines.length === 0) continue;
    cues.push({
      index: cues.length + 1,
      startSeconds: parseSrtTimestamp(startStr),
      endSeconds: parseSrtTimestamp(endStr),
      text: textLines.join(" ")
    });
  }
  return cues;
}

export function buildStyledAssContent(params: {
  cues: SubtitleCue[];
  style: SubtitleStyleSettings;
  playResX: number;
  playResY: number;
}): string {
  const { style, playResX, playResY } = params;
  const primary = hexToAssColor(style.primaryColorHex, 1.0);
  const outline = hexToAssColor(style.outlineColorHex, 1.0);
  const back = hexToAssColor("#000000", style.backgroundBox ? style.backgroundOpacity : 0);
  const borderStyle = style.backgroundBox ? 3 : 1;
  const { assAlign, marginV } = mapAssAlignment(style);
  const fontSize = Math.max(16, Math.round((style.fontSize / 1080) * playResX));

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: ShortsDefault,${style.fontName},${fontSize},${primary},&H000000FF,${outline},${back},-1,0,0,0,100,100,0,0,${borderStyle},${style.outlineWidth},0,${assAlign},64,64,${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
  ];

  const dialogues = params.cues
    .filter((c) => c.endSeconds > c.startSeconds && c.text.trim().length > 0)
    .map((c) => {
      const wrapped = wrapCueText(c.text, style.maxLineLength);
      return `Dialogue: 0,${formatAssTime(c.startSeconds)},${formatAssTime(
        c.endSeconds
      )},ShortsDefault,,0,0,0,,${wrapped}`;
    });

  return `${header.join("\n")}\n${dialogues.join("\n")}\n`;
}

export function loadProjectSubtitleCues(workspacePath: string, sourceFormat: "srt" | "vtt"): SubtitleCue[] {
  const cuesJsonPath = path.join(workspacePath, "08_audio", "alignment", "subtitle_cues.json");
  if (fs.existsSync(cuesJsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cuesJsonPath, "utf8")) as SubtitleCue[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch {
      // fall through
    }
  }
  const preferredPath = path.join(
    workspacePath,
    "08_audio",
    sourceFormat === "vtt" ? "subtitles.vtt" : "subtitles.srt"
  );
  if (fs.existsSync(preferredPath)) {
    return parseSrtOrVttToCues(fs.readFileSync(preferredPath, "utf8"));
  }
  const fallbackPath = path.join(workspacePath, "08_audio", "subtitles.srt");
  if (fs.existsSync(fallbackPath)) {
    return parseSrtOrVttToCues(fs.readFileSync(fallbackPath, "utf8"));
  }
  return [];
}

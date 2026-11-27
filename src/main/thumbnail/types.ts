import fs from "node:fs";
import type {
  ChannelBrandingConfig,
  ThumbnailAspectPreset,
  ThumbnailFontFamily,
  ThumbnailGenerationConfig
} from "../../shared/domainTypes.js";

export function createDefaultChannelBranding(): ChannelBrandingConfig {
  return {
    channelName: "",
    primaryColorHex: "#38BDF8",
    secondaryColorHex: "#F59E0B",
    textColorHex: "#FFFFFF",
    backgroundTintHex: "#0B0F17",
    fontFamily: "DejaVu Sans Bold",
    thumbnailStyle: "high_contrast_science",
    textTreatment: "bold_outline_shadow",
    logoPath: null,
    recurringBadgeText: "",
    updatedAt: new Date().toISOString()
  };
}

export function createDefaultThumbnailConfig(
  projectId: string,
  branding?: ChannelBrandingConfig
): ThumbnailGenerationConfig {
  return {
    projectId,
    selectedConceptNumber: 1,
    resolutionPreset: "9:16_uhd",
    format: "jpg",
    sourceMode: "blender_assets",
    manualSourcePath: null,
    renderedFrameRelativePath: null,
    customHeadlineText: "",
    customSupportingText: "",
    textPlacement: "top_safe",
    fontFamily: branding?.fontFamily ?? "DejaVu Sans Bold",
    primaryColorHex: branding?.primaryColorHex ?? "#38BDF8",
    textColorHex: branding?.textColorHex ?? "#FFFFFF",
    outlineColorHex: branding?.backgroundTintHex ?? "#0B0F17",
    textTreatment: branding?.textTreatment ?? "bold_outline_shadow",
    contrastBoost: 1.12,
    lightingPreset: "dramatic_rim",
    dofFstop: 2.8,
    samples: 16,
    variationsCount: 3
  };
}

export function getDimensionsForPreset(preset: ThumbnailAspectPreset): {
  width: number;
  height: number;
  aspectRatio: string;
  surfaceNote: string;
} {
  if (preset === "16:9_hd") {
    return {
      width: 1920,
      height: 1080,
      aspectRatio: "16:9",
      surfaceNote: "Landscape 16:9 artwork (standard player/embed). Shorts shelves prefer 9:16 vertical."
    };
  }
  if (preset === "9:16_hd") {
    return {
      width: 1080,
      height: 1920,
      aspectRatio: "9:16",
      surfaceNote: "YouTube Shorts Vertical Preview (9:16 • 1080×1920). Display cropping varies across feed vs channel surfaces."
    };
  }
  return {
    width: 2160,
    height: 3840,
    aspectRatio: "9:16",
    surfaceNote: "YouTube Shorts Primary High-Res Vertical (9:16 • 2160×3840). Keep key text inside center/top safe margins."
  };
}

function getWindowsFontsDir(): string {
  const windir = process.env.WINDIR || process.env.SystemRoot || "C:\\Windows";
  return `${windir}\\Fonts`;
}

const FONT_FILE_CANDIDATES: Record<ThumbnailFontFamily, string[]> = {
  "DejaVu Sans Bold": [
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    `${getWindowsFontsDir()}\\segoeuib.ttf`,
    `${getWindowsFontsDir()}\\arialbd.ttf`
  ],
  "Noto Sans Bold": [
    "/usr/share/fonts/noto/NotoSans-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    `${getWindowsFontsDir()}\\segoeuib.ttf`,
    `${getWindowsFontsDir()}\\arialbd.ttf`
  ],
  "DejaVu Serif Bold": [
    "/usr/share/fonts/TTF/DejaVuSerif-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    `${getWindowsFontsDir()}\\georgiab.ttf`,
    `${getWindowsFontsDir()}\\timesbd.ttf`
  ],
  "DejaVu Sans Mono Bold": [
    "/usr/share/fonts/TTF/DejaVuSansMono-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    `${getWindowsFontsDir()}\\consolab.ttf`,
    `${getWindowsFontsDir()}\\courbd.ttf`
  ]
};

export function resolveFontFile(family: ThumbnailFontFamily): string {
  const candidates = FONT_FILE_CANDIDATES[family] ?? FONT_FILE_CANDIDATES["DejaVu Sans Bold"];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0]!;
}

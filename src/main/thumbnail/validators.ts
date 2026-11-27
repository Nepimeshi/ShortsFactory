import type {
  ChannelBrandingConfig,
  FactCheckFlag,
  NarrationScript,
  ResearchReport,
  ThumbnailConcept,
  ThumbnailTextPlacement,
  YoutubeMetadataDocument,
  YoutubeTitleOption
} from "../../shared/domainTypes.js";
import { SchemaValidationError } from "../content/validators.js";

function asRecord(val: unknown, label: string, issues: string[]): Record<string, unknown> {
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    issues.push(`${label} must be an object`);
    return {};
  }
  return val as Record<string, unknown>;
}

function reqStr(obj: Record<string, unknown>, key: string, label: string, issues: string[]): string {
  const v = obj[key];
  if (typeof v !== "string" || v.trim().length === 0) {
    issues.push(`${label}.${key} must be a non-empty string`);
    return "";
  }
  return v.trim();
}

function optStr(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  return typeof v === "string" ? v.trim() : "";
}

function validHex(val: unknown, fallback: string): string {
  if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim())) {
    return val.trim().toUpperCase();
  }
  return fallback;
}

export function validateThumbnailConceptsPayload(raw: unknown): ThumbnailConcept[] {
  const issues: string[] = [];
  const root = asRecord(raw, "thumbnailConcepts", issues);
  const rawList = Array.isArray(root.concepts)
    ? root.concepts
    : Array.isArray(raw)
      ? raw
      : [];

  if (rawList.length !== 3) {
    issues.push(`Expected exactly 3 thumbnail concepts, got ${rawList.length}`);
  }

  const allowedPlacements: ThumbnailTextPlacement[] = [
    "top_safe",
    "upper_third",
    "center_bottom",
    "lower_third"
  ];
  const seenTitles = new Set<string>();
  const concepts: ThumbnailConcept[] = rawList.slice(0, 3).map((item, idx) => {
    const label = `concepts[${idx}]`;
    const c = asRecord(item, label, issues);
    const thumbnailTitle = reqStr(c, "thumbnailTitle", label, issues);
    const normTitle = thumbnailTitle.toLowerCase();
    if (normTitle && seenTitles.has(normTitle)) {
      issues.push(`${label}.thumbnailTitle duplicates another concept`);
    }
    seenTitles.add(normTitle);

    const pal = asRecord(c.colorPalette ?? {}, `${label}.colorPalette`, issues);
    const placementRaw = optStr(c, "textPlacement") || "top_safe";
    const textPlacement = allowedPlacements.includes(placementRaw as ThumbnailTextPlacement)
      ? (placementRaw as ThumbnailTextPlacement)
      : "top_safe";

    const sceneNumRaw =
      typeof c.targetSceneNumber === "number" && Number.isFinite(c.targetSceneNumber)
        ? Math.max(1, Math.round(c.targetSceneNumber))
        : idx + 1;

    return {
      conceptNumber: (idx + 1) as 1 | 2 | 3,
      id: optStr(c, "id") || `concept-${idx + 1}`,
      thumbnailTitle,
      supportingText: optStr(c, "supportingText"),
      mainSubject: reqStr(c, "mainSubject", label, issues),
      visualFocalPoint: reqStr(c, "visualFocalPoint", label, issues),
      composition: reqStr(c, "composition", label, issues),
      cameraAngle: reqStr(c, "cameraAngle", label, issues),
      lighting: reqStr(c, "lighting", label, issues),
      background: reqStr(c, "background", label, issues),
      colorPalette: {
        primaryHex: validHex(pal.primaryHex, "#38BDF8"),
        secondaryHex: validHex(pal.secondaryHex, "#F59E0B"),
        accentHex: validHex(pal.accentHex, "#EF4444"),
        backgroundHex: validHex(pal.backgroundHex, "#0B0F17")
      },
      typographyInstructions: reqStr(c, "typographyInstructions", label, issues),
      contrastAndReadability: reqStr(c, "contrastAndReadability", label, issues),
      textPlacement,
      contentRelationship: reqStr(c, "contentRelationship", label, issues),
      targetSceneNumber: sceneNumRaw
    };
  });

  if (issues.length > 0) {
    throw new SchemaValidationError("ThumbnailConceptSet", issues);
  }
  return concepts;
}

export function validateShortSearchTag(rawTag: string): { valid: boolean; reason?: string; cleaned: string } {
  const cleaned = rawTag.trim().replace(/\s+/g, " ");
  if (cleaned.length < 2) {
    return { valid: false, reason: "too short (<2 chars)", cleaned };
  }
  if (cleaned.length > 42) {
    return { valid: false, reason: `too long (${cleaned.length} chars > 42)`, cleaned };
  }
  const wordCount = cleaned.split(/\s+/).length;
  if (wordCount > 5) {
    return { valid: false, reason: `too many words (${wordCount} > 5)`, cleaned };
  }
  if (/[.!?]$/.test(cleaned) || /\b(explains|shows how|discover why|this video)\b/i.test(cleaned)) {
    return { valid: false, reason: "looks like a full sentence instead of a concise search phrase", cleaned };
  }
  return { valid: true, cleaned };
}

export function normalizeHashtags(rawHashtags: unknown, issues: string[]): string[] {
  if (!Array.isArray(rawHashtags)) {
    issues.push("hashtags must be an array");
    return [];
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawHashtags.length; i++) {
    const val = rawHashtags[i];
    if (typeof val !== "string") continue;
    const stripped = val.trim().replace(/^#+/, "").replace(/[^a-zA-Z0-9_]/g, "");
    if (stripped.length < 2 || stripped.length > 32) {
      issues.push(`hashtags[${i}] invalid length after formatting: "${val}"`);
      continue;
    }
    const formatted = `#${stripped}`;
    if (!seen.has(formatted.toLowerCase())) {
      seen.add(formatted.toLowerCase());
      out.push(formatted);
    }
  }
  if (out.length === 0 || out.length > 8) {
    issues.push(`hashtags must contain between 1 and 8 valid tags (got ${out.length})`);
  }
  return out;
}

export function validateSearchTags(rawTags: unknown, issues: string[]): string[] {
  if (!Array.isArray(rawTags)) {
    issues.push("tags must be an array");
    return [];
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawTags.length; i++) {
    const raw = rawTags[i];
    if (typeof raw !== "string") {
      issues.push(`tags[${i}] must be a string`);
      continue;
    }
    const check = validateShortSearchTag(raw);
    if (!check.valid) {
      issues.push(`tags[${i}] ("${raw}") rejected: ${check.reason}`);
      continue;
    }
    if (!seen.has(check.cleaned.toLowerCase())) {
      seen.add(check.cleaned.toLowerCase());
      out.push(check.cleaned);
    }
  }
  if (out.length < 3) {
    issues.push(`tags must include at least 3 short search phrases (got ${out.length})`);
  }
  return out.slice(0, 15);
}

export function factCheckMetadataAgainstResearch(params: {
  selectedTitle: string;
  description: string;
  research: ResearchReport | null;
  script: NarrationScript | null;
}): {
  verifiedAgainstResearch: boolean;
  warnings: string[];
  claimFlags: FactCheckFlag[];
  checkedSourcesCount: number;
} {
  const warnings: string[] = [];
  const claimFlags: FactCheckFlag[] = [];
  const research = params.research;

  if (!research) {
    warnings.push("No research.json found in project; metadata claims cannot be source-verified.");
    return {
      verifiedAgainstResearch: false,
      warnings,
      claimFlags,
      checkedSourcesCount: 0
    };
  }

  for (const c of research.claims) {
    if (c.verificationStatus !== "verified") {
      claimFlags.push({
        claim: c.claim,
        status: c.verificationStatus,
        note: c.explanation || `Claim status is "${c.verificationStatus}" — avoid overstating in titles or thumbnails.`
      });
      if (c.verificationStatus === "contradicted" || c.verificationStatus === "unsupported" as string) {
        warnings.push(`Research flag (${c.verificationStatus}): "${c.claim}"`);
      }
    } else {
      claimFlags.push({
        claim: c.claim,
        status: "verified",
        note: `Backed by ${c.sourceIds.length} source(s).`
      });
    }
  }

  for (const contr of research.contradictions) {
    warnings.push(`Source nuance/contradiction noted in research: ${contr}`);
  }

  // Check URLs in description against original research.sources (never allow invented URLs!)
  const allowedUrls = new Set(
    research.sources.map((s) => s.url).filter((u): u is string => Boolean(u))
  );
  const foundUrls = params.description.match(/https?:\/\/[^\s)>\]]+/g) ?? [];
  for (const url of foundUrls) {
    const cleanUrl = url.replace(/[.,;]+$/, "");
    if (!allowedUrls.has(cleanUrl)) {
      warnings.push(`Unverified URL found in description (not from research.json): ${cleanUrl}`);
    }
  }

  // Reject clickbait or guaranteed-performance language
  if (/\b(guaranteed|viral|100% proof|secret they hide|doctors hate)\b/i.test(`${params.selectedTitle} ${params.description}`)) {
    warnings.push("Avoid sensationalized or unverified performance/clickbait claims in title or description.");
  }

  return {
    verifiedAgainstResearch: true,
    warnings,
    claimFlags,
    checkedSourcesCount: research.sources.length
  };
}

export function validateYoutubeMetadataPayload(params: {
  raw: unknown;
  research: ResearchReport | null;
  script: NarrationScript | null;
  branding: ChannelBrandingConfig;
}): YoutubeMetadataDocument {
  const issues: string[] = [];
  const obj = asRecord(params.raw, "youtubeMetadata", issues);

  const rawTitleOpts = Array.isArray(obj.titleOptions) ? obj.titleOptions : [];
  if (rawTitleOpts.length !== 3) {
    issues.push(`titleOptions must contain exactly 3 distinct titles (got ${rawTitleOpts.length})`);
  }

  const seenTitles = new Set<string>();
  const titleOptions: YoutubeTitleOption[] = rawTitleOpts.slice(0, 3).map((item, idx) => {
    const tObj = asRecord(item, `titleOptions[${idx}]`, issues);
    const title = reqStr(tObj, "title", `titleOptions[${idx}]`, issues);
    if (title.length > 100) {
      issues.push(`titleOptions[${idx}].title exceeds YouTube 100-character limit (${title.length})`);
    }
    if (seenTitles.has(title.toLowerCase())) {
      issues.push(`titleOptions[${idx}].title duplicates another title`);
    }
    seenTitles.add(title.toLowerCase());
    return {
      id: optStr(tObj, "id") || `title-${idx + 1}`,
      title,
      angle: reqStr(tObj, "angle", `titleOptions[${idx}]`, issues),
      charCount: title.length
    };
  });

  const selectedTitle =
    reqStr(obj, "selectedTitle", "youtubeMetadata", issues) ||
    titleOptions[0]?.title ||
    "";
  if (selectedTitle.length > 100) {
    issues.push(`selectedTitle exceeds 100 characters (${selectedTitle.length})`);
  }

  const description = reqStr(obj, "description", "youtubeMetadata", issues);
  const hashtags = normalizeHashtags(obj.hashtags, issues);
  const tags = validateSearchTags(obj.tags, issues);
  const pinnedComment = reqStr(obj, "pinnedComment", "youtubeMetadata", issues);
  const promotionalDescription =
    optStr(obj, "promotionalDescription") || description.split("\n")[0] || description.slice(0, 140);

  if (issues.length > 0) {
    throw new SchemaValidationError("YoutubeMetadataDocument", issues);
  }

  const factCheckReport = factCheckMetadataAgainstResearch({
    selectedTitle,
    description,
    research: params.research,
    script: params.script
  });

  return {
    schemaVersion: "6.0.0",
    titleOptions,
    selectedTitle,
    description,
    hashtags,
    tags,
    pinnedComment,
    promotionalDescription,
    factCheckReport,
    brandingSnapshot: params.branding,
    updatedAt: new Date().toISOString()
  };
}

import crypto from "node:crypto";
import {
  PRODUCTION_PACKAGE_SCHEMA_VERSION,
  type IdeaItem,
  type NarrationScript,
  type ProductionPackageV2,
  type ProjectRecord,
  type ResearchClaim,
  type ResearchReport,
  type ResearchSource,
  type ScriptSection,
  type ScriptSectionRole,
  type StoryboardCameraSpec,
  type StoryboardDocument,
  type StoryboardObjectSpec,
  type StoryboardScene
} from "../../shared/domainTypes.js";

export class SchemaValidationError extends Error {
  constructor(
    public readonly schemaName: string,
    public readonly issues: string[]
  ) {
    super(`${schemaName} validation failed: ${issues.join("; ")}`);
    this.name = "SchemaValidationError";
  }
}

export function extractJsonFromResponse(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Antigravity returned an empty response instead of JSON.");
  }

  // Try direct parse first
  try {
    return JSON.parse(trimmed);
  } catch {
    // Continue to fenced extraction
  }

  // Look for ```json ... ``` or ``` ... ```
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // Continue to bracket search
    }
  }

  // Locate outermost JSON object or array
  const firstObj = trimmed.indexOf("{");
  const firstArr = trimmed.indexOf("[");
  let start = -1;
  let openChar = "{";
  let closeChar = "}";

  if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
    start = firstObj;
  } else if (firstArr !== -1) {
    start = firstArr;
    openChar = "[";
    closeChar = "]";
  }

  if (start === -1) {
    throw new Error("Could not locate JSON payload in Antigravity response.");
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === openChar) depth++;
      else if (ch === closeChar) {
        depth--;
        if (depth === 0) {
          const candidate = trimmed.slice(start, i + 1);
          return JSON.parse(candidate);
        }
      }
    }
  }

  throw new Error("Malformed or truncated JSON in Antigravity response.");
}

function asObj(val: unknown, label: string, issues: string[]): Record<string, unknown> {
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    issues.push(`${label} must be an object`);
    return {};
  }
  return val as Record<string, unknown>;
}

function reqStr(obj: Record<string, unknown>, key: string, label: string, issues: string[]): string {
  const val = obj[key];
  if (typeof val !== "string" || val.trim().length === 0) {
    issues.push(`${label}.${key} must be a non-empty string`);
    return "";
  }
  return val.trim();
}

function optStr(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return typeof val === "string" ? val.trim() : "";
}

function reqNum(
  obj: Record<string, unknown>,
  key: string,
  label: string,
  issues: string[],
  min?: number,
  max?: number
): number {
  const val = obj[key];
  if (typeof val !== "number" || !Number.isFinite(val)) {
    issues.push(`${label}.${key} must be a finite number`);
    return min ?? 0;
  }
  if (min !== undefined && val < min) {
    issues.push(`${label}.${key} must be >= ${min}`);
  }
  if (max !== undefined && val > max) {
    issues.push(`${label}.${key} must be <= ${max}`);
  }
  return val;
}

function strArray(val: unknown, label: string, issues: string[], allowEmpty = true): string[] {
  if (!Array.isArray(val)) {
    issues.push(`${label} must be an array of strings`);
    return [];
  }
  const out: string[] = [];
  for (let i = 0; i < val.length; i++) {
    if (typeof val[i] !== "string" || val[i].trim().length === 0) {
      issues.push(`${label}[${i}] must be a non-empty string`);
    } else {
      out.push(val[i].trim());
    }
  }
  if (!allowEmpty && out.length === 0) {
    issues.push(`${label} must contain at least one item`);
  }
  return out;
}

function vec3(val: unknown, label: string, issues: string[]): [number, number, number] {
  if (
    !Array.isArray(val) ||
    val.length !== 3 ||
    val.some((n) => typeof n !== "number" || !Number.isFinite(n))
  ) {
    issues.push(`${label} must be a 3-number tuple [x, y, z]`);
    return [0, 0, 0];
  }
  return [Number(val[0]), Number(val[1]), Number(val[2])];
}

function isValidHttpUrl(val: string): boolean {
  try {
    const parsed = new URL(val);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateIdeasPayload(
  raw: unknown,
  defaultCategory: string,
  defaultDuration: number
): IdeaItem[] {
  const issues: string[] = [];
  let rawList: unknown[] = [];

  if (Array.isArray(raw)) {
    rawList = raw;
  } else if (raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).ideas)) {
    rawList = (raw as Record<string, unknown>).ideas as unknown[];
  } else {
    throw new SchemaValidationError("IdeaList", ["Root payload must be an object with an 'ideas' array"]);
  }

  if (rawList.length === 0) {
    throw new SchemaValidationError("IdeaList", ["ideas array must not be empty"]);
  }

  const now = new Date().toISOString();
  const seenTitles = new Set<string>();
  const ideas: IdeaItem[] = rawList.map((entry, idx) => {
    const label = `ideas[${idx}]`;
    const obj = asObj(entry, label, issues);
    const title = reqStr(obj, "title", label, issues);
    const normTitle = title.toLowerCase();
    if (normTitle && seenTitles.has(normTitle)) {
      issues.push(`${label}.title is duplicated: "${title}"`);
    }
    seenTitles.add(normTitle);

    const score = reqNum(obj, "storytellingPotentialScore", label, issues, 1, 100);
    const dur =
      typeof obj.targetDurationSeconds === "number" && Number.isFinite(obj.targetDurationSeconds)
        ? obj.targetDurationSeconds
        : defaultDuration;

    return {
      id: optStr(obj, "id") || `idea-${crypto.randomUUID().slice(0, 8)}`,
      title,
      category: optStr(obj, "category") || defaultCategory,
      targetDurationSeconds: Math.max(15, Math.min(90, Math.round(dur))),
      openingHook: reqStr(obj, "openingHook", label, issues),
      summary: reqStr(obj, "summary", label, issues),
      visualConcept: reqStr(obj, "visualConcept", label, issues),
      storytellingPotentialScore: Math.round(score),
      storytellingRationale: reqStr(obj, "storytellingRationale", label, issues),
      keyClaimsToVerify: strArray(obj.keyClaimsToVerify ?? [], `${label}.keyClaimsToVerify`, issues, false),
      noveltyAngle: optStr(obj, "noveltyAngle") || "Visual first-principles breakdown",
      selectedProjectId: null,
      createdAt: now
    };
  });

  if (issues.length > 0) {
    throw new SchemaValidationError("IdeaList", issues);
  }
  return ideas;
}

export function validateResearchPayload(
  raw: unknown,
  ideaId: string,
  topic: string
): ResearchReport {
  const issues: string[] = [];
  const obj = asObj(raw, "research", issues);

  const statusVal = reqStr(obj, "researchStatus", "research", issues);
  const allowedStatuses = ["completed", "partial", "limited"];
  if (statusVal && !allowedStatuses.includes(statusVal)) {
    issues.push(`research.researchStatus must be one of: ${allowedStatuses.join(", ")}`);
  }

  const sourcesRaw = Array.isArray(obj.sources) ? obj.sources : [];
  if (!Array.isArray(obj.sources)) {
    issues.push("research.sources must be an array");
  }

  const allowedTiers = [
    "primary_official",
    "academic_museum",
    "reputable_technical",
    "secondary_reference"
  ];
  const sources: ResearchSource[] = sourcesRaw.map((item, idx) => {
    const label = `research.sources[${idx}]`;
    const s = asObj(item, label, issues);
    const urlRaw = s.url;
    let url: string | null = null;
    if (urlRaw !== null && urlRaw !== undefined && urlRaw !== "") {
      if (typeof urlRaw !== "string" || !isValidHttpUrl(urlRaw.trim())) {
        issues.push(`${label}.url must be a valid http(s) URL or null`);
      } else {
        url = urlRaw.trim();
      }
    }

    const tierRaw = optStr(s, "authorityTier") || "secondary_reference";
    if (!allowedTiers.includes(tierRaw)) {
      issues.push(`${label}.authorityTier is invalid: ${tierRaw}`);
    }

    return {
      id: optStr(s, "id") || `src-${idx + 1}`,
      title: reqStr(s, "title", label, issues),
      url,
      publisher: optStr(s, "publisher") || "Unknown publisher",
      authorityTier: tierRaw as ResearchSource["authorityTier"],
      supportsNotes: reqStr(s, "supportsNotes", label, issues)
    };
  });

  const sourceIdSet = new Set(sources.map((s) => s.id));
  const claimsRaw = Array.isArray(obj.claims) ? obj.claims : [];
  if (!Array.isArray(obj.claims) || claimsRaw.length === 0) {
    issues.push("research.claims must be a non-empty array");
  }

  const allowedClaimStatuses = ["verified", "uncertain", "contradicted", "unverified"];
  const claims: ResearchClaim[] = claimsRaw.map((item, idx) => {
    const label = `research.claims[${idx}]`;
    const c = asObj(item, label, issues);
    const vStatus = reqStr(c, "verificationStatus", label, issues);
    if (vStatus && !allowedClaimStatuses.includes(vStatus)) {
      issues.push(`${label}.verificationStatus invalid: ${vStatus}`);
    }
    const sourceIds = Array.isArray(c.sourceIds)
      ? c.sourceIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];

    for (const sid of sourceIds) {
      if (!sourceIdSet.has(sid)) {
        issues.push(`${label}.sourceIds references unknown source id "${sid}"`);
      }
    }

    if (vStatus === "verified" && sourceIds.length === 0) {
      issues.push(`${label} marked verified must cite at least one sourceId`);
    }

    return {
      id: optStr(c, "id") || `claim-${idx + 1}`,
      claim: reqStr(c, "claim", label, issues),
      verificationStatus: vStatus as ResearchClaim["verificationStatus"],
      explanation: reqStr(c, "explanation", label, issues),
      sourceIds
    };
  });

  const limitations = Array.isArray(obj.limitations)
    ? strArray(obj.limitations, "research.limitations", issues, true)
    : [];
  const contradictions = Array.isArray(obj.contradictions)
    ? strArray(obj.contradictions, "research.contradictions", issues, true)
    : [];
  const keyTakeaways = strArray(obj.keyTakeaways ?? [], "research.keyTakeaways", issues, false);

  if (issues.length > 0) {
    throw new SchemaValidationError("ResearchReport", issues);
  }

  return {
    schemaVersion: PRODUCTION_PACKAGE_SCHEMA_VERSION,
    ideaId,
    topic,
    researchStatus: statusVal as ResearchReport["researchStatus"],
    limitations,
    claims,
    sources,
    contradictions,
    keyTakeaways,
    generatedAt: new Date().toISOString()
  };
}

export function validateScriptPayload(
  raw: unknown,
  targetDurationSeconds: number
): NarrationScript {
  const issues: string[] = [];
  const obj = asObj(raw, "script", issues);

  const title = reqStr(obj, "title", "script", issues);
  const openingHook = reqStr(obj, "openingHook", "script", issues);
  const conclusion = reqStr(obj, "conclusion", "script", issues);

  const sectionsRaw = Array.isArray(obj.sections) ? obj.sections : [];
  if (!Array.isArray(obj.sections) || sectionsRaw.length === 0) {
    issues.push("script.sections must be a non-empty array");
  }

  const allowedRoles: ScriptSectionRole[] = [
    "hook",
    "setup",
    "mechanism",
    "climax",
    "conclusion"
  ];

  let totalSecDur = 0;
  const sections: ScriptSection[] = sectionsRaw.map((entry, idx) => {
    const label = `script.sections[${idx}]`;
    const s = asObj(entry, label, issues);
    const roleRaw = (optStr(s, "role") || "mechanism") as ScriptSectionRole;
    if (!allowedRoles.includes(roleRaw)) {
      issues.push(`${label}.role invalid: ${roleRaw}`);
    }
    const durationSeconds = reqNum(s, "durationSeconds", label, issues, 1, 45);
    totalSecDur += durationSeconds;
    const narrationText = reqStr(s, "narrationText", label, issues);
    const visualCueSummary = reqStr(s, "visualCueSummary", label, issues);

    return {
      id: optStr(s, "id") || `sec-${idx + 1}`,
      sectionNumber:
        typeof s.sectionNumber === "number" && Number.isFinite(s.sectionNumber)
          ? s.sectionNumber
          : idx + 1,
      role: roleRaw,
      durationSeconds,
      narrationText,
      visualCueSummary
    };
  });

  const fullNarrationText =
    optStr(obj, "fullNarrationText") || sections.map((s) => s.narrationText).join("\n\n");
  if (!fullNarrationText) {
    issues.push("script.fullNarrationText must not be empty");
  }

  const wordCount = fullNarrationText.split(/\s+/).filter(Boolean).length;
  const estimatedDurationSeconds =
    typeof obj.estimatedDurationSeconds === "number" &&
    Number.isFinite(obj.estimatedDurationSeconds) &&
    obj.estimatedDurationSeconds > 0
      ? Math.round(obj.estimatedDurationSeconds)
      : Math.round(totalSecDur);

  if (issues.length > 0) {
    throw new SchemaValidationError("NarrationScript", issues);
  }

  return {
    schemaVersion: PRODUCTION_PACKAGE_SCHEMA_VERSION,
    title,
    targetDurationSeconds,
    estimatedDurationSeconds,
    wordCount,
    openingHook,
    conclusion,
    fullNarrationText,
    sections,
    updatedAt: new Date().toISOString()
  };
}

export function validateStoryboardPayload(raw: unknown): StoryboardDocument {
  const issues: string[] = [];
  const obj = asObj(raw, "storyboard", issues);

  const scenesRaw = Array.isArray(obj.scenes) ? obj.scenes : [];
  if (!Array.isArray(obj.scenes) || scenesRaw.length === 0) {
    issues.push("storyboard.scenes must be a non-empty array");
  }

  const allowedRoles = ["hero", "prop", "environment", "cutaway", "label"];
  let totalDuration = 0;

  const scenes: StoryboardScene[] = scenesRaw.map((entry, idx) => {
    const label = `storyboard.scenes[${idx}]`;
    const sc = asObj(entry, label, issues);
    const durationSeconds = reqNum(sc, "durationSeconds", label, issues, 0.5, 45);
    totalDuration += durationSeconds;

    const objectsRaw = Array.isArray(sc.requiredObjects) ? sc.requiredObjects : [];
    if (!Array.isArray(sc.requiredObjects) || objectsRaw.length === 0) {
      issues.push(`${label}.requiredObjects must be a non-empty array`);
    }

    const requiredObjects: StoryboardObjectSpec[] = objectsRaw.map((oItem, oIdx) => {
      const oLabel = `${label}.requiredObjects[${oIdx}]`;
      const o = asObj(oItem, oLabel, issues);
      const role = optStr(o, "role") || "prop";
      if (!allowedRoles.includes(role)) {
        issues.push(`${oLabel}.role invalid: ${role}`);
      }
      return {
        name: reqStr(o, "name", oLabel, issues),
        role: role as StoryboardObjectSpec["role"],
        geometryType: reqStr(o, "geometryType", oLabel, issues),
        positionMeters: vec3(o.positionMeters, `${oLabel}.positionMeters`, issues),
        dimensionsMeters: vec3(o.dimensionsMeters, `${oLabel}.dimensionsMeters`, issues),
        materialAppearance: reqStr(o, "materialAppearance", oLabel, issues)
      };
    });

    const camObj = asObj(sc.camera, `${label}.camera`, issues);
    const camera: StoryboardCameraSpec = {
      startPosition: vec3(camObj.startPosition, `${label}.camera.startPosition`, issues),
      endPosition: vec3(camObj.endPosition, `${label}.camera.endPosition`, issues),
      lookAt: vec3(camObj.lookAt, `${label}.camera.lookAt`, issues),
      lensMm: reqNum(camObj, "lensMm", `${label}.camera`, issues, 10, 200),
      movement: reqStr(camObj, "movement", `${label}.camera`, issues)
    };

    const sfxSuggestions = Array.isArray(sc.sfxSuggestions)
      ? strArray(sc.sfxSuggestions, `${label}.sfxSuggestions`, issues, true)
      : [];

    return {
      sceneNumber:
        typeof sc.sceneNumber === "number" && Number.isFinite(sc.sceneNumber)
          ? sc.sceneNumber
          : idx + 1,
      sectionId: optStr(sc, "sectionId") || `sec-${idx + 1}`,
      durationSeconds,
      narrationSegment: reqStr(sc, "narrationSegment", label, issues),
      visualDescription: reqStr(sc, "visualDescription", label, issues),
      requiredObjects,
      camera,
      animationInstructions: reqStr(sc, "animationInstructions", label, issues),
      lighting: reqStr(sc, "lighting", label, issues),
      transition: reqStr(sc, "transition", label, issues),
      sfxSuggestions
    };
  });

  if (issues.length > 0) {
    throw new SchemaValidationError("StoryboardDocument", issues);
  }

  return {
    schemaVersion: PRODUCTION_PACKAGE_SCHEMA_VERSION,
    totalDurationSeconds: Number(totalDuration.toFixed(2)),
    scenes,
    updatedAt: new Date().toISOString()
  };
}

function extractShortSearchTags(category: string, title: string): string[] {
  const stopWords = new Set([
    "a", "an", "and", "are", "as", "at", "by", "for", "from", "how",
    "in", "into", "is", "it", "of", "on", "or", "the", "to", "why", "with"
  ]);
  const titleTerms = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w))
    .slice(0, 4);

  const candidates = [
    "shorts",
    "education",
    category.toLowerCase().slice(0, 32),
    ...titleTerms,
    titleTerms.length >= 2 ? `${titleTerms[0]} ${titleTerms[1]}` : ""
  ];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of candidates) {
    const clean = tag.trim().replace(/[.!?]+$/g, "");
    if (!clean || clean.length > 40 || clean.split(/\s+/).length > 4) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.slice(0, 8);
}

export function buildAndValidateProductionPackage(params: {
  project: ProjectRecord;
  idea: IdeaItem | null;
  research: ResearchReport;
  script: NarrationScript;
  storyboard: StoryboardDocument;
  fps?: number;
  existingCreatedAt?: string;
}): ProductionPackageV2 {
  const fps = params.fps ?? 30;
  const now = new Date().toISOString();

  // Deduplicate objects by name while preserving scene references
  const objectMap = new Map<string, StoryboardObjectSpec & { sceneNumbers: number[] }>();
  const sfxSet = new Set<string>();
  const proceduralSet = new Set<string>();

  let currentSecond = 0;
  const animationTimings = params.storyboard.scenes.map((scene) => {
    const startSecond = Number(currentSecond.toFixed(3));
    const endSecond = Number((currentSecond + scene.durationSeconds).toFixed(3));
    const startFrame = Math.round(startSecond * fps) + 1;
    const endFrame = Math.max(startFrame, Math.round(endSecond * fps));
    currentSecond = endSecond;

    for (const obj of scene.requiredObjects) {
      proceduralSet.add(`${obj.name} (${obj.geometryType})`);
      const existing = objectMap.get(obj.name);
      if (existing) {
        if (!existing.sceneNumbers.includes(scene.sceneNumber)) {
          existing.sceneNumbers.push(scene.sceneNumber);
        }
      } else {
        objectMap.set(obj.name, { ...obj, sceneNumbers: [scene.sceneNumber] });
      }
    }

    for (const sfx of scene.sfxSuggestions) {
      sfxSet.add(sfx);
    }

    return {
      sceneNumber: scene.sceneNumber,
      startSecond,
      endSecond,
      startFrame,
      endFrame,
      animationInstructions: scene.animationInstructions
    };
  });

  const pkg: ProductionPackageV2 = {
    schemaVersion: PRODUCTION_PACKAGE_SCHEMA_VERSION,
    generatedBy: "shorts-factory-phase-2",
    projectId: params.project.id,
    createdAt: params.existingCreatedAt ?? now,
    updatedAt: now,
    videoMetadata: {
      title: params.script.title || params.project.name,
      topic: params.project.topic,
      category: params.project.category,
      aspectRatio: "9:16",
      targetDurationSeconds: params.script.targetDurationSeconds,
      estimatedDurationSeconds: params.storyboard.totalDurationSeconds,
      tagsSuggested: extractShortSearchTags(
        params.project.category,
        params.script.title || params.project.name
      )
    },
    researchReferences: {
      researchStatus: params.research.researchStatus,
      limitations: params.research.limitations,
      verifiedClaimsCount: params.research.claims.filter(
        (c) => c.verificationStatus === "verified"
      ).length,
      uncertainClaimsCount: params.research.claims.filter(
        (c) => c.verificationStatus !== "verified"
      ).length,
      contradictions: params.research.contradictions,
      sources: params.research.sources
    },
    narration: params.script,
    sceneDescriptions: params.storyboard.scenes.map((s) => ({
      sceneNumber: s.sceneNumber,
      durationSeconds: s.durationSeconds,
      narrationSegment: s.narrationSegment,
      visualDescription: s.visualDescription,
      lighting: s.lighting,
      transition: s.transition,
      sfxSuggestions: s.sfxSuggestions
    })),
    objectSpecifications: Array.from(objectMap.values()),
    cameraInstructions: params.storyboard.scenes.map((s) => ({
      sceneNumber: s.sceneNumber,
      startPosition: s.camera.startPosition,
      endPosition: s.camera.endPosition,
      lookAt: s.camera.lookAt,
      lensMm: s.camera.lensMm,
      movement: s.camera.movement
    })),
    animationTimings,
    renderingSettings: {
      engine: "CYCLES",
      resolutionX: 1080,
      resolutionY: 1920,
      fps,
      samples: 64,
      colorManagement: "AgX"
    },
    assetRequirements: {
      proceduralObjects: Array.from(proceduralSet),
      customTexturesNeeded: [],
      audioTracksNeeded: ["narration_voiceover.wav"],
      sfxNeeded: Array.from(sfxSet)
    }
  };

  validateProductionPackage(pkg);
  return pkg;
}

export function validateProductionPackage(pkg: unknown): ProductionPackageV2 {
  const issues: string[] = [];
  const obj = asObj(pkg, "productionPackage", issues);

  if (obj.schemaVersion !== PRODUCTION_PACKAGE_SCHEMA_VERSION) {
    issues.push(`schemaVersion must be "${PRODUCTION_PACKAGE_SCHEMA_VERSION}"`);
  }
  reqStr(obj, "projectId", "productionPackage", issues);

  const meta = asObj(obj.videoMetadata, "productionPackage.videoMetadata", issues);
  reqStr(meta, "title", "videoMetadata", issues);
  reqStr(meta, "topic", "videoMetadata", issues);
  reqStr(meta, "category", "videoMetadata", issues);
  if (meta.aspectRatio !== "9:16") {
    issues.push("videoMetadata.aspectRatio must be '9:16'");
  }

  const render = asObj(obj.renderingSettings, "productionPackage.renderingSettings", issues);
  reqNum(render, "resolutionX", "renderingSettings", issues, 100, 7680);
  reqNum(render, "resolutionY", "renderingSettings", issues, 100, 7680);
  reqNum(render, "fps", "renderingSettings", issues, 12, 120);

  if (!Array.isArray(obj.sceneDescriptions) || obj.sceneDescriptions.length === 0) {
    issues.push("productionPackage.sceneDescriptions must be non-empty");
  }
  if (!Array.isArray(obj.objectSpecifications) || obj.objectSpecifications.length === 0) {
    issues.push("productionPackage.objectSpecifications must be non-empty");
  }
  if (!Array.isArray(obj.cameraInstructions) || obj.cameraInstructions.length === 0) {
    issues.push("productionPackage.cameraInstructions must be non-empty");
  }
  if (!Array.isArray(obj.animationTimings) || obj.animationTimings.length === 0) {
    issues.push("productionPackage.animationTimings must be non-empty");
  }

  if (issues.length > 0) {
    throw new SchemaValidationError("ProductionPackageV2", issues);
  }

  return obj as unknown as ProductionPackageV2;
}

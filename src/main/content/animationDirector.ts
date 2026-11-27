import type {
  AnimationBlueprintDocument,
  AnimationBlueprintShot,
  AnimationEasingBehavior,
  AnimationInterpolationMode,
  AnimationTechnique,
  AssetRegistryDocument,
  BlueprintCameraPlan,
  BlueprintObjectTransformPlan,
  BlueprintValidationIssue,
  BlueprintValidationReport,
  NarrationScript,
  PersistentAssetRecord,
  ProductionPackageV2,
  ProjectRecord,
  ResearchReport,
  StoryboardDocument,
  StoryboardObjectSpec,
  VisualStyleBible,
  VisualStylePreset
} from "../../shared/domainTypes.js";

export const BUILT_IN_STYLE_PRESETS: VisualStylePreset[] = [
  {
    id: "preset-technical-cutaway",
    presetId: "preset-technical-cutaway",
    presetName: "Technical Engineering Cutaway",
    isBuiltIn: true,
    description:
      "Clean industrial cutaway aesthetic with brushed metals, high legibility, and controlled studio rim lighting.",
    schemaVersion: "1.0.0",
    overallVisualStyle:
      "Precision technical cutaway visualization with crisp mechanical forms and clear internal cross-sections",
    colorPalette: {
      primaryHex: "#38b6ff",
      secondaryHex: "#f59e0b",
      accentHex: "#22d3ee",
      backgroundHex: "#10141c",
      neutralHex: "#b8c0c8",
      notes: "Cool slate backdrop with metallic neutrals and high-contrast cyan/amber functional highlights."
    },
    materialCharacteristics:
      "Physically plausible Principled BSDF materials: brushed steel, matte industrial polymers, subtle glass/mica translucency, disciplined specular roughness.",
    lightingStyle:
      "Three-point technical studio rig: directional 5600K soft key, warm 3800K separation rim, controlled cool fill to preserve silhouette clarity.",
    contrastAndExposure: {
      exposure: 0.0,
      contrastLook: "Medium High Contrast",
      keyToFillRatio: "3:1"
    },
    cameraLanguage:
      "Measured technical cinematography with 45–65mm prime lenses, vertical 9:16 hero framing, and deliberate reveals.",
    typicalCameraMovements: [
      "Slow controlled dolly-in toward mechanism core",
      "Subtle 6–10 degree parallax orbit around cutaway",
      "Locked macro close-up for micro-scale causality"
    ],
    environmentDesign:
      "Minimal dark studio cyclorama with subtle matte plinth so subject silhouette dominates the 9:16 frame.",
    objectProportions:
      "True engineering ratios for macro assemblies; explicitly labeled explanatory scale when illustrating subatomic or microscopic events.",
    levelOfRealism: "Stylized photorealistic engineering visualization",
    backgroundStyle: "Clean dark charcoal studio sweep with zero distracting clutter",
    updatedAt: "2026-11-27T00:00:00.000Z"
  },
  {
    id: "preset-scientific-macro",
    presetId: "preset-scientific-macro",
    presetName: "Scientific Optical Darkroom",
    isBuiltIn: true,
    description:
      "Deep optical laboratory atmosphere ideal for physics, chemistry, optics, and microscopic phenomena.",
    schemaVersion: "1.0.0",
    overallVisualStyle:
      "High-clarity scientific darkroom visualization emphasizing physical fields, optical refraction, and particle trajectories",
    colorPalette: {
      primaryHex: "#60a5fa",
      secondaryHex: "#a78bfa",
      accentHex: "#34d399",
      backgroundHex: "#080b12",
      neutralHex: "#cbd5e1",
      notes: "Deep obsidian void to maximize legibility of translucent chambers, glass optics, and calibrated emission cues."
    },
    materialCharacteristics:
      "Optical glass/quartz transmission, subtle anodized metals, restrained emissive markers used strictly for physical states.",
    lightingStyle:
      "Focused laboratory key light with crisp cool rim separation and dark-field contrast.",
    contrastAndExposure: {
      exposure: 0.1,
      contrastLook: "High Contrast",
      keyToFillRatio: "4:1"
    },
    cameraLanguage:
      "Macro scientific lenses (55–85mm) with steady tracking along causal pathways and zero handheld jitter.",
    typicalCameraMovements: [
      "Steady longitudinal tracking along beam or particle path",
      "Controlled push-in from apparatus exterior to active zone",
      "Static tripod lock during rapid physical cascades"
    ],
    environmentDesign:
      "Dark-field laboratory enclosure preventing stray reflections while grounding apparatus scale.",
    objectProportions:
      "Explicitly separates literal apparatus dimensions from schematic particle/field representations.",
    levelOfRealism: "Photorealistic scientific instrumentation with disciplined explanatory overlays",
    backgroundStyle: "Deep dark-field optical studio backdrop",
    updatedAt: "2026-11-27T00:00:00.000Z"
  },
  {
    id: "preset-warm-workshop",
    presetId: "preset-warm-workshop",
    presetName: "Warm Mechanical Documentary",
    isBuiltIn: true,
    description:
      "Tactile workshop and historical invention aesthetic with warm tungsten key lighting and natural materials.",
    schemaVersion: "1.0.0",
    overallVisualStyle:
      "Tactile documentary visualization of real-world mechanical devices, brass/steel linkages, and craftsmanship",
    colorPalette: {
      primaryHex: "#d97706",
      secondaryHex: "#92400e",
      accentHex: "#38bdf8",
      backgroundHex: "#1c1917",
      neutralHex: "#d6d3d1",
      notes: "Warm brass, oiled steel, and charcoal stone balanced with crisp cool rim light."
    },
    materialCharacteristics:
      "Anisotropic brushed brass, machined steel, textured matte plastics, realistic micro-roughness variation.",
    lightingStyle:
      "Warm 4200K directional workshop key with 6000K skylight rim fill for tactile depth.",
    contrastAndExposure: {
      exposure: 0.05,
      contrastLook: "Medium Contrast",
      keyToFillRatio: "2.5:1"
    },
    cameraLanguage:
      "Documentary 35–50mm framing keeping mechanical linkages and pivot joints legible throughout motion.",
    typicalCameraMovements: [
      "Smooth slider pan across mechanical assembly",
      "Gentle dolly-in onto active linkage or valve",
      "Anchored static cutaway during mechanical cycle"
    ],
    environmentDesign:
      "Subtle matte workbench surface with soft falloff into dark warm charcoal background.",
    objectProportions:
      "Strict literal physical proportions preserving clearances, gear meshes, and housing walls.",
    levelOfRealism: "Photorealistic mechanical documentary",
    backgroundStyle: "Warm dark studio plinth with soft depth falloff",
    updatedAt: "2026-11-27T00:00:00.000Z"
  },
  {
    id: "preset-bright-explainer",
    presetId: "preset-bright-explainer",
    presetName: "Bright Architectural Explainer",
    isBuiltIn: true,
    description:
      "High-key daylight museum/architectural aesthetic for everyday objects, structures, and clean diagrams.",
    schemaVersion: "1.0.0",
    overallVisualStyle:
      "Bright architectural museum model aesthetic with soft diffused shadows and ultra-clean color coding",
    colorPalette: {
      primaryHex: "#2563eb",
      secondaryHex: "#0f766e",
      accentHex: "#ea580c",
      backgroundHex: "#e2e8f0",
      neutralHex: "#475569",
      notes: "Soft neutral light-grey cyclorama with saturated functional color coding for moving parts."
    },
    materialCharacteristics:
      "Matte architectural ceramic, satin anodized aluminum, frosted polycarbonate for transparent housings.",
    lightingStyle:
      "Soft overhead daylight softbox (5800K) with gentle wrap fill and subtle contact shadows.",
    contrastAndExposure: {
      exposure: 0.15,
      contrastLook: "Medium Low Contrast",
      keyToFillRatio: "2:1"
    },
    cameraLanguage:
      "Clean orthographic-leaning 60–80mm framing minimizing lens distortion for instructional clarity.",
    typicalCameraMovements: [
      "Smooth vertical boom reveal following assembly height",
      "Clean controlled 12-degree turntable-style orbit",
      "Steady push-in onto functional cross-section"
    ],
    environmentDesign:
      "Seamless light neutral cyclorama floor with subtle contact grounding shadow.",
    objectProportions:
      "Accurate real-world proportions with clean visual hierarchy between housing and functional internals.",
    levelOfRealism: "Clean architectural product visualization",
    backgroundStyle: "Seamless soft neutral studio sweep",
    updatedAt: "2026-11-27T00:00:00.000Z"
  }
];

export function mergeStylePresets(customPresets: VisualStylePreset[]): VisualStylePreset[] {
  const byId = new Map<string, VisualStylePreset>();
  for (const preset of BUILT_IN_STYLE_PRESETS) {
    byId.set(preset.id, { ...preset });
  }
  for (const custom of customPresets) {
    if (custom && typeof custom.id === "string" && custom.id.trim()) {
      byId.set(custom.id, { ...custom, isBuiltIn: false });
    }
  }
  return Array.from(byId.values());
}

export function createStyleBibleFromPreset(preset: VisualStylePreset): VisualStyleBible {
  return {
    schemaVersion: "1.0.0",
    presetId: preset.id,
    presetName: preset.presetName,
    overallVisualStyle: preset.overallVisualStyle,
    colorPalette: { ...preset.colorPalette },
    materialCharacteristics: preset.materialCharacteristics,
    lightingStyle: preset.lightingStyle,
    contrastAndExposure: { ...preset.contrastAndExposure },
    cameraLanguage: preset.cameraLanguage,
    typicalCameraMovements: [...preset.typicalCameraMovements],
    environmentDesign: preset.environmentDesign,
    objectProportions: preset.objectProportions,
    levelOfRealism: preset.levelOfRealism,
    backgroundStyle: preset.backgroundStyle,
    updatedAt: new Date().toISOString()
  };
}

export function selectDefaultStylePresetForCategory(
  category: string,
  allPresets: VisualStylePreset[]
): VisualStylePreset {
  const lower = (category || "").toLowerCase();
  const find = (id: string) => allPresets.find((p) => p.id === id);
  if (lower.includes("science") || lower.includes("physics") || lower.includes("chemistry")) {
    return find("preset-scientific-macro") ?? allPresets[0] ?? BUILT_IN_STYLE_PRESETS[0]!;
  }
  if (lower.includes("history") || lower.includes("invention") || lower.includes("manufacturing")) {
    return find("preset-warm-workshop") ?? allPresets[0] ?? BUILT_IN_STYLE_PRESETS[0]!;
  }
  if (lower.includes("everyday") || lower.includes("architecture")) {
    return find("preset-bright-explainer") ?? allPresets[0] ?? BUILT_IN_STYLE_PRESETS[0]!;
  }
  return find("preset-technical-cutaway") ?? allPresets[0] ?? BUILT_IN_STYLE_PRESETS[0]!;
}

export function makeStableAssetId(objectName: string): string {
  const slug = objectName
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `asset_${slug || "object"}`;
}

function toDisplayName(objectName: string): string {
  return objectName
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function buildAssetRegistryFromStoryboard(params: {
  projectId: string;
  storyboard: StoryboardDocument;
  existingRegistry?: AssetRegistryDocument | null;
}): AssetRegistryDocument {
  const existingByName = new Map<string, PersistentAssetRecord>();
  for (const item of params.existingRegistry?.assets ?? []) {
    existingByName.set(item.objectName, item);
  }

  const assetMap = new Map<string, PersistentAssetRecord>();

  for (const scene of params.storyboard.scenes) {
    for (const obj of scene.requiredObjects) {
      const existing = assetMap.get(obj.name);
      if (existing) {
        if (!existing.sceneNumbers.includes(scene.sceneNumber)) {
          existing.sceneNumbers.push(scene.sceneNumber);
          existing.sceneNumbers.sort((a, b) => a - b);
        }
        continue;
      }

      const prev = existingByName.get(obj.name);
      const dims = obj.dimensionsMeters;
      const maxDim = Math.max(0.001, dims[0], dims[1], dims[2]);
      const ratioStr = `${(dims[0] / maxDim).toFixed(2)} : ${(dims[1] / maxDim).toFixed(2)} : ${(dims[2] / maxDim).toFixed(2)} (W:D:H)`;

      assetMap.set(obj.name, {
        assetId: prev?.assetId ?? makeStableAssetId(obj.name),
        objectName: obj.name,
        displayName: prev?.displayName ?? toDisplayName(obj.name),
        role: obj.role,
        geometryType: obj.geometryType,
        description:
          prev?.description ||
          `${toDisplayName(obj.name)} (${obj.role}, ${obj.geometryType}) built with consistent geometry across all assigned scenes.`,
        dimensionsMeters: [dims[0], dims[1], dims[2]],
        proportionsNote: prev?.proportionsNote || `Normalized proportion ratio ${ratioStr}`,
        materialDefinition: obj.materialAppearance,
        referenceImagePath: prev?.referenceImagePath ?? null,
        originMeters: [obj.positionMeters[0], obj.positionMeters[1], obj.positionMeters[2]],
        orientationEulerDeg: prev?.orientationEulerDeg ?? [0, 0, 0],
        sceneNumbers: [scene.sceneNumber],
        continuityConstraints:
          prev?.continuityConstraints?.length
            ? [...prev.continuityConstraints]
            : [
                `Reuse persistent ${prev?.assetId ?? makeStableAssetId(obj.name)} across all scenes without altering silhouette or material identity.`,
                "Preserve physical orientation and spatial relationship to surrounding assemblies."
              ]
      });
    }
  }

  return {
    schemaVersion: "1.0.0",
    projectId: params.projectId,
    assets: Array.from(assetMap.values()),
    updatedAt: new Date().toISOString()
  };
}

function vecDist(a: [number, number, number], b: [number, number, number]): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function isVec3(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

export function validateAnimationBlueprint(params: {
  blueprint: AnimationBlueprintDocument;
  assetRegistry: AssetRegistryDocument | null;
  styleBible?: VisualStyleBible | null;
}): BlueprintValidationReport {
  const errors: BlueprintValidationIssue[] = [];
  const warnings: BlueprintValidationIssue[] = [];
  const checkedAt = new Date().toISOString();

  const { blueprint, assetRegistry, styleBible } = params;

  if (!styleBible || !styleBible.overallVisualStyle?.trim()) {
    warnings.push({
      severity: "warning",
      code: "STYLE_BIBLE_MISSING",
      shotId: null,
      assetId: null,
      message: "Visual Style Bible is missing; default studio lighting/palette will be used."
    });
  }

  if (!assetRegistry || assetRegistry.assets.length === 0) {
    errors.push({
      severity: "error",
      code: "MISSING_OBJECT_REFERENCE",
      shotId: null,
      assetId: null,
      message: "Persistent Asset Registry is empty; shots cannot reference persistent assets."
    });
  }

  const assetById = new Map<string, PersistentAssetRecord>();
  for (const asset of assetRegistry?.assets ?? []) {
    if (assetById.has(asset.assetId)) {
      errors.push({
        severity: "error",
        code: "CONTINUITY_VIOLATION",
        shotId: null,
        assetId: asset.assetId,
        message: `Duplicate persistent assetId "${asset.assetId}" in Asset Registry.`
      });
    }
    assetById.set(asset.assetId, asset);
  }

  if (!Array.isArray(blueprint.shots) || blueprint.shots.length === 0) {
    errors.push({
      severity: "error",
      code: "SCHEMA_INVALID",
      shotId: null,
      assetId: null,
      message: "Animation Blueprint must contain at least one shot."
    });
    return { valid: false, checkedAt, errors, warnings };
  }

  const sortedShots = [...blueprint.shots].sort((a, b) => a.sceneNumber - b.sceneNumber);
  const lastEndPosByAsset = new Map<string, { shotId: string; sceneNumber: number; pos: [number, number, number] }>();
  let prevEndFrame = 0;

  for (let idx = 0; idx < sortedShots.length; idx++) {
    const shot = sortedShots[idx]!;
    const sid = shot.shotId || `shot-${idx + 1}`;

    // 1. Frame range validation
    if (
      !Number.isInteger(shot.startFrame) ||
      !Number.isInteger(shot.endFrame) ||
      shot.startFrame < 1 ||
      shot.endFrame < shot.startFrame
    ) {
      errors.push({
        severity: "error",
        code: "INVALID_FRAME_RANGE",
        shotId: sid,
        assetId: null,
        message: `Shot ${sid} has invalid frame range [${shot.startFrame}..${shot.endFrame}].`
      });
    } else {
      const expectedDuration = shot.endFrame - shot.startFrame + 1;
      if (shot.durationFrames !== expectedDuration) {
        errors.push({
          severity: "error",
          code: "INVALID_FRAME_RANGE",
          shotId: sid,
          assetId: null,
          message: `Shot ${sid} durationFrames (${shot.durationFrames}) does not match endFrame - startFrame + 1 (${expectedDuration}).`
        });
      }
      if (idx > 0 && shot.startFrame <= prevEndFrame) {
        errors.push({
          severity: "error",
          code: "INVALID_FRAME_RANGE",
          shotId: sid,
          assetId: null,
          message: `Shot ${sid} startFrame (${shot.startFrame}) overlaps previous shot endFrame (${prevEndFrame}).`
        });
      }
      prevEndFrame = shot.endFrame;
    }

    // 2. Camera instructions validation
    const cam = shot.camera;
    if (
      !cam ||
      !isVec3(cam.startPositionMeters) ||
      !isVec3(cam.endPositionMeters) ||
      !isVec3(cam.lookAtStartMeters) ||
      !isVec3(cam.lookAtEndMeters) ||
      typeof cam.lensMm !== "number" ||
      cam.lensMm < 10 ||
      cam.lensMm > 200 ||
      !cam.movementType?.trim()
    ) {
      errors.push({
        severity: "error",
        code: "MISSING_CAMERA_INSTRUCTIONS",
        shotId: sid,
        assetId: null,
        message: `Shot ${sid} has missing or invalid camera position, lookAt, lensMm (10–200), or movementType.`
      });
    } else {
      if (
        vecDist(cam.startPositionMeters, cam.lookAtStartMeters) < 0.05 ||
        vecDist(cam.endPositionMeters, cam.lookAtEndMeters) < 0.05
      ) {
        errors.push({
          severity: "error",
          code: "MISSING_CAMERA_INSTRUCTIONS",
          shotId: sid,
          assetId: null,
          message: `Shot ${sid} camera position coincides with its lookAt target (<0.05m).`
        });
      }
    }

    // 3. Scene transitions validation
    if (!shot.entryTransition?.trim() || !shot.exitTransition?.trim()) {
      errors.push({
        severity: "error",
        code: "MISSING_SCENE_TRANSITION",
        shotId: sid,
        assetId: null,
        message: `Shot ${sid} is missing required entryTransition or exitTransition.`
      });
    }

    // 4. Required asset references & object transform plans
    const shotAssetIds = new Set<string>(shot.requiredAssetIds ?? []);
    if (shotAssetIds.size === 0) {
      errors.push({
        severity: "error",
        code: "MISSING_OBJECT_REFERENCE",
        shotId: sid,
        assetId: null,
        message: `Shot ${sid} lists no requiredAssetIds.`
      });
    }
    for (const reqId of shotAssetIds) {
      if (!assetById.has(reqId)) {
        errors.push({
          severity: "error",
          code: "MISSING_OBJECT_REFERENCE",
          shotId: sid,
          assetId: reqId,
          message: `Shot ${sid} references unknown assetId "${reqId}" not in Asset Registry.`
        });
      }
    }

    if (cam?.trackTargetAssetId && !assetById.has(cam.trackTargetAssetId)) {
      errors.push({
        severity: "error",
        code: "MISSING_OBJECT_REFERENCE",
        shotId: sid,
        assetId: cam.trackTargetAssetId,
        message: `Shot ${sid} camera trackTargetAssetId "${cam.trackTargetAssetId}" not in Asset Registry.`
      });
    }

    const parentMap = new Map<string, string>();
    const activeTransformAssetIds = new Set<string>();
    const solidStartPositions: Array<{ assetId: string; pos: [number, number, number]; role: string }> = [];
    const solidEndPositions: Array<{ assetId: string; pos: [number, number, number]; role: string }> = [];

    for (const plan of shot.objectPlans ?? []) {
      const asset = assetById.get(plan.assetId);
      if (!asset) {
        errors.push({
          severity: "error",
          code: "MISSING_OBJECT_REFERENCE",
          shotId: sid,
          assetId: plan.assetId,
          message: `Shot ${sid} objectPlan references missing assetId "${plan.assetId}".`
        });
        continue;
      }

      activeTransformAssetIds.add(plan.assetId);

      if (plan.objectName !== asset.objectName) {
        errors.push({
          severity: "error",
          code: "CONTINUITY_VIOLATION",
          shotId: sid,
          assetId: plan.assetId,
          message: `Shot ${sid} objectPlan objectName "${plan.objectName}" does not match Asset Registry "${asset.objectName}".`
        });
      }

      if (
        plan.startFrame < shot.startFrame ||
        plan.endFrame > shot.endFrame ||
        plan.endFrame < plan.startFrame
      ) {
        errors.push({
          severity: "error",
          code: "INVALID_FRAME_RANGE",
          shotId: sid,
          assetId: plan.assetId,
          message: `Shot ${sid} asset "${plan.assetId}" transform range [${plan.startFrame}..${plan.endFrame}] is outside shot [${shot.startFrame}..${shot.endFrame}].`
        });
      }

      if (plan.parentAssetId) {
        if (plan.parentAssetId === plan.assetId) {
          errors.push({
            severity: "error",
            code: "IMPOSSIBLE_ACTION_DEPENDENCY",
            shotId: sid,
            assetId: plan.assetId,
            message: `Shot ${sid} asset "${plan.assetId}" cannot parent to itself.`
          });
        } else if (!assetById.has(plan.parentAssetId)) {
          errors.push({
            severity: "error",
            code: "MISSING_OBJECT_REFERENCE",
            shotId: sid,
            assetId: plan.parentAssetId,
            message: `Shot ${sid} asset "${plan.assetId}" references missing parentAssetId "${plan.parentAssetId}".`
          });
        } else if (!shotAssetIds.has(plan.parentAssetId)) {
          errors.push({
            severity: "error",
            code: "IMPOSSIBLE_ACTION_DEPENDENCY",
            shotId: sid,
            assetId: plan.assetId,
            message: `Shot ${sid} asset "${plan.assetId}" parents to "${plan.parentAssetId}" which is not active in this shot.`
          });
        } else {
          parentMap.set(plan.assetId, plan.parentAssetId);
        }
      }

      if (plan.constraintType !== "NONE") {
        if (!plan.constraintTargetAssetId) {
          errors.push({
            severity: "error",
            code: "IMPOSSIBLE_ACTION_DEPENDENCY",
            shotId: sid,
            assetId: plan.assetId,
            message: `Shot ${sid} asset "${plan.assetId}" uses constraint "${plan.constraintType}" without constraintTargetAssetId.`
          });
        } else if (plan.constraintTargetAssetId === plan.assetId) {
          errors.push({
            severity: "error",
            code: "IMPOSSIBLE_ACTION_DEPENDENCY",
            shotId: sid,
            assetId: plan.assetId,
            message: `Shot ${sid} asset "${plan.assetId}" cannot constrain to itself.`
          });
        } else if (!assetById.has(plan.constraintTargetAssetId)) {
          errors.push({
            severity: "error",
            code: "MISSING_OBJECT_REFERENCE",
            shotId: sid,
            assetId: plan.constraintTargetAssetId,
            message: `Shot ${sid} asset "${plan.assetId}" references missing constraintTargetAssetId "${plan.constraintTargetAssetId}".`
          });
        }
      }

      if (
        !plan.parentAssetId &&
        asset.role !== "environment" &&
        asset.role !== "cutaway" &&
        asset.role !== "label" &&
        isVec3(plan.startPositionMeters) &&
        isVec3(plan.endPositionMeters)
      ) {
        solidStartPositions.push({ assetId: plan.assetId, pos: plan.startPositionMeters, role: asset.role });
        solidEndPositions.push({ assetId: plan.assetId, pos: plan.endPositionMeters, role: asset.role });
      }

      // Continuity check across consecutive shots for same asset
      const prev = lastEndPosByAsset.get(plan.assetId);
      if (prev && prev.sceneNumber === shot.sceneNumber - 1 && isVec3(plan.startPositionMeters)) {
        const jump = vecDist(prev.pos, plan.startPositionMeters);
        const transitionAllowsJump = /cut|dissolve|macro|reset|match|scale/i.test(
          shot.entryTransition
        );
        if (jump > 1.5 && !transitionAllowsJump) {
          errors.push({
            severity: "error",
            code: "CONTINUITY_VIOLATION",
            shotId: sid,
            assetId: plan.assetId,
            message: `Shot ${sid} asset "${plan.assetId}" jumps ${jump.toFixed(2)}m from shot ${prev.shotId} end position without an explicit cut/scale transition.`
          });
        }
      }
      if (isVec3(plan.endPositionMeters)) {
        lastEndPosByAsset.set(plan.assetId, {
          shotId: sid,
          sceneNumber: shot.sceneNumber,
          pos: plan.endPositionMeters
        });
      }
    }

    // Detect circular parent-child chains
    for (const startId of parentMap.keys()) {
      const visited = new Set<string>([startId]);
      let curr = parentMap.get(startId);
      while (curr) {
        if (visited.has(curr)) {
          errors.push({
            severity: "error",
            code: "IMPOSSIBLE_ACTION_DEPENDENCY",
            shotId: sid,
            assetId: startId,
            message: `Shot ${sid} has a circular parent-child dependency involving "${startId}".`
          });
          break;
        }
        visited.add(curr);
        curr = parentMap.get(curr);
      }
    }

    // Detect conflicting solid object positions (same exact coordinate without impact/cutaway/coaxial note)
    const actionAllowsOverlap = /collide|impact|strike|pierce|coaxial|inside|nest|surround|sheath|avalanche|cutaway/i.test(
      `${shot.mainAction} ${shot.secondaryMovement} ${shot.visualPurpose}`
    );
    if (!actionAllowsOverlap) {
      for (let i = 0; i < solidStartPositions.length; i++) {
        for (let j = i + 1; j < solidStartPositions.length; j++) {
          const a = solidStartPositions[i]!;
          const b = solidStartPositions[j]!;
          if (vecDist(a.pos, b.pos) < 0.005) {
            errors.push({
              severity: "error",
              code: "CONFLICTING_OBJECT_POSITIONS",
              shotId: sid,
              assetId: a.assetId,
              message: `Shot ${sid} places "${a.assetId}" and "${b.assetId}" at identical start coordinates [${a.pos.join(", ")}] without an explicit nesting/collision action.`
            });
          }
        }
      }
      for (let i = 0; i < solidEndPositions.length; i++) {
        for (let j = i + 1; j < solidEndPositions.length; j++) {
          const a = solidEndPositions[i]!;
          const b = solidEndPositions[j]!;
          if (vecDist(a.pos, b.pos) < 0.005) {
            errors.push({
              severity: "error",
              code: "CONFLICTING_OBJECT_POSITIONS",
              shotId: sid,
              assetId: a.assetId,
              message: `Shot ${sid} places "${a.assetId}" and "${b.assetId}" at identical end coordinates [${a.pos.join(", ")}] without an explicit nesting/collision action.`
            });
          }
        }
      }
    }

    // Ensure non-empty continuity / guardrails
    if (!shot.mustNeverHappen?.length) {
      warnings.push({
        severity: "warning",
        code: "CONTINUITY_VIOLATION",
        shotId: sid,
        assetId: null,
        message: `Shot ${sid} has no explicit "mustNeverHappen" guardrails.`
      });
    }
    if (activeTransformAssetIds.size === 0) {
      warnings.push({
        severity: "warning",
        code: "MISSING_OBJECT_REFERENCE",
        shotId: sid,
        assetId: null,
        message: `Shot ${sid} has no explicit objectPlans entries.`
      });
    }
  }

  return {
    valid: errors.length === 0,
    checkedAt,
    errors,
    warnings
  };
}

function inferTechnique(
  obj: StoryboardObjectSpec,
  instructions: string
): {
  technique: AnimationTechnique;
  interpolation: AnimationInterpolationMode;
  easing: AnimationEasingBehavior;
} {
  const lower = instructions.toLowerCase();
  const objMentioned = lower.includes(obj.name.toLowerCase());
  if (objMentioned && (lower.includes("alpha") || lower.includes("emission") || lower.includes("color"))) {
    return { technique: "fcurve_material", interpolation: "BEZIER", easing: "EASE_IN_OUT" };
  }
  if (objMentioned && (lower.includes("needle") || lower.includes("hinge") || lower.includes("pivot"))) {
    return { technique: "rigged_articulation", interpolation: "BEZIER", easing: "EASE_OUT" };
  }
  if (objMentioned && (lower.includes("accelerate") || lower.includes("exponential") || lower.includes("whip"))) {
    return { technique: "keyframe_transform", interpolation: "BEZIER", easing: "EASE_IN" };
  }
  return { technique: "keyframe_transform", interpolation: "BEZIER", easing: "EASE_IN_OUT" };
}

function inferScaleRepresentation(text: string): "literal_physical_scale" | "explanatory_visualization" {
  if (/atom|electron|photon|ion|molecule|subatomic|microscopic|field|wave|avalanche|quantum/i.test(text)) {
    return "explanatory_visualization";
  }
  return "literal_physical_scale";
}

export function synthesizeAnimationBlueprintFromStoryboard(params: {
  project: ProjectRecord;
  storyboard: StoryboardDocument;
  research?: ResearchReport | null;
  styleBible: VisualStyleBible;
  assetRegistry: AssetRegistryDocument;
  fps?: number;
  approvalStatus?: "draft" | "approved";
}): AnimationBlueprintDocument {
  const fps = params.fps ?? 30;
  const assetByName = new Map<string, PersistentAssetRecord>();
  for (const a of params.assetRegistry.assets) {
    assetByName.set(a.objectName, a);
  }

  const uncertainClaims = (params.research?.claims ?? [])
    .filter((c) => c.verificationStatus !== "verified")
    .map((c) => `Do not depict as settled fact: ${c.claim}`);

  let currentSecond = 0;
  const shots: AnimationBlueprintShot[] = params.storyboard.scenes.map((scene, idx) => {
    const startSecond = Number(currentSecond.toFixed(3));
    const endSecond = Number((currentSecond + scene.durationSeconds).toFixed(3));
    const startFrame = Math.round(startSecond * fps) + 1;
    const endFrame = Math.max(startFrame, Math.round(endSecond * fps));
    const durationFrames = endFrame - startFrame + 1;
    currentSecond = endSecond;

    const requiredAssetIds: string[] = [];
    const objectPlans: BlueprintObjectTransformPlan[] = [];

    for (const obj of scene.requiredObjects) {
      const asset = assetByName.get(obj.name);
      if (!asset) continue;
      if (!requiredAssetIds.includes(asset.assetId)) {
        requiredAssetIds.push(asset.assetId);
      }

      const tech = inferTechnique(obj, scene.animationInstructions);
      const pos: [number, number, number] = [
        obj.positionMeters[0],
        obj.positionMeters[1],
        obj.positionMeters[2]
      ];

      objectPlans.push({
        assetId: asset.assetId,
        objectName: asset.objectName,
        startPositionMeters: pos,
        endPositionMeters: pos,
        startRotationEulerDeg: [...asset.orientationEulerDeg],
        endRotationEulerDeg: [...asset.orientationEulerDeg],
        startScale: [1, 1, 1],
        endScale: [1, 1, 1],
        startFrame,
        endFrame,
        interpolation: tech.interpolation,
        easing: tech.easing,
        technique: tech.technique,
        parentAssetId: null,
        constraintType: "NONE",
        constraintTargetAssetId: null,
        movementPath:
          scene.animationInstructions.includes(obj.name)
            ? `Deterministic keyframed action per storyboard instructions (frames ${startFrame}–${endFrame}).`
            : "Anchored in physically accurate reference position for spatial continuity.",
        purpose:
          obj.role === "environment"
            ? "Ground visual context without distracting motion."
            : `Support "${scene.narrationSegment.slice(0, 72)}" with purposeful ${obj.role} staging.`
      });
    }

    const firstHero = scene.requiredObjects.find((o) => o.role === "hero" || o.role === "cutaway");
    const trackAsset = firstHero ? assetByName.get(firstHero.name)?.assetId ?? null : null;

    const scaleRepresentation = inferScaleRepresentation(
      `${scene.narrationSegment} ${scene.visualDescription} ${scene.animationInstructions}`
    );

    const prevScene = idx > 0 ? params.storyboard.scenes[idx - 1] : null;
    const entryTransition =
      idx === 0
        ? "Clean opening fade-in from studio frame (6 frames)"
        : prevScene?.transition?.trim() || "Clean match-cut from previous shot";
    const exitTransition =
      scene.transition?.trim() ||
      (idx === params.storyboard.scenes.length - 1
        ? "Held final frame with clean fade-out (8 frames)"
        : "Clean match-cut to next shot");

    const shot: AnimationBlueprintShot = {
      shotId: `shot-${String(scene.sceneNumber).padStart(2, "0")}`,
      sceneNumber: scene.sceneNumber,
      sectionId: scene.sectionId,
      startFrame,
      endFrame,
      durationFrames,
      durationSeconds: scene.durationSeconds,
      narrationSegment: scene.narrationSegment,
      visualPurpose: scene.visualDescription,
      requiredAssetIds,
      objectPlans,
      mainAction: scene.animationInstructions,
      secondaryMovement:
        "Subtle controlled camera motion and synchronized light/material cues only; no arbitrary idle motion.",
      movementPathAndTiming: `Frames ${startFrame}–${endFrame} (${durationFrames} frames @ ${fps}fps): ${scene.animationInstructions}`,
      accelerationBehavior: "EASE_IN_OUT",
      camera: {
        startPositionMeters: [...scene.camera.startPosition],
        endPositionMeters: [...scene.camera.endPosition],
        lookAtStartMeters: [...scene.camera.lookAt],
        lookAtEndMeters: [...scene.camera.lookAt],
        angleDescription: scene.camera.movement,
        lensMm: scene.camera.lensMm,
        endLensMm: scene.camera.lensMm,
        movementType: scene.camera.movement,
        easing: "EASE_IN_OUT",
        trackTargetAssetId: trackAsset
      },
      lightingRequirements: scene.lighting,
      materialRequirements: params.styleBible.materialCharacteristics,
      entryTransition,
      exitTransition,
      physicalAndScientificConstraints: [
        scaleRepresentation === "explanatory_visualization"
          ? "Explanatory visualization scale: clearly distinguishes schematic micro-scale behavior from literal macro apparatus dimensions."
          : "Literal physical scale: maintain real-world spatial clearances and mechanical relationships.",
        "Deterministic keyframed timing synchronized to narration beats; avoid physics simulation unless strictly required."
      ],
      scaleRepresentation,
      uncertaintyNotes: uncertainClaims,
      continuityRequirements: [
        `Carry Visual Style Bible "${params.styleBible.presetName}" palette and lighting ratios consistently.`,
        "Preserve persistent asset IDs, orientations, and materials across adjacent shots."
      ],
      mustNeverHappen: [
        "No arbitrary floating, bouncing, or unmotivated spinning of static hardware.",
        "No unprompted material or geometry swaps for persistent assets across scenes.",
        "No impossible solid-body interpenetration or camera clipping through walls."
      ]
    };
    return shot;
  });

  const totalFrames = shots.length > 0 ? shots[shots.length - 1]!.endFrame : 1;
  const now = new Date().toISOString();
  const draft: AnimationBlueprintDocument = {
    schemaVersion: "1.0.0",
    projectId: params.project.id,
    fps,
    totalFrames,
    totalDurationSeconds: Number(currentSecond.toFixed(2)),
    approvalStatus: params.approvalStatus ?? "draft",
    approvedAt: params.approvalStatus === "approved" ? now : null,
    stylePresetName: params.styleBible.presetName,
    shots,
    validation: { valid: true, checkedAt: now, errors: [], warnings: [] },
    updatedAt: now
  };

  draft.validation = validateAnimationBlueprint({
    blueprint: draft,
    assetRegistry: params.assetRegistry,
    styleBible: params.styleBible
  });
  return draft;
}

export function buildAnimationDirectorPrompt(params: {
  project: ProjectRecord;
  script: NarrationScript;
  storyboard: StoryboardDocument;
  research: ResearchReport | null;
  styleBible: VisualStyleBible;
  assetRegistry: AssetRegistryDocument;
  fps?: number;
}): string {
  const fps = params.fps ?? 30;
  const assetsSummary = params.assetRegistry.assets
    .map(
      (a) =>
        `- ${a.assetId} (objectName="${a.objectName}", role=${a.role}, geometry=${a.geometryType}, origin=[${a.originMeters.join(", ")}], dims=[${a.dimensionsMeters.join(", ")}], scenes=[${a.sceneNumbers.join(",")}])`
    )
    .join("\n");

  let curSec = 0;
  const scenesSummary = params.storyboard.scenes
    .map((sc) => {
      const sF = Math.round(curSec * fps) + 1;
      const eF = Math.max(sF, Math.round((curSec + sc.durationSeconds) * fps));
      curSec += sc.durationSeconds;
      return `Shot shot-${String(sc.sceneNumber).padStart(2, "0")} | Scene ${sc.sceneNumber} | Frames ${sF}..${eF} (${eF - sF + 1}f @ ${fps}fps)
  Narration: "${sc.narrationSegment}"
  Visual: ${sc.visualDescription}
  Storyboard animation: ${sc.animationInstructions}
  Camera: start=${JSON.stringify(sc.camera.startPosition)}, end=${JSON.stringify(sc.camera.endPosition)}, lookAt=${JSON.stringify(sc.camera.lookAt)}, lens=${sc.camera.lensMm}mm, move="${sc.camera.movement}"
  Lighting: ${sc.lighting}
  Transition: ${sc.transition}`;
    })
    .join("\n\n");

  const uncertainNotes = (params.research?.claims ?? [])
    .filter((c) => c.verificationStatus !== "verified")
    .map((c) => `- [${c.verificationStatus}] ${c.claim}`)
    .join("\n");

  return `You are the AI Animation Director for Shorts Factory, an educational 3D Blender YouTube Shorts studio.
Do NOT inspect workspace files, write files, or run shell commands.

Project: ${params.project.name} (${params.project.category})
Visual Style Bible: "${params.styleBible.presetName}" — ${params.styleBible.overallVisualStyle}
Lighting Style: ${params.styleBible.lightingStyle}
Camera Language: ${params.styleBible.cameraLanguage}

Persistent Asset Registry (MUST reference ONLY these exact assetId and objectName values):
${assetsSummary}

Uncertain / Unverified Claims (NEVER present as established physical fact):
${uncertainNotes || "- None"}

Storyboard Scenes & Exact Frame Windows (${fps} fps):
${scenesSummary}

ANIMATION DIRECTION RULES:
1. Produce one shot per scene matching the EXACT startFrame..endFrame and sceneNumber above.
2. Reference objects ONLY by their persistent assetId and exact objectName from the Asset Registry.
3. Every animated movement MUST have a clear educational/physical purpose. NEVER add arbitrary floating, bouncing, or idle spinning.
4. Prefer deterministic keyframe_transform, fcurve_material, parent_child, constraint_follow, or rigged_articulation over physics_simulation.
5. Distinguish "literal_physical_scale" from "explanatory_visualization".
6. Specify explicit easing ("EASE_IN_OUT" | "EASE_IN" | "EASE_OUT" | "LINEAR" | "HOLD"), camera start/end/lookAt/lens, entry/exit transitions, continuityRequirements, and mustNeverHappen guardrails.

Respond with ONLY a single valid JSON object matching this exact schema:
{
  "shots": [
    {
      "shotId": "shot-01",
      "sceneNumber": 1,
      "sectionId": "sec-1",
      "startFrame": 1,
      "endFrame": 150,
      "durationFrames": 150,
      "durationSeconds": 5,
      "narrationSegment": "Exact spoken narration",
      "visualPurpose": "Concrete educational purpose of this shot",
      "requiredAssetIds": ["asset_example"],
      "objectPlans": [
        {
          "assetId": "asset_example",
          "objectName": "example",
          "startPositionMeters": [0, 0, 0.5],
          "endPositionMeters": [0, 0, 0.5],
          "startRotationEulerDeg": [0, 0, 0],
          "endRotationEulerDeg": [0, 0, 0],
          "startScale": [1, 1, 1],
          "endScale": [1, 1, 1],
          "startFrame": 1,
          "endFrame": 150,
          "interpolation": "BEZIER",
          "easing": "EASE_IN_OUT",
          "technique": "keyframe_transform",
          "parentAssetId": null,
          "constraintType": "NONE",
          "constraintTargetAssetId": null,
          "movementPath": "Concrete path description",
          "purpose": "Why this object moves or remains anchored"
        }
      ],
      "mainAction": "Primary physical/educational action",
      "secondaryMovement": "Purposeful secondary motion or none",
      "movementPathAndTiming": "Exact frame-based timing breakdown",
      "accelerationBehavior": "EASE_IN_OUT",
      "camera": {
        "startPositionMeters": [0, -2.4, 0.7],
        "endPositionMeters": [0.2, -1.9, 0.65],
        "lookAtStartMeters": [0, 0, 0.5],
        "lookAtEndMeters": [0, 0, 0.5],
        "angleDescription": "Eye-level 3/4 technical angle",
        "lensMm": 50,
        "endLensMm": 50,
        "movementType": "Controlled slow dolly-in",
        "easing": "EASE_IN_OUT",
        "trackTargetAssetId": "asset_example"
      },
      "lightingRequirements": "Specific studio light setup",
      "materialRequirements": "Material finish and contrast cues",
      "entryTransition": "Opening fade-in or match-cut",
      "exitTransition": "Match-cut to next shot",
      "physicalAndScientificConstraints": ["Constraint 1"],
      "scaleRepresentation": "literal_physical_scale",
      "uncertaintyNotes": [],
      "continuityRequirements": ["Continuity rule 1"],
      "mustNeverHappen": ["No arbitrary floating or bouncing"]
    }
  ]
}`;
}

const VALID_INTERP = new Set<AnimationInterpolationMode>(["BEZIER", "LINEAR", "CONSTANT"]);
const VALID_EASING = new Set<AnimationEasingBehavior>(["EASE_IN_OUT", "EASE_IN", "EASE_OUT", "LINEAR", "HOLD"]);
const VALID_TECH = new Set<AnimationTechnique>([
  "keyframe_transform",
  "fcurve_material",
  "constraint_follow",
  "parent_child",
  "rigged_articulation",
  "physics_simulation"
]);
const VALID_CONSTRAINTS = new Set(["NONE", "TRACK_TO", "COPY_LOCATION", "CHILD_OF", "FOLLOW_PATH"]);

function normalizeVec3(raw: unknown, fallback: [number, number, number]): [number, number, number] {
  if (isVec3(raw)) return [raw[0], raw[1], raw[2]];
  return [...fallback];
}

function normalizeStrList(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  const cleaned = raw.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((s) => s.trim());
  return cleaned.length > 0 ? cleaned : fallback;
}

export function parseAndValidateDirectorResponse(params: {
  rawParsed: unknown;
  project: ProjectRecord;
  storyboard: StoryboardDocument;
  research?: ResearchReport | null;
  styleBible: VisualStyleBible;
  assetRegistry: AssetRegistryDocument;
  fps?: number;
}): AnimationBlueprintDocument {
  const fps = params.fps ?? 30;
  const baseline = synthesizeAnimationBlueprintFromStoryboard({
    project: params.project,
    storyboard: params.storyboard,
    research: params.research,
    styleBible: params.styleBible,
    assetRegistry: params.assetRegistry,
    fps
  });

  if (!params.rawParsed || typeof params.rawParsed !== "object") {
    throw new Error("AI Animation Director response must be a JSON object containing a shots array.");
  }
  const root = params.rawParsed as Record<string, unknown>;
  if (!Array.isArray(root.shots) || root.shots.length === 0) {
    throw new Error("AI Animation Director response must include a non-empty shots array.");
  }

  const assetById = new Map(params.assetRegistry.assets.map((a) => [a.assetId, a]));
  const shots: AnimationBlueprintShot[] = root.shots.map((rawShot, idx) => {
    const base = baseline.shots[idx] ?? baseline.shots[0]!;
    const s = (rawShot && typeof rawShot === "object" ? rawShot : {}) as Record<string, unknown>;
    const startFrame = typeof s.startFrame === "number" ? Math.round(s.startFrame) : base.startFrame;
    const endFrame = typeof s.endFrame === "number" ? Math.round(s.endFrame) : base.endFrame;
    const durationFrames =
      typeof s.durationFrames === "number" ? Math.round(s.durationFrames) : endFrame - startFrame + 1;

    const reqIds = Array.isArray(s.requiredAssetIds)
      ? s.requiredAssetIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : base.requiredAssetIds;

    const rawPlans = Array.isArray(s.objectPlans) ? s.objectPlans : [];
    const objectPlans: BlueprintObjectTransformPlan[] = rawPlans.map((rawP) => {
      const p = (rawP && typeof rawP === "object" ? rawP : {}) as Record<string, unknown>;
      const assetId = typeof p.assetId === "string" ? p.assetId.trim() : "";
      const regAsset = assetById.get(assetId);
      const origin = regAsset?.originMeters ?? [0, 0, 0];
      const interp = VALID_INTERP.has(p.interpolation as AnimationInterpolationMode)
        ? (p.interpolation as AnimationInterpolationMode)
        : "BEZIER";
      const easing = VALID_EASING.has(p.easing as AnimationEasingBehavior)
        ? (p.easing as AnimationEasingBehavior)
        : "EASE_IN_OUT";
      const technique = VALID_TECH.has(p.technique as AnimationTechnique)
        ? (p.technique as AnimationTechnique)
        : "keyframe_transform";
      const constraintType = VALID_CONSTRAINTS.has(String(p.constraintType))
        ? (p.constraintType as BlueprintObjectTransformPlan["constraintType"])
        : "NONE";

      return {
        assetId,
        objectName:
          typeof p.objectName === "string" && p.objectName.trim()
            ? p.objectName.trim()
            : regAsset?.objectName ?? "",
        startPositionMeters: normalizeVec3(p.startPositionMeters, origin),
        endPositionMeters: normalizeVec3(p.endPositionMeters, origin),
        startRotationEulerDeg: normalizeVec3(p.startRotationEulerDeg, [0, 0, 0]),
        endRotationEulerDeg: normalizeVec3(p.endRotationEulerDeg, [0, 0, 0]),
        startScale: normalizeVec3(p.startScale, [1, 1, 1]),
        endScale: normalizeVec3(p.endScale, [1, 1, 1]),
        startFrame: typeof p.startFrame === "number" ? Math.round(p.startFrame) : startFrame,
        endFrame: typeof p.endFrame === "number" ? Math.round(p.endFrame) : endFrame,
        interpolation: interp,
        easing,
        technique,
        parentAssetId:
          typeof p.parentAssetId === "string" && p.parentAssetId.trim() ? p.parentAssetId.trim() : null,
        constraintType,
        constraintTargetAssetId:
          typeof p.constraintTargetAssetId === "string" && p.constraintTargetAssetId.trim()
            ? p.constraintTargetAssetId.trim()
            : null,
        movementPath:
          typeof p.movementPath === "string" && p.movementPath.trim()
            ? p.movementPath.trim()
            : "Deterministic keyframed path",
        purpose:
          typeof p.purpose === "string" && p.purpose.trim()
            ? p.purpose.trim()
            : "Purposeful visual staging"
      };
    });

    const rawCam = (s.camera && typeof s.camera === "object" ? s.camera : {}) as Record<string, unknown>;
    const camera: BlueprintCameraPlan = {
      startPositionMeters: normalizeVec3(rawCam.startPositionMeters, base.camera.startPositionMeters),
      endPositionMeters: normalizeVec3(rawCam.endPositionMeters, base.camera.endPositionMeters),
      lookAtStartMeters: normalizeVec3(rawCam.lookAtStartMeters, base.camera.lookAtStartMeters),
      lookAtEndMeters: normalizeVec3(rawCam.lookAtEndMeters, base.camera.lookAtEndMeters),
      angleDescription:
        typeof rawCam.angleDescription === "string" && rawCam.angleDescription.trim()
          ? rawCam.angleDescription.trim()
          : base.camera.angleDescription,
      lensMm: typeof rawCam.lensMm === "number" ? rawCam.lensMm : base.camera.lensMm,
      endLensMm:
        typeof rawCam.endLensMm === "number"
          ? rawCam.endLensMm
          : typeof rawCam.lensMm === "number"
            ? rawCam.lensMm
            : base.camera.endLensMm,
      movementType:
        typeof rawCam.movementType === "string" && rawCam.movementType.trim()
          ? rawCam.movementType.trim()
          : base.camera.movementType,
      easing: VALID_EASING.has(rawCam.easing as AnimationEasingBehavior)
        ? (rawCam.easing as AnimationEasingBehavior)
        : "EASE_IN_OUT",
      trackTargetAssetId:
        typeof rawCam.trackTargetAssetId === "string" && rawCam.trackTargetAssetId.trim()
          ? rawCam.trackTargetAssetId.trim()
          : null
    };

    const accel = VALID_EASING.has(s.accelerationBehavior as AnimationEasingBehavior)
      ? (s.accelerationBehavior as AnimationEasingBehavior)
      : "EASE_IN_OUT";

    return {
      shotId:
        typeof s.shotId === "string" && s.shotId.trim() ? s.shotId.trim() : base.shotId,
      sceneNumber:
        typeof s.sceneNumber === "number" ? Math.round(s.sceneNumber) : base.sceneNumber,
      sectionId:
        typeof s.sectionId === "string" && s.sectionId.trim() ? s.sectionId.trim() : base.sectionId,
      startFrame,
      endFrame,
      durationFrames,
      durationSeconds:
        typeof s.durationSeconds === "number" && s.durationSeconds > 0
          ? s.durationSeconds
          : Number((durationFrames / fps).toFixed(2)),
      narrationSegment:
        typeof s.narrationSegment === "string" && s.narrationSegment.trim()
          ? s.narrationSegment.trim()
          : base.narrationSegment,
      visualPurpose:
        typeof s.visualPurpose === "string" && s.visualPurpose.trim()
          ? s.visualPurpose.trim()
          : base.visualPurpose,
      requiredAssetIds: reqIds,
      objectPlans: objectPlans.length > 0 ? objectPlans : base.objectPlans,
      mainAction:
        typeof s.mainAction === "string" && s.mainAction.trim()
          ? s.mainAction.trim()
          : base.mainAction,
      secondaryMovement:
        typeof s.secondaryMovement === "string" && s.secondaryMovement.trim()
          ? s.secondaryMovement.trim()
          : base.secondaryMovement,
      movementPathAndTiming:
        typeof s.movementPathAndTiming === "string" && s.movementPathAndTiming.trim()
          ? s.movementPathAndTiming.trim()
          : base.movementPathAndTiming,
      accelerationBehavior: accel,
      camera,
      lightingRequirements:
        typeof s.lightingRequirements === "string" && s.lightingRequirements.trim()
          ? s.lightingRequirements.trim()
          : base.lightingRequirements,
      materialRequirements:
        typeof s.materialRequirements === "string" && s.materialRequirements.trim()
          ? s.materialRequirements.trim()
          : base.materialRequirements,
      entryTransition:
        typeof s.entryTransition === "string" ? s.entryTransition.trim() : base.entryTransition,
      exitTransition:
        typeof s.exitTransition === "string" ? s.exitTransition.trim() : base.exitTransition,
      physicalAndScientificConstraints: normalizeStrList(
        s.physicalAndScientificConstraints,
        base.physicalAndScientificConstraints
      ),
      scaleRepresentation:
        s.scaleRepresentation === "explanatory_visualization" ||
        s.scaleRepresentation === "literal_physical_scale"
          ? s.scaleRepresentation
          : base.scaleRepresentation,
      uncertaintyNotes: Array.isArray(s.uncertaintyNotes)
        ? s.uncertaintyNotes.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
        : base.uncertaintyNotes,
      continuityRequirements: normalizeStrList(
        s.continuityRequirements,
        base.continuityRequirements
      ),
      mustNeverHappen: normalizeStrList(s.mustNeverHappen, base.mustNeverHappen)
    };
  });

  const now = new Date().toISOString();
  const totalFrames = shots.reduce((maxF, sh) => Math.max(maxF, sh.endFrame), 1);
  const totalDurationSeconds = Number(
    shots.reduce((sum, sh) => sum + sh.durationSeconds, 0).toFixed(2)
  );

  const doc: AnimationBlueprintDocument = {
    schemaVersion: "1.0.0",
    projectId: params.project.id,
    fps,
    totalFrames,
    totalDurationSeconds,
    approvalStatus: "draft",
    approvedAt: null,
    stylePresetName: params.styleBible.presetName,
    shots,
    validation: { valid: true, checkedAt: now, errors: [], warnings: [] },
    updatedAt: now
  };

  doc.validation = validateAnimationBlueprint({
    blueprint: doc,
    assetRegistry: params.assetRegistry,
    styleBible: params.styleBible
  });

  if (!doc.validation.valid) {
    throw new Error(
      `AnimationBlueprint validation failed:\n${doc.validation.errors.map((e) => `- [${e.code}] ${e.message}`).join("\n")}`
    );
  }

  return doc;
}

export function attachDirectorArtifactsToProductionPackage(
  pkg: ProductionPackageV2,
  artifacts: {
    visualStyleBible?: VisualStyleBible | null;
    assetRegistry?: AssetRegistryDocument | null;
    animationBlueprint?: AnimationBlueprintDocument | null;
    environmentBlueprint?: ProductionPackageV2["environmentBlueprint"];
  }
): ProductionPackageV2 {
  return {
    ...pkg,
    visualStyleBible: artifacts.visualStyleBible ?? pkg.visualStyleBible ?? null,
    assetRegistry: artifacts.assetRegistry ?? pkg.assetRegistry ?? null,
    animationBlueprint: artifacts.animationBlueprint ?? pkg.animationBlueprint ?? null,
    environmentBlueprint: artifacts.environmentBlueprint ?? pkg.environmentBlueprint ?? null
  };
}

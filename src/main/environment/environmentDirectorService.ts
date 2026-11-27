import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  EnvironmentAiDiagnosticsSummary,
  EnvironmentBlueprintDocument,
  EnvironmentConstructionMethod,
  EnvironmentContinuityGroup,
  EnvironmentGeometryElement,
  EnvironmentPresetDefinition,
  EnvironmentPresetId,
  EnvironmentShotBlueprint,
  EnvironmentStyleParameters,
  ProductionPackageV2,
  ProjectContentBundle,
  ProjectRecord
} from "../../shared/domainTypes.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import {
  DEFAULT_ENVIRONMENT_STYLE_PARAMS,
  ENVIRONMENT_PRESETS,
  getEnvironmentPreset
} from "./environmentPresets.js";
import { resolveFreeCc0HdriMap, type ResolvedHdriMap } from "./hdriMapResolver.js";

export interface EnvironmentDirectorAcpLike {
  getStatus(): { status: string };
  createSession(input: { projectId?: string | null; cwd?: string; title?: string }): Promise<{
    session: { id: string };
  }>;
  sendPrompt(sessionId: string, text: string): Promise<{
    assistantText?: string;
  }>;
}

const VALID_PRESET_IDS = new Set<EnvironmentPresetId>(ENVIRONMENT_PRESETS.map((p) => p.id));
const VALID_METHODS = new Set<EnvironmentConstructionMethod>([
  "procedural",
  "free_assets",
  "image_plate",
  "hybrid"
]);

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function selectPresetForSceneText(
  text: string,
  fallbackPreset: EnvironmentPresetId
): EnvironmentPresetId {
  const lower = text.toLowerCase();
  if (/(outer space|deep space|planet|starfield|galaxy|nebula|asteroid|black hole|cosmos|spacecraft|solar system)/i.test(lower)) {
    return "deep_space";
  }
  if (/(atom|electron|molecule|microscop|cell|dna|quantum|ioniz|photon|argon|particle collision|subatomic)/i.test(lower)) {
    if (/(avalanche|cascade|electric field|high voltage|discharge|wire|anode|tube)/i.test(lower)) {
      return "dark_technical_visualization";
    }
    return "microscopic_visualization";
  }
  if (/(avalanche|cascade|electric field|circuit|pulse|voltage|signal|oscilloscope|conduit)/i.test(lower)) {
    return "dark_technical_visualization";
  }
  if (/(factory|engine|turbine|gear|piston|foundry|steel|workshop|hydraulic|welding)/i.test(lower)) {
    return "realistic_industrial";
  }
  if (/(forest|ocean|mountain|weather|lightning|volcano|earth|river|nature|sunlight)/i.test(lower)) {
    return "natural_documentary";
  }
  if (/(building|bridge|cathedral|gallery|interior|column|architecture|tower)/i.test(lower)) {
    return "architectural";
  }
  if (/(geiger|detector|laboratory|lab|bench|counter|experiment|sensor|chamber|cutaway)/i.test(lower)) {
    return "futuristic_laboratory";
  }
  return fallbackPreset;
}

function buildGeometryForPreset(
  preset: EnvironmentPresetDefinition,
  style: EnvironmentStyleParameters,
  sceneNumber: number
): {
  elements: EnvironmentGeometryElement[];
  foreground: string[];
  midground: string[];
  background: string[];
} {
  const elements: EnvironmentGeometryElement[] = [];
  const fg: string[] = [];
  const mg: string[] = [];
  const bg: string[] = [];
  const prefix = `EnvS${sceneNumber}`;
  const detailHigh = style.complexity === "high" || style.backgroundDetail === "high";
  const detailLow = style.complexity === "low" && style.backgroundDetail === "low";

  if (preset.id === "microscopic_visualization") {
    elements.push({
      id: `${prefix}_field_ring_main`,
      name: `${prefix}_OpticalFieldRing`,
      kind: "field_ring",
      layer: "midground",
      position: [0, 2.2, 0.2],
      scale: [2.4, 2.4, 0.08],
      colorHex: style.palettePrimaryHex,
      emissiveHex: style.paletteAccentHex,
      emissiveStrength: 1.6
    });
    elements.push({
      id: `${prefix}_bokeh_back`,
      name: `${prefix}_DepthBokehCluster`,
      kind: "bokeh_cluster",
      layer: "background",
      position: [0, 4.8, 0.4],
      scale: [3.2, 1.8, 3.0],
      colorHex: style.palettePrimaryHex,
      emissiveHex: style.paletteSecondaryHex,
      emissiveStrength: 1.1
    });
    if (!detailLow) {
      elements.push({
        id: `${prefix}_fg_bokeh`,
        name: `${prefix}_ForegroundDepthAccent`,
        kind: "foreground_frame_prop",
        layer: "foreground",
        position: [-1.15, -1.2, -0.4],
        scale: [0.22, 0.22, 0.22],
        colorHex: style.paletteAccentHex,
        emissiveHex: style.paletteAccentHex,
        emissiveStrength: 0.9
      });
      fg.push("Subtle out-of-focus foreground depth bokeh accent (edge-framed)");
    }
    mg.push("Translucent optical field reference ring behind atomic subject");
    bg.push("Multi-depth luminous bokeh cluster and cobalt-teal microscopic gradient dome");
    return { elements, foreground: fg, midground: mg, background: bg };
  }

  if (preset.id === "dark_technical_visualization") {
    elements.push({
      id: `${prefix}_tech_deck`,
      name: `${prefix}_TechnicalDeck`,
      kind: "floor_plane",
      layer: "midground",
      position: [0, 0.5, -1.15],
      scale: [8.0, 8.0, 0.08],
      colorHex: preset.groundMaterial.colorHex,
      roughness: preset.groundMaterial.roughness,
      metallic: preset.groundMaterial.metallic
    });
    elements.push({
      id: `${prefix}_conduit_ribs`,
      name: `${prefix}_ChamberConduitRibs`,
      kind: "conduit_ribs",
      layer: "midground",
      position: [0, 2.6, 0.3],
      scale: [2.6, 2.4, 2.6],
      colorHex: "#24364f",
      emissiveHex: style.palettePrimaryHex,
      emissiveStrength: 1.8
    });
    elements.push({
      id: `${prefix}_field_ring`,
      name: `${prefix}_ElectricFieldRing`,
      kind: "field_ring",
      layer: "background",
      position: [0, 4.2, 0.4],
      scale: [2.2, 2.2, 0.1],
      colorHex: style.paletteAccentHex,
      emissiveHex: style.paletteAccentHex,
      emissiveStrength: 2.0
    });
    elements.push({
      id: `${prefix}_back_panels`,
      name: `${prefix}_TechnicalBackWall`,
      kind: "back_wall_panels",
      layer: "background",
      position: [0, 6.2, 0.5],
      scale: [7.0, 0.25, 6.5],
      colorHex: "#1b2b42",
      emissiveHex: style.palettePrimaryHex,
      emissiveStrength: 0.75
    });
    fg.push("Clean unobstructed foreground framing with calibrated rim glow");
    mg.push("Dark anodized technical deck and structural chamber conduit ribs");
    bg.push("Luminous electric-field depth ring and panelled technical chamber back wall");
    return { elements, foreground: fg, midground: mg, background: bg };
  }

  if (preset.id === "deep_space") {
    elements.push({
      id: `${prefix}_starfield`,
      name: `${prefix}_StarfieldCluster`,
      kind: "starfield_cluster",
      layer: "background",
      position: [0, 8.0, 0.5],
      scale: [6.0, 3.0, 7.0],
      colorHex: "#e0f2fe",
      emissiveHex: "#93c5fd",
      emissiveStrength: 2.4
    });
    elements.push({
      id: `${prefix}_orbital_ring`,
      name: `${prefix}_OrbitalTelemetryRing`,
      kind: "field_ring",
      layer: "midground",
      position: [0, 3.4, -0.3],
      scale: [3.0, 3.0, 0.06],
      colorHex: style.palettePrimaryHex,
      emissiveHex: style.palettePrimaryHex,
      emissiveStrength: 1.2
    });
    mg.push("Subtle orbital reference arc for spatial scale");
    bg.push("Multi-depth procedural starfield and deep indigo nebula sky dome");
    return { elements, foreground: fg, midground: mg, background: bg };
  }

  if (preset.id === "minimal_studio") {
    elements.push({
      id: `${prefix}_cyclorama`,
      name: `${prefix}_StudioCyclorama`,
      kind: "cyclorama_sweep",
      layer: "background",
      position: [0, 2.2, -1.05],
      scale: [7.5, 7.5, 6.0],
      colorHex: preset.groundMaterial.colorHex,
      roughness: 0.52,
      metallic: 0.05
    });
    mg.push("Curved matte studio floor receiving soft contact shadows");
    bg.push("Seamless tonal studio cyclorama sweep with horizon gradient");
    return { elements, foreground: fg, midground: mg, background: bg };
  }

  // Laboratory / Cinematic Scientific / Industrial / Architectural / Abstract / Documentary
  elements.push({
    id: `${prefix}_bench`,
    name: `${prefix}_WorkBenchSurface`,
    kind: preset.id === "architectural" || preset.id === "natural_documentary" ? "floor_plane" : "lab_bench",
    layer: "midground",
    position: [0, 0.35, -1.08],
    scale: [6.5, 4.2, 0.12],
    colorHex: preset.groundMaterial.colorHex,
    roughness: preset.groundMaterial.roughness,
    metallic: preset.groundMaterial.metallic
  });

  elements.push({
    id: `${prefix}_back_wall`,
    name: `${prefix}_ArchitecturalBackWall`,
    kind: "back_wall_panels",
    layer: "background",
    position: [0, 5.4, 0.8],
    scale: [7.5, 0.3, 6.8],
    colorHex: style.paletteBackgroundHex,
    emissiveHex: style.paletteAccentHex,
    emissiveStrength: preset.id === "futuristic_laboratory" ? 1.1 : 0.65,
    roughness: 0.48,
    metallic: 0.2
  });

  if (!detailLow) {
    elements.push({
      id: `${prefix}_console_left`,
      name: `${prefix}_BackgroundOscilloscopeConsole`,
      kind: "oscilloscope_console",
      layer: "midground",
      position: [-1.85, 2.9, -0.35],
      scale: [0.95, 0.65, 1.15],
      colorHex: "#243244",
      emissiveHex: style.palettePrimaryHex,
      emissiveStrength: 1.5
    });
    elements.push({
      id: `${prefix}_rack_right`,
      name: `${prefix}_BackgroundEquipmentRack`,
      kind: "equipment_rack",
      layer: "background",
      position: [1.95, 3.6, 0.1],
      scale: [0.9, 0.75, 2.3],
      colorHex: "#1f2b3a",
      emissiveHex: style.paletteSecondaryHex,
      emissiveStrength: 1.2
    });
    elements.push({
      id: `${prefix}_columns`,
      name: `${prefix}_SideArchitecturalColumns`,
      kind: "side_columns",
      layer: "background",
      position: [0, 4.3, 0.6],
      scale: [5.4, 0.45, 5.8],
      colorHex: "#2a394c",
      roughness: 0.42,
      metallic: 0.3
    });
    mg.push("Precision workbench surface with soft contact shadows and midground telemetry console");
    bg.push("Recessed architectural wall panels, equipment rack bay, and structural columns");
  } else {
    mg.push("Clean precision workbench surface");
    bg.push("Panelled laboratory wall with subtle accent strip");
  }

  if (detailHigh) {
    elements.push({
      id: `${prefix}_truss`,
      name: `${prefix}_OverheadLightTruss`,
      kind: "overhead_truss",
      layer: "background",
      position: [0, 2.6, 3.1],
      scale: [5.2, 0.35, 0.35],
      colorHex: "#314154",
      emissiveHex: "#dbeafe",
      emissiveStrength: 1.3
    });
    bg.push("Overhead architectural light truss framing top of 9:16 portrait shot");
  }

  fg.push("Edge-clear foreground framing preserving full subject visibility");
  return { elements, foreground: fg, midground: mg, background: bg };
}

export class EnvironmentDirectorService {
  private readonly cacheRootDir: string;

  constructor(
    private readonly db: ShortsDatabase,
    private readonly projectManager: ProjectManager,
    private readonly logger: AppLogger,
    private readonly acpClient?: EnvironmentDirectorAcpLike | null,
    userDataDir?: string
  ) {
    this.cacheRootDir = userDataDir || path.join(os.tmpdir(), "shortsfactory-env-cache");
  }

  listPresets(): EnvironmentPresetDefinition[] {
    return ENVIRONMENT_PRESETS;
  }

  getEnvironmentBlueprint(projectId: string): EnvironmentBlueprintDocument | null {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    if (bundle.environmentBlueprint) {
      return bundle.environmentBlueprint;
    }
    const filePath = path.join(project.workspacePath, "05_scene_plans", "environment_blueprint.json");
    if (fs.existsSync(filePath)) {
      try {
        return JSON.parse(fs.readFileSync(filePath, "utf8")) as EnvironmentBlueprintDocument;
      } catch {
        return null;
      }
    }
    return null;
  }

  generateEnvironmentBlueprint(input: {
    projectId: string;
    defaultPresetId?: EnvironmentPresetId;
    constructionMethod?: EnvironmentConstructionMethod;
    styleParams?: Partial<EnvironmentStyleParameters>;
    autoGenerateEnabled?: boolean;
  }): EnvironmentBlueprintDocument {
    const project = this.requireProject(input.projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const defaultPresetId: EnvironmentPresetId = input.defaultPresetId ?? "cinematic_scientific";
    const basePreset = getEnvironmentPreset(defaultPresetId);
    const styleParams: EnvironmentStyleParameters = {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      ...basePreset.styleParams,
      ...(input.styleParams ?? {})
    };

    const scenes = this.extractSceneInputs(bundle);
    const continuityMap = new Map<string, EnvironmentContinuityGroup>();
    const shots: EnvironmentShotBlueprint[] = [];

    for (const sc of scenes) {
      const combinedText = `${project.name} ${sc.title} ${sc.narration} ${sc.visualDescription} ${sc.lighting}`;
      const chosenPresetId = input.defaultPresetId
        ? sc.sceneNumber === 1 || sc.sceneNumber === scenes.length
          ? input.defaultPresetId
          : selectPresetForSceneText(combinedText, input.defaultPresetId)
        : selectPresetForSceneText(combinedText, defaultPresetId);

      const preset = getEnvironmentPreset(chosenPresetId);
      const envId = `env_${preset.environmentType}`;
      const envName = `${preset.name} (${preset.environmentType.replace(/_/g, " ")})`;
      const method: EnvironmentConstructionMethod =
        input.constructionMethod ?? preset.defaultConstructionMethod;

      const shotStyle: EnvironmentStyleParameters = {
        ...preset.styleParams,
        brightness: clamp(styleParams.brightness, 0.5, 1.6),
        contrast: clamp(styleParams.contrast, 0.7, 1.5),
        complexity: styleParams.complexity,
        lightingIntensity: clamp(styleParams.lightingIntensity, 0.5, 2.0),
        atmosphericDensity: clamp(styleParams.atmosphericDensity, 0.0, 0.5),
        backgroundDetail: styleParams.backgroundDetail,
        depthOfFieldEnabled: styleParams.depthOfFieldEnabled,
        dofFStop: clamp(styleParams.dofFStop, 1.4, 8.0),
        realism: clamp(styleParams.realism, 0.2, 1.0)
      };

      const builtGeo = buildGeometryForPreset(preset, shotStyle, sc.sceneNumber);
      const lScale = shotStyle.lightingIntensity;

      const framingMode: EnvironmentShotBlueprint["cameraComposition"]["framingMode"] =
        preset.id === "microscopic_visualization"
          ? "macro"
          : sc.sceneNumber === 1
            ? "establishing"
            : sc.sceneNumber === scenes.length
              ? "medium"
              : "closeup";

      const shot: EnvironmentShotBlueprint = {
        shotId: `env_shot_${String(sc.sceneNumber).padStart(2, "0")}`,
        sceneNumber: sc.sceneNumber,
        environmentId: envId,
        environmentName: envName,
        environmentType: preset.environmentType,
        presetId: preset.id,
        constructionMethod: method,
        description: `${preset.name} environment tailored for Scene ${sc.sceneNumber}: ${sc.title || sc.narration.slice(0, 90)}`,
        intentionalDarkScene: preset.intentionalDarkScene,
        transparentBackground: false,
        foregroundElements: builtGeo.foreground,
        midgroundElements: builtGeo.midground,
        backgroundElements: builtGeo.background,
        groundSurface: { ...preset.groundMaterial },
        environmentalGeometry: builtGeo.elements,
        worldShader: {
          ...preset.worldShader,
          strength: Number((preset.worldShader.strength * shotStyle.brightness).toFixed(2)),
          hdriPath: null,
          backgroundPlatePath: null
        },
        lightingRig: {
          keyLight: {
            type: "AREA",
            colorHex: preset.lightingProfile.keyColorHex,
            energy: Math.round(preset.lightingProfile.keyEnergy * lScale),
            offset: [-1.8, -2.0, 2.2],
            size: 1.6
          },
          fillLight: {
            type: "AREA",
            colorHex: preset.lightingProfile.fillColorHex,
            energy: Math.round(preset.lightingProfile.fillEnergy * lScale),
            offset: [2.1, -1.6, 1.3],
            size: 2.2
          },
          rimLight: {
            type: "SPOT",
            colorHex: preset.lightingProfile.rimColorHex,
            energy: Math.round(preset.lightingProfile.rimEnergy * lScale),
            offset: [1.5, 2.4, 2.0],
            size: 0.9
          },
          environmentalLights: [
            {
              type: "AREA",
              colorHex: preset.lightingProfile.envLightColorHex,
              energy: Math.round(preset.lightingProfile.envLightEnergy * lScale),
              offset: [0.0, 3.6, 2.6],
              size: 3.4
            }
          ],
          volumetricFog: {
            enabled: shotStyle.atmosphericDensity >= 0.15,
            density: Number((shotStyle.atmosphericDensity * 0.045).toFixed(4)),
            colorHex: preset.worldShader.horizonHex,
            anisotropy: 0.45
          }
        },
        colorPalette: {
          primaryHex: shotStyle.palettePrimaryHex,
          secondaryHex: shotStyle.paletteSecondaryHex,
          backgroundHex: shotStyle.paletteBackgroundHex,
          accentHex: shotStyle.paletteAccentHex
        },
        cameraComposition: {
          aspectRatio: "9:16",
          framingMode,
          depthOfField: shotStyle.depthOfFieldEnabled,
          fStop: shotStyle.dofFStop,
          minClearanceMeters: 0.45
        },
        continuityRequirements: [
          `Maintain persistent environmentId "${envId}" layout, lighting direction, and palette across matching shots.`,
          "Keep foreground environmental accents clear of subject silhouette and camera near-clip plane."
        ],
        requiredAssets: sc.requiredAssets,
        noObscureSubjects: sc.subjectNames,
        approved: false
      };

      shots.push(shot);

      const existingGroup = continuityMap.get(envId);
      if (existingGroup) {
        existingGroup.sceneNumbers.push(sc.sceneNumber);
      } else {
        continuityMap.set(envId, {
          environmentId: envId,
          name: envName,
          presetId: preset.id,
          sceneNumbers: [sc.sceneNumber],
          sharedPaletteHex: shot.colorPalette.backgroundHex,
          lightingDirectionNote: "Key front-left, cool fill front-right, warm/accent back rim"
        });
      }
    }

    const doc: EnvironmentBlueprintDocument = {
      schemaVersion: "1.0.0",
      projectId: project.id,
      defaultPresetId,
      autoGenerateEnabled: input.autoGenerateEnabled ?? true,
      styleParams,
      shots,
      continuityGroups: Array.from(continuityMap.values()),
      updatedAt: new Date().toISOString(),
      approvedAt: null
    };

    this.persistBlueprint(project, doc);
    this.logger.info(
      "environment:director",
      `Generated Environment Blueprint for "${project.name}" (${shots.length} shots, ${doc.continuityGroups.length} continuity groups)`
    );
    return doc;
  }

  /**
   * Automatically diagnoses the project's topic, narration, and storyboard using Antigravity AI
   * (when connected, with seamless deterministic fallback), picks the optimal environment preset,
   * continuity groups, construction method, and free CC0 HDRI environment map per location,
   * and syncs the result directly into SQLite + production.json.
   */
  async autoDirectEnvironmentWithAiDiagnostics(input: {
    projectId: string;
    useAi?: boolean;
    autoDownloadHdri?: boolean;
    autoApprove?: boolean;
    fetchImpl?: typeof fetch;
  }): Promise<EnvironmentBlueprintDocument> {
    const project = this.requireProject(input.projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const scenes = this.extractSceneInputs(bundle);

    let aiMethod: "acp_ai" | "deterministic_fallback" = "deterministic_fallback";
    let aiSummary =
      "Deterministic topic & narration diagnostics selected per-shot environments and continuity groups.";
    let aiDefaultPreset: EnvironmentPresetId | undefined;
    const aiShotDirectives = new Map<
      number,
      {
        presetId?: EnvironmentPresetId;
        constructionMethod?: EnvironmentConstructionMethod;
        environmentId?: string;
        hdriQuery?: string;
        intentionalDarkScene?: boolean;
      }
    >();

    if (input.useAi !== false && this.acpClient && this.acpClient.getStatus().status === "connected") {
      try {
        const { session } = await this.acpClient.createSession({
          projectId: project.id,
          cwd: project.workspacePath,
          title: `${project.name} — Environment Director AI Diagnostics`
        });

        const presetList = ENVIRONMENT_PRESETS.map((p) => `- ${p.id}: ${p.description}`).join("\n");
        const sceneLines = scenes
          .map(
            (s) =>
              `Scene ${s.sceneNumber}: narration="${s.narration.slice(0, 220)}" | visual="${s.visualDescription.slice(0, 220)}"`
          )
          .join("\n");

        const prompt = [
          "You are the Environment Director for a 9:16 3D educational YouTube Short in Blender.",
          `Project: "${project.name}" (Category: ${project.category})`,
          "Diagnose the visual setting for each scene and pick the best Environment Preset, continuity group ID, construction method, and free CC0 Poly Haven HDRI map search keywords.",
          "Available presets:",
          presetList,
          "Scenes:",
          sceneLines,
          'Respond ONLY with valid JSON matching: {"defaultPresetId":"<presetId>","summary":"<1-2 sentence diagnostic summary>","shots":[{"sceneNumber":1,"presetId":"<presetId>","constructionMethod":"hybrid","environmentId":"env_lab_main","hdriQuery":"modern laboratory studio","intentionalDarkScene":false}]}'
        ].join("\n\n");

        const response = await this.acpClient.sendPrompt(session.id, prompt);

        const parsed = extractJsonObject(response.assistantText ?? "");
        if (parsed) {
          if (
            typeof parsed.defaultPresetId === "string" &&
            VALID_PRESET_IDS.has(parsed.defaultPresetId as EnvironmentPresetId)
          ) {
            aiDefaultPreset = parsed.defaultPresetId as EnvironmentPresetId;
          }
          if (typeof parsed.summary === "string" && parsed.summary.trim()) {
            aiSummary = parsed.summary.trim().slice(0, 320);
          }
          if (Array.isArray(parsed.shots)) {
            for (const rawShot of parsed.shots) {
              if (!rawShot || typeof rawShot !== "object") continue;
              const rec = rawShot as Record<string, unknown>;
              const snum = Number(rec.sceneNumber);
              if (!Number.isInteger(snum) || snum < 1) continue;
              const presetId =
                typeof rec.presetId === "string" && VALID_PRESET_IDS.has(rec.presetId as EnvironmentPresetId)
                  ? (rec.presetId as EnvironmentPresetId)
                  : undefined;
              const constructionMethod =
                typeof rec.constructionMethod === "string" &&
                VALID_METHODS.has(rec.constructionMethod as EnvironmentConstructionMethod)
                  ? (rec.constructionMethod as EnvironmentConstructionMethod)
                  : undefined;
              const environmentId =
                typeof rec.environmentId === "string" && rec.environmentId.trim()
                  ? rec.environmentId.trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48)
                  : undefined;
              const hdriQuery =
                typeof rec.hdriQuery === "string" && rec.hdriQuery.trim()
                  ? rec.hdriQuery.trim().slice(0, 80)
                  : undefined;
              aiShotDirectives.set(snum, {
                presetId,
                constructionMethod,
                environmentId,
                hdriQuery,
                intentionalDarkScene:
                  typeof rec.intentionalDarkScene === "boolean" ? rec.intentionalDarkScene : undefined
              });
            }
          }
          aiMethod = "acp_ai";
        }
      } catch (err) {
        this.logger.warn(
          "environment:director",
          "ACP AI Environment Diagnostics unavailable; using deterministic environment diagnostics",
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    // Build baseline deterministic blueprint first
    const baseDoc = this.generateEnvironmentBlueprint({
      projectId: project.id,
      defaultPresetId: aiDefaultPreset,
      autoGenerateEnabled: true
    });

    // Apply any AI per-shot overrides
    const updatedShots = baseDoc.shots.map((shot) => {
      const directive = aiShotDirectives.get(shot.sceneNumber);
      if (!directive) return shot;
      const targetPreset = directive.presetId
        ? getEnvironmentPreset(directive.presetId)
        : getEnvironmentPreset(shot.presetId);
      const rebuiltGeo = directive.presetId
        ? buildGeometryForPreset(targetPreset, baseDoc.styleParams, shot.sceneNumber)
        : null;
      return {
        ...shot,
        presetId: targetPreset.id,
        environmentType: targetPreset.environmentType,
        environmentId: directive.environmentId ?? `env_${targetPreset.environmentType}`,
        environmentName: `${targetPreset.name} (${targetPreset.environmentType.replace(/_/g, " ")})`,
        constructionMethod: directive.constructionMethod ?? shot.constructionMethod,
        intentionalDarkScene: directive.intentionalDarkScene ?? targetPreset.intentionalDarkScene,
        foregroundElements: rebuiltGeo ? rebuiltGeo.foreground : shot.foregroundElements,
        midgroundElements: rebuiltGeo ? rebuiltGeo.midground : shot.midgroundElements,
        backgroundElements: rebuiltGeo ? rebuiltGeo.background : shot.backgroundElements,
        environmentalGeometry: rebuiltGeo ? rebuiltGeo.elements : shot.environmentalGeometry,
        worldShader: directive.presetId
          ? {
              ...targetPreset.worldShader,
              strength: Number((targetPreset.worldShader.strength * baseDoc.styleParams.brightness).toFixed(2)),
              hdriPath: shot.worldShader.hdriPath ?? null,
              backgroundPlatePath: shot.worldShader.backgroundPlatePath ?? null
            }
          : shot.worldShader
      };
    });

    // Automatically resolve & cache free CC0 HDRI maps per unique continuity group
    const selectedHdriMaps: EnvironmentAiDiagnosticsSummary["selectedHdriMaps"] = [];
    if (input.autoDownloadHdri !== false) {
      const hdriByEnvId = new Map<string, ResolvedHdriMap | null>();
      for (const shot of updatedShots) {
        if (hdriByEnvId.has(shot.environmentId)) continue;
        const directive = aiShotDirectives.get(shot.sceneNumber);
        const resolved = await resolveFreeCc0HdriMap({
          presetId: shot.presetId,
          queryHint: directive?.hdriQuery ?? `${project.name} ${shot.environmentType.replace(/_/g, " ")}`,
          cacheRootDir: this.cacheRootDir,
          logger: this.logger,
          fetchImpl: input.fetchImpl
        });
        hdriByEnvId.set(shot.environmentId, resolved);
        if (resolved) {
          selectedHdriMaps.push({
            environmentId: shot.environmentId,
            hdriId: resolved.hdriId,
            hdriName: resolved.hdriName,
            license: resolved.license,
            sourceUrl: resolved.sourceUrl,
            localPath: resolved.localPath,
            reusedFromCache: resolved.reusedFromCache
          });
        }
      }

      for (const shot of updatedShots) {
        const hdri = hdriByEnvId.get(shot.environmentId);
        if (hdri) {
          shot.worldShader = {
            ...shot.worldShader,
            mode: "hdri",
            hdriPath: hdri.localPath,
            hdriName: hdri.hdriName,
            hdriLicense: hdri.license,
            hdriSourceUrl: hdri.sourceUrl
          };
          if (shot.constructionMethod === "procedural") {
            shot.constructionMethod = "hybrid";
          }
        }
      }
    }

    // Rebuild continuity groups from final shots
    const groupMap = new Map<string, EnvironmentContinuityGroup>();
    for (const s of updatedShots) {
      const existing = groupMap.get(s.environmentId);
      if (existing) {
        existing.sceneNumbers.push(s.sceneNumber);
      } else {
        groupMap.set(s.environmentId, {
          environmentId: s.environmentId,
          name: s.environmentName,
          presetId: s.presetId,
          sceneNumbers: [s.sceneNumber],
          sharedPaletteHex: s.colorPalette.backgroundHex,
          lightingDirectionNote: "Key front-left, cool fill front-right, warm/accent back rim"
        });
      }
    }

    const now = new Date().toISOString();
    const finalDoc: EnvironmentBlueprintDocument = {
      ...baseDoc,
      shots: input.autoApprove ? updatedShots.map((s) => ({ ...s, approved: true })) : updatedShots,
      continuityGroups: Array.from(groupMap.values()),
      aiDiagnostics: {
        method: aiMethod,
        summary: aiSummary,
        selectedHdriMaps,
        analyzedAt: now
      },
      approvedAt: input.autoApprove ? now : baseDoc.approvedAt,
      updatedAt: now
    };

    this.persistBlueprint(project, finalDoc);
    this.logger.info(
      "environment:director",
      `AI Auto-Directed environments for "${project.name}" (method=${aiMethod}, shots=${finalDoc.shots.length}, hdriMaps=${selectedHdriMaps.length})`
    );
    return finalDoc;
  }

  saveEnvironmentBlueprint(
    projectId: string,
    doc: EnvironmentBlueprintDocument
  ): EnvironmentBlueprintDocument {
    const project = this.requireProject(projectId);
    const updated: EnvironmentBlueprintDocument = {
      ...doc,
      projectId: project.id,
      updatedAt: new Date().toISOString()
    };
    this.persistBlueprint(project, updated);
    this.logger.info("environment:director", `Saved Environment Blueprint for "${project.name}"`);
    return updated;
  }

  approveEnvironmentBlueprint(
    projectId: string,
    approved: boolean
  ): EnvironmentBlueprintDocument {
    const existing = this.getEnvironmentBlueprint(projectId);
    if (!existing) {
      throw new Error("Generate an Environment Blueprint before approving.");
    }
    const now = new Date().toISOString();
    const updated: EnvironmentBlueprintDocument = {
      ...existing,
      approvedAt: approved ? now : null,
      updatedAt: now,
      shots: existing.shots.map((s) => ({ ...s, approved }))
    };
    return this.saveEnvironmentBlueprint(projectId, updated);
  }

  regenerateShotEnvironment(params: {
    projectId: string;
    sceneNumber: number;
    presetId?: EnvironmentPresetId;
    constructionMethod?: EnvironmentConstructionMethod;
  }): EnvironmentBlueprintDocument {
    const project = this.requireProject(params.projectId);
    const existing =
      this.getEnvironmentBlueprint(project.id) ??
      this.generateEnvironmentBlueprint({ projectId: project.id });

    const targetShot = existing.shots.find((s) => s.sceneNumber === params.sceneNumber);
    if (!targetShot) {
      throw new Error(`Scene ${params.sceneNumber} not found in Environment Blueprint.`);
    }

    const preset = getEnvironmentPreset(params.presetId ?? targetShot.presetId);
    const builtGeo = buildGeometryForPreset(preset, existing.styleParams, params.sceneNumber);
    const lScale = existing.styleParams.lightingIntensity;

    const refreshed: EnvironmentShotBlueprint = {
      ...targetShot,
      presetId: preset.id,
      environmentId: `env_${preset.environmentType}`,
      environmentName: `${preset.name} (${preset.environmentType.replace(/_/g, " ")})`,
      environmentType: preset.environmentType,
      constructionMethod: params.constructionMethod ?? targetShot.constructionMethod,
      intentionalDarkScene: preset.intentionalDarkScene,
      transparentBackground: false,
      foregroundElements: builtGeo.foreground,
      midgroundElements: builtGeo.midground,
      backgroundElements: builtGeo.background,
      groundSurface: { ...preset.groundMaterial },
      environmentalGeometry: builtGeo.elements,
      worldShader: {
        ...preset.worldShader,
        strength: Number((preset.worldShader.strength * existing.styleParams.brightness).toFixed(2)),
        hdriPath: targetShot.worldShader.hdriPath ?? null,
        backgroundPlatePath: targetShot.worldShader.backgroundPlatePath ?? null
      },
      lightingRig: {
        ...targetShot.lightingRig,
        keyLight: {
          ...targetShot.lightingRig.keyLight,
          colorHex: preset.lightingProfile.keyColorHex,
          energy: Math.round(preset.lightingProfile.keyEnergy * lScale)
        },
        fillLight: {
          ...targetShot.lightingRig.fillLight,
          colorHex: preset.lightingProfile.fillColorHex,
          energy: Math.round(preset.lightingProfile.fillEnergy * lScale)
        },
        rimLight: {
          ...targetShot.lightingRig.rimLight,
          colorHex: preset.lightingProfile.rimColorHex,
          energy: Math.round(preset.lightingProfile.rimEnergy * lScale)
        }
      },
      approved: false
    };

    const updated: EnvironmentBlueprintDocument = {
      ...existing,
      shots: existing.shots.map((s) => (s.sceneNumber === params.sceneNumber ? refreshed : s)),
      updatedAt: new Date().toISOString()
    };
    return this.saveEnvironmentBlueprint(project.id, updated);
  }

  private persistBlueprint(project: ProjectRecord, doc: EnvironmentBlueprintDocument): void {
    this.db.saveProjectArtifact(project.id, "environmentBlueprint", doc);
    const outPath = path.join(project.workspacePath, "05_scene_plans", "environment_blueprint.json");
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(doc, null, 2), "utf8");

    // Also synchronize into production.json if it already exists so Blender immediately picks it up
    const prodPath = path.join(project.workspacePath, "production.json");
    if (fs.existsSync(prodPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(prodPath, "utf8")) as ProductionPackageV2 & {
          environmentBlueprint?: EnvironmentBlueprintDocument | null;
        };
        pkg.environmentBlueprint = doc;
        fs.writeFileSync(prodPath, JSON.stringify(pkg, null, 2), "utf8");
        this.db.saveProjectArtifact(project.id, "productionPackage", pkg);
      } catch (err) {
        this.logger.warn(
          "environment:director",
          "Could not sync environmentBlueprint into existing production.json",
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  private extractSceneInputs(bundle: ProjectContentBundle): Array<{
    sceneNumber: number;
    title: string;
    narration: string;
    visualDescription: string;
    lighting: string;
    requiredAssets: string[];
    subjectNames: string[];
  }> {
    if (bundle.productionPackage?.sceneDescriptions?.length) {
      return bundle.productionPackage.sceneDescriptions.map((sd) => {
        const subjects = bundle.productionPackage!.objectSpecifications
          .filter((o) => o.sceneNumbers.includes(sd.sceneNumber) && o.role !== "environment")
          .map((o) => o.name);
        return {
          sceneNumber: sd.sceneNumber,
          title: `Scene ${sd.sceneNumber}`,
          narration: sd.narrationSegment || "",
          visualDescription: sd.visualDescription || "",
          lighting: sd.lighting || "",
          requiredAssets: subjects,
          subjectNames: subjects
        };
      });
    }

    if (bundle.storyboard?.scenes?.length) {
      return bundle.storyboard.scenes.map((sc) => ({
        sceneNumber: sc.sceneNumber,
        title: `Scene ${sc.sceneNumber}`,
        narration: sc.narrationSegment || "",
        visualDescription: sc.visualDescription || "",
        lighting: sc.lighting || "",
        requiredAssets: (sc.requiredObjects ?? []).map((o) => o.name),
        subjectNames: (sc.requiredObjects ?? []).map((o) => o.name)
      }));
    }

    return [
      {
        sceneNumber: 1,
        title: "Establishing Scene",
        narration: bundle.script?.fullNarrationText?.slice(0, 140) || "",
        visualDescription: "Main educational 3D subject",
        lighting: "Cinematic 3-point lighting",
        requiredAssets: [],
        subjectNames: []
      }
    ];
  }

  private requireProject(projectId: string): ProjectRecord {
    const project = this.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    return project;
  }
}

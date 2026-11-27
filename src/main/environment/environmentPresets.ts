import type {
  EnvironmentPresetDefinition,
  EnvironmentPresetId,
  EnvironmentStyleParameters
} from "../../shared/domainTypes.js";

export const DEFAULT_ENVIRONMENT_STYLE_PARAMS: EnvironmentStyleParameters = {
  brightness: 1.0,
  contrast: 1.05,
  palettePrimaryHex: "#38b6ff",
  paletteSecondaryHex: "#f59e0b",
  paletteBackgroundHex: "#1c2a3e",
  paletteAccentHex: "#22d3ee",
  complexity: "medium",
  lightingIntensity: 1.0,
  atmosphericDensity: 0.18,
  backgroundDetail: "medium",
  depthOfFieldEnabled: true,
  dofFStop: 3.2,
  realism: 0.78
};

export const ENVIRONMENT_PRESETS: EnvironmentPresetDefinition[] = [
  {
    id: "cinematic_scientific",
    name: "Cinematic Scientific",
    description:
      "Clean, high-depth physics/engineering lab with precision workbench, recessed instrument panels, cool slate-blue studio atmosphere, and warm-cool rim separation.",
    environmentType: "scientific_chamber",
    defaultConstructionMethod: "hybrid",
    intentionalDarkScene: false,
    worldShader: {
      mode: "gradient_dome",
      zenithHex: "#1a2940",
      horizonHex: "#2d4363",
      nadirHex: "#141d2b",
      strength: 1.25
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      palettePrimaryHex: "#38b6ff",
      paletteSecondaryHex: "#f59e0b",
      paletteBackgroundHex: "#21334d",
      paletteAccentHex: "#22d3ee",
      atmosphericDensity: 0.14,
      dofFStop: 3.4
    },
    groundMaterial: {
      type: "laboratory_workbench",
      material: "brushed_slate_composite",
      colorHex: "#253244",
      roughness: 0.36,
      metallic: 0.22
    },
    lightingProfile: {
      keyColorHex: "#eef6ff",
      keyEnergy: 520,
      fillColorHex: "#7db8ff",
      fillEnergy: 220,
      rimColorHex: "#ffb35c",
      rimEnergy: 320,
      envLightColorHex: "#4fa3ff",
      envLightEnergy: 180
    }
  },
  {
    id: "futuristic_laboratory",
    name: "Futuristic Laboratory",
    description:
      "Modern research cleanroom with illuminated architectural ribs, glass telemetry consoles, brushed aluminum benches, and crisp cyan/amber accent strips.",
    environmentType: "laboratory",
    defaultConstructionMethod: "hybrid",
    intentionalDarkScene: false,
    worldShader: {
      mode: "gradient_dome",
      zenithHex: "#1e324a",
      horizonHex: "#355678",
      nadirHex: "#182433",
      strength: 1.35
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      palettePrimaryHex: "#38bdf8",
      paletteSecondaryHex: "#fb923c",
      paletteBackgroundHex: "#243b55",
      paletteAccentHex: "#34d399",
      complexity: "high",
      atmosphericDensity: 0.16,
      dofFStop: 2.8
    },
    groundMaterial: {
      type: "cleanroom_bench",
      material: "anodized_lab_surface",
      colorHex: "#2b3b4e",
      roughness: 0.28,
      metallic: 0.35
    },
    lightingProfile: {
      keyColorHex: "#f0f9ff",
      keyEnergy: 580,
      fillColorHex: "#67e8f9",
      fillEnergy: 250,
      rimColorHex: "#f59e0b",
      rimEnergy: 340,
      envLightColorHex: "#38bdf8",
      envLightEnergy: 210
    }
  },
  {
    id: "realistic_industrial",
    name: "Realistic Industrial",
    description:
      "Tactile mechanical workshop with steel worktable, overhead truss framing, concrete wall bay, and warm sodium-vapor / cool daylight contrast.",
    environmentType: "industrial_workshop",
    defaultConstructionMethod: "procedural",
    intentionalDarkScene: false,
    worldShader: {
      mode: "gradient_dome",
      zenithHex: "#262c34",
      horizonHex: "#464d56",
      nadirHex: "#1e2228",
      strength: 1.2
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      palettePrimaryHex: "#f59e0b",
      paletteSecondaryHex: "#64748b",
      paletteBackgroundHex: "#333942",
      paletteAccentHex: "#38bdf8",
      complexity: "high",
      atmosphericDensity: 0.2,
      dofFStop: 3.6,
      realism: 0.88
    },
    groundMaterial: {
      type: "steel_workbench",
      material: "machined_steel_deck",
      colorHex: "#3a4048",
      roughness: 0.45,
      metallic: 0.65
    },
    lightingProfile: {
      keyColorHex: "#fff3df",
      keyEnergy: 540,
      fillColorHex: "#93c5fd",
      fillEnergy: 210,
      rimColorHex: "#fb923c",
      rimEnergy: 360,
      envLightColorHex: "#cbd5e1",
      envLightEnergy: 170
    }
  },
  {
    id: "microscopic_visualization",
    name: "Microscopic Visualization",
    description:
      "Multi-layered subatomic / cellular field with translucent depth bokeh spheres, luminous depth grid, soft volumetric scatter, and rich cobalt-teal gradient.",
    environmentType: "microscopic_field",
    defaultConstructionMethod: "procedural",
    intentionalDarkScene: false,
    worldShader: {
      mode: "microscopic_field",
      zenithHex: "#10283d",
      horizonHex: "#1f4e6b",
      nadirHex: "#0d1f30",
      strength: 1.3
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      palettePrimaryHex: "#22d3ee",
      paletteSecondaryHex: "#a78bfa",
      paletteBackgroundHex: "#163850",
      paletteAccentHex: "#fbbf24",
      complexity: "medium",
      atmosphericDensity: 0.26,
      dofFStop: 2.0,
      realism: 0.65
    },
    groundMaterial: {
      type: "optical_field_plane",
      material: "subtle_subatomic_grid",
      colorHex: "#17374e",
      roughness: 0.25,
      metallic: 0.1
    },
    lightingProfile: {
      keyColorHex: "#e0f2fe",
      keyEnergy: 480,
      fillColorHex: "#38bdf8",
      fillEnergy: 280,
      rimColorHex: "#c084fc",
      rimEnergy: 360,
      envLightColorHex: "#2dd4bf",
      envLightEnergy: 220
    }
  },
  {
    id: "deep_space",
    name: "Deep Space",
    description:
      "Intentional astronomical vista with deep indigo nebula gradient, subtle multi-depth starfield clusters, and dramatic directional solar rim lighting.",
    environmentType: "deep_space",
    defaultConstructionMethod: "procedural",
    intentionalDarkScene: true,
    worldShader: {
      mode: "deep_space_nebula",
      zenithHex: "#0b1124",
      horizonHex: "#182447",
      nadirHex: "#070b18",
      strength: 0.95
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      brightness: 0.9,
      contrast: 1.15,
      palettePrimaryHex: "#60a5fa",
      paletteSecondaryHex: "#f472b6",
      paletteBackgroundHex: "#0f1730",
      paletteAccentHex: "#fbbf24",
      atmosphericDensity: 0.08,
      dofFStop: 4.0
    },
    groundMaterial: {
      type: "orbital_reference_ring",
      material: "translucent_telemetry_ring",
      colorHex: "#18274a",
      roughness: 0.3,
      metallic: 0.4
    },
    lightingProfile: {
      keyColorHex: "#fff7ed",
      keyEnergy: 620,
      fillColorHex: "#3b82f6",
      fillEnergy: 140,
      rimColorHex: "#93c5fd",
      rimEnergy: 420,
      envLightColorHex: "#6366f1",
      envLightEnergy: 130
    }
  },
  {
    id: "natural_documentary",
    name: "Natural Documentary",
    description:
      "Organic daylight exterior or natural terrain backdrop with sculpted horizon strata, warm golden-hour key light, and sky-dome atmospheric perspective.",
    environmentType: "natural_landscape",
    defaultConstructionMethod: "hybrid",
    intentionalDarkScene: false,
    worldShader: {
      mode: "gradient_dome",
      zenithHex: "#2e5a88",
      horizonHex: "#8fb7d9",
      nadirHex: "#3f4c3d",
      strength: 1.4
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      brightness: 1.1,
      palettePrimaryHex: "#34d399",
      paletteSecondaryHex: "#f59e0b",
      paletteBackgroundHex: "#4e7aa8",
      paletteAccentHex: "#fef08a",
      atmosphericDensity: 0.16,
      dofFStop: 4.0,
      realism: 0.9
    },
    groundMaterial: {
      type: "natural_terrain",
      material: "matte_earth_stone",
      colorHex: "#4b5546",
      roughness: 0.82,
      metallic: 0.0
    },
    lightingProfile: {
      keyColorHex: "#fff4d6",
      keyEnergy: 650,
      fillColorHex: "#bae6fd",
      fillEnergy: 260,
      rimColorHex: "#fde68a",
      rimEnergy: 240,
      envLightColorHex: "#93c5fd",
      envLightEnergy: 200
    }
  },
  {
    id: "architectural",
    name: "Architectural",
    description:
      "Refined gallery/atrium interior with fluted concrete columns, travertine floor, architectural light coves, and balanced warm-neutral daylight.",
    environmentType: "architectural_interior",
    defaultConstructionMethod: "procedural",
    intentionalDarkScene: false,
    worldShader: {
      mode: "gradient_dome",
      zenithHex: "#3a4554",
      horizonHex: "#697585",
      nadirHex: "#2b3038",
      strength: 1.3
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      brightness: 1.05,
      palettePrimaryHex: "#e2e8f0",
      paletteSecondaryHex: "#d97706",
      paletteBackgroundHex: "#4c5766",
      paletteAccentHex: "#38bdf8",
      atmosphericDensity: 0.1,
      dofFStop: 3.5,
      realism: 0.85
    },
    groundMaterial: {
      type: "architectural_floor",
      material: "honed_travertine",
      colorHex: "#5b626c",
      roughness: 0.42,
      metallic: 0.05
    },
    lightingProfile: {
      keyColorHex: "#fff8eb",
      keyEnergy: 560,
      fillColorHex: "#dbeafe",
      fillEnergy: 260,
      rimColorHex: "#fcd34d",
      rimEnergy: 280,
      envLightColorHex: "#e2e8f0",
      envLightEnergy: 190
    }
  },
  {
    id: "cinematic_abstract",
    name: "Cinematic Abstract",
    description:
      "Art-directed sculptural geometric stage with layered floating planes, architectural light ribbons, and rich sapphire-to-indigo gradient depth.",
    environmentType: "abstract_scientific",
    defaultConstructionMethod: "procedural",
    intentionalDarkScene: false,
    worldShader: {
      mode: "gradient_dome",
      zenithHex: "#1c2042",
      horizonHex: "#363b72",
      nadirHex: "#14162c",
      strength: 1.3
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      palettePrimaryHex: "#818cf8",
      paletteSecondaryHex: "#f472b6",
      paletteBackgroundHex: "#252954",
      paletteAccentHex: "#22d3ee",
      atmosphericDensity: 0.2,
      dofFStop: 2.6,
      realism: 0.55
    },
    groundMaterial: {
      type: "sculpted_stage",
      material: "satin_indigo_slate",
      colorHex: "#23284b",
      roughness: 0.26,
      metallic: 0.3
    },
    lightingProfile: {
      keyColorHex: "#f5f3ff",
      keyEnergy: 500,
      fillColorHex: "#818cf8",
      fillEnergy: 260,
      rimColorHex: "#f472b6",
      rimEnergy: 360,
      envLightColorHex: "#38bdf8",
      envLightEnergy: 210
    }
  },
  {
    id: "minimal_studio",
    name: "Minimal Studio",
    description:
      "Clean curved studio cyclorama with soft overhead diffusion, subtle horizon tonal falloff, and crisp product-grade shadows and reflections.",
    environmentType: "studio_cyclorama",
    defaultConstructionMethod: "procedural",
    intentionalDarkScene: false,
    worldShader: {
      mode: "studio_cyclorama",
      zenithHex: "#2d3748",
      horizonHex: "#4a5568",
      nadirHex: "#1f2733",
      strength: 1.35
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      brightness: 1.08,
      palettePrimaryHex: "#e2e8f0",
      paletteSecondaryHex: "#38bdf8",
      paletteBackgroundHex: "#374151",
      paletteAccentHex: "#f59e0b",
      complexity: "low",
      atmosphericDensity: 0.06,
      dofFStop: 4.5
    },
    groundMaterial: {
      type: "studio_cyclorama",
      material: "matte_studio_sweep",
      colorHex: "#333d4d",
      roughness: 0.55,
      metallic: 0.05
    },
    lightingProfile: {
      keyColorHex: "#ffffff",
      keyEnergy: 540,
      fillColorHex: "#cbd5e1",
      fillEnergy: 280,
      rimColorHex: "#93c5fd",
      rimEnergy: 260,
      envLightColorHex: "#e2e8f0",
      envLightEnergy: 180
    }
  },
  {
    id: "dark_technical_visualization",
    name: "Dark Technical Visualization",
    description:
      "Structured dark-mode engineering chamber with visible blueprint grid, luminous electric-field rings, architectural rib depth, and strong subject rim separation — never an empty black void.",
    environmentType: "technical_chamber",
    defaultConstructionMethod: "procedural",
    intentionalDarkScene: true,
    worldShader: {
      mode: "gradient_dome",
      zenithHex: "#121d2e",
      horizonHex: "#223654",
      nadirHex: "#0f1724",
      strength: 1.1
    },
    styleParams: {
      ...DEFAULT_ENVIRONMENT_STYLE_PARAMS,
      brightness: 0.95,
      contrast: 1.15,
      palettePrimaryHex: "#38bdf8",
      paletteSecondaryHex: "#f59e0b",
      paletteBackgroundHex: "#182840",
      paletteAccentHex: "#22d3ee",
      complexity: "high",
      atmosphericDensity: 0.22,
      dofFStop: 2.8
    },
    groundMaterial: {
      type: "technical_deck",
      material: "dark_anodized_grid",
      colorHex: "#1b2738",
      roughness: 0.3,
      metallic: 0.45
    },
    lightingProfile: {
      keyColorHex: "#e0f2fe",
      keyEnergy: 500,
      fillColorHex: "#38bdf8",
      fillEnergy: 220,
      rimColorHex: "#fb923c",
      rimEnergy: 380,
      envLightColorHex: "#22d3ee",
      envLightEnergy: 200
    }
  }
];

export function getEnvironmentPreset(id: EnvironmentPresetId): EnvironmentPresetDefinition {
  return ENVIRONMENT_PRESETS.find((p) => p.id === id) ?? ENVIRONMENT_PRESETS[0]!;
}

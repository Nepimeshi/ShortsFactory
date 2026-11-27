import type {
  AutomationConfig,
  AutomationStageName,
  AutomationStageResult
} from "../../shared/domainTypes.js";

export const AUTOMATION_STAGES: readonly AutomationStageName[] = [
  "idea_generation",
  "research",
  "script_generation",
  "storyboard_generation",
  "production_package",
  "blender_scene_generation",
  "blender_full_render",
  "tts_generation",
  "audio_alignment",
  "ffmpeg_assembly",
  "thumbnail_generation",
  "metadata_generation",
  "quality_validation",
  "ready_for_publishing"
] as const;

export const AUTOMATION_CATEGORIES: readonly string[] = [
  "science",
  "engineering",
  "manufacturing",
  "inventions",
  "history",
  "everyday objects",
  "technology",
  "interesting facts"
] as const;

export function createDefaultAutomationConfig(): AutomationConfig {
  return {
    mode: "manual",
    autoEnabled: false,
    scheduleEnabled: false,
    dailyTargetCount: 1,
    scheduleStartTime: "09:00",
    scheduleEndTime: "21:00",
    activeDays: [0, 1, 2, 3, 4, 5, 6],
    missedRunPolicy: "skip_missed",
    autoResumeInterruptedOnStartup: false,
    categories: ["science", "engineering", "technology", "inventions"],
    rotateCategories: true,
    preferredTopics: [],
    excludedTopics: [],
    targetDurationSeconds: 38,
    blender: {
      device: "CPU",
      engine: "CYCLES",
      samples: 24,
      resScale: 1.0,
      maxConcurrentProcesses: 1
    },
    ttsProviderId: "elevenlabs",
    ttsVoiceId: "",
    dailyCharacterBudget: 20000,
    perVideoCharacterLimit: 3500,
    maxAutoRegenerations: 3,
    minFreeDiskGb: 5,
    minFreeMemoryMb: 1536,
    maxRetriesPerStage: 2,
    durationToleranceSeconds: 1.5
  };
}

export function createInitialStageResults(): AutomationStageResult[] {
  return AUTOMATION_STAGES.map((stage) => ({
    stage,
    status: "pending",
    startedAt: null,
    completedAt: null,
    durationMs: null,
    recovered: false,
    notes: "",
    error: null
  }));
}

export function getStageIndex(stage: AutomationStageName): number {
  return AUTOMATION_STAGES.indexOf(stage);
}

export function getLocalDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export type OrchestratorStageId =
  | "preparation"
  | "idea_and_research"
  | "animation_blueprint"
  | "asset_acquisition"
  | "blender_scene_construction"
  | "animation_inspection"
  | "final_rendering"
  | "narration"
  | "subtitles"
  | "video_assembly"
  | "thumbnail_and_metadata"
  | "final_quality_control"
  | "optional_youtube_upload";

export type OrchestratorStageStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped"
  | "awaiting_approval"
  | "cancelled";

export interface StageDefinition {
  id: OrchestratorStageId;
  order: number;
  title: string;
  description: string;
  required: boolean;
  dependencies: OrchestratorStageId[];
  inputs: string[];
  outputs: string[];
  maxRetries: number;
  recoveryBehavior: "reuse_if_valid" | "rerun_stage" | "resume_partial" | "skip_if_optional";
}

export const PRODUCTION_WORKFLOW_STAGES: readonly StageDefinition[] = [
  {
    id: "preparation",
    order: 1,
    title: "Preparation & Preflight",
    description: "Validate required tools (Blender, FFmpeg, disk space) and inspect optional integrations (ACP, TTS, free 3D assets, GPU, YouTube).",
    required: true,
    dependencies: [],
    inputs: ["settings"],
    outputs: ["preflightReport"],
    maxRetries: 1,
    recoveryBehavior: "rerun_stage"
  },
  {
    id: "idea_and_research",
    order: 2,
    title: "Idea, Research, Script & Storyboard",
    description: "Generate unique topic, collect grounded sources with uncertainty notes, write narration script, and build storyboard.",
    required: true,
    dependencies: ["preparation"],
    inputs: ["preflightReport"],
    outputs: ["research.json", "script.json", "storyboard.json"],
    maxRetries: 2,
    recoveryBehavior: "reuse_if_valid"
  },
  {
    id: "animation_blueprint",
    order: 3,
    title: "Animation Blueprint",
    description: "Generate and validate frame-accurate Animation Blueprint, Visual Style Bible, and Persistent Asset Registry.",
    required: true,
    dependencies: ["idea_and_research"],
    inputs: ["storyboard.json", "research.json"],
    outputs: ["animation_blueprint.json", "visual_style_bible.json", "asset_registry.json"],
    maxRetries: 1,
    recoveryBehavior: "reuse_if_valid"
  },
  {
    id: "asset_acquisition",
    order: 4,
    title: "Free 3D Asset Acquisition",
    description: "Optional free CC0/CC-BY 3D asset discovery (local cache, 3D Asset Server, Poly Haven, Grab3D) with procedural fallback.",
    required: false,
    dependencies: ["animation_blueprint"],
    inputs: ["asset_registry.json"],
    outputs: ["assets/library/*", "asset_registry.json"],
    maxRetries: 1,
    recoveryBehavior: "skip_if_optional"
  },
  {
    id: "blender_scene_construction",
    order: 5,
    title: "Blender Scene Construction",
    description: "Compile production.json, persistent asset IDs, imported models, procedural geometry, cameras, lighting, and keyframes into scene.blend.",
    required: true,
    dependencies: ["animation_blueprint", "asset_acquisition"],
    inputs: ["production.json", "animation_blueprint.json", "asset_registry.json"],
    outputs: ["07_blender/scene.blend", "07_blender/generate_scene.py"],
    maxRetries: 1,
    recoveryBehavior: "reuse_if_valid"
  },
  {
    id: "animation_inspection",
    order: 6,
    title: "Animation Inspection & Safe Repair",
    description: "Run CPU-only low-res previews, deterministic Blender checks, optional vision AI check, and bounded checkpointed repairs.",
    required: true,
    dependencies: ["blender_scene_construction"],
    inputs: ["07_blender/scene.blend", "production.json"],
    outputs: ["10_renders/inspection/inspection_report.json"],
    maxRetries: 0,
    recoveryBehavior: "reuse_if_valid"
  },
  {
    id: "final_rendering",
    order: 7,
    title: "Final Rendering",
    description: "Render production frames using CPU default or verified NVIDIA OptiX/CUDA / opt-in AMD HIP with chunk recovery.",
    required: true,
    dependencies: ["animation_inspection"],
    inputs: ["07_blender/scene.blend", "10_renders/inspection/inspection_report.json"],
    outputs: ["10_renders/frames/frame_*.png"],
    maxRetries: 1,
    recoveryBehavior: "resume_partial"
  },
  {
    id: "narration",
    order: 8,
    title: "Narration (TTS / Audio)",
    description: "Generate or reuse narration audio via configured TTS provider with controlled duration fitting.",
    required: true,
    dependencies: ["idea_and_research"],
    inputs: ["script.json"],
    outputs: ["08_audio/narration_final.wav"],
    maxRetries: 2,
    recoveryBehavior: "reuse_if_valid"
  },
  {
    id: "subtitles",
    order: 9,
    title: "Subtitles",
    description: "Generate and validate synchronized SRT/VTT subtitles aligned to final narration timing.",
    required: true,
    dependencies: ["narration"],
    inputs: ["08_audio/narration_final.wav", "script.json"],
    outputs: ["08_audio/subtitles.srt"],
    maxRetries: 1,
    recoveryBehavior: "reuse_if_valid"
  },
  {
    id: "video_assembly",
    order: 10,
    title: "FFmpeg Video Assembly",
    description: "Assemble completed frames, narration, subtitles, and optional music/SFX into 9:16 MP4.",
    required: true,
    dependencies: ["final_rendering", "subtitles"],
    inputs: ["10_renders/frames/frame_*.png", "08_audio/narration_final.wav", "08_audio/subtitles.srt"],
    outputs: ["11_output/final_short.mp4"],
    maxRetries: 1,
    recoveryBehavior: "reuse_if_valid"
  },
  {
    id: "thumbnail_and_metadata",
    order: 11,
    title: "Thumbnail & Metadata",
    description: "Generate thumbnail variations, title, description, hashtags, and concise search tags.",
    required: true,
    dependencies: ["blender_scene_construction", "idea_and_research"],
    inputs: ["07_blender/scene.blend", "script.json", "research.json"],
    outputs: ["11_output/thumbnail.png", "09_metadata/youtube_metadata.json"],
    maxRetries: 2,
    recoveryBehavior: "reuse_if_valid"
  },
  {
    id: "final_quality_control",
    order: 12,
    title: "Final Quality Control",
    description: "Validate MP4 container, streams, aspect ratio, duration, audio sync, subtitles, thumbnail, and metadata.",
    required: true,
    dependencies: ["video_assembly", "thumbnail_and_metadata"],
    inputs: ["11_output/final_short.mp4", "11_output/thumbnail.png", "09_metadata/youtube_metadata.json"],
    outputs: ["quality_report.json"],
    maxRetries: 0,
    recoveryBehavior: "rerun_stage"
  },
  {
    id: "optional_youtube_upload",
    order: 13,
    title: "Optional YouTube Upload",
    description: "Enqueue upload only when explicitly enabled and an authenticated YouTube account is connected.",
    required: false,
    dependencies: ["final_quality_control"],
    inputs: ["11_output/final_short.mp4", "09_metadata/publishing_package.json"],
    outputs: ["youtube_upload_job"],
    maxRetries: 1,
    recoveryBehavior: "skip_if_optional"
  }
] as const;

export function getStageDefinition(id: OrchestratorStageId): StageDefinition {
  const found = PRODUCTION_WORKFLOW_STAGES.find((s) => s.id === id);
  if (!found) {
    throw new Error(`Unknown workflow stage: ${id}`);
  }
  return found;
}

export function validateWorkflowDependencies(
  stages: readonly StageDefinition[] = PRODUCTION_WORKFLOW_STAGES
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const orderById = new Map<OrchestratorStageId, number>();
  for (const st of stages) {
    if (orderById.has(st.id)) {
      errors.push(`Duplicate stage identifier: ${st.id}`);
    }
    orderById.set(st.id, st.order);
  }
  for (const st of stages) {
    for (const dep of st.dependencies) {
      const depOrder = orderById.get(dep);
      if (depOrder === undefined) {
        errors.push(`Stage "${st.id}" depends on unknown stage "${dep}".`);
      } else if (depOrder >= st.order) {
        errors.push(`Stage "${st.id}" (order ${st.order}) depends on non-preceding stage "${dep}" (order ${depOrder}).`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

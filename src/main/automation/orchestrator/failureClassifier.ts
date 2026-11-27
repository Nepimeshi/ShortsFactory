export type OrchestratorFailureCategory =
  | "retryable_network"
  | "invalid_credentials"
  | "insufficient_assets"
  | "tts_provider_failure"
  | "invalid_blender_scene"
  | "animation_quality_rejection"
  | "gpu_initialization_failure"
  | "render_failure"
  | "insufficient_disk_space"
  | "ffmpeg_assembly_failure"
  | "youtube_upload_failure"
  | "cancelled"
  | "unknown";

export interface ClassifiedFailure {
  category: OrchestratorFailureCategory;
  retryable: boolean;
  blocksCompletion: boolean;
  message: string;
  recommendedAction: string;
}

export function classifyOrchestratorFailure(
  stageId: string,
  error: unknown
): ClassifiedFailure {
  const message = error instanceof Error ? error.message : String(error ?? "Unknown error");
  const lower = message.toLowerCase();

  if (lower.includes("cancel")) {
    return {
      category: "cancelled",
      retryable: false,
      blocksCompletion: true,
      message,
      recommendedAction: "Job was cancelled by user or restart."
    };
  }
  if (lower.includes("disk space") || lower.includes("enospc") || lower.includes("no space left")) {
    return {
      category: "insufficient_disk_space",
      retryable: false,
      blocksCompletion: true,
      message,
      recommendedAction: "Free disk space in the projects root directory and retry."
    };
  }
  if (
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("invalid api key") ||
    lower.includes("unauthorized") ||
    lower.includes("invalid_grant") ||
    lower.includes("credentials")
  ) {
    return {
      category: "invalid_credentials",
      retryable: false,
      blocksCompletion: stageId !== "optional_youtube_upload",
      message,
      recommendedAction: "Verify provider credentials in Settings (or switch to an available provider)."
    };
  }
  if (
    lower.includes("animation inspection blocked") ||
    lower.includes("unresolved critical") ||
    lower.includes("quality validation")
  ) {
    return {
      category: "animation_quality_rejection",
      retryable: false,
      blocksCompletion: true,
      message,
      recommendedAction: "Open Animation QC to review failed shots, apply/reject repairs, or approve manually."
    };
  }
  if (
    lower.includes("hsa_status_error") ||
    lower.includes("cuda_error") ||
    lower.includes("optix_error") ||
    lower.includes("preflight") ||
    lower.includes("gpu") && lower.includes("interrupted")
  ) {
    return {
      category: "gpu_initialization_failure",
      retryable: false,
      blocksCompletion: true,
      message,
      recommendedAction: "Switch to CPU rendering or run a fresh GPU preflight for a supported backend."
    };
  }
  if (stageId === "asset_acquisition") {
    return {
      category: "insufficient_assets",
      retryable: false,
      blocksCompletion: false,
      message,
      recommendedAction: "Proceeding with procedural Blender geometry fallback."
    };
  }
  if (stageId === "optional_youtube_upload") {
    return {
      category: "youtube_upload_failure",
      retryable: /timeout|429|503|econnreset|network/i.test(lower),
      blocksCompletion: false,
      message,
      recommendedAction: "Local video package is complete; retry YouTube upload from the Publishing screen."
    };
  }
  if (
    lower.includes("econnreset") ||
    lower.includes("etimedout") ||
    lower.includes("fetch failed") ||
    lower.includes("429") ||
    lower.includes("502") ||
    lower.includes("503") ||
    lower.includes("504")
  ) {
    return {
      category: "retryable_network",
      retryable: true,
      blocksCompletion: true,
      message,
      recommendedAction: "Transient network error; automatic retry with backoff."
    };
  }
  if (stageId === "narration" || stageId === "subtitles") {
    return {
      category: "tts_provider_failure",
      retryable: true,
      blocksCompletion: true,
      message,
      recommendedAction: "Check TTS provider settings or import narration manually in Voice Studio."
    };
  }
  if (stageId === "blender_scene_construction" || stageId === "animation_blueprint") {
    return {
      category: "invalid_blender_scene",
      retryable: false,
      blocksCompletion: true,
      message,
      recommendedAction: "Inspect Animation Blueprint validation errors or Blender scene logs."
    };
  }
  if (stageId === "final_rendering") {
    return {
      category: "render_failure",
      retryable: true,
      blocksCompletion: true,
      message,
      recommendedAction: "Completed frames are preserved; retry missing frame ranges or switch to CPU."
    };
  }
  if (stageId === "video_assembly") {
    return {
      category: "ffmpeg_assembly_failure",
      retryable: false,
      blocksCompletion: true,
      message,
      recommendedAction: "Verify completed PNG frames, WAV audio, and SRT subtitles in Video Assembly."
    };
  }
  return {
    category: "unknown",
    retryable: false,
    blocksCompletion: true,
    message,
    recommendedAction: "Inspect stage error logs and retry."
  };
}

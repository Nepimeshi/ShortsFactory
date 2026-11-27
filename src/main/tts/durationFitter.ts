import type {
  AutoFitAttemptRecord,
  SavedVoiceSettings,
  TtsProviderId
} from "../../shared/domainTypes.js";

export const DEFAULT_AUTO_FIT_TOLERANCE_SECONDS = 1.0;
export const DEFAULT_MAX_AUTO_FIT_REGENERATIONS = 2;

export interface ProviderSpeedPolicy {
  providerMin: number;
  providerMax: number;
  naturalMin: number;
  naturalMax: number;
}

const PROVIDER_SPEED_POLICIES: Record<TtsProviderId, ProviderSpeedPolicy> = {
  elevenlabs: {
    providerMin: 0.7,
    providerMax: 1.2,
    naturalMin: 0.75,
    naturalMax: 1.2
  },
  google_cloud: {
    providerMin: 0.5,
    providerMax: 2.0,
    naturalMin: 0.75,
    naturalMax: 1.35
  }
};

export function getProviderSpeedPolicy(providerId: TtsProviderId): ProviderSpeedPolicy {
  return PROVIDER_SPEED_POLICIES[providerId];
}

export function getSynthesisSpeed(settings: SavedVoiceSettings): number {
  if (settings.providerId === "elevenlabs") {
    return settings.elevenlabs?.speed ?? 1.0;
  }
  return settings.googleCloud?.speakingRate ?? 1.0;
}

export function withSynthesisSpeed(
  settings: SavedVoiceSettings,
  speed: number
): SavedVoiceSettings {
  const rounded = Math.round(speed * 100) / 100;
  if (settings.providerId === "elevenlabs") {
    return {
      ...settings,
      elevenlabs: {
        ...settings.elevenlabs,
        speed: rounded
      }
    };
  }
  return {
    ...settings,
    googleCloud: {
      ...settings.googleCloud,
      speakingRate: rounded
    }
  };
}

export function clampSpeedForAutoFit(
  providerId: TtsProviderId,
  candidateSpeed: number
): {
  clampedSpeed: number;
  clamped: boolean;
  clampReason: "min_limit" | "max_limit" | null;
} {
  const policy = getProviderSpeedPolicy(providerId);
  const effMin = Math.max(policy.providerMin, policy.naturalMin);
  const effMax = Math.min(policy.providerMax, policy.naturalMax);

  let clampedSpeed = Math.round(candidateSpeed * 100) / 100;
  let clamped = false;
  let clampReason: "min_limit" | "max_limit" | null = null;

  if (clampedSpeed > effMax) {
    clampedSpeed = effMax;
    clamped = true;
    clampReason = "max_limit";
  } else if (clampedSpeed < effMin) {
    clampedSpeed = effMin;
    clamped = true;
    clampReason = "min_limit";
  }

  return { clampedSpeed, clamped, clampReason };
}

export interface NextSpeedComputation {
  rawRecommendedSpeed: number;
  nextSpeed: number;
  clamped: boolean;
  clampReason: "min_limit" | "max_limit" | null;
  noFurtherAdjustmentPossible: boolean;
}

/**
 * Compute next candidate speech synthesis speed based on measured audio duration.
 * Primary formula: newSpeed = currentSpeed * (actualDuration / targetDuration).
 * When 2+ measurements already exist at distinct speeds, blends with linear secant
 * fit to account for non-linear pause behavior without overshooting.
 */
export function computeNextAutoFitSpeed(params: {
  providerId: TtsProviderId;
  currentSpeed: number;
  actualDurationSeconds: number;
  targetDurationSeconds: number;
  previousAttempts: AutoFitAttemptRecord[];
}): NextSpeedComputation {
  const safeTarget = Math.max(0.1, params.targetDurationSeconds);
  const ratioSpeed = params.currentSpeed * (params.actualDurationSeconds / safeTarget);

  let recommended = ratioSpeed;
  if (params.previousAttempts.length >= 2) {
    const prev = params.previousAttempts[params.previousAttempts.length - 2]!;
    const curr = params.previousAttempts[params.previousAttempts.length - 1]!;
    const dSpeed = curr.speedUsed - prev.speedUsed;
    const dDur = curr.measuredDurationSeconds - prev.measuredDurationSeconds;
    // Secant slope if meaningful sensitivity was observed (duration decreased as speed rose)
    if (Math.abs(dSpeed) >= 0.02 && Math.abs(dDur) >= 0.15) {
      const secantTarget = curr.speedUsed + (safeTarget - curr.measuredDurationSeconds) * (dSpeed / dDur);
      if (Number.isFinite(secantTarget) && secantTarget > 0.3 && secantTarget < 3.0) {
        recommended = secantTarget * 0.65 + ratioSpeed * 0.35;
      }
    }
  }

  const rawRecommendedSpeed = Math.round(recommended * 100) / 100;
  const { clampedSpeed, clamped, clampReason } = clampSpeedForAutoFit(
    params.providerId,
    recommended
  );

  // Cost control: avoid firing a repeat synthesis if speed barely changed or was already tried
  const alreadyTried = params.previousAttempts.some(
    (a) => Math.abs(a.speedUsed - clampedSpeed) < 0.01
  );
  const noFurtherAdjustmentPossible =
    alreadyTried || Math.abs(clampedSpeed - params.currentSpeed) < 0.01;

  return {
    rawRecommendedSpeed,
    nextSpeed: clampedSpeed,
    clamped,
    clampReason,
    noFurtherAdjustmentPossible
  };
}

export function buildAutoFitExplanation(params: {
  status: "matched" | "max_retries_reached" | "speed_limit_reached" | "cancelled";
  providerId: TtsProviderId;
  finalSpeed: number;
  finalDurationSeconds: number;
  targetDurationSeconds: number;
  toleranceSeconds: number;
  rawRecommendedSpeed?: number;
  regenerationsUsed: number;
  maxRegenerations: number;
}): string {
  const delta = params.finalDurationSeconds - params.targetDurationSeconds;
  const deltaStr = `${delta >= 0 ? "+" : ""}${delta.toFixed(2)}s`;
  const policy = getProviderSpeedPolicy(params.providerId);
  const effMax = Math.min(policy.providerMax, policy.naturalMax);
  const effMin = Math.max(policy.providerMin, policy.naturalMin);

  if (params.status === "matched") {
    return `Narration synchronized within ±${params.toleranceSeconds.toFixed(1)}s tolerance (${params.finalDurationSeconds.toFixed(2)}s vs ${params.targetDurationSeconds.toFixed(1)}s target, ${deltaStr}) at ${params.finalSpeed.toFixed(2)}x.`;
  }

  if (params.status === "cancelled") {
    return `Auto-fit cancelled after ${params.regenerationsUsed} adjustment(s). Preserved audio at ${params.finalSpeed.toFixed(2)}x (${params.finalDurationSeconds.toFixed(2)}s, ${deltaStr} vs target).`;
  }

  if (params.status === "speed_limit_reached") {
    const reqNote =
      typeof params.rawRecommendedSpeed === "number"
        ? ` Estimated required speed (~${params.rawRecommendedSpeed.toFixed(2)}x) exceeds the natural/supported range (${effMin.toFixed(2)}x–${effMax.toFixed(2)}x for ${params.providerId}).`
        : "";
    return `Reached natural/provider speed limit (${params.finalSpeed.toFixed(2)}x) with ${params.finalDurationSeconds.toFixed(2)}s actual vs ${params.targetDurationSeconds.toFixed(1)}s target (${deltaStr}).${reqNote} Consider trimming script wording or adjusting scene durations in Storyboard.`;
  }

  return `Completed ${params.regenerationsUsed}/${params.maxRegenerations} auto-fit regeneration(s); closest natural take at ${params.finalSpeed.toFixed(2)}x measured ${params.finalDurationSeconds.toFixed(2)}s (${deltaStr} vs ${params.targetDurationSeconds.toFixed(1)}s target, tolerance ±${params.toleranceSeconds.toFixed(1)}s).`;
}

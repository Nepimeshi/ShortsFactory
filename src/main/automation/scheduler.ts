import type { AutomationConfig } from "../../shared/domainTypes.js";
import { getLocalDateKey } from "./types.js";

export interface ScheduleEvaluationResult {
  shouldTrigger: boolean;
  reason: string;
  runKey: string | null;
  jobsToCreate: number;
  isCatchup: boolean;
}

export function parseClockMinutes(clock: string): number | null {
  const match = clock.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match || !match[1] || !match[2]) return null;
  const hours = Number.parseInt(match[1], 10);
  const mins = Number.parseInt(match[2], 10);
  if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null;
  return hours * 60 + mins;
}

export function evaluateLocalSchedule(params: {
  config: AutomationConfig;
  now?: Date;
  hasScheduleRunForKey: (runKey: string) => boolean;
  todayCreatedCount: number;
}): ScheduleEvaluationResult {
  const now = params.now ?? new Date();
  const { config } = params;

  if (!config.autoEnabled || !config.scheduleEnabled || config.mode === "manual") {
    return {
      shouldTrigger: false,
      reason: "Schedule inactive (manual mode or schedule disabled)",
      runKey: null,
      jobsToCreate: 0,
      isCatchup: false
    };
  }

  const dayOfWeek = now.getDay();
  if (!config.activeDays.includes(dayOfWeek)) {
    return {
      shouldTrigger: false,
      reason: `Today (weekday=${dayOfWeek}) is not an active scheduled day`,
      runKey: null,
      jobsToCreate: 0,
      isCatchup: false
    };
  }

  const startMin = parseClockMinutes(config.scheduleStartTime);
  const endMin = parseClockMinutes(config.scheduleEndTime);
  if (startMin === null || endMin === null) {
    return {
      shouldTrigger: false,
      reason: "Invalid schedule start/end time format",
      runKey: null,
      jobsToCreate: 0,
      isCatchup: false
    };
  }

  const currentMin = now.getHours() * 60 + now.getMinutes();
  const dateKey = getLocalDateKey(now);
  const remainingDaily = Math.max(0, config.dailyTargetCount - params.todayCreatedCount);

  if (remainingDaily === 0) {
    return {
      shouldTrigger: false,
      reason: `Daily target of ${config.dailyTargetCount} already reached for ${dateKey}`,
      runKey: null,
      jobsToCreate: 0,
      isCatchup: false
    };
  }

  const insideWindow =
    endMin >= startMin
      ? currentMin >= startMin && currentMin <= endMin
      : currentMin >= startMin || currentMin <= endMin;

  if (insideWindow) {
    const runKey = `${dateKey}:daily`;
    if (params.hasScheduleRunForKey(runKey)) {
      return {
        shouldTrigger: false,
        reason: `Daily schedule already triggered for ${dateKey}`,
        runKey,
        jobsToCreate: 0,
        isCatchup: false
      };
    }
    return {
      shouldTrigger: true,
      reason: `Within local schedule window (${config.scheduleStartTime}–${config.scheduleEndTime})`,
      runKey,
      jobsToCreate: remainingDaily,
      isCatchup: false
    };
  }

  const afterWindow = endMin >= startMin && currentMin > endMin;
  if (afterWindow && config.missedRunPolicy === "run_one_catchup") {
    const catchupKey = `${dateKey}:catchup`;
    const dailyKey = `${dateKey}:daily`;
    if (params.hasScheduleRunForKey(dailyKey) || params.hasScheduleRunForKey(catchupKey)) {
      return {
        shouldTrigger: false,
        reason: `Missed-run catchup or daily run already executed for ${dateKey}`,
        runKey: catchupKey,
        jobsToCreate: 0,
        isCatchup: true
      };
    }
    return {
      shouldTrigger: true,
      reason: `Missed today's window (${config.scheduleEndTime}); queuing 1 catch-up job`,
      runKey: catchupKey,
      jobsToCreate: 1,
      isCatchup: true
    };
  }

  return {
    shouldTrigger: false,
    reason: `Outside local schedule window (${config.scheduleStartTime}–${config.scheduleEndTime})`,
    runKey: null,
    jobsToCreate: 0,
    isCatchup: false
  };
}

export class LocalAutomationScheduler {
  private timer: NodeJS.Timeout | null = null;
  private readonly intervalMs: number;
  private readonly onTick: () => Promise<void> | void;

  constructor(onTick: () => Promise<void> | void, intervalMs = 60_000) {
    this.onTick = onTick;
    this.intervalMs = intervalMs;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.onTick();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  computeNextCheckIso(now = new Date()): string | null {
    if (!this.timer) return null;
    return new Date(now.getTime() + this.intervalMs).toISOString();
  }
}

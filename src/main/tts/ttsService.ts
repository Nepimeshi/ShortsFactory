import fs from "node:fs";
import path from "node:path";
import type {
  AlignmentDocument,
  AutoFitAttemptRecord,
  AutoFitSummary,
  NarrationScript,
  ProjectRecord,
  SavedVoiceSettings,
  SubtitleCue,
  TtsAudioVersionItem,
  TtsGenerationProgress,
  TtsMetadataDocument,
  TtsProjectStatus,
  TtsProviderCredentialStatus,
  TtsProviderId,
  TtsVoiceInfo
} from "../../shared/domainTypes.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import { convertAudioToWav, measureAudioDurationSeconds } from "./audioUtils.js";
import type { TtsCredentialStore } from "./credentialStore.js";
import {
  DEFAULT_AUTO_FIT_TOLERANCE_SECONDS,
  DEFAULT_MAX_AUTO_FIT_REGENERATIONS,
  buildAutoFitExplanation,
  computeNextAutoFitSpeed,
  getProviderSpeedPolicy,
  getSynthesisSpeed,
  withSynthesisSpeed
} from "./durationFitter.js";
import { ElevenLabsTtsProvider } from "./elevenLabsProvider.js";
import { GoogleCloudTtsProvider } from "./googleCloudTtsProvider.js";
import {
  type StoryboardTimingTarget,
  enrichScenesWithStoryboardComparison,
  formatSrt,
  formatVtt,
  generateSubtitlesForAlignment,
  mapMarksToSections,
  mapWordTimingsToSections
} from "./subtitleGenerator.js";
import type { TtsConnectionTestResult, TtsProviderAdapter } from "./types.js";

export class TtsService {
  private readonly adapters: Record<TtsProviderId, TtsProviderAdapter>;
  private activeAbortController: AbortController | null = null;

  constructor(
    private readonly db: ShortsDatabase,
    private readonly projectManager: ProjectManager,
    private readonly credentialStore: TtsCredentialStore,
    private readonly logger: AppLogger,
    private readonly getFfmpegPath: () => string,
    private readonly emitProgress: (progress: TtsGenerationProgress) => void,
    adaptersOverride?: Partial<Record<TtsProviderId, TtsProviderAdapter>>
  ) {
    this.adapters = {
      elevenlabs: adaptersOverride?.elevenlabs ?? new ElevenLabsTtsProvider(),
      google_cloud: adaptersOverride?.google_cloud ?? new GoogleCloudTtsProvider()
    };
  }

  getCredentialStatuses(): TtsProviderCredentialStatus[] {
    return this.credentialStore.listStatuses();
  }

  saveCredential(
    providerId: TtsProviderId,
    secret: string,
    sessionOnly = false
  ): TtsProviderCredentialStatus {
    return this.credentialStore.saveCredential(providerId, secret, sessionOnly);
  }

  clearCredential(providerId: TtsProviderId): TtsProviderCredentialStatus {
    return this.credentialStore.clearCredential(providerId);
  }

  async testConnection(providerId: TtsProviderId): Promise<TtsConnectionTestResult> {
    const adapter = this.requireAdapter(providerId);
    const { credential } = this.credentialStore.getCredential(providerId);
    if (!credential) {
      throw new Error(`No API credentials configured for ${adapter.displayName}. Configure credentials in Settings first.`);
    }
    const result = await adapter.testConnection(credential);
    this.logger.info("tts", `Connection test passed for ${adapter.displayName}`);
    return result;
  }

  async listVoices(providerId: TtsProviderId): Promise<TtsVoiceInfo[]> {
    const adapter = this.requireAdapter(providerId);
    const { credential } = this.credentialStore.getCredential(providerId);
    if (!credential) {
      throw new Error(`Configure ${adapter.displayName} credentials in Settings to load voices.`);
    }
    const voices = await adapter.listVoices(credential);
    this.logger.info("tts", `Loaded ${voices.length} voices from ${adapter.displayName}`);
    return voices;
  }

  getProjectStatus(projectId: string): TtsProjectStatus {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const audioDir = path.join(project.workspacePath, "08_audio");
    const narrationDir = path.join(audioDir, "narration");
    const scenesDir = path.join(narrationDir, "scenes");
    const alignDir = path.join(audioDir, "alignment");

    const voiceSettings = this.readJsonSafe<SavedVoiceSettings>(
      path.join(audioDir, "voice_settings.json")
    );
    const metadata = this.readJsonSafe<TtsMetadataDocument>(
      path.join(audioDir, "tts_metadata.json")
    );
    const alignment = this.readJsonSafe<AlignmentDocument>(
      path.join(alignDir, "alignment.json")
    );

    const srtPath = path.join(audioDir, "subtitles.srt");
    const vttPath = path.join(audioDir, "subtitles.vtt");
    const cuesPath = path.join(alignDir, "subtitle_cues.json");

    const subtitlesSrt = fs.existsSync(srtPath) ? fs.readFileSync(srtPath, "utf8") : "";
    const subtitlesVtt = fs.existsSync(vttPath) ? fs.readFileSync(vttPath, "utf8") : "";
    const subtitleCues = this.readJsonSafe<SubtitleCue[]>(cuesPath) ?? [];

    let primaryAudioRelativePath: string | null = null;
    if (metadata?.primaryAudioPath) {
      const candidate = path.join(project.workspacePath, metadata.primaryAudioPath);
      if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) {
        primaryAudioRelativePath = metadata.primaryAudioPath;
      }
    }
    if (!primaryAudioRelativePath && fs.existsSync(narrationDir)) {
      for (const ext of ["mp3", "wav", "ogg"]) {
        const rel = path.join("08_audio", "narration", `narration_voiceover.${ext}`);
        const full = path.join(project.workspacePath, rel);
        if (fs.existsSync(full) && fs.statSync(full).size > 0) {
          primaryAudioRelativePath = rel;
          break;
        }
      }
    }

    const wavRel = path.join("08_audio", "narration", "narration_voiceover.wav");
    const wavFull = path.join(project.workspacePath, wavRel);
    const wavAudioRelativePath =
      fs.existsSync(wavFull) && fs.statSync(wavFull).size > 0 ? wavRel : null;

    const sceneAudioFiles: Array<{ sceneNumber: number; relativePath: string }> = [];
    if (fs.existsSync(scenesDir)) {
      for (const file of fs.readdirSync(scenesDir).sort()) {
        const m = file.match(/^scene_(\d+)\.(mp3|wav|ogg)$/i);
        if (m && m[1]) {
          const full = path.join(scenesDir, file);
          if (fs.statSync(full).size > 0) {
            sceneAudioFiles.push({
              sceneNumber: Number(m[1]),
              relativePath: path.join("08_audio", "narration", "scenes", file)
            });
          }
        }
      }
    }

    const audioVersions: TtsAudioVersionItem[] = [];
    const versionsDir = path.join(narrationDir, "versions");
    if (fs.existsSync(versionsDir)) {
      for (const file of fs.readdirSync(versionsDir).sort().reverse()) {
        const full = path.join(versionsDir, file);
        const st = fs.statSync(full);
        if (!st.isFile() || st.size === 0) continue;
        const speedMatch = file.match(/speed_(\d+\.\d+)/);
        audioVersions.push({
          relativePath: path.join("08_audio", "narration", "versions", file),
          fileName: file,
          speedLabel: speedMatch?.[1] ? `${speedMatch[1]}x` : "n/a",
          sizeBytes: st.size,
          createdAt: st.mtime.toISOString()
        });
      }
    }

    return {
      projectId: project.id,
      hasScript: Boolean(bundle.script),
      voiceSettings,
      metadata,
      alignment,
      subtitlesSrt,
      subtitlesVtt,
      subtitleCues,
      primaryAudioRelativePath,
      wavAudioRelativePath,
      sceneAudioFiles,
      audioVersions
    };
  }

  saveVoiceSettings(projectId: string, settings: SavedVoiceSettings): SavedVoiceSettings {
    const project = this.requireProject(projectId);
    const outPath = path.join(project.workspacePath, "08_audio", "voice_settings.json");
    const updated: SavedVoiceSettings = {
      ...settings,
      updatedAt: new Date().toISOString()
    };
    this.writeJson(outPath, updated);
    return updated;
  }

  async generateFullNarration(params: {
    projectId: string;
    settings: SavedVoiceSettings;
    mode?: "continuous_full" | "scene_by_scene";
    autoFit?: boolean;
    toleranceSeconds?: number;
    maxRegenerations?: number;
  }): Promise<TtsProjectStatus> {
    if (this.activeAbortController) {
      throw new Error("Another TTS synthesis job is already running.");
    }

    const project = this.requireProject(params.projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const script = bundle.script;
    if (!script) {
      throw new Error("Project has no narration script. Complete Phase 2 Research & Scripts first.");
    }

    const adapter = this.requireAdapter(params.settings.providerId);
    const { credential } = this.credentialStore.getCredential(params.settings.providerId);
    if (!credential) {
      throw new Error(
        `No credentials configured for ${adapter.displayName}. Open Settings to configure your API key.`
      );
    }

    const autoFitEnabled = params.autoFit ?? Boolean(this.db.getSettings().autoFitNarrationToStoryboard);
    const toleranceSeconds = params.toleranceSeconds ?? DEFAULT_AUTO_FIT_TOLERANCE_SECONDS;
    const maxRegenerations = Math.max(
      0,
      Math.min(2, params.maxRegenerations ?? DEFAULT_MAX_AUTO_FIT_REGENERATIONS)
    );

    const { targetDurationSeconds, storyboardTargets } = this.resolveDurationTargets(project, script);
    this.saveVoiceSettings(project.id, params.settings);

    const abortCtrl = new AbortController();
    this.activeAbortController = abortCtrl;

    const audioDir = path.join(project.workspacePath, "08_audio");
    const narrationDir = path.join(audioDir, "narration");
    const versionsDir = path.join(narrationDir, "versions");
    const scenesDir = path.join(narrationDir, "scenes");
    const alignDir = path.join(audioDir, "alignment");
    fs.mkdirSync(versionsDir, { recursive: true });
    fs.mkdirSync(scenesDir, { recursive: true });
    fs.mkdirSync(alignDir, { recursive: true });

    const requestedMode = params.mode ?? "continuous_full";
    const policy = getProviderSpeedPolicy(params.settings.providerId);
    let nextVersionCounter = this.getNextVersionCounter(versionsDir);

    interface AttemptOutcome {
      attempt: AutoFitAttemptRecord;
      settingsUsed: SavedVoiceSettings;
      alignment: AlignmentDocument;
      primaryAudioRelPath: string;
      primaryExtension: string;
      actualMode: "continuous_full" | "scene_by_scene";
      usageMetadata: Record<string, unknown> | null;
    }

    const runAttempt = async (
      attemptNumber: number,
      attemptSettings: SavedVoiceSettings,
      stageLabel: string
    ): Promise<AttemptOutcome> => {
      const speed = getSynthesisSpeed(attemptSettings);
      this.emitProgress({
        projectId: project.id,
        status: "running",
        stage: attemptNumber === 1 ? "synthesize" : "auto_fit_regenerate",
        message: stageLabel,
        current: attemptNumber,
        total: autoFitEnabled ? maxRegenerations + 2 : 3,
        error: null
      });

      const verTag = `v${String(nextVersionCounter++).padStart(2, "0")}_speed_${speed.toFixed(2)}`;
      let alignment: AlignmentDocument;
      let primaryAudioRelPath: string;
      let primaryExt = "mp3";
      let actualMode: "continuous_full" | "scene_by_scene" = requestedMode;
      let usageMetadata: Record<string, unknown> | null = null;

      if (requestedMode === "continuous_full") {
        const res = await adapter.synthesize(
          credential,
          {
            text: script.fullNarrationText,
            sections: script.sections.map((s) => ({
              sectionId: s.id,
              sceneNumber: s.sectionNumber,
              text: s.narrationText
            })),
            voiceId: attemptSettings.voiceId,
            elevenlabs: attemptSettings.elevenlabs,
            googleCloud: attemptSettings.googleCloud
          },
          abortCtrl.signal
        );

        usageMetadata = res.usageMetadata;
        primaryExt = res.fileExtension;
        const versionRelPath = path.join("08_audio", "narration", "versions", `narration_${verTag}.${res.fileExtension}`);
        const versionAbs = path.join(project.workspacePath, versionRelPath);
        fs.writeFileSync(versionAbs, res.audioBuffer);

        this.emitProgress({
          projectId: project.id,
          status: "running",
          stage: "measure",
          message: "Measuring audio duration...",
          current: attemptNumber,
          total: autoFitEnabled ? maxRegenerations + 2 : 3,
          error: null
        });

        const actualDuration = await measureAudioDurationSeconds(versionAbs, this.getFfmpegPath());
        primaryAudioRelPath = versionRelPath;

        if (res.alignmentAvailable && res.timingGranularity === "word_exact") {
          const rawScenes = mapWordTimingsToSections(script, res.words, actualDuration);
          const { scenes, sceneSyncSummary } = enrichScenesWithStoryboardComparison(
            rawScenes,
            storyboardTargets,
            actualDuration,
            targetDurationSeconds,
            toleranceSeconds
          );
          alignment = {
            schemaVersion: "4.0.0",
            providerId: attemptSettings.providerId,
            voiceId: attemptSettings.voiceId,
            timingPrecision: "word_exact",
            totalAudioDurationSeconds: actualDuration,
            targetDurationSeconds,
            durationExceeded: actualDuration > targetDurationSeconds + toleranceSeconds,
            words: res.words,
            scenes,
            sceneSyncSummary,
            generatedAt: new Date().toISOString()
          };
        } else if (res.alignmentAvailable && res.timingGranularity === "section_marks") {
          const rawScenes = mapMarksToSections(script, res.sectionMarks, actualDuration);
          const { scenes, sceneSyncSummary } = enrichScenesWithStoryboardComparison(
            rawScenes,
            storyboardTargets,
            actualDuration,
            targetDurationSeconds,
            toleranceSeconds
          );
          alignment = {
            schemaVersion: "4.0.0",
            providerId: attemptSettings.providerId,
            voiceId: attemptSettings.voiceId,
            timingPrecision: "section_marks",
            totalAudioDurationSeconds: actualDuration,
            targetDurationSeconds,
            durationExceeded: actualDuration > targetDurationSeconds + toleranceSeconds,
            words: [],
            scenes,
            sceneSyncSummary,
            generatedAt: new Date().toISOString()
          };
        } else {
          const sceneMeasurements = await this.synthesizeScenesInternal(
            project,
            script,
            adapter,
            credential,
            attemptSettings,
            abortCtrl.signal
          );
          const { scenes, sceneSyncSummary } = enrichScenesWithStoryboardComparison(
            sceneMeasurements.scenes,
            storyboardTargets,
            actualDuration,
            targetDurationSeconds,
            toleranceSeconds
          );
          alignment = {
            schemaVersion: "4.0.0",
            providerId: attemptSettings.providerId,
            voiceId: attemptSettings.voiceId,
            timingPrecision: "scene_measured",
            totalAudioDurationSeconds: actualDuration,
            targetDurationSeconds,
            durationExceeded: actualDuration > targetDurationSeconds + toleranceSeconds,
            words: [],
            scenes,
            sceneSyncSummary,
            generatedAt: new Date().toISOString()
          };
        }
      } else {
        actualMode = "scene_by_scene";
        const sceneMeasurements = await this.synthesizeScenesInternal(
          project,
          script,
          adapter,
          credential,
          attemptSettings,
          abortCtrl.signal
        );
        primaryAudioRelPath = sceneMeasurements.scenes[0]?.sceneAudioPath ?? "";
        primaryExt = path.extname(primaryAudioRelPath).replace(".", "") || "mp3";
        usageMetadata = sceneMeasurements.usageMetadata;
        const { scenes, sceneSyncSummary } = enrichScenesWithStoryboardComparison(
          sceneMeasurements.scenes,
          storyboardTargets,
          sceneMeasurements.totalDurationSeconds,
          targetDurationSeconds,
          toleranceSeconds
        );
        alignment = {
          schemaVersion: "4.0.0",
          providerId: attemptSettings.providerId,
          voiceId: attemptSettings.voiceId,
          timingPrecision: "scene_measured",
          totalAudioDurationSeconds: sceneMeasurements.totalDurationSeconds,
          targetDurationSeconds,
          durationExceeded:
            sceneMeasurements.totalDurationSeconds > targetDurationSeconds + toleranceSeconds,
          words: [],
          scenes,
          sceneSyncSummary,
          generatedAt: new Date().toISOString()
        };
      }

      const deltaSeconds = Number(
        (alignment.totalAudioDurationSeconds - targetDurationSeconds).toFixed(3)
      );
      const attempt: AutoFitAttemptRecord = {
        attemptNumber,
        speedUsed: speed,
        measuredDurationSeconds: alignment.totalAudioDurationSeconds,
        targetDurationSeconds,
        deltaSeconds,
        withinTolerance: Math.abs(deltaSeconds) <= toleranceSeconds,
        audioRelativePath: primaryAudioRelPath,
        timingPrecision: alignment.timingPrecision,
        createdAt: new Date().toISOString()
      };

      return {
        attempt,
        settingsUsed: attemptSettings,
        alignment,
        primaryAudioRelPath,
        primaryExtension: primaryExt,
        actualMode,
        usageMetadata
      };
    };

    try {
      const outcomes: AttemptOutcome[] = [];
      let currentSettings = params.settings;
      const initialOutcome = await runAttempt(
        1,
        currentSettings,
        autoFitEnabled
          ? "Generating initial narration..."
          : `Generating narration via ${adapter.displayName} (${params.settings.voiceName})...`
      );
      outcomes.push(initialOutcome);

      let autoFitSummary: AutoFitSummary | null = null;

      if (!autoFitEnabled) {
        const initDelta = initialOutcome.attempt.deltaSeconds;
        autoFitSummary = {
          enabled: false,
          status: "not_run",
          toleranceSeconds,
          maxRegenerations,
          regenerationsUsed: 0,
          initialSpeed: initialOutcome.attempt.speedUsed,
          finalSpeed: initialOutcome.attempt.speedUsed,
          providerSpeedRange: { min: policy.providerMin, max: policy.providerMax },
          naturalSpeedRange: { min: policy.naturalMin, max: policy.naturalMax },
          initialDurationSeconds: initialOutcome.attempt.measuredDurationSeconds,
          finalDurationSeconds: initialOutcome.attempt.measuredDurationSeconds,
          targetDurationSeconds,
          remainingDeltaSeconds: initDelta,
          clampedToSpeedLimit: false,
          reasonMessage:
            Math.abs(initDelta) <= toleranceSeconds
              ? `Generated within ±${toleranceSeconds.toFixed(1)}s tolerance at ${initialOutcome.attempt.speedUsed.toFixed(2)}x.`
              : `Generated without auto-fit (${initialOutcome.attempt.measuredDurationSeconds.toFixed(2)}s vs ${targetDurationSeconds.toFixed(1)}s target). Use Generate and Auto-fit to match duration automatically.`,
          attempts: [initialOutcome.attempt]
        };
      } else {
        let fitStatus: AutoFitSummary["status"] = initialOutcome.attempt.withinTolerance
          ? "matched"
          : "max_retries_reached";
        let clampedToSpeedLimit = false;
        let lastRawRecommended: number | undefined;

        for (let regen = 1; regen <= maxRegenerations; regen++) {
          if (initialOutcome.attempt.withinTolerance) {
            break;
          }
          if (abortCtrl.signal.aborted) {
            fitStatus = "cancelled";
            break;
          }

          const latest = outcomes[outcomes.length - 1]!;
          const calc = computeNextAutoFitSpeed({
            providerId: currentSettings.providerId,
            currentSpeed: latest.attempt.speedUsed,
            actualDurationSeconds: latest.attempt.measuredDurationSeconds,
            targetDurationSeconds,
            previousAttempts: outcomes.map((o) => o.attempt)
          });
          lastRawRecommended = calc.rawRecommendedSpeed;

          if (calc.noFurtherAdjustmentPossible) {
            clampedToSpeedLimit = true;
            fitStatus = "speed_limit_reached";
            break;
          }

          if (calc.clamped) {
            clampedToSpeedLimit = true;
          }

          this.emitProgress({
            projectId: project.id,
            status: "running",
            stage: "auto_fit_adjust",
            message: `Adjusting speech speed (${latest.attempt.speedUsed.toFixed(2)}x -> ${calc.nextSpeed.toFixed(2)}x)...`,
            current: regen + 1,
            total: maxRegenerations + 2,
            error: null
          });

          currentSettings = withSynthesisSpeed(currentSettings, calc.nextSpeed);
          try {
            const regenOutcome = await runAttempt(
              regen + 1,
              currentSettings,
              `Regenerating narration (${regen}/${maxRegenerations} at ${calc.nextSpeed.toFixed(2)}x)...`
            );
            outcomes.push(regenOutcome);

            this.emitProgress({
              projectId: project.id,
              status: "running",
              stage: "auto_fit_check",
              message: `Checking final duration (${regenOutcome.attempt.measuredDurationSeconds.toFixed(2)}s vs ${targetDurationSeconds.toFixed(1)}s)...`,
              current: regen + 1,
              total: maxRegenerations + 2,
              error: null
            });

            if (regenOutcome.attempt.withinTolerance) {
              fitStatus = "matched";
              break;
            }
            if (calc.clamped) {
              fitStatus = "speed_limit_reached";
              break;
            }
          } catch (regenErr) {
            if (abortCtrl.signal.aborted) {
              fitStatus = "cancelled";
              break;
            }
            throw regenErr;
          }
        }

        // Select best preserved attempt (latest if matched, otherwise smallest |deltaSeconds|)
        const matched = outcomes.findLast((o) => o.attempt.withinTolerance);
        const bestOutcome =
          matched ??
          outcomes.reduce((best, curr) =>
            Math.abs(curr.attempt.deltaSeconds) < Math.abs(best.attempt.deltaSeconds)
              ? curr
              : best
          );

        const regenerationsUsed = outcomes.length - 1;
        if (fitStatus === "max_retries_reached" && clampedToSpeedLimit && !matched) {
          fitStatus = "speed_limit_reached";
        }

        const reasonMessage = buildAutoFitExplanation({
          status: fitStatus,
          providerId: params.settings.providerId,
          finalSpeed: bestOutcome.attempt.speedUsed,
          finalDurationSeconds: bestOutcome.attempt.measuredDurationSeconds,
          targetDurationSeconds,
          toleranceSeconds,
          rawRecommendedSpeed: lastRawRecommended,
          regenerationsUsed,
          maxRegenerations
        });

        autoFitSummary = {
          enabled: true,
          status: fitStatus,
          toleranceSeconds,
          maxRegenerations,
          regenerationsUsed,
          initialSpeed: initialOutcome.attempt.speedUsed,
          finalSpeed: bestOutcome.attempt.speedUsed,
          providerSpeedRange: { min: policy.providerMin, max: policy.providerMax },
          naturalSpeedRange: { min: policy.naturalMin, max: policy.naturalMax },
          initialDurationSeconds: initialOutcome.attempt.measuredDurationSeconds,
          finalDurationSeconds: bestOutcome.attempt.measuredDurationSeconds,
          targetDurationSeconds,
          remainingDeltaSeconds: bestOutcome.attempt.deltaSeconds,
          clampedToSpeedLimit,
          reasonMessage,
          attempts: outcomes.map((o) => o.attempt)
        };
      }

      // Pick the winning outcome (matched or closest delta) to promote as primary active audio
      const selectedOutcome =
        outcomes.findLast((o) => o.attempt.withinTolerance) ??
        outcomes.reduce((best, curr) =>
          Math.abs(curr.attempt.deltaSeconds) < Math.abs(best.attempt.deltaSeconds) ? curr : best
        );

      let finalPrimaryRelPath = selectedOutcome.primaryAudioRelPath;
      if (selectedOutcome.actualMode === "continuous_full") {
        const canonicalRel = path.join(
          "08_audio",
          "narration",
          `narration_voiceover.${selectedOutcome.primaryExtension}`
        );
        fs.copyFileSync(
          path.join(project.workspacePath, selectedOutcome.primaryAudioRelPath),
          path.join(project.workspacePath, canonicalRel)
        );
        finalPrimaryRelPath = canonicalRel;
      }

      // Update saved voice settings with the final selected synthesis speed
      this.saveVoiceSettings(project.id, selectedOutcome.settingsUsed);

      const finalAlignment: AlignmentDocument = {
        ...selectedOutcome.alignment,
        autoFit: autoFitSummary
      };

      this.emitProgress({
        projectId: project.id,
        status: "running",
        stage: "subtitles",
        message: "Generating SRT and WebVTT subtitles from timing alignment...",
        current: autoFitEnabled ? maxRegenerations + 2 : 2,
        total: autoFitEnabled ? maxRegenerations + 2 : 3,
        error: null
      });

      this.writeJson(path.join(alignDir, "alignment.json"), finalAlignment);
      this.writeJson(path.join(alignDir, "scene_timing.json"), finalAlignment.scenes);

      const subs = generateSubtitlesForAlignment(finalAlignment);
      fs.writeFileSync(path.join(audioDir, "subtitles.srt"), subs.srt, "utf8");
      fs.writeFileSync(path.join(audioDir, "subtitles.vtt"), subs.vtt, "utf8");
      this.writeJson(path.join(alignDir, "subtitle_cues.json"), subs.cues);

      const metadata: TtsMetadataDocument = {
        schemaVersion: "4.0.0",
        providerId: selectedOutcome.settingsUsed.providerId,
        voiceId: selectedOutcome.settingsUsed.voiceId,
        voiceName: selectedOutcome.settingsUsed.voiceName,
        mode: selectedOutcome.actualMode,
        primaryAudioPath: finalPrimaryRelPath,
        wavAudioPath: null,
        totalDurationSeconds: finalAlignment.totalAudioDurationSeconds,
        targetDurationSeconds: finalAlignment.targetDurationSeconds,
        timingPrecision: finalAlignment.timingPrecision,
        autoFit: autoFitSummary,
        usageMetadata: selectedOutcome.usageMetadata,
        generatedAt: new Date().toISOString()
      };
      this.writeJson(path.join(audioDir, "tts_metadata.json"), metadata);

      this.logger.info("tts", `Generated narration for "${project.name}"`, {
        provider: selectedOutcome.settingsUsed.providerId,
        durationSeconds: finalAlignment.totalAudioDurationSeconds,
        precision: finalAlignment.timingPrecision,
        autoFitStatus: autoFitSummary?.status,
        finalSpeed: autoFitSummary?.finalSpeed
      });

      this.emitProgress({
        projectId: project.id,
        status: "completed",
        stage: "complete",
        message:
          autoFitSummary?.status === "matched"
            ? `Narration successfully synchronized (${finalAlignment.totalAudioDurationSeconds.toFixed(2)}s at ${autoFitSummary.finalSpeed.toFixed(2)}x, ${subs.cues.length} cues).`
            : autoFitSummary?.enabled
              ? autoFitSummary.reasonMessage
              : `Generated ${finalAlignment.totalAudioDurationSeconds.toFixed(1)}s narration & ${subs.cues.length} subtitle cues.`,
        current: autoFitEnabled ? maxRegenerations + 2 : 3,
        total: autoFitEnabled ? maxRegenerations + 2 : 3,
        error: null
      });

      return this.getProjectStatus(project.id);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const isCancelled = abortCtrl.signal.aborted;
      this.logger.error("tts", "Narration generation failed", msg);
      this.emitProgress({
        projectId: project.id,
        status: isCancelled ? "cancelled" : "failed",
        stage: "error",
        message: isCancelled ? "Generation cancelled." : msg,
        current: 0,
        total: 3,
        error: isCancelled ? null : msg
      });
      throw error;
    } finally {
      this.activeAbortController = null;
    }
  }

  async regenerateSingleScene(params: {
    projectId: string;
    sceneNumber: number;
    settings: SavedVoiceSettings;
  }): Promise<TtsProjectStatus> {
    if (this.activeAbortController) {
      throw new Error("Another TTS synthesis job is already running.");
    }
    const project = this.requireProject(params.projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const script = bundle.script;
    if (!script) {
      throw new Error("Project has no narration script.");
    }
    const section = script.sections.find((s) => s.sectionNumber === params.sceneNumber);
    if (!section) {
      throw new Error(`Scene ${params.sceneNumber} not found in script.`);
    }

    const adapter = this.requireAdapter(params.settings.providerId);
    const { credential } = this.credentialStore.getCredential(params.settings.providerId);
    if (!credential) {
      throw new Error(`No credentials configured for ${adapter.displayName}.`);
    }

    const abortCtrl = new AbortController();
    this.activeAbortController = abortCtrl;
    try {
      const res = await adapter.synthesize(
        credential,
        {
          text: section.narrationText,
          voiceId: params.settings.voiceId,
          elevenlabs: params.settings.elevenlabs,
          googleCloud: params.settings.googleCloud
        },
        abortCtrl.signal
      );
      const relPath = path.join(
        "08_audio",
        "narration",
        "scenes",
        `scene_${String(section.sectionNumber).padStart(2, "0")}.${res.fileExtension}`
      );
      const absPath = path.join(project.workspacePath, relPath);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, res.audioBuffer);

      const dur = await measureAudioDurationSeconds(absPath, this.getFfmpegPath());
      const alignPath = path.join(project.workspacePath, "08_audio", "alignment", "alignment.json");
      const existingAlign = this.readJsonSafe<AlignmentDocument>(alignPath);
      if (existingAlign) {
        const idx = existingAlign.scenes.findIndex((s) => s.sceneNumber === section.sectionNumber);
        if (idx >= 0) {
          const prevEnd = idx > 0 ? existingAlign.scenes[idx - 1]!.audioEndSeconds : 0;
          const delta = Number((dur - section.durationSeconds).toFixed(3));
          existingAlign.scenes[idx] = {
            ...existingAlign.scenes[idx]!,
            narrationSegment: section.narrationText,
            audioStartSeconds: Number(prevEnd.toFixed(3)),
            audioEndSeconds: Number((prevEnd + dur).toFixed(3)),
            actualAudioDurationSeconds: dur,
            deltaSeconds: delta,
            hasConflict: Math.abs(delta) > 0.75,
            alignmentStatus: "scene_measured",
            sceneAudioPath: relPath
          };
          this.writeJson(alignPath, existingAlign);
          this.writeJson(
            path.join(project.workspacePath, "08_audio", "alignment", "scene_timing.json"),
            existingAlign.scenes
          );
        }
      }

      return this.getProjectStatus(project.id);
    } finally {
      this.activeAbortController = null;
    }
  }

  async convertNarrationToWav(projectId: string): Promise<TtsProjectStatus> {
    const status = this.getProjectStatus(projectId);
    const project = this.requireProject(projectId);
    if (!status.primaryAudioRelativePath) {
      throw new Error("Generate narration audio before converting to WAV.");
    }
    const inputAbs = path.join(project.workspacePath, status.primaryAudioRelativePath);
    const wavRel = path.join("08_audio", "narration", "narration_voiceover.wav");
    const wavAbs = path.join(project.workspacePath, wavRel);
    await convertAudioToWav(inputAbs, wavAbs, this.getFfmpegPath());

    if (status.metadata) {
      const updatedMeta: TtsMetadataDocument = { ...status.metadata, wavAudioPath: wavRel };
      this.writeJson(path.join(project.workspacePath, "08_audio", "tts_metadata.json"), updatedMeta);
    }

    return this.getProjectStatus(projectId);
  }

  saveSubtitleCues(projectId: string, cues: SubtitleCue[]): TtsProjectStatus {
    const project = this.requireProject(projectId);
    const normalized = cues.map((c, idx) => ({
      ...c,
      index: idx + 1,
      startSeconds: Number(Math.max(0, c.startSeconds).toFixed(3)),
      endSeconds: Number(Math.max(c.startSeconds + 0.1, c.endSeconds).toFixed(3)),
      text: c.text.trim()
    }));

    const audioDir = path.join(project.workspacePath, "08_audio");
    const alignDir = path.join(audioDir, "alignment");
    fs.mkdirSync(alignDir, { recursive: true });
    fs.writeFileSync(path.join(audioDir, "subtitles.srt"), formatSrt(normalized), "utf8");
    fs.writeFileSync(path.join(audioDir, "subtitles.vtt"), formatVtt(normalized), "utf8");
    this.writeJson(path.join(alignDir, "subtitle_cues.json"), normalized);
    return this.getProjectStatus(projectId);
  }

  regenerateSubtitles(projectId: string): TtsProjectStatus {
    const project = this.requireProject(projectId);
    const alignPath = path.join(project.workspacePath, "08_audio", "alignment", "alignment.json");
    const alignment = this.readJsonSafe<AlignmentDocument>(alignPath);
    if (!alignment) {
      throw new Error("No alignment data found. Generate narration first.");
    }
    const subs = generateSubtitlesForAlignment(alignment);
    const audioDir = path.join(project.workspacePath, "08_audio");
    const alignDir = path.join(audioDir, "alignment");
    fs.writeFileSync(path.join(audioDir, "subtitles.srt"), subs.srt, "utf8");
    fs.writeFileSync(path.join(audioDir, "subtitles.vtt"), subs.vtt, "utf8");
    this.writeJson(path.join(alignDir, "subtitle_cues.json"), subs.cues);
    return this.getProjectStatus(projectId);
  }

  readProjectAudioBytes(
    projectId: string,
    relativeAudioPath: string
  ): { mimeType: string; base64: string } {
    const project = this.requireProject(projectId);
    const audioRoot = path.resolve(project.workspacePath, "08_audio");
    const resolved = path.resolve(project.workspacePath, relativeAudioPath);
    if (!resolved.startsWith(audioRoot + path.sep) && resolved !== audioRoot) {
      throw new Error("Audio path is outside the project's 08_audio directory.");
    }
    if (!fs.existsSync(resolved)) {
      throw new Error(`Audio file not found: ${relativeAudioPath}`);
    }
    const ext = path.extname(resolved).toLowerCase();
    const mimeType =
      ext === ".wav" ? "audio/wav" : ext === ".ogg" ? "audio/ogg" : "audio/mpeg";
    return {
      mimeType,
      base64: fs.readFileSync(resolved).toString("base64")
    };
  }

  cancelGeneration(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
    }
  }

  private async synthesizeScenesInternal(
    project: ProjectRecord,
    script: NarrationScript,
    adapter: TtsProviderAdapter,
    credential: { providerId: TtsProviderId; secret: string },
    settings: SavedVoiceSettings,
    signal: AbortSignal
  ) {
    let cursor = 0;
    const scenes = [];
    let usageMetadata: Record<string, unknown> | null = null;

    for (let i = 0; i < script.sections.length; i++) {
      const sec = script.sections[i]!;
      this.emitProgress({
        projectId: project.id,
        status: "running",
        stage: "synthesize_scene",
        message: `Synthesizing Scene ${sec.sectionNumber}/${script.sections.length}...`,
        current: i + 1,
        total: script.sections.length,
        error: null
      });

      const res = await adapter.synthesize(
        credential,
        {
          text: sec.narrationText,
          voiceId: settings.voiceId,
          elevenlabs: settings.elevenlabs,
          googleCloud: settings.googleCloud
        },
        signal
      );
      usageMetadata = res.usageMetadata;

      const relPath = path.join(
        "08_audio",
        "narration",
        "scenes",
        `scene_${String(sec.sectionNumber).padStart(2, "0")}.${res.fileExtension}`
      );
      const absPath = path.join(project.workspacePath, relPath);
      fs.writeFileSync(absPath, res.audioBuffer);

      const dur = await measureAudioDurationSeconds(absPath, this.getFfmpegPath());
      const start = Number(cursor.toFixed(3));
      const end = Number((cursor + dur).toFixed(3));
      cursor = end;
      const delta = Number((dur - sec.durationSeconds).toFixed(3));

      scenes.push({
        sceneNumber: sec.sectionNumber,
        sectionId: sec.id,
        narrationSegment: sec.narrationText,
        storyboardDurationSeconds: sec.durationSeconds,
        audioStartSeconds: start,
        audioEndSeconds: end,
        actualAudioDurationSeconds: dur,
        deltaSeconds: delta,
        hasConflict: Math.abs(delta) > 0.75,
        alignmentStatus: "scene_measured" as const,
        sceneAudioPath: relPath
      });
    }

    return {
      scenes,
      totalDurationSeconds: Number(cursor.toFixed(3)),
      usageMetadata
    };
  }

  private getNextVersionCounter(versionsDir: string): number {
    if (!fs.existsSync(versionsDir)) return 1;
    let maxIdx = 0;
    for (const file of fs.readdirSync(versionsDir)) {
      const m = file.match(/^narration_v(\d+)_/);
      if (m && m[1]) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxIdx) maxIdx = n;
      }
    }
    return maxIdx + 1;
  }

  private resolveDurationTargets(
    project: ProjectRecord,
    script: NarrationScript
  ): {
    targetDurationSeconds: number;
    storyboardTargets: StoryboardTimingTarget[];
  } {
    const prodPath = path.join(project.workspacePath, "production.json");
    const prod = this.readJsonSafe<{
      videoMetadata?: { targetDurationSeconds?: number };
      renderingSettings?: { fps?: number };
      animationTimings?: Array<{ sceneNumber: number; startFrame: number; endFrame: number }>;
      narration?: { targetDurationSeconds?: number; sections?: Array<{ sectionNumber: number; durationSeconds: number }> };
    }>(prodPath);

    const bundle = this.db.getProjectContentBundle(project);
    const fps = prod?.renderingSettings?.fps ?? 30;
    let storyboardTargets: StoryboardTimingTarget[] = [];

    if (prod?.animationTimings && prod.animationTimings.length > 0) {
      storyboardTargets = [...prod.animationTimings]
        .sort((a, b) => a.sceneNumber - b.sceneNumber)
        .map((t) => {
          const startSec = Number(((t.startFrame - 1) / fps).toFixed(3));
          const endSec = Number((t.endFrame / fps).toFixed(3));
          return {
            sceneNumber: t.sceneNumber,
            durationSeconds: Number(Math.max(0.1, endSec - startSec).toFixed(3)),
            startSeconds: startSec,
            endSeconds: endSec
          };
        });
    } else if (bundle.storyboard?.scenes && bundle.storyboard.scenes.length > 0) {
      let cursor = 0;
      storyboardTargets = bundle.storyboard.scenes.map((s) => {
        const start = Number(cursor.toFixed(3));
        const end = Number((start + s.durationSeconds).toFixed(3));
        cursor = end;
        return {
          sceneNumber: s.sceneNumber,
          durationSeconds: s.durationSeconds,
          startSeconds: start,
          endSeconds: end
        };
      });
    } else {
      let cursor = 0;
      storyboardTargets = script.sections.map((s) => {
        const start = Number(cursor.toFixed(3));
        const end = Number((start + s.durationSeconds).toFixed(3));
        cursor = end;
        return {
          sceneNumber: s.sectionNumber,
          durationSeconds: s.durationSeconds,
          startSeconds: start,
          endSeconds: end
        };
      });
    }

    const sumTargets = storyboardTargets.reduce((acc, s) => acc + s.durationSeconds, 0);
    const targetDurationSeconds =
      prod?.videoMetadata?.targetDurationSeconds ??
      prod?.narration?.targetDurationSeconds ??
      bundle.storyboard?.totalDurationSeconds ??
      (sumTargets > 0 ? Number(sumTargets.toFixed(3)) : script.targetDurationSeconds);

    return {
      targetDurationSeconds,
      storyboardTargets
    };
  }

  private requireAdapter(providerId: TtsProviderId): TtsProviderAdapter {
    const adapter = this.adapters[providerId];
    if (!adapter) {
      throw new Error(`Unsupported TTS provider: ${providerId}`);
    }
    return adapter;
  }

  private requireProject(projectId: string): ProjectRecord {
    const project = this.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    this.projectManager.ensureProjectDirectories(project);
    return project;
  }

  private readJsonSafe<T>(filePath: string): T | null {
    if (!fs.existsSync(filePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
    } catch {
      return null;
    }
  }

  private writeJson(filePath: string, data: unknown): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  }
}

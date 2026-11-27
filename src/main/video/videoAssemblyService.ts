import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  FfmpegEncoderCapabilities,
  ProjectRecord,
  VideoAssemblyConfig,
  VideoAssemblyJobState,
  VideoAssemblyReport,
  VideoProjectStatus
} from "../../shared/domainTypes.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import { escapeFfmpegFilterPath, terminateChildProcess } from "../system/platform.js";
import {
  analyzeAudioLevels,
  probeFfmpegEncoders,
  probeMediaRaw,
  resolveFfmpegExecutable,
  resolveFfprobeExecutable,
  validateAssembledMp4
} from "./ffprobeService.js";
import { discoverProjectVideoInputs } from "./inputDiscovery.js";
import { buildStyledAssContent, loadProjectSubtitleCues } from "./subtitleRenderer.js";
import { createDefaultVideoAssemblyConfig } from "./types.js";

const INITIAL_VIDEO_JOB_STATE: VideoAssemblyJobState = {
  jobId: null,
  projectId: null,
  status: "idle",
  stage: "",
  message: "Idle",
  progressPercent: 0,
  currentSeconds: 0,
  totalSeconds: 0,
  logTail: [],
  error: null,
  startedAt: null,
  finishedAt: null
};

function sanitizeOutputFilename(rawName: string): string {
  const base = path.basename(rawName.trim() || "final_short.mp4").replace(/[^a-zA-Z0-9._-]/g, "_");
  const withExt = base.toLowerCase().endsWith(".mp4") ? base : `${base}.mp4`;
  return withExt === ".mp4" ? "final_short.mp4" : withExt;
}

export class VideoAssemblyService {
  private activeChild: ChildProcess | null = null;
  private jobActive = false;
  private cancelRequested = false;
  private jobState: VideoAssemblyJobState = { ...INITIAL_VIDEO_JOB_STATE };

  constructor(
    private readonly db: ShortsDatabase,
    private readonly projectManager: ProjectManager,
    private readonly logger: AppLogger,
    private readonly getFfmpegPath: () => string,
    private readonly emitProgress: (state: VideoAssemblyJobState) => void
  ) {}

  getJobState(): VideoAssemblyJobState {
    return { ...this.jobState, logTail: [...this.jobState.logTail] };
  }

  async probeEncoders(): Promise<FfmpegEncoderCapabilities> {
    return probeFfmpegEncoders(this.getFfmpegPath());
  }

  async getProjectStatus(projectId: string): Promise<VideoProjectStatus> {
    const project = this.requireProject(projectId);
    const caps = await this.probeEncoders();
    const validation = await discoverProjectVideoInputs(project, caps.ffprobePath);

    const videoDir = path.join(project.workspacePath, "11_video");
    const savedConfig =
      this.readJsonSafe<VideoAssemblyConfig>(path.join(videoDir, "assembly_config.json")) ??
      createDefaultVideoAssemblyConfig(project.id);
    const lastReport = this.readJsonSafe<VideoAssemblyReport>(
      path.join(videoDir, "assembly_report.json")
    );

    const expectedFinalRel =
      lastReport?.outputMp4RelativePath ??
      path.join("11_video", sanitizeOutputFilename(savedConfig.outputFilename));
    const finalAbs = path.join(project.workspacePath, expectedFinalRel);
    const finalVideoRelativePath =
      fs.existsSync(finalAbs) && fs.statSync(finalAbs).size > 0 ? expectedFinalRel : null;

    const previewRel = path.join("11_video", "final_short_preview.mp4");
    const previewAbs = path.join(project.workspacePath, previewRel);
    const previewVideoRelativePath =
      fs.existsSync(previewAbs) && fs.statSync(previewAbs).size > 0 ? previewRel : null;

    const externalSubtitleRelativePaths: string[] = [];
    for (const subName of ["final_short.srt", "final_short.vtt"]) {
      const subRel = path.join("11_video", subName);
      if (fs.existsSync(path.join(project.workspacePath, subRel))) {
        externalSubtitleRelativePaths.push(subRel);
      }
    }

    return {
      projectId: project.id,
      validation,
      encoderCapabilities: caps,
      savedConfig: { ...savedConfig, projectId: project.id },
      lastReport,
      finalVideoRelativePath,
      previewVideoRelativePath,
      externalSubtitleRelativePaths
    };
  }

  saveConfig(projectId: string, config: VideoAssemblyConfig): VideoAssemblyConfig {
    const project = this.requireProject(projectId);
    const normalized: VideoAssemblyConfig = {
      ...config,
      projectId: project.id,
      outputFilename: sanitizeOutputFilename(config.outputFilename),
      width: Math.max(240, Math.round(config.width)),
      height: Math.max(240, Math.round(config.height)),
      fps: Math.max(12, Math.min(60, Math.round(config.fps))),
      crf: Math.max(10, Math.min(35, Math.round(config.crf)))
    };
    this.writeJson(
      path.join(project.workspacePath, "11_video", "assembly_config.json"),
      normalized
    );
    return normalized;
  }

  async importAudioAsset(params: {
    projectId: string;
    kind: "music" | "sfx";
    sourceFilePath: string;
  }): Promise<VideoProjectStatus> {
    const project = this.requireProject(params.projectId);
    const resolvedSrc = path.resolve(params.sourceFilePath);
    if (!fs.existsSync(resolvedSrc) || !fs.statSync(resolvedSrc).isFile()) {
      throw new Error(`Audio file does not exist: ${params.sourceFilePath}`);
    }
    const ext = path.extname(resolvedSrc).toLowerCase();
    const allowed = new Set([".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac"]);
    if (!allowed.has(ext)) {
      throw new Error(`Unsupported audio file extension "${ext}". Supported: .mp3, .wav, .ogg, .flac, .m4a, .aac`);
    }

    const ffmpegPath = resolveFfmpegExecutable(this.getFfmpegPath());
    const ffprobePath = resolveFfprobeExecutable(ffmpegPath);
    const probe = await probeMediaRaw(ffprobePath, resolvedSrc);
    if (!probe.streams?.some((s) => s.codec_type === "audio")) {
      throw new Error("Selected file does not contain a valid audio stream.");
    }

    const targetDir = path.join(
      project.workspacePath,
      "08_audio",
      params.kind === "music" ? "music" : "sfx"
    );
    fs.mkdirSync(targetDir, { recursive: true });
    const safeName = path.basename(resolvedSrc).replace(/[^a-zA-Z0-9._-]/g, "_");
    const destAbs = path.join(targetDir, safeName);
    fs.copyFileSync(resolvedSrc, destAbs);
    this.logger.info("video:audio", `Imported ${params.kind} asset "${safeName}"`, {
      projectId: project.id
    });
    return this.getProjectStatus(project.id);
  }

  async removeAudioAsset(projectId: string, relativePath: string): Promise<VideoProjectStatus> {
    const project = this.requireProject(projectId);
    const musicRoot = path.resolve(project.workspacePath, "08_audio", "music");
    const sfxRoot = path.resolve(project.workspacePath, "08_audio", "sfx");
    const targetAbs = path.resolve(project.workspacePath, relativePath);
    if (
      !targetAbs.startsWith(musicRoot + path.sep) &&
      !targetAbs.startsWith(sfxRoot + path.sep)
    ) {
      throw new Error("Can only remove imported music/sfx files inside 08_audio/music or 08_audio/sfx.");
    }
    if (fs.existsSync(targetAbs)) {
      fs.rmSync(targetAbs, { force: true });
    }
    return this.getProjectStatus(project.id);
  }

  async assembleFinalVideo(rawConfig: VideoAssemblyConfig): Promise<VideoAssemblyReport> {
    if (this.jobActive || this.activeChild) {
      throw new Error("Another FFmpeg assembly job is currently running. Wait or cancel it first.");
    }

    this.jobActive = true;
    this.cancelRequested = false;

    const project = this.requireProject(rawConfig.projectId);
    const config = this.saveConfig(project.id, rawConfig);
    let caps;
    let validation;
    try {
      caps = await this.probeEncoders();
      if (!caps.ffmpegInstalled || !caps.ffprobeInstalled) {
        throw new Error(
          `FFmpeg or FFprobe executable not ready (ffmpeg: ${caps.ffmpegPath}, ffprobe: ${caps.ffprobePath}).`
        );
      }
      if (this.cancelRequested) {
        throw new Error("Video assembly was cancelled.");
      }

      validation = await discoverProjectVideoInputs(project, caps.ffprobePath);
      if (!validation.readyToAssemble || !validation.narrationSourcePath) {
        const reason =
          validation.previewOnlyWarning ??
          validation.missingRequired[0] ??
          "Required Blender or audio inputs are missing.";
        throw new Error(reason);
      }

      if (
        config.durationMismatchStrategy === "fail_on_mismatch" &&
        validation.durationMismatch.detected
      ) {
        throw new Error(
          validation.durationMismatch.explanation ??
            "Duration mismatch detected between narration and video timeline."
        );
      }
    } catch (preErr) {
      this.jobActive = false;
      throw preErr;
    }

    const jobId = crypto.randomUUID();
    const startedMs = Date.now();
    const startedAt = new Date().toISOString();
    this.db.createJob({
      id: jobId,
      projectId: project.id,
      stage: "video_assembly",
      status: "running",
      errorMessage: null,
      createdAt: startedAt,
      updatedAt: startedAt
    });

    const videoDur =
      validation.blenderVideoDurationSeconds ??
      validation.framesSequence?.durationSeconds ??
      1;
    const narrationDur = validation.narrationDurationSeconds ?? videoDur;
    const expectedDurationSeconds =
      config.durationMismatchStrategy === "trim_video_to_audio"
        ? Number(narrationDur.toFixed(3))
        : Number(Math.max(videoDur, narrationDur).toFixed(3));

    const videoDir = path.join(project.workspacePath, "11_video");
    const tmpDir = path.join(videoDir, `.tmp_build_${jobId.slice(0, 8)}`);
    fs.mkdirSync(tmpDir, { recursive: true });

    const outFileName = sanitizeOutputFilename(config.outputFilename);
    const finalRelPath = path.join("11_video", outFileName);
    const finalAbsPath = path.join(project.workspacePath, finalRelPath);
    const tmpOutAbsPath = path.join(tmpDir, outFileName);

    this.updateJobState({
      jobId,
      projectId: project.id,
      status: "running",
      stage: "prepare",
      message: "Preparing FFmpeg filter graph & inputs...",
      progressPercent: 2,
      currentSeconds: 0,
      totalSeconds: expectedDurationSeconds,
      logTail: [],
      error: null,
      startedAt,
      finishedAt: null
    });

    try {
      const cues = loadProjectSubtitleCues(project.workspacePath, config.subtitleStyle.sourceFormat);
      let assTempPath: string | null = null;
      if (config.subtitleStyle.burnSubtitles && cues.length > 0 && caps.assFilterAvailable) {
        const assText = buildStyledAssContent({
          cues,
          style: config.subtitleStyle,
          playResX: config.width,
          playResY: config.height
        });
        assTempPath = path.join(tmpDir, "subtitles_styled.ass");
        fs.writeFileSync(assTempPath, assText, "utf8");
      }

      // Build FFmpeg input argument list cleanly (never shell interpolation)
      const args: string[] = ["-y", "-hide_banner", "-progress", "pipe:1", "-nostats"];

      // Input 0: Video or sequential image sequence
      if (validation.blenderSourceType === "video" && validation.blenderVideoPath) {
        args.push("-i", validation.blenderVideoPath);
      } else if (validation.blenderSourceType === "image_sequence" && validation.framesSequence) {
        const seq = validation.framesSequence;
        const pattern = path.join(
          seq.dir,
          `${seq.prefix}%0${seq.digits}d.${seq.extension}`
        );
        args.push(
          "-framerate",
          String(seq.fps || config.fps),
          "-start_number",
          String(seq.startNumber),
          "-i",
          pattern
        );
      } else {
        throw new Error("No complete Blender video or frame sequence available.");
      }

      // Input 1: Primary narration audio
      args.push("-i", validation.narrationSourcePath);

      // Optional Input 2: Background music (validated inside 08_audio/)
      let musicInputIdx: number | null = null;
      let nextInputIdx = 2;
      if (config.audioMix.backgroundMusicRelativePath) {
        const musicAbs = path.resolve(
          project.workspacePath,
          config.audioMix.backgroundMusicRelativePath
        );
        const audioRoot = path.resolve(project.workspacePath, "08_audio");
        if (!musicAbs.startsWith(audioRoot + path.sep) || !fs.existsSync(musicAbs)) {
          throw new Error(
            `Background music file missing or invalid: ${config.audioMix.backgroundMusicRelativePath}`
          );
        }
        args.push("-stream_loop", "-1", "-i", musicAbs);
        musicInputIdx = nextInputIdx++;
      }

      // Optional Inputs 3..N: Scene SFX cues
      const sfxEntries: Array<{
        inputIdx: number;
        startSeconds: number;
        volume: number;
        fadeInSeconds: number;
        fadeOutSeconds: number;
      }> = [];
      for (const cue of config.audioMix.sfxCues) {
        const sfxAbs = path.resolve(project.workspacePath, cue.relativePath);
        const audioRoot = path.resolve(project.workspacePath, "08_audio");
        if (!sfxAbs.startsWith(audioRoot + path.sep) || !fs.existsSync(sfxAbs)) {
          throw new Error(`SFX file missing or invalid: ${cue.relativePath}`);
        }
        args.push("-i", sfxAbs);
        sfxEntries.push({
          inputIdx: nextInputIdx++,
          startSeconds: Math.max(0, cue.startSeconds),
          volume: Math.max(0, Math.min(2, cue.volume)),
          fadeInSeconds: Math.max(0, cue.fadeInSeconds ?? 0),
          fadeOutSeconds: Math.max(0, cue.fadeOutSeconds ?? 0)
        });
      }

      // Detect whether input frames carry an alpha channel so transparent renders
      // are composited over the intended environment background instead of flattening to black.
      let sourceHasAlpha = false;
      try {
        const probeTarget =
          validation.blenderSourceType === "video" && validation.blenderVideoPath
            ? validation.blenderVideoPath
            : validation.framesSequence
              ? path.join(
                  validation.framesSequence.dir,
                  `${validation.framesSequence.prefix}${String(validation.framesSequence.startNumber).padStart(validation.framesSequence.digits, "0")}.${validation.framesSequence.extension}`
                )
              : null;
        if (probeTarget && fs.existsSync(probeTarget)) {
          const rawProbe = await probeMediaRaw(caps.ffprobePath, probeTarget);
          const vStream = (rawProbe.streams ?? []).find((s) => s.codec_type === "video");
          const pfmt = String(vStream?.pix_fmt ?? "").toLowerCase();
          sourceHasAlpha = /(rgba|argb|bgra|abgr|yuva|ya8|ya16)/.test(pfmt);
        }
      } catch {
        sourceHasAlpha = false;
      }

      const bundle = this.db.getProjectContentBundle(project);
      const envBgHex =
        bundle.environmentBlueprint?.styleParams?.paletteBackgroundHex ??
        bundle.visualStyleBible?.colorPalette?.backgroundHex ??
        "#1c2a3e";
      const safeBgColor = `0x${envBgHex.replace(/^#/, "").slice(0, 6) || "1c2a3e"}`;

      // Build filter_complex graph
      const filterParts: string[] = [];

      // Video filter chain: vertical scale + center pad (zero unintended stretching)
      let vChain = "";
      if (sourceHasAlpha) {
        // Composite transparent foreground over intended environment backdrop before yuv420p encoding
        filterParts.push(
          `color=c=${safeBgColor}:s=${config.width}x${config.height}:r=${config.fps}[envbg]`
        );
        filterParts.push(
          `[0:v]scale=${config.width}:${config.height}:force_original_aspect_ratio=decrease,` +
            `pad=${config.width}:${config.height}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,` +
            `setsar=1,fps=${config.fps}[fgscaled]`
        );
        vChain = `[envbg][fgscaled]overlay=shortest=1:format=auto`;
      } else {
        vChain =
          `[0:v]scale=${config.width}:${config.height}:force_original_aspect_ratio=decrease,` +
          `pad=${config.width}:${config.height}:(ow-iw)/2:(oh-ih)/2:color=${safeBgColor},` +
          `setsar=1,fps=${config.fps}`;
      }

      if (
        config.durationMismatchStrategy === "preserve_full" &&
        narrationDur > videoDur + 0.05
      ) {
        const extraSec = (narrationDur - videoDur).toFixed(3);
        vChain += `,tpad=stop_mode=clone:stop_duration=${extraSec}`;
      }

      if (config.sceneTransition === "fade") {
        const fadeOutStart = Math.max(0.4, expectedDurationSeconds - 0.35).toFixed(3);
        vChain += `,fade=t=in:st=0:d=0.35,fade=t=out:st=${fadeOutStart}:d=0.35`;
      }

      if (assTempPath) {
        vChain += `,ass='${escapeFfmpegFilterPath(assTempPath)}'`;
      }

      vChain += `,format=${config.pixelFormat}[vout]`;
      filterParts.push(vChain);

      // Audio filter chain: narration is primary track
      const narrVol = Math.max(0, Math.min(2.5, config.audioMix.narrationVolume));
      filterParts.push(`[1:a]asetpts=PTS-STARTPTS,volume=${narrVol.toFixed(2)}[narr]`);
      const mixInputs = ["[narr]"];

      if (musicInputIdx !== null) {
        const rawMusicVol = Math.max(0, Math.min(1.5, config.audioMix.musicVolume));
        // Prevent background music from overpowering narration when ducking is enabled
        const effectiveMusicVol = config.audioMix.duckMusicUnderNarration
          ? Math.min(rawMusicVol, 0.25)
          : rawMusicVol;
        const fadeIn = Math.max(0, config.audioMix.musicFadeInSeconds);
        const fadeOut = Math.max(0, config.audioMix.musicFadeOutSeconds);
        const fadeOutStart = Math.max(0, expectedDurationSeconds - fadeOut).toFixed(3);
        let mChain =
          `[${musicInputIdx}:a]atrim=0:${expectedDurationSeconds.toFixed(3)},` +
          `asetpts=PTS-STARTPTS,volume=${effectiveMusicVol.toFixed(2)}`;
        if (fadeIn > 0.05) {
          mChain += `,afade=t=in:st=0:d=${fadeIn.toFixed(2)}`;
        }
        if (fadeOut > 0.05) {
          mChain += `,afade=t=out:st=${fadeOutStart}:d=${fadeOut.toFixed(2)}`;
        }
        mChain += `[bgm]`;
        filterParts.push(mChain);
        mixInputs.push("[bgm]");
      }

      sfxEntries.forEach((sfx, idx) => {
        const delayMs = Math.round(sfx.startSeconds * 1000);
        const label = `[sfx${idx}]`;
        let sChain = `[${sfx.inputIdx}:a]asetpts=PTS-STARTPTS,volume=${sfx.volume.toFixed(2)}`;
        if (sfx.fadeInSeconds > 0.02) {
          sChain += `,afade=t=in:st=0:d=${sfx.fadeInSeconds.toFixed(2)}`;
        }
        if (delayMs > 0) {
          sChain += `,adelay=${delayMs}|${delayMs}`;
        }
        sChain += label;
        filterParts.push(sChain);
        mixInputs.push(label);
      });

      const loudnormSegment =
        config.audioMix.loudnessNormalize && caps.loudnormAvailable
          ? ",loudnorm=I=-14:TP=-1.5:LRA=11"
          : "";
      const aMixChain =
        mixInputs.length > 1
          ? `${mixInputs.join("")}amix=inputs=${mixInputs.length}:normalize=0:duration=longest,` +
            `apad=whole_dur=${expectedDurationSeconds.toFixed(3)},atrim=0:${expectedDurationSeconds.toFixed(3)}` +
            `${loudnormSegment},alimiter=limit=0.95[aout]`
          : `${mixInputs[0]}apad=whole_dur=${expectedDurationSeconds.toFixed(3)},atrim=0:${expectedDurationSeconds.toFixed(3)}` +
            `${loudnormSegment},alimiter=limit=0.95[aout]`;

      filterParts.push(aMixChain);

      args.push("-filter_complex", filterParts.join(";"));
      args.push("-map", "[vout]", "-map", "[aout]");

      // Safe encoder selection (only allow hardware encoder if actually detected, otherwise libx264)
      const requestedCodec = config.videoCodec;
      const useCodec =
        requestedCodec === "libx264" ||
        caps.availableVideoEncoders.includes(requestedCodec) ||
        caps.hardwareEncodersAvailable.includes(requestedCodec)
          ? requestedCodec
          : "libx264";

      args.push("-c:v", useCodec);
      if (useCodec === "libx264" || useCodec === "libx265") {
        args.push("-crf", String(config.crf), "-preset", config.preset);
      }
      args.push("-pix_fmt", config.pixelFormat);
      args.push("-c:a", "aac", "-b:a", config.audioBitrate, "-ar", "48000", "-ac", "2");
      args.push("-t", expectedDurationSeconds.toFixed(3));
      if (config.faststart) {
        args.push("-movflags", "+faststart");
      }
      args.push(tmpOutAbsPath);

      this.updateJobState({
        stage: "encoding",
        message: `Encoding MP4 via ${useCodec} (${config.width}x${config.height} @ ${config.fps}fps)...`,
        progressPercent: 5
      });

      await this.spawnFfmpeg(caps.ffmpegPath, args, expectedDurationSeconds);

      if (this.cancelRequested) {
        throw new Error("Video assembly was cancelled.");
      }

      this.updateJobState({
        stage: "validating",
        message: "Validating assembled MP4 with FFprobe...",
        progressPercent: 90
      });

      const ffprobeReport = await validateAssembledMp4({
        ffmpegPath: caps.ffmpegPath,
        ffprobePath: caps.ffprobePath,
        mp4Path: tmpOutAbsPath,
        expectedDurationSeconds
      });

      if (!ffprobeReport.valid) {
        throw new Error(
          `FFprobe validation failed for assembled MP4: ${ffprobeReport.error ?? "Invalid media streams"}`
        );
      }

      fs.mkdirSync(videoDir, { recursive: true });
      fs.copyFileSync(tmpOutAbsPath, finalAbsPath);

      // Export external subtitle copies alongside final MP4 if enabled
      const externalSubtitlesRelativePaths: string[] = [];
      if (config.subtitleStyle.exportExternalSubtitles) {
        if (validation.subtitlesSrtPath && fs.existsSync(validation.subtitlesSrtPath)) {
          const outSrtRel = path.join("11_video", "final_short.srt");
          fs.copyFileSync(validation.subtitlesSrtPath, path.join(project.workspacePath, outSrtRel));
          externalSubtitlesRelativePaths.push(outSrtRel);
        }
        if (validation.subtitlesVttPath && fs.existsSync(validation.subtitlesVttPath)) {
          const outVttRel = path.join("11_video", "final_short.vtt");
          fs.copyFileSync(validation.subtitlesVttPath, path.join(project.workspacePath, outVttRel));
          externalSubtitlesRelativePaths.push(outVttRel);
        }
      }

      // Optional lightweight preview proxy clip (540x960 fast preset)
      let previewMp4RelativePath: string | null = null;
      if (config.generatePreviewClip && !this.cancelRequested) {
        this.updateJobState({
          stage: "preview_proxy",
          message: "Generating lightweight preview clip...",
          progressPercent: 94
        });
        const previewRel = path.join("11_video", "final_short_preview.mp4");
        const previewAbs = path.join(project.workspacePath, previewRel);
        const proxyArgs = [
          "-y",
          "-hide_banner",
          "-progress",
          "pipe:1",
          "-nostats",
          "-i",
          finalAbsPath,
          "-vf",
          "scale=540:960:force_original_aspect_ratio=decrease,pad=540:960:(ow-iw)/2:(oh-ih)/2:color=0x0d0f12",
          "-c:v",
          "libx264",
          "-crf",
          "26",
          "-preset",
          "veryfast",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-movflags",
          "+faststart",
          previewAbs
        ];
        await this.spawnFfmpeg(caps.ffmpegPath, proxyArgs, expectedDurationSeconds);
        if (fs.existsSync(previewAbs) && fs.statSync(previewAbs).size > 0) {
          previewMp4RelativePath = previewRel;
        }
      }

      const audioCheck = await analyzeAudioLevels(
        caps.ffmpegPath,
        finalAbsPath,
        musicInputIdx !== null ? config.audioMix.musicVolume : null
      );

      const cmdMetaRel = path.join("11_video", "ffmpeg_command_metadata.json");
      this.writeJson(path.join(project.workspacePath, cmdMetaRel), {
        schemaVersion: "5.0.0",
        jobId,
        executable: caps.ffmpegPath,
        ffprobeExecutable: caps.ffprobePath,
        codecUsed: useCodec,
        args,
        executedAt: startedAt,
        completedAt: new Date().toISOString()
      });

      const report: VideoAssemblyReport = {
        schemaVersion: "5.0.0",
        projectId: project.id,
        jobId,
        generatedAt: new Date().toISOString(),
        jobDurationMs: Date.now() - startedMs,
        config,
        validation,
        ffprobe: ffprobeReport,
        audioCheck,
        outputMp4RelativePath: finalRelPath,
        previewMp4RelativePath,
        externalSubtitlesRelativePaths,
        commandMetadataRelativePath: cmdMetaRel
      };
      this.writeJson(path.join(videoDir, "assembly_report.json"), report);

      if (config.cleanupTempFiles) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }

      this.db.updateJob(jobId, "completed", null);
      this.logger.info("video:assembly", `Assembled verified MP4 "${finalRelPath}"`, {
        projectId: project.id,
        durationSeconds: ffprobeReport.durationSeconds,
        resolution: `${ffprobeReport.width}x${ffprobeReport.height}`,
        codec: ffprobeReport.videoCodec
      });

      this.updateJobState({
        status: "completed",
        stage: "complete",
        progressPercent: 100,
        currentSeconds: ffprobeReport.durationSeconds,
        totalSeconds: ffprobeReport.durationSeconds,
        message: `Assembled & verified ${outFileName} (${ffprobeReport.durationSeconds.toFixed(2)}s, ${ffprobeReport.width}x${ffprobeReport.height}).`,
        finishedAt: new Date().toISOString()
      });

      return report;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const finalStatus = this.cancelRequested ? "cancelled" : "failed";
      this.db.updateJob(jobId, finalStatus, msg.slice(0, 1000));
      this.logger.error("video:assembly", `Video assembly ${finalStatus}`, msg);
      this.updateJobState({
        status: finalStatus,
        stage: "error",
        error: finalStatus === "failed" ? msg : null,
        message:
          finalStatus === "cancelled" ? "Video assembly cancelled." : `Assembly failed: ${msg}`,
        finishedAt: new Date().toISOString()
      });
      throw error;
    } finally {
      this.activeChild = null;
      this.jobActive = false;
    }
  }

  async cancelAssembly(): Promise<void> {
    if (!this.jobActive && !this.activeChild) return;
    this.cancelRequested = true;
    const child = this.activeChild;
    if (!child) return;
    this.logger.info("video:assembly", "Cancelling active FFmpeg process");
    await terminateChildProcess(child, { graceMs: 1200 });
  }

  private spawnFfmpeg(
    ffmpegPath: string,
    args: string[],
    expectedDurationSeconds: number
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegPath, args, {
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        windowsHide: true
      });
      this.activeChild = child;
      let errBuf = "";
      let outBuf = "";

      child.stdout?.on("data", (chunk: Buffer) => {
        outBuf += chunk.toString("utf8");
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop() ?? "";
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (line.startsWith("out_time_us=")) {
            const us = Number.parseInt(line.slice("out_time_us=".length), 10);
            if (Number.isFinite(us) && us >= 0) {
              const sec = us / 1_000_000;
              const pct =
                expectedDurationSeconds > 0
                  ? Math.min(89, Math.max(5, Math.round((sec / expectedDurationSeconds) * 85) + 5))
                  : 50;
              this.updateJobState({
                currentSeconds: Number(sec.toFixed(2)),
                progressPercent: pct
              });
            }
          }
        }
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        errBuf = (errBuf + text).slice(-6000);
        for (const l of text.split(/\r?\n/)) {
          const t = l.trim();
          if (t) {
            this.updateJobState({
              logTail: [...this.jobState.logTail, t].slice(-40)
            });
          }
        }
      });

      child.on("error", (err) => {
        reject(err);
      });

      child.on("exit", (code, signal) => {
        if (this.cancelRequested) {
          reject(new Error("Video assembly was cancelled."));
          return;
        }
        if (code !== 0) {
          reject(
            new Error(
              errBuf.trim() || `FFmpeg exited with code ${code ?? "null"} (signal ${signal ?? "null"})`
            )
          );
          return;
        }
        resolve();
      });
    });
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

  private updateJobState(patch: Partial<VideoAssemblyJobState>): void {
    this.jobState = { ...this.jobState, ...patch };
    this.emitProgress(this.getJobState());
  }
}

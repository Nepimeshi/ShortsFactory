import { type ChildProcess, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "../system/atomicFile.js";
import { promisify } from "node:util";
import type {
  ChannelBrandingConfig,
  MetadataVersionItem,
  ProductionPackageV2,
  ProjectRecord,
  PublishingPackageDocument,
  ThumbnailConcept,
  ThumbnailGenerationConfig,
  ThumbnailProgress,
  ThumbnailProjectStatus,
  ThumbnailReport,
  ThumbnailVariationRecord,
  ThumbnailVersionItem,
  VideoAssemblyReport,
  YoutubeMetadataDocument
} from "../../shared/domainTypes.js";
import type { AntigravityAcpClient } from "../acp/client.js";
import { extractJsonFromResponse } from "../content/validators.js";
import { buildJsonRepairPrompt } from "../content/prompts.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import { probeMediaRaw, resolveFfmpegExecutable, resolveFfprobeExecutable } from "../video/ffprobeService.js";
import {
  buildThumbnailConceptPrompt,
  buildYoutubeMetadataPrompt
} from "./prompts.js";
import { composeThumbnailWithTypography, validateImageDimensions } from "./thumbnailRenderer.js";
import {
  createDefaultChannelBranding,
  createDefaultThumbnailConfig,
  getDimensionsForPreset
} from "./types.js";
import {
  factCheckMetadataAgainstResearch,
  validateThumbnailConceptsPayload,
  validateYoutubeMetadataPayload
} from "./validators.js";

const execFileAsync = promisify(execFile);

export class ThumbnailMetadataService {
  private activeChild: ChildProcess | null = null;
  private cancelRequested = false;
  private lastMetadataVersionMs = 0;
  private readonly brandingConfigPath: string;
  private readonly brandingAssetsDir: string;

  constructor(
    private readonly db: ShortsDatabase,
    private readonly projectManager: ProjectManager,
    private readonly acpClient: AntigravityAcpClient,
    private readonly logger: AppLogger,
    private readonly workspaceRoot: string,
    private readonly userDataDir: string,
    private readonly getBlenderPath: () => string,
    private readonly getFfmpegPath: () => string,
    private readonly emitProgress: (progress: ThumbnailProgress) => void
  ) {
    this.brandingAssetsDir = path.join(userDataDir, "branding");
    fs.mkdirSync(this.brandingAssetsDir, { recursive: true });
    this.brandingConfigPath = path.join(this.brandingAssetsDir, "branding_config.json");
  }

  getBranding(): ChannelBrandingConfig {
    const loaded = this.readJsonSafe<ChannelBrandingConfig>(this.brandingConfigPath);
    return loaded ? { ...createDefaultChannelBranding(), ...loaded } : createDefaultChannelBranding();
  }

  saveBranding(branding: ChannelBrandingConfig): ChannelBrandingConfig {
    const normalized: ChannelBrandingConfig = {
      ...createDefaultChannelBranding(),
      ...branding,
      channelName: branding.channelName.trim(),
      recurringBadgeText: branding.recurringBadgeText.trim(),
      updatedAt: new Date().toISOString()
    };
    this.writeJson(this.brandingConfigPath, normalized);
    return normalized;
  }

  async importBrandingLogo(sourceFilePath: string): Promise<ChannelBrandingConfig> {
    const resolved = path.resolve(sourceFilePath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`Logo image not found: ${sourceFilePath}`);
    }
    const ext = path.extname(resolved).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
      throw new Error("Logo must be a PNG, JPG, or WEBP image.");
    }
    const ffmpegPath = resolveFfmpegExecutable(this.getFfmpegPath());
    const ffprobePath = resolveFfprobeExecutable(ffmpegPath);
    const probed = await probeMediaRaw(ffprobePath, resolved);
    if (!probed.streams?.some((s) => s.codec_type === "video")) {
      throw new Error("Selected logo file is not a valid image.");
    }

    const dest = path.join(this.brandingAssetsDir, `channel_logo${ext}`);
    fs.copyFileSync(resolved, dest);
    const updated = { ...this.getBranding(), logoPath: dest };
    return this.saveBranding(updated);
  }

  getProjectStatus(projectId: string): ThumbnailProjectStatus {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const thumbDir = path.join(project.workspacePath, "12_thumbnail");
    const conceptsDir = path.join(thumbDir, "concepts");
    const metaDir = path.join(project.workspacePath, "09_metadata");

    const concepts: ThumbnailConcept[] = [];
    for (const num of [1, 2, 3]) {
      const c = this.readJsonSafe<ThumbnailConcept>(
        path.join(conceptsDir, `concept_0${num}.json`)
      );
      if (c) concepts.push(c);
    }

    const report = this.readJsonSafe<ThumbnailReport>(path.join(thumbDir, "thumbnail_report.json"));
    const branding = this.getBranding();
    const savedConfig =
      this.readJsonSafe<ThumbnailGenerationConfig>(path.join(thumbDir, "thumbnail_config.json")) ??
      createDefaultThumbnailConfig(project.id, branding);

    const rawMeta = this.readJsonSafe<YoutubeMetadataDocument>(
      path.join(metaDir, "metadata.json")
    );
    const metadata =
      rawMeta && rawMeta.schemaVersion === "6.0.0" ? rawMeta : null;

    const versionsDir = path.join(metaDir, "versions");
    const metadataVersions: MetadataVersionItem[] = [];
    if (fs.existsSync(versionsDir)) {
      for (const f of fs.readdirSync(versionsDir).sort().reverse()) {
        if (!f.endsWith(".json")) continue;
        const parsed = this.readJsonSafe<YoutubeMetadataDocument>(path.join(versionsDir, f));
        if (parsed) {
          metadataVersions.push({
            versionId: f.replace(/\.json$/, ""),
            relativePath: path.join("09_metadata", "versions", f),
            selectedTitle: parsed.selectedTitle,
            savedAt: parsed.updatedAt
          });
        }
      }
    }

    const publishingPackage = this.readJsonSafe<PublishingPackageDocument>(
      path.join(metaDir, "publishing_package.json")
    );

    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");
    const availableRenderedFrames: string[] = [];
    for (const sub of [path.join("10_renders", "previews"), path.join("10_renders", "frames")]) {
      const abs = path.join(project.workspacePath, sub);
      if (fs.existsSync(abs)) {
        for (const f of fs.readdirSync(abs).sort().slice(0, 30)) {
          if (/\.(png|jpg|jpeg)$/i.test(f)) {
            availableRenderedFrames.push(path.join(sub, f));
          }
        }
      }
    }

    const videoReport = this.readJsonSafe<VideoAssemblyReport>(
      path.join(project.workspacePath, "11_video", "assembly_report.json")
    );

    return {
      projectId: project.id,
      concepts,
      report,
      metadata,
      metadataVersions,
      publishingPackage,
      savedConfig: { ...savedConfig, projectId: project.id },
      branding,
      hasBlendFile: fs.existsSync(blendPath) && fs.statSync(blendPath).size > 0,
      availableRenderedFrames,
      hasResearch: Boolean(bundle.research),
      hasScript: Boolean(bundle.script),
      finalVideoRelativePath: videoReport?.outputMp4RelativePath ?? null
    };
  }

  async generateThumbnailConcepts(projectId: string): Promise<ThumbnailConcept[]> {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const prod =
      bundle.productionPackage ??
      this.readJsonSafe<ProductionPackageV2>(path.join(project.workspacePath, "production.json"));

    const narrationText = bundle.script?.fullNarrationText ?? prod?.narration.fullNarrationText ?? "";
    if (!narrationText && !prod && !bundle.idea) {
      throw new Error(
        "Project has no script, production.json, or idea context yet. Complete Phase 2 first."
      );
    }

    this.emitProgress({
      projectId: project.id,
      status: "running",
      stage: "concepts",
      message: "Antigravity Creative Director is designing 3 grounded thumbnail concepts...",
      current: 1,
      total: 2,
      error: null
    });

    try {
      const sessionId = await this.ensureSessionForCwd(
        project.id,
        project.workspacePath,
        `${project.name} — Thumbnail Concepts`
      );
      const status = this.getProjectStatus(project.id);
      const prompt = buildThumbnailConceptPrompt({
        projectName: project.name,
        topic: project.topic,
        category: project.category,
        narrationText,
        production: prod,
        research: bundle.research,
        availableFramesCount: status.availableRenderedFrames.length,
        hasFinalVideo: Boolean(status.finalVideoRelativePath),
        branding: status.branding
      });

      const concepts = await this.runValidatedPrompt(
        sessionId,
        prompt,
        "ThumbnailConceptSet",
        validateThumbnailConceptsPayload
      );

      const conceptsDir = path.join(project.workspacePath, "12_thumbnail", "concepts");
      fs.mkdirSync(conceptsDir, { recursive: true });
      for (const c of concepts) {
        this.writeJson(path.join(conceptsDir, `concept_0${c.conceptNumber}.json`), c);
      }

      this.emitProgress({
        projectId: project.id,
        status: "completed",
        stage: "concepts",
        message: "Generated 3 thumbnail concepts.",
        current: 2,
        total: 2,
        error: null
      });
      return concepts;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.emitProgress({
        projectId: project.id,
        status: "failed",
        stage: "concepts",
        message: msg,
        current: 0,
        total: 2,
        error: msg
      });
      throw error;
    }
  }

  async generateThumbnails(rawConfig: ThumbnailGenerationConfig): Promise<ThumbnailProjectStatus> {
    if (this.activeChild) {
      throw new Error("A thumbnail render is already running.");
    }
    const project = this.requireProject(rawConfig.projectId);
    const thumbDir = path.join(project.workspacePath, "12_thumbnail");
    const previewsDir = path.join(thumbDir, "previews");
    const versionsDir = path.join(thumbDir, "versions");
    const finalDir = path.join(thumbDir, "final");
    fs.mkdirSync(previewsDir, { recursive: true });
    fs.mkdirSync(versionsDir, { recursive: true });
    fs.mkdirSync(finalDir, { recursive: true });

    const branding = this.getBranding();
    const config: ThumbnailGenerationConfig = {
      ...createDefaultThumbnailConfig(project.id, branding),
      ...rawConfig,
      projectId: project.id
    };
    this.writeJson(path.join(thumbDir, "thumbnail_config.json"), config);

    const status = this.getProjectStatus(project.id);
    const selectedConcept =
      status.concepts.find((c) => c.conceptNumber === config.selectedConceptNumber) ??
      status.concepts[0] ??
      null;

    const headlineText = config.customHeadlineText.trim() || selectedConcept?.thumbnailTitle || project.name;
    const supportingText = config.customSupportingText.trim() || selectedConcept?.supportingText || "";
    const dims = getDimensionsForPreset(config.resolutionPreset);
    const ffmpegPath = resolveFfmpegExecutable(this.getFfmpegPath());
    const ffprobePath = resolveFfprobeExecutable(ffmpegPath);

    const prodPath = path.join(project.workspacePath, "production.json");
    const blendPath = path.join(project.workspacePath, "07_blender", "scene.blend");

    if (config.sourceMode === "blender_assets" && !fs.existsSync(prodPath)) {
      throw new Error(
        "production.json is missing. Build Phase 2 production package or switch Source Mode to Rendered Frame / Manual Import."
      );
    }
    if (
      config.sourceMode === "rendered_frame" &&
      (!config.renderedFrameRelativePath ||
        !fs.existsSync(path.join(project.workspacePath, config.renderedFrameRelativePath)))
    ) {
      throw new Error("Select an existing rendered frame PNG in 10_renders/ before generating.");
    }
    if (
      config.sourceMode === "manual_import" &&
      (!config.manualSourcePath || !fs.existsSync(config.manualSourcePath))
    ) {
      throw new Error("Select or import a source image before generating thumbnails.");
    }

    this.cancelRequested = false;
    const totalVariations = Math.max(1, Math.min(3, config.variationsCount));
    const variations: ThumbnailVariationRecord[] = [];
    const existingReport = this.readJsonSafe<ThumbnailReport>(path.join(thumbDir, "thumbnail_report.json"));
    const preservedVersions: ThumbnailVersionItem[] = existingReport?.versions ?? [];

    try {
      for (let v = 1; v <= totalVariations; v++) {
        if (this.cancelRequested) {
          throw new Error("Thumbnail generation cancelled.");
        }

        this.emitProgress({
          projectId: project.id,
          status: "running",
          stage: "render_variation",
          message: `Generating thumbnail variation ${v}/${totalVariations} (${dims.width}×${dims.height} CPU)...`,
          current: v,
          total: totalVariations,
          error: null
        });

        const rawRel = path.join("12_thumbnail", "previews", `thumbnail_0${v}_raw.png`);
        const rawAbs = path.join(project.workspacePath, rawRel);
        const outRel = path.join("12_thumbnail", "previews", `thumbnail_0${v}.png`);
        const outAbs = path.join(project.workspacePath, outRel);

        if (config.sourceMode === "blender_assets") {
          const thumbScript = path.join(this.workspaceRoot, "blender_engine", "thumbnail_builder.py");
          await this.spawnBlenderThumbnail([
            "--background",
            "--factory-startup",
            "--python-exit-code",
            "1",
            "--python",
            thumbScript,
            "--",
            "--production",
            prodPath,
            "--blend",
            fs.existsSync(blendPath) ? blendPath : "",
            "--output",
            rawAbs,
            "--width",
            String(dims.width),
            "--height",
            String(dims.height),
            "--samples",
            String(Math.max(4, Math.min(64, config.samples || 16))),
            "--variation",
            String(v),
            "--scene-number",
            String(selectedConcept?.targetSceneNumber ?? v),
            "--subject-name",
            selectedConcept?.mainSubject ?? "",
            "--lighting-preset",
            config.lightingPreset,
            "--accent-color",
            config.primaryColorHex,
            "--dof-fstop",
            String(config.dofFstop || 2.8)
          ]);
        } else if (config.sourceMode === "rendered_frame") {
          fs.copyFileSync(
            path.join(project.workspacePath, config.renderedFrameRelativePath!),
            rawAbs
          );
        } else {
          fs.copyFileSync(config.manualSourcePath!, rawAbs);
        }

        // Compose typography + branding overlay on variation PNG
        await composeThumbnailWithTypography({
          ffmpegPath,
          ffprobePath,
          rawImagePath: rawAbs,
          outputPngPath: outAbs,
          width: dims.width,
          height: dims.height,
          headlineText,
          supportingText,
          placement: config.textPlacement,
          fontFamily: config.fontFamily,
          primaryColorHex: config.primaryColorHex,
          textColorHex: config.textColorHex,
          outlineColorHex: config.outlineColorHex,
          textTreatment: config.textTreatment,
          contrastBoost: config.contrastBoost,
          branding
        });

        const checked = await validateImageDimensions({
          ffprobePath,
          imagePath: outAbs,
          expectedWidth: dims.width,
          expectedHeight: dims.height
        });
        if (!checked.valid) {
          throw new Error(`Variation ${v} failed output validation: ${checked.error}`);
        }

        // Preserve historical version snapshot
        const verStamp = Date.now();
        const verFile = `thumbnail_v${verStamp}_var0${v}.png`;
        const verRel = path.join("12_thumbnail", "versions", verFile);
        fs.copyFileSync(outAbs, path.join(project.workspacePath, verRel));
        preservedVersions.unshift({
          fileName: verFile,
          relativePath: verRel,
          format: "png",
          width: checked.width,
          height: checked.height,
          fileSizeBytes: checked.fileSizeBytes,
          createdAt: new Date().toISOString()
        });

        variations.push({
          variationIndex: v,
          conceptNumber: config.selectedConceptNumber,
          relativePath: outRel,
          rawRenderRelativePath: rawRel,
          width: checked.width,
          height: checked.height,
          aspectRatio: dims.aspectRatio,
          fileSizeBytes: checked.fileSizeBytes,
          format: "png",
          sourceMode: config.sourceMode,
          headlineText,
          supportingText,
          valid: checked.valid,
          validationError: checked.error,
          surfaceNote: dims.surfaceNote,
          createdAt: new Date().toISOString()
        });
      }

      // Auto-promote variation 1 into final/thumbnail.png and final/thumbnail.jpg cleanly
      const reportDraft: ThumbnailReport = {
        schemaVersion: "6.0.0",
        projectId: project.id,
        selectedVariationIndex: 1,
        finalJpgRelativePath: null,
        finalPngRelativePath: null,
        finalValidation: null,
        variations,
        versions: preservedVersions.slice(0, 30),
        generatedAt: new Date().toISOString()
      };
      this.writeJson(path.join(thumbDir, "thumbnail_report.json"), reportDraft);

      await this.selectFinalThumbnail({ projectId: project.id, variationIndex: 1 });

      this.emitProgress({
        projectId: project.id,
        status: "completed",
        stage: "complete",
        message: `Rendered & validated ${variations.length} thumbnail variation(s).`,
        current: totalVariations,
        total: totalVariations,
        error: null
      });

      return this.getProjectStatus(project.id);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.emitProgress({
        projectId: project.id,
        status: this.cancelRequested ? "cancelled" : "failed",
        stage: "error",
        message: msg,
        current: 0,
        total: totalVariations,
        error: this.cancelRequested ? null : msg
      });
      throw error;
    } finally {
      this.activeChild = null;
    }
  }

  async importManualSource(params: {
    projectId: string;
    sourceFilePath: string;
  }): Promise<ThumbnailProjectStatus> {
    const project = this.requireProject(params.projectId);
    const resolved = path.resolve(params.sourceFilePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Image file not found: ${params.sourceFilePath}`);
    }
    const ffmpegPath = resolveFfmpegExecutable(this.getFfmpegPath());
    const ffprobePath = resolveFfprobeExecutable(ffmpegPath);
    const raw = await probeMediaRaw(ffprobePath, resolved);
    if (!raw.streams?.some((s) => s.codec_type === "video")) {
      throw new Error("Selected file is not a valid image.");
    }

    const dest = path.join(
      project.workspacePath,
      "12_thumbnail",
      "imported_source" + path.extname(resolved).toLowerCase()
    );
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(resolved, dest);

    const status = this.getProjectStatus(project.id);
    const updatedCfg: ThumbnailGenerationConfig = {
      ...status.savedConfig,
      sourceMode: "manual_import",
      manualSourcePath: dest
    };
    this.writeJson(path.join(project.workspacePath, "12_thumbnail", "thumbnail_config.json"), updatedCfg);
    return this.getProjectStatus(project.id);
  }

  async selectFinalThumbnail(params: {
    projectId: string;
    variationIndex: number;
  }): Promise<ThumbnailProjectStatus> {
    const project = this.requireProject(params.projectId);
    const thumbDir = path.join(project.workspacePath, "12_thumbnail");
    const reportPath = path.join(thumbDir, "thumbnail_report.json");
    const report = this.readJsonSafe<ThumbnailReport>(reportPath);
    if (!report) {
      throw new Error("No generated thumbnails found yet.");
    }
    const chosen = report.variations.find((v) => v.variationIndex === params.variationIndex);
    if (!chosen) {
      throw new Error(`Thumbnail variation #${params.variationIndex} not found.`);
    }

    const srcAbs = path.join(project.workspacePath, chosen.relativePath);
    if (!fs.existsSync(srcAbs)) {
      throw new Error(`Thumbnail file missing on disk: ${chosen.relativePath}`);
    }

    const finalPngRel = path.join("12_thumbnail", "final", "thumbnail.png");
    const finalJpgRel = path.join("12_thumbnail", "final", "thumbnail.jpg");
    const finalPngAbs = path.join(project.workspacePath, finalPngRel);
    const finalJpgAbs = path.join(project.workspacePath, finalJpgRel);
    fs.mkdirSync(path.dirname(finalPngAbs), { recursive: true });
    fs.copyFileSync(srcAbs, finalPngAbs);

    const ffmpegPath = resolveFfmpegExecutable(this.getFfmpegPath());
    const ffprobePath = resolveFfprobeExecutable(ffmpegPath);
    await execFileAsync(
      ffmpegPath,
      ["-y", "-hide_banner", "-i", finalPngAbs, "-q:v", "2", finalJpgAbs],
      { timeout: 15000 }
    );

    const pngCheck = await validateImageDimensions({
      ffprobePath,
      imagePath: finalPngAbs,
      expectedWidth: chosen.width,
      expectedHeight: chosen.height
    });
    const jpgCheck = await validateImageDimensions({
      ffprobePath,
      imagePath: finalJpgAbs,
      expectedWidth: chosen.width,
      expectedHeight: chosen.height
    });
    if (!pngCheck.valid || !jpgCheck.valid) {
      throw new Error(pngCheck.error ?? jpgCheck.error ?? "Final thumbnail validation failed.");
    }

    const updatedReport: ThumbnailReport = {
      ...report,
      selectedVariationIndex: chosen.variationIndex,
      finalPngRelativePath: finalPngRel,
      finalJpgRelativePath: finalJpgRel,
      finalValidation: {
        valid: true,
        width: jpgCheck.width,
        height: jpgCheck.height,
        aspectRatio: chosen.aspectRatio,
        pngBytes: pngCheck.fileSizeBytes,
        jpgBytes: jpgCheck.fileSizeBytes,
        error: null
      }
    };
    this.writeJson(reportPath, updatedReport);
    return this.getProjectStatus(project.id);
  }

  async generateYoutubeMetadata(params: {
    projectId: string;
    field?: "all" | "titles" | "description" | "hashtags" | "tags" | "pinnedComment" | "promotionalDescription";
    existingDraft?: YoutubeMetadataDocument | null;
  }): Promise<ThumbnailProjectStatus> {
    const project = this.requireProject(params.projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const prod =
      bundle.productionPackage ??
      this.readJsonSafe<ProductionPackageV2>(path.join(project.workspacePath, "production.json"));
    const narrationText = bundle.script?.fullNarrationText ?? prod?.narration.fullNarrationText ?? "";
    if (!narrationText && !prod) {
      throw new Error("Script or production.json required before generating YouTube metadata.");
    }

    const currentStatus = this.getProjectStatus(project.id);
    const draft = params.existingDraft ?? currentStatus.metadata;

    this.emitProgress({
      projectId: project.id,
      status: "running",
      stage: "metadata",
      message: "Generating research-grounded YouTube metadata via Antigravity ACP...",
      current: 1,
      total: 2,
      error: null
    });

    try {
      const sessionId = await this.ensureSessionForCwd(
        project.id,
        project.workspacePath,
        `${project.name} — YouTube Metadata`
      );
      const prompt = buildYoutubeMetadataPrompt({
        projectName: project.name,
        topic: project.topic,
        category: project.category,
        narrationText,
        research: bundle.research,
        targetField: params.field,
        existingDraft: draft,
        branding: currentStatus.branding
      });

      const generated = await this.runValidatedPrompt(
        sessionId,
        prompt,
        "YoutubeMetadataDocument",
        (parsed) =>
          validateYoutubeMetadataPayload({
            raw: parsed,
            research: bundle.research,
            script: bundle.script,
            branding: currentStatus.branding
          })
      );

      // Preserve untouched fields if regenerating only one specific field!
      let finalDoc = generated;
      if (params.field && params.field !== "all" && draft) {
        finalDoc = {
          ...draft,
          titleOptions: params.field === "titles" ? generated.titleOptions : draft.titleOptions,
          selectedTitle: params.field === "titles" ? generated.selectedTitle : draft.selectedTitle,
          description: params.field === "description" ? generated.description : draft.description,
          hashtags: params.field === "hashtags" ? generated.hashtags : draft.hashtags,
          tags: params.field === "tags" ? generated.tags : draft.tags,
          pinnedComment:
            params.field === "pinnedComment" ? generated.pinnedComment : draft.pinnedComment,
          promotionalDescription:
            params.field === "promotionalDescription"
              ? generated.promotionalDescription
              : draft.promotionalDescription,
          factCheckReport: generated.factCheckReport,
          brandingSnapshot: currentStatus.branding,
          updatedAt: new Date().toISOString()
        };
      }

      this.persistYoutubeMetadata(project, finalDoc);

      this.emitProgress({
        projectId: project.id,
        status: "completed",
        stage: "metadata",
        message: "YouTube metadata validated and saved to 09_metadata/.",
        current: 2,
        total: 2,
        error: null
      });
      return this.getProjectStatus(project.id);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.emitProgress({
        projectId: project.id,
        status: "failed",
        stage: "metadata",
        message: msg,
        current: 0,
        total: 2,
        error: msg
      });
      throw error;
    }
  }

  saveYoutubeMetadata(
    projectId: string,
    draft: YoutubeMetadataDocument
  ): ThumbnailProjectStatus {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const branding = this.getBranding();
    const validated = validateYoutubeMetadataPayload({
      raw: draft,
      research: bundle.research,
      script: bundle.script,
      branding
    });
    this.persistYoutubeMetadata(project, validated);
    return this.getProjectStatus(project.id);
  }

  restoreMetadataVersion(projectId: string, versionId: string): ThumbnailProjectStatus {
    const project = this.requireProject(projectId);
    const versionAbs = path.join(project.workspacePath, "09_metadata", "versions", `${versionId}.json`);
    if (!fs.existsSync(versionAbs)) {
      throw new Error(`Metadata version "${versionId}" not found.`);
    }
    const loaded = this.readJsonSafe<YoutubeMetadataDocument>(versionAbs);
    if (!loaded) {
      throw new Error(`Failed to parse metadata version "${versionId}".`);
    }
    this.persistYoutubeMetadata(project, { ...loaded, updatedAt: new Date().toISOString() }, false);
    return this.getProjectStatus(project.id);
  }

  savePublishingPackage(projectId: string): PublishingPackageDocument {
    const project = this.requireProject(projectId);
    const status = this.getProjectStatus(project.id);
    const bundle = this.db.getProjectContentBundle(project);

    if (!status.metadata) {
      throw new Error("Generate and validate YouTube metadata before saving publishing package.");
    }
    if (!status.report?.finalJpgRelativePath && !status.report?.finalPngRelativePath) {
      throw new Error("Generate and select a final thumbnail before saving publishing package.");
    }

    const errors: string[] = [];
    const checkExist = (rel: string | null, label: string) => {
      if (rel && !fs.existsSync(path.join(project.workspacePath, rel))) {
        errors.push(`${label} missing on disk: ${rel}`);
      }
    };
    checkExist(status.report.finalJpgRelativePath, "Final thumbnail JPG");
    checkExist(status.report.finalPngRelativePath, "Final thumbnail PNG");

    const videoReport = this.readJsonSafe<VideoAssemblyReport>(
      path.join(project.workspacePath, "11_video", "assembly_report.json")
    );
    const videoRel = videoReport?.outputMp4RelativePath ?? null;
    if (videoRel) checkExist(videoRel, "Final assembled MP4");

    const now = new Date().toISOString();
    const notes = [
      `Research grounding checked (${status.metadata.factCheckReport.checkedSourcesCount} sources).`,
      videoRel ? "Phase 5 MP4 video attached." : "Phase 5 MP4 video not assembled yet (optional until Phase 8 upload).",
      "Phase 6 only prepares this package locally — automatic YouTube uploading belongs to Phase 8."
    ];
    if (status.metadata.factCheckReport.warnings.length > 0) {
      notes.push(...status.metadata.factCheckReport.warnings);
    }

    const pkg: PublishingPackageDocument = {
      schemaVersion: "6.0.0",
      projectId: project.id,
      projectName: project.name,
      finalTitle: status.metadata.selectedTitle,
      description: status.metadata.description,
      hashtags: status.metadata.hashtags,
      tags: status.metadata.tags,
      pinnedComment: status.metadata.pinnedComment,
      promotionalDescription: status.metadata.promotionalDescription,
      thumbnailJpgRelativePath: status.report.finalJpgRelativePath,
      thumbnailPngRelativePath: status.report.finalPngRelativePath,
      thumbnailDimensions: status.report.finalValidation
        ? {
            width: status.report.finalValidation.width,
            height: status.report.finalValidation.height
          }
        : null,
      videoRelativePath: videoRel,
      videoDurationSeconds: videoReport?.ffprobe.durationSeconds ?? null,
      researchReferences: bundle.research?.sources ?? [],
      channelBranding: status.branding,
      publishingNotes: notes,
      validationPassed: errors.length === 0,
      validationErrors: errors,
      createdAt: status.publishingPackage?.createdAt ?? now,
      updatedAt: now
    };

    if (errors.length > 0) {
      throw new Error(`Publishing package validation failed: ${errors.join("; ")}`);
    }

    this.writeJson(path.join(project.workspacePath, "09_metadata", "publishing_package.json"), pkg);
    this.writeJson(path.join(project.workspacePath, "publishing_package.json"), pkg);
    this.logger.info("publishing:package", `Saved unified Phase 6 publishing package for "${project.name}"`);
    return pkg;
  }

  async cancelGeneration(): Promise<void> {
    if (!this.activeChild) return;
    this.cancelRequested = true;
    const child = this.activeChild;
    child.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try {
          if (child.exitCode === null) child.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve();
      }, 1000);
      child.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  private persistYoutubeMetadata(
    project: ProjectRecord,
    doc: YoutubeMetadataDocument,
    saveVersion = true
  ): void {
    const metaDir = path.join(project.workspacePath, "09_metadata");
    const versionsDir = path.join(metaDir, "versions");
    fs.mkdirSync(versionsDir, { recursive: true });

    // Archive existing metadata before overwriting
    if (saveVersion && fs.existsSync(path.join(metaDir, "metadata.json"))) {
      const existing = this.readJsonSafe<YoutubeMetadataDocument>(path.join(metaDir, "metadata.json"));
      if (existing && existing.schemaVersion === "6.0.0") {
        this.lastMetadataVersionMs = Math.max(Date.now(), this.lastMetadataVersionMs + 1);
        const verId = `meta_v${this.lastMetadataVersionMs}`;
        this.writeJson(path.join(versionsDir, `${verId}.json`), existing);
      }
    }

    this.writeJson(path.join(metaDir, "metadata.json"), doc);
    this.writeJson(path.join(metaDir, "title_options.json"), doc.titleOptions);
    fs.writeFileSync(path.join(metaDir, "description.txt"), doc.description, "utf8");
    fs.writeFileSync(path.join(metaDir, "hashtags.txt"), doc.hashtags.join(" "), "utf8");
    fs.writeFileSync(path.join(metaDir, "tags.txt"), doc.tags.join(", "), "utf8");
    fs.writeFileSync(path.join(metaDir, "pinned_comment.txt"), doc.pinnedComment, "utf8");

    if (saveVersion) {
      this.lastMetadataVersionMs = Math.max(Date.now(), this.lastMetadataVersionMs + 1);
      const verId = `meta_v${this.lastMetadataVersionMs}`;
      this.writeJson(path.join(versionsDir, `${verId}.json`), doc);
    }
  }

  private spawnBlenderThumbnail(args: string[]): Promise<void> {
    const blenderPath = this.getBlenderPath();
    return new Promise<void>((resolve, reject) => {
      const child = spawn(blenderPath, args, {
        cwd: this.workspaceRoot,
        stdio: ["ignore", "pipe", "pipe"]
      });
      this.activeChild = child;
      let errBuf = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        errBuf = (errBuf + chunk.toString("utf8")).slice(-3000);
      });
      child.on("error", reject);
      child.on("exit", (code) => {
        this.activeChild = null;
        if (this.cancelRequested) {
          reject(new Error("Thumbnail generation cancelled."));
          return;
        }
        if (code !== 0) {
          reject(new Error(errBuf.trim() || `Blender thumbnail renderer exited with code ${code}`));
          return;
        }
        resolve();
      });
    });
  }

  private async ensureSessionForCwd(
    projectId: string | null,
    cwd: string,
    title: string
  ): Promise<string> {
    if (this.acpClient.getStatus().status !== "connected") {
      await this.acpClient.connect();
    }
    const { session } = await this.acpClient.createSession({ projectId, cwd, title });
    return session.id;
  }

  private async runValidatedPrompt<T>(
    sessionId: string,
    prompt: string,
    schemaName: string,
    validateFn: (parsed: unknown) => T
  ): Promise<T> {
    const first = await this.acpClient.sendPrompt(sessionId, prompt);
    if (!first.assistantText.trim()) {
      throw new Error(`Antigravity returned no content for ${schemaName}.`);
    }
    try {
      return validateFn(extractJsonFromResponse(first.assistantText));
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const repair = await this.acpClient.sendPrompt(
        sessionId,
        buildJsonRepairPrompt(schemaName, first.assistantText, errMsg)
      );
      return validateFn(extractJsonFromResponse(repair.assistantText));
    }
  }

  private requireProject(projectId: string): ProjectRecord {
    const project = this.projectManager.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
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
    writeJsonAtomic(filePath, data);
  }
}

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  AnimationBlueprintDocument,
  AssetRegistryDocument,
  BlueprintValidationReport,
  ContentGenerationProgress,
  IdeaItem,
  NarrationScript,
  ProductionPackageV2,
  ProjectContentBundle,
  ProjectDirectoryEntry,
  ProjectRecord,
  ResearchReport,
  StoryboardDocument,
  VisualStyleBible,
  VisualStylePreset
} from "../../shared/domainTypes.js";
import type { GenerateIdeasInput, GenerateScriptInput } from "../../shared/ipcTypes.js";
import type { AntigravityAcpClient } from "../acp/client.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import {
  attachDirectorArtifactsToProductionPackage,
  buildAnimationDirectorPrompt,
  buildAssetRegistryFromStoryboard,
  createStyleBibleFromPreset,
  mergeStylePresets,
  parseAndValidateDirectorResponse,
  selectDefaultStylePresetForCategory,
  synthesizeAnimationBlueprintFromStoryboard,
  validateAnimationBlueprint
} from "./animationDirector.js";
import {
  buildIdeaGenerationPrompt,
  buildJsonRepairPrompt,
  buildResearchPrompt,
  buildScriptPrompt,
  buildStoryboardPrompt
} from "./prompts.js";
import {
  buildAndValidateProductionPackage,
  extractJsonFromResponse,
  validateIdeasPayload,
  validateProductionPackage,
  validateResearchPayload,
  validateScriptPayload,
  validateStoryboardPayload
} from "./validators.js";

export class AiContentService {
  constructor(
    private readonly db: ShortsDatabase,
    private readonly projectManager: ProjectManager,
    private readonly acpClient: AntigravityAcpClient,
    private readonly logger: AppLogger,
    private readonly getProjectsRootDir: () => string,
    private readonly emitProgress: (progress: ContentGenerationProgress) => void
  ) {}

  listIdeas(): IdeaItem[] {
    return this.db.listIdeas();
  }

  getProjectBundle(projectId: string): ProjectContentBundle {
    const project = this.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    return this.db.getProjectContentBundle(project);
  }

  async generateIdeas(input: GenerateIdeasInput): Promise<IdeaItem[]> {
    const count = Math.max(5, Math.min(10, Math.round(input.count || 6)));
    const targetDurationSeconds = Math.max(15, Math.min(90, Math.round(input.targetDurationSeconds || 40)));
    const category = input.category.trim() || "Science";

    this.emitProgress({
      stage: "ideas",
      status: "running",
      message: `Generating ${count} distinct ${category} Short ideas via Antigravity...`
    });

    try {
      const existingTitles = this.db.listIdeas().map((i) => i.title);
      const rootDir = path.resolve(this.getProjectsRootDir());
      fs.mkdirSync(rootDir, { recursive: true });

      const sessionId = await this.ensureSessionForCwd(null, rootDir, "Idea Discovery");
      const prompt = buildIdeaGenerationPrompt(
        { ...input, count, targetDurationSeconds, category },
        existingTitles
      );

      const ideas = await this.runValidatedPrompt(sessionId, prompt, "IdeaList", (parsed) =>
        validateIdeasPayload(parsed, category, targetDurationSeconds)
      );

      this.db.saveIdeas(ideas);
      this.logger.info("content:ideas", `Generated ${ideas.length} ideas in category "${category}"`);
      this.emitProgress({
        stage: "ideas",
        status: "completed",
        message: `Generated ${ideas.length} validated Short ideas.`
      });

      return ideas;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error("content:ideas", "Idea generation failed", error);
      this.emitProgress({
        stage: "ideas",
        status: "failed",
        message: msg
      });
      throw error;
    }
  }

  developIdeaToProject(ideaId: string): {
    project: ProjectRecord;
    structure: ProjectDirectoryEntry[];
    bundle: ProjectContentBundle;
  } {
    const idea = this.db.getIdea(ideaId);
    if (!idea) {
      throw new Error(`Idea not found: ${ideaId}`);
    }

    if (idea.selectedProjectId) {
      const existing = this.projectManager.getProject(idea.selectedProjectId);
      if (existing) {
        this.projectManager.ensureProjectDirectories(existing);
        return {
          project: existing,
          structure: this.projectManager.getProjectStructure(existing.id),
          bundle: this.db.getProjectContentBundle(existing)
        };
      }
    }

    const project = this.projectManager.createProject({
      name: idea.title,
      topic: `${idea.summary} — Hook: ${idea.openingHook}`,
      category: idea.category,
      notes: `Visual Concept: ${idea.visualConcept}\nTarget Duration: ${idea.targetDurationSeconds}s\nStorytelling Score: ${idea.storytellingPotentialScore}/100`
    });

    const linkedIdea: IdeaItem = { ...idea, selectedProjectId: project.id };
    this.db.markIdeaDeveloped(idea.id, project.id);
    this.db.saveProjectArtifact(project.id, "idea", linkedIdea);
    this.writeJsonFile(path.join(project.workspacePath, "02_idea", "idea.json"), linkedIdea);

    const structure = this.projectManager.getProjectStructure(project.id);
    const bundle = this.db.getProjectContentBundle(project);

    this.logger.info("content:idea", `Developed idea "${idea.title}" into project ${project.slug}`);
    return { project, structure, bundle };
  }

  async runResearch(projectId: string): Promise<ResearchReport> {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);

    this.emitProgress({
      stage: "research",
      status: "running",
      projectId,
      message: "Antigravity is verifying factual claims and gathering authoritative sources..."
    });

    try {
      const sessionId = await this.ensureSessionForCwd(
        project.id,
        project.workspacePath,
        `${project.name} — Research`
      );

      const prompt = buildResearchPrompt({
        topic: project.topic,
        category: project.category,
        claimsToVerify: bundle.idea?.keyClaimsToVerify ?? []
      });

      const report = await this.runValidatedPrompt(sessionId, prompt, "ResearchReport", (parsed) =>
        validateResearchPayload(parsed, bundle.idea?.id ?? project.id, project.topic)
      );

      this.db.saveProjectArtifact(project.id, "research", report);
      this.writeJsonFile(path.join(project.workspacePath, "01_research", "research.json"), report);
      this.projectManager.updateProject({ id: project.id, status: "active" });

      this.logger.info("content:research", `Saved research report (${report.researchStatus})`, {
        projectId,
        sources: report.sources.length,
        claims: report.claims.length
      });

      this.emitProgress({
        stage: "research",
        status: "completed",
        projectId,
        message: `Research complete (${report.sources.length} sources, ${report.claims.length} claims).`
      });

      return report;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error("content:research", "Research failed", error);
      this.emitProgress({
        stage: "research",
        status: "failed",
        projectId,
        message: msg
      });
      throw error;
    }
  }

  async generateScript(input: GenerateScriptInput): Promise<NarrationScript> {
    const project = this.requireProject(input.projectId);
    const bundle = this.db.getProjectContentBundle(project);
    if (!bundle.research) {
      throw new Error("Run factual research for this project before generating the narration script.");
    }

    const targetDurationSeconds = Math.max(
      15,
      Math.min(90, Math.round(input.targetDurationSeconds || bundle.idea?.targetDurationSeconds || 40))
    );

    this.emitProgress({
      stage: "script",
      status: "running",
      projectId: project.id,
      message: `Generating ${targetDurationSeconds}s narration script...`
    });

    try {
      const sessionId = await this.ensureSessionForCwd(
        project.id,
        project.workspacePath,
        `${project.name} — Script`
      );

      const prompt = buildScriptPrompt({
        title: project.name,
        topic: project.topic,
        category: project.category,
        idea: bundle.idea,
        research: bundle.research,
        input: { ...input, targetDurationSeconds }
      });

      const script = await this.runValidatedPrompt(
        sessionId,
        prompt,
        "NarrationScript",
        (parsed) => validateScriptPayload(parsed, targetDurationSeconds)
      );

      this.persistScript(project, script);

      this.emitProgress({
        stage: "script",
        status: "completed",
        projectId: project.id,
        message: `Script generated (${script.sections.length} sections, ~${script.estimatedDurationSeconds}s).`
      });

      return script;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error("content:script", "Script generation failed", error);
      this.emitProgress({
        stage: "script",
        status: "failed",
        projectId: project.id,
        message: msg
      });
      throw error;
    }
  }

  saveScript(projectId: string, script: NarrationScript): NarrationScript {
    const project = this.requireProject(projectId);
    const validated = validateScriptPayload(script, script.targetDurationSeconds);
    this.persistScript(project, validated);

    // Rebuild production.json if storyboard already exists
    const bundle = this.db.getProjectContentBundle(project);
    if (bundle.research && bundle.storyboard) {
      this.buildAndSavePackageInternal(project, {
        ...bundle,
        script: validated
      });
    }
    return validated;
  }

  async generateStoryboard(projectId: string): Promise<StoryboardDocument> {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    if (!bundle.script) {
      throw new Error("Generate or save a narration script before creating the storyboard.");
    }

    this.emitProgress({
      stage: "storyboard",
      status: "running",
      projectId,
      message: "Generating 3D Blender-ready visual storyboard..."
    });

    try {
      const sessionId = await this.ensureSessionForCwd(
        project.id,
        project.workspacePath,
        `${project.name} — Storyboard`
      );

      const prompt = buildStoryboardPrompt({
        title: project.name,
        topic: project.topic,
        category: project.category,
        script: bundle.script
      });

      const storyboard = await this.runValidatedPrompt(
        sessionId,
        prompt,
        "StoryboardDocument",
        (parsed) => validateStoryboardPayload(parsed)
      );

      this.persistStoryboard(project, storyboard);

      if (bundle.research) {
        this.buildAndSavePackageInternal(project, {
          ...bundle,
          storyboard
        });
      }

      this.emitProgress({
        stage: "storyboard",
        status: "completed",
        projectId,
        message: `Storyboard ready (${storyboard.scenes.length} Blender scenes) & production.json exported.`
      });

      return storyboard;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error("content:storyboard", "Storyboard generation failed", error);
      this.emitProgress({
        stage: "storyboard",
        status: "failed",
        projectId,
        message: msg
      });
      throw error;
    }
  }

  saveStoryboard(projectId: string, storyboard: StoryboardDocument): StoryboardDocument {
    const project = this.requireProject(projectId);
    const validated = validateStoryboardPayload(storyboard);
    this.persistStoryboard(project, validated);

    const bundle = this.db.getProjectContentBundle(project);
    if (bundle.research && bundle.script) {
      this.buildAndSavePackageInternal(project, {
        ...bundle,
        storyboard: validated
      });
    }
    return validated;
  }

  buildProductionPackage(projectId: string): ProductionPackageV2 {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    return this.buildAndSavePackageInternal(project, bundle);
  }

  listVisualStylePresets(): VisualStylePreset[] {
    return mergeStylePresets(this.db.getCustomVisualStylePresets());
  }

  saveVisualStylePreset(preset: VisualStylePreset): VisualStylePreset[] {
    if (!preset.id?.trim() || !preset.presetName?.trim()) {
      throw new Error("Visual style preset requires non-empty id and presetName.");
    }
    const existing = this.db.getCustomVisualStylePresets().filter((p) => p.id !== preset.id);
    const saved: VisualStylePreset = {
      ...preset,
      id: preset.id.trim(),
      presetId: preset.id.trim(),
      presetName: preset.presetName.trim(),
      isBuiltIn: false,
      schemaVersion: "1.0.0",
      updatedAt: new Date().toISOString()
    };
    this.db.saveCustomVisualStylePresets([...existing, saved]);
    this.logger.info("content:style-preset", `Saved visual style preset "${saved.presetName}"`, {
      id: saved.id
    });
    return this.listVisualStylePresets();
  }

  deleteVisualStylePreset(presetId: string): VisualStylePreset[] {
    const existing = this.db.getCustomVisualStylePresets();
    const filtered = existing.filter((p) => p.id !== presetId);
    this.db.saveCustomVisualStylePresets(filtered);
    return this.listVisualStylePresets();
  }

  saveVisualStyleBible(projectId: string, styleBible: VisualStyleBible): VisualStyleBible {
    const project = this.requireProject(projectId);
    const normalized: VisualStyleBible = {
      ...styleBible,
      schemaVersion: "1.0.0",
      updatedAt: new Date().toISOString()
    };
    this.persistVisualStyleBible(project, normalized);

    const bundle = this.db.getProjectContentBundle(project);
    if (bundle.research && bundle.script && bundle.storyboard) {
      this.buildAndSavePackageInternal(project, {
        ...bundle,
        visualStyleBible: normalized
      });
    }
    return normalized;
  }

  saveAssetRegistry(projectId: string, registry: AssetRegistryDocument): AssetRegistryDocument {
    const project = this.requireProject(projectId);
    const normalized: AssetRegistryDocument = {
      ...registry,
      schemaVersion: "1.0.0",
      projectId: project.id,
      updatedAt: new Date().toISOString()
    };
    this.persistAssetRegistry(project, normalized);

    const bundle = this.db.getProjectContentBundle(project);
    let updatedBlueprint = bundle.animationBlueprint ?? null;
    if (updatedBlueprint) {
      updatedBlueprint = {
        ...updatedBlueprint,
        validation: validateAnimationBlueprint({
          blueprint: updatedBlueprint,
          assetRegistry: normalized,
          styleBible: bundle.visualStyleBible ?? null
        }),
        updatedAt: new Date().toISOString()
      };
      this.persistAnimationBlueprint(project, updatedBlueprint);
    }

    if (bundle.research && bundle.script && bundle.storyboard) {
      this.buildAndSavePackageInternal(project, {
        ...bundle,
        assetRegistry: normalized,
        animationBlueprint: updatedBlueprint
      });
    }
    return normalized;
  }

  async generateAnimationBlueprint(input: {
    projectId: string;
    stylePresetId?: string | null;
    useAi?: boolean;
  }): Promise<{
    blueprint: AnimationBlueprintDocument;
    styleBible: VisualStyleBible;
    assetRegistry: AssetRegistryDocument;
  }> {
    const project = this.requireProject(input.projectId);
    const bundle = this.db.getProjectContentBundle(project);
    if (!bundle.storyboard || bundle.storyboard.scenes.length === 0) {
      throw new Error(
        "Generate or save a storyboard before running the AI Animation Director."
      );
    }

    this.emitProgress({
      stage: "blueprint",
      status: "running",
      projectId: project.id,
      message: "AI Animation Director is building frame-accurate shot plans, style bible, and persistent asset registry..."
    });

    try {
      const presets = this.listVisualStylePresets();
      let styleBible: VisualStyleBible;
      if (input.stylePresetId) {
        const chosen = presets.find((p) => p.id === input.stylePresetId);
        if (!chosen) {
          throw new Error(`Visual style preset not found: ${input.stylePresetId}`);
        }
        styleBible = createStyleBibleFromPreset(chosen);
      } else if (bundle.visualStyleBible) {
        styleBible = bundle.visualStyleBible;
      } else {
        styleBible = createStyleBibleFromPreset(
          selectDefaultStylePresetForCategory(project.category, presets)
        );
      }

      const assetRegistry = buildAssetRegistryFromStoryboard({
        projectId: project.id,
        storyboard: bundle.storyboard,
        existingRegistry: bundle.assetRegistry
      });

      const fps = bundle.productionPackage?.renderingSettings.fps ?? 30;
      let blueprint: AnimationBlueprintDocument;

      if (input.useAi === false || !bundle.script) {
        blueprint = synthesizeAnimationBlueprintFromStoryboard({
          project,
          storyboard: bundle.storyboard,
          research: bundle.research,
          styleBible,
          assetRegistry,
          fps,
          approvalStatus: "draft"
        });
      } else {
        const sessionId = await this.ensureSessionForCwd(
          project.id,
          project.workspacePath,
          `${project.name} — Animation Director`
        );
        const prompt = buildAnimationDirectorPrompt({
          project,
          script: bundle.script,
          storyboard: bundle.storyboard,
          research: bundle.research,
          styleBible,
          assetRegistry,
          fps
        });
        blueprint = await this.runValidatedPrompt(
          sessionId,
          prompt,
          "AnimationBlueprintDocument",
          (parsed) =>
            parseAndValidateDirectorResponse({
              rawParsed: parsed,
              project,
              storyboard: bundle.storyboard!,
              research: bundle.research,
              styleBible,
              assetRegistry,
              fps
            })
        );
      }

      this.persistVisualStyleBible(project, styleBible);
      this.persistAssetRegistry(project, assetRegistry);
      this.persistAnimationBlueprint(project, blueprint);

      if (bundle.research && bundle.script) {
        this.buildAndSavePackageInternal(project, {
          ...bundle,
          visualStyleBible: styleBible,
          assetRegistry,
          animationBlueprint: blueprint
        });
      }

      this.emitProgress({
        stage: "blueprint",
        status: "completed",
        projectId: project.id,
        message: `Animation Blueprint ready (${blueprint.shots.length} shots, ${assetRegistry.assets.length} persistent assets).`
      });

      return { blueprint, styleBible, assetRegistry };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error("content:blueprint", "Animation blueprint generation failed", error);
      this.emitProgress({
        stage: "blueprint",
        status: "failed",
        projectId: project.id,
        message: msg
      });
      throw error;
    }
  }

  saveAnimationBlueprint(
    projectId: string,
    blueprint: AnimationBlueprintDocument
  ): AnimationBlueprintDocument {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    const validation = validateAnimationBlueprint({
      blueprint,
      assetRegistry: bundle.assetRegistry ?? null,
      styleBible: bundle.visualStyleBible ?? null
    });

    const now = new Date().toISOString();
    const totalFrames = blueprint.shots.reduce((m, s) => Math.max(m, s.endFrame), 1);
    const totalDurationSeconds = Number(
      blueprint.shots.reduce((sum, s) => sum + (Number(s.durationSeconds) || 0), 0).toFixed(2)
    );

    const normalized: AnimationBlueprintDocument = {
      ...blueprint,
      schemaVersion: "1.0.0",
      projectId: project.id,
      totalFrames,
      totalDurationSeconds,
      approvalStatus: validation.valid ? blueprint.approvalStatus : "draft",
      approvedAt: validation.valid ? blueprint.approvedAt : null,
      validation,
      updatedAt: now
    };

    this.persistAnimationBlueprint(project, normalized);

    if (bundle.research && bundle.script && bundle.storyboard) {
      this.buildAndSavePackageInternal(project, {
        ...bundle,
        animationBlueprint: normalized
      });
    }
    return normalized;
  }

  approveAnimationBlueprint(
    projectId: string,
    approved: boolean
  ): AnimationBlueprintDocument {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    if (!bundle.animationBlueprint) {
      throw new Error("Generate an Animation Blueprint before approving it.");
    }

    const validation = validateAnimationBlueprint({
      blueprint: bundle.animationBlueprint,
      assetRegistry: bundle.assetRegistry ?? null,
      styleBible: bundle.visualStyleBible ?? null
    });

    if (approved && !validation.valid) {
      throw new Error(
        `Cannot approve Animation Blueprint with validation errors:\n${validation.errors
          .map((e) => `- [${e.code}] ${e.message}`)
          .join("\n")}`
      );
    }

    const now = new Date().toISOString();
    const updated: AnimationBlueprintDocument = {
      ...bundle.animationBlueprint,
      approvalStatus: approved ? "approved" : "draft",
      approvedAt: approved ? now : null,
      validation,
      updatedAt: now
    };

    this.persistAnimationBlueprint(project, updated);
    if (bundle.research && bundle.script && bundle.storyboard) {
      this.buildAndSavePackageInternal(project, {
        ...bundle,
        animationBlueprint: updated
      });
    }
    return updated;
  }

  validateAnimationBlueprintForProject(projectId: string): BlueprintValidationReport {
    const project = this.requireProject(projectId);
    const bundle = this.db.getProjectContentBundle(project);
    if (!bundle.animationBlueprint) {
      throw new Error("No Animation Blueprint exists for this project yet.");
    }
    const report = validateAnimationBlueprint({
      blueprint: bundle.animationBlueprint,
      assetRegistry: bundle.assetRegistry ?? null,
      styleBible: bundle.visualStyleBible ?? null
    });
    const updated: AnimationBlueprintDocument = {
      ...bundle.animationBlueprint,
      validation: report,
      updatedAt: new Date().toISOString()
    };
    this.persistAnimationBlueprint(project, updated);
    return report;
  }

  private persistVisualStyleBible(project: ProjectRecord, styleBible: VisualStyleBible): void {
    this.db.saveProjectArtifact(project.id, "visualStyleBible", styleBible);
    this.writeJsonFile(
      path.join(project.workspacePath, "05_scene_plans", "visual_style_bible.json"),
      styleBible
    );
  }

  private persistAssetRegistry(project: ProjectRecord, registry: AssetRegistryDocument): void {
    this.db.saveProjectArtifact(project.id, "assetRegistry", registry);
    this.writeJsonFile(
      path.join(project.workspacePath, "06_assets", "asset_registry.json"),
      registry
    );
  }

  private persistAnimationBlueprint(
    project: ProjectRecord,
    blueprint: AnimationBlueprintDocument
  ): void {
    this.db.saveProjectArtifact(project.id, "animationBlueprint", blueprint);
    this.writeJsonFile(
      path.join(project.workspacePath, "05_scene_plans", "animation_blueprint.json"),
      blueprint
    );
  }

  private buildAndSavePackageInternal(
    project: ProjectRecord,
    bundle: ProjectContentBundle
  ): ProductionPackageV2 {
    if (!bundle.research || !bundle.script || !bundle.storyboard) {
      throw new Error(
        "Research, narration script, and storyboard are all required to build production.json."
      );
    }

    let pkg = buildAndValidateProductionPackage({
      project,
      idea: bundle.idea,
      research: bundle.research,
      script: bundle.script,
      storyboard: bundle.storyboard,
      existingCreatedAt: bundle.productionPackage?.createdAt
    });

    pkg = attachDirectorArtifactsToProductionPackage(pkg, {
      visualStyleBible: bundle.visualStyleBible ?? null,
      assetRegistry: bundle.assetRegistry ?? null,
      animationBlueprint: bundle.animationBlueprint ?? null,
      environmentBlueprint: bundle.environmentBlueprint ?? null
    });

    validateProductionPackage(pkg);
    this.db.saveProjectArtifact(project.id, "productionPackage", pkg);
    this.writeJsonFile(path.join(project.workspacePath, "production.json"), pkg);
    this.writeJsonFile(
      path.join(project.workspacePath, "09_metadata", "metadata.json"),
      pkg.videoMetadata
    );

    this.logger.info("content:package", "Validated and saved production.json", {
      projectId: project.id,
      schemaVersion: pkg.schemaVersion,
      scenes: pkg.sceneDescriptions.length,
      objects: pkg.objectSpecifications.length,
      hasBlueprint: Boolean(pkg.animationBlueprint)
    });

    return pkg;
  }

  private persistScript(project: ProjectRecord, script: NarrationScript): void {
    this.db.saveProjectArtifact(project.id, "script", script);
    this.writeJsonFile(path.join(project.workspacePath, "03_script", "script.json"), script);
    fs.mkdirSync(path.join(project.workspacePath, "03_script"), { recursive: true });
    fs.writeFileSync(
      path.join(project.workspacePath, "03_script", "narration.txt"),
      script.fullNarrationText,
      "utf8"
    );
    this.logger.info("content:script", `Saved narration script for "${project.name}"`, {
      wordCount: script.wordCount,
      estimatedDurationSeconds: script.estimatedDurationSeconds
    });
  }

  private persistStoryboard(project: ProjectRecord, storyboard: StoryboardDocument): void {
    this.db.saveProjectArtifact(project.id, "storyboard", storyboard);
    this.writeJsonFile(
      path.join(project.workspacePath, "04_storyboard", "storyboard.json"),
      storyboard
    );
    this.writeJsonFile(
      path.join(project.workspacePath, "05_scene_plans", "scene_plans.json"),
      {
        schemaVersion: storyboard.schemaVersion,
        totalDurationSeconds: storyboard.totalDurationSeconds,
        scenes: storyboard.scenes.map((sc) => ({
          sceneNumber: sc.sceneNumber,
          durationSeconds: sc.durationSeconds,
          requiredObjects: sc.requiredObjects,
          camera: sc.camera,
          animationInstructions: sc.animationInstructions,
          lighting: sc.lighting
        }))
      }
    );
    this.logger.info("content:storyboard", `Saved storyboard (${storyboard.scenes.length} scenes)`);
  }

  private async ensureSessionForCwd(
    projectId: string | null,
    cwd: string,
    title: string
  ): Promise<string> {
    if (this.acpClient.getStatus().status !== "connected") {
      await this.acpClient.connect();
    }

    const activeSessionId = this.acpClient.getStatus().activeSessionId;
    if (activeSessionId && projectId) {
      const existing = this.db.getSession(activeSessionId);
      if (existing && existing.projectId === projectId) {
        return activeSessionId;
      }
    }

    const { session } = await this.acpClient.createSession({
      projectId,
      cwd,
      title
    });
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
      throw new Error(`Antigravity returned no content for ${schemaName} (stopReason=${first.stopReason}).`);
    }

    try {
      const parsed = extractJsonFromResponse(first.assistantText);
      return validateFn(parsed);
    } catch (firstErr) {
      const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      this.logger.warn("content:validate", `${schemaName} initial parse/validation failed; attempting 1 repair turn`, errMsg);

      const repairPrompt = buildJsonRepairPrompt(schemaName, first.assistantText, errMsg);
      const second = await this.acpClient.sendPrompt(sessionId, repairPrompt);
      const parsedSecond = extractJsonFromResponse(second.assistantText);
      return validateFn(parsedSecond);
    }
  }

  private requireProject(projectId: string): ProjectRecord {
    const project = this.projectManager.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    this.projectManager.ensureProjectDirectories(project);
    return project;
  }

  private writeJsonFile(filePath: string, data: unknown): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  }
}

import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AssetAttributionRecord,
  AssetDiscoveryItemResult,
  AssetDiscoveryReport,
  AssetDownloadFormat,
  AssetLibraryDashboardState,
  AssetLibraryProgressEvent,
  AssetRegistryDocument,
  AssetSearchRequest,
  AssetSearchResponse,
  BlenderAssetValidationReport,
  LocalAssetRecord,
  PersistentAssetRecord,
  RemoteAssetCandidate
} from "../../shared/domainTypes.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { ProjectManager } from "../projects/projectManager.js";
import { evaluateAssetLicense } from "./licenseFilter.js";
import {
  DEFAULT_USER_AGENT,
  FreeAssetProvidersClient,
  POLYHAVEN_USER_AGENT,
  PROVIDER_DISPLAY_NAMES,
  type ProviderClientOptions
} from "./providers.js";
import {
  safeDownloadFile,
  safeExtractZipArchive,
  sanitizeSegment,
  type FetchLike
} from "./safeDownloader.js";

const execFileAsync = promisify(execFile);

const SUPPORTED_MODEL_EXTS = new Set([".glb", ".gltf", ".fbx", ".obj", ".blend"]);
const TEXTURE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".exr", ".hdr", ".tga", ".bmp"]);

export interface AssetLibraryServiceDeps {
  db: ShortsDatabase;
  projectManager: ProjectManager;
  logger: AppLogger;
  workspaceRoot: string;
  userDataDir: string;
  getBlenderBinaryPath: () => string;
  getProjectsRootDir: () => string;
  emitProgress?: (evt: AssetLibraryProgressEvent) => void;
  providerOptions?: ProviderClientOptions;
  fetchFn?: FetchLike;
}

function getDirSizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += getDirSizeBytes(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

function collectFilesRecursive(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function buildFallbackSearchQueries(asset: PersistentAssetRecord): string[] {
  const queries: string[] = [];
  const cleanName = asset.displayName
    .replace(/[_-]+/g, " ")
    .replace(/\b(cutaway|cross section|procedural|animation|scene|model|3d|unit|assembly)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleanName.length >= 2) {
    queries.push(cleanName);
  }

  // Extract meaningful nouns from description if distinct
  const words = cleanName.split(" ").filter((w) => w.length >= 3);
  if (words.length >= 2) {
    queries.push(words.slice(-2).join(" "));
    queries.push(words[words.length - 1]!);
  }

  // Deduplicate preserving order
  const seen = new Set<string>();
  return queries.filter((q) => {
    const key = q.toLowerCase();
    if (seen.has(key) || key.length < 2) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Evaluates how well a candidate 3D model actually matches a PersistentAssetRecord's
 * geometry, dimensions, description, visual style, and format — never matching on title alone.
 */
export function evaluateCandidateSuitability(
  target: PersistentAssetRecord,
  candidate: RemoteAssetCandidate
): { score: number; notes: string } {
  if (!candidate.isFree || !candidate.downloadable || !candidate.license.allowed) {
    return { score: 0, notes: "Rejected: license or free download check failed." };
  }
  if (
    candidate.assetType !== "model" &&
    candidate.assetType !== "prop" &&
    candidate.assetType !== "machinery" &&
    candidate.assetType !== "character_rigged" &&
    candidate.assetType !== "character_animated"
  ) {
    return { score: 0, notes: "Rejected: candidate is not a 3D model or character." };
  }

  const targetText = `${target.displayName} ${target.description} ${target.geometryType}`
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ");
  const targetTokens = Array.from(
    new Set(
      targetText
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    )
  );
  const candText = `${candidate.title} ${candidate.description} ${candidate.tags.join(" ")}`.toLowerCase();

  let tokenHits = 0;
  for (const tok of targetTokens) {
    if (candText.includes(tok)) tokenHits += 1;
  }
  const semanticScore =
    targetTokens.length > 0 ? Math.min(1, tokenHits / Math.min(4, targetTokens.length)) : 0;

  if (semanticScore < 0.35) {
    return {
      score: Number((semanticScore * 0.4).toFixed(3)),
      notes: "Insufficient semantic overlap between target description and candidate metadata."
    };
  }

  // Proportion compatibility check when candidate reports real dimensions
  let proportionScore = 0.7;
  if (candidate.dimensionsMeters && target.dimensionsMeters) {
    const tMax = Math.max(...target.dimensionsMeters, 0.01);
    const cMax = Math.max(...candidate.dimensionsMeters, 0.01);
    const tRatios = target.dimensionsMeters.map((v) => v / tMax).sort();
    const cRatios = candidate.dimensionsMeters.map((v) => v / cMax).sort();
    const diff =
      Math.abs(tRatios[0]! - cRatios[0]!) +
      Math.abs(tRatios[1]! - cRatios[1]!) +
      Math.abs(tRatios[2]! - cRatios[2]!);
    proportionScore = Math.max(0.2, 1 - diff * 0.45);
  }

  // Format readiness (GLB/glTF/BLEND preferred)
  const hasDirectBlenderFormat =
    candidate.provider === "polyhaven" ||
    candidate.formats.some((f) => ["glb", "gltf", "blend", "fbx", "obj"].includes(f.format));
  const formatScore = hasDirectBlenderFormat ? 1.0 : 0.3;

  // Polycount sanity (prefer 500–250k polys; penalize extreme >600k slightly)
  let polyScore = 0.8;
  if (candidate.polygonCount !== null) {
    if (candidate.polygonCount >= 300 && candidate.polygonCount <= 250_000) {
      polyScore = 1.0;
    } else if (candidate.polygonCount > 600_000) {
      polyScore = 0.6;
    }
  }

  const finalScore = Number(
    (semanticScore * 0.55 + proportionScore * 0.2 + formatScore * 0.15 + polyScore * 0.1).toFixed(3)
  );
  return {
    score: finalScore,
    notes: `Semantic ${(semanticScore * 100).toFixed(0)}%, Proportions ${(proportionScore * 100).toFixed(0)}%, Format ${(formatScore * 100).toFixed(0)}% (${candidate.providerName}).`
  };
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "outer",
  "inner",
  "small",
  "large",
  "metal",
  "glass",
  "plastic",
  "scene",
  "object",
  "model",
  "3d"
]);

export class AssetLibraryService {
  private readonly providers: FreeAssetProvidersClient;
  private readonly fetchFn: FetchLike;

  constructor(private readonly deps: AssetLibraryServiceDeps) {
    this.fetchFn = deps.fetchFn ?? deps.providerOptions?.fetchFn ?? fetch;
    this.providers = new FreeAssetProvidersClient({
      cacheDir: path.join(deps.userDataDir, "asset-cache"),
      fetchFn: this.fetchFn,
      ...(deps.providerOptions ?? {})
    });
  }

  private emit(evt: Omit<AssetLibraryProgressEvent, "updatedAt">): void {
    this.deps.emitProgress?.({
      ...evt,
      updatedAt: new Date().toISOString()
    });
  }

  getDashboardState(): AssetLibraryDashboardState {
    const assets = this.deps.db.listLocalAssets();
    const history = this.deps.db.listAssetDownloadHistory(100);
    const settings = this.deps.db.getSettings();
    const todayAcquiredCount = this.deps.db.countTodayCompletedAssetDownloads();
    const totalStorageBytes = assets.reduce((acc, a) => acc + (a.fileSizeBytes || 0), 0);

    const attributionRecords: AssetAttributionRecord[] = assets
      .filter((a) => a.license.attributionRequired && a.license.attributionText)
      .map((a) => ({
        localAssetId: a.id,
        assetName: a.name,
        providerName: a.providerName,
        author: a.author,
        licenseType: a.license.type,
        licenseRawName: a.license.rawName,
        sourceUrl: a.sourceUrl,
        attributionText: a.license.attributionText!
      }));

    return {
      assets,
      history,
      todayAcquiredCount,
      dailyUsageTarget: Math.max(0, settings.assetDailyUsageTarget ?? 2),
      allowCcBy: Boolean(settings.assetAllowCcBy),
      totalStorageBytes,
      attributionRecords
    };
  }

  async searchRemoteAssets(request: AssetSearchRequest): Promise<AssetSearchResponse> {
    const settings = this.deps.db.getSettings();
    const allowCcBy =
      typeof request.allowCcBy === "boolean"
        ? request.allowCcBy
        : Boolean(settings.assetAllowCcBy);

    this.emit({
      stage: "search",
      status: "running",
      percent: 20,
      message: `Searching free 3D libraries for "${request.query}"...`
    });

    const { results, providers, cached } = await this.providers.searchAllProviders({
      ...request,
      allowCcBy
    });

    this.emit({
      stage: "search",
      status: "completed",
      percent: 100,
      message: `Found ${results.length} free licensed asset(s) across ${providers.length} provider(s).`
    });

    return {
      query: request.query,
      results,
      providers,
      cached,
      searchedAt: new Date().toISOString()
    };
  }

  async downloadAndValidateAsset(input: {
    candidate: RemoteAssetCandidate;
    projectId?: string | null;
    preferredFormat?: string;
    allowCcBy?: boolean;
  }): Promise<LocalAssetRecord> {
    const settings = this.deps.db.getSettings();
    const allowCcBy =
      typeof input.allowCcBy === "boolean"
        ? input.allowCcBy
        : Boolean(settings.assetAllowCcBy);

    // 1. Re-verify license before downloading (never trust search snippet blindly)
    let candidate = input.candidate;
    if (candidate.provider === "shep3d") {
      candidate = await this.providers.resolveShep3dDetails(candidate, allowCcBy);
    }

    const verifiedLicense = evaluateAssetLicense({
      rawLicense: candidate.license.rawName,
      commercialUse: candidate.license.commercialUse,
      attributionRequired: candidate.license.attributionRequired,
      isFree: candidate.isFree,
      author: candidate.author,
      title: candidate.title,
      sourceUrl: candidate.sourceUrl,
      licenseUrl: candidate.license.licenseUrl,
      allowCcBy
    });

    if (!verifiedLicense.allowed) {
      this.deps.db.recordAssetDownloadHistory({
        id: crypto.randomUUID(),
        provider: candidate.provider,
        providerName: candidate.providerName,
        providerAssetId: candidate.providerAssetId,
        assetName: candidate.title,
        projectId: input.projectId ?? null,
        licenseType: verifiedLicense.type,
        attributionRequired: verifiedLicense.attributionRequired,
        attributionText: verifiedLicense.attributionText,
        sourceUrl: candidate.sourceUrl,
        fileSizeBytes: 0,
        status: "skipped",
        error: verifiedLicense.reason,
        createdAt: new Date().toISOString()
      });
      throw new Error(`License check blocked download: ${verifiedLicense.reason}`);
    }

    // 2. Duplicate & cache check — never re-download an asset we already have locally
    const existing = this.deps.db.getLocalAssetByProviderKey(
      candidate.provider,
      candidate.providerAssetId
    );
    if (existing && fs.existsSync(existing.filePath)) {
      if (input.projectId) {
        return this.reuseLocalAssetInProject({
          localAssetId: existing.id,
          projectId: input.projectId
        });
      }
      this.deps.db.recordAssetDownloadHistory({
        id: crypto.randomUUID(),
        provider: existing.provider,
        providerName: existing.providerName,
        providerAssetId: existing.providerAssetId,
        assetName: existing.name,
        projectId: input.projectId ?? null,
        licenseType: existing.license.type,
        attributionRequired: existing.license.attributionRequired,
        attributionText: existing.license.attributionText,
        sourceUrl: existing.sourceUrl,
        fileSizeBytes: existing.fileSizeBytes,
        status: "reused",
        error: null,
        createdAt: new Date().toISOString()
      });
      return existing;
    }

    // 3. Resolve downloadable formats
    let formats = candidate.formats;
    if (candidate.provider === "polyhaven" && formats.length === 0) {
      formats = await this.providers.resolvePolyHavenFiles(
        candidate,
        settings.assetPreferredResolution ?? "2k"
      );
    }
    const chosenFormat = this.pickBestDownloadFormat(formats, input.preferredFormat);
    if (!chosenFormat) {
      throw new Error(
        `No Blender-compatible downloadable format found for "${candidate.title}" (${candidate.providerName}).`
      );
    }

    // 4. Target directory: projects/{project-id}/assets/library/{provider}/{asset-id}/
    //    (or {projectsRoot}/_shared_assets/library/{provider}/{asset-id}/ when no project is active)
    const targetProject = input.projectId
      ? this.deps.projectManager.getProject(input.projectId)
      : null;
    const baseRoot = targetProject
      ? targetProject.workspacePath
      : path.join(this.deps.getProjectsRootDir(), "_shared_assets");
    const safeAssetDirName = sanitizeSegment(candidate.providerAssetId, "model");
    const assetBucket =
      candidate.assetType === "character_rigged" ||
      candidate.assetType === "character_animated" ||
      candidate.assetType === "skeleton_rig" ||
      candidate.rigged
        ? "characters"
        : candidate.assetType === "animation_clip"
          ? "animations"
          : "library";
    const assetDir = path.join(
      baseRoot,
      "assets",
      assetBucket,
      candidate.provider,
      safeAssetDirName
    );
    fs.mkdirSync(assetDir, { recursive: true });

    const userAgent =
      candidate.provider === "polyhaven" ? POLYHAVEN_USER_AGENT : DEFAULT_USER_AGENT;

    this.emit({
      stage: "download",
      status: "running",
      provider: candidate.provider,
      assetId: candidate.providerAssetId,
      assetName: candidate.title,
      percent: 15,
      message: `Downloading ${candidate.title} (${chosenFormat.format.toUpperCase()}) from ${candidate.providerName}...`
    });

    const primaryFileName = sanitizeSegment(
      chosenFormat.fileName || `${safeAssetDirName}.${chosenFormat.format}`,
      `model.${chosenFormat.format}`
    );
    const originalFilePath = path.join(assetDir, primaryFileName);

    try {
      await safeDownloadFile({
        url: chosenFormat.url,
        destPath: originalFilePath,
        headers: { "User-Agent": userAgent },
        fetchFn: this.fetchFn,
        onProgress: (dl, tot) => {
          const pct = tot && tot > 0 ? Math.min(70, Math.round(15 + (dl / tot) * 55)) : 45;
          this.emit({
            stage: "download",
            status: "running",
            provider: candidate.provider,
            assetId: candidate.providerAssetId,
            assetName: candidate.title,
            percent: pct,
            message: `Downloading ${candidate.title}... (${Math.round(dl / 1024)} KB)`
          });
        }
      });

      // Download companion include files (e.g. Poly Haven glTF .bin and textures/*)
      const supportingTextures: string[] = [];
      if (chosenFormat.includeFiles && chosenFormat.includeFiles.length > 0) {
        for (const inc of chosenFormat.includeFiles) {
          const normRel = path.normalize(inc.relativePath).replace(/^(\.\.(\/|\\|$))+/, "");
          if (path.isAbsolute(normRel) || normRel.includes("..")) continue;
          const incDest = path.join(assetDir, normRel);
          if (!incDest.startsWith(assetDir + path.sep)) continue;
          await safeDownloadFile({
            url: inc.url,
            destPath: incDest,
            headers: { "User-Agent": userAgent },
            fetchFn: this.fetchFn
          });
          if (TEXTURE_EXTS.has(path.extname(incDest).toLowerCase())) {
            supportingTextures.push(incDest);
          }
        }
      }

      // Safe ZIP extraction if archive (preserving original ZIP)
      let activeModelPath = originalFilePath;
      if (path.extname(originalFilePath).toLowerCase() === ".zip" || chosenFormat.format === "zip") {
        this.emit({
          stage: "extract",
          status: "running",
          provider: candidate.provider,
          assetId: candidate.providerAssetId,
          assetName: candidate.title,
          percent: 72,
          message: `Safely extracting archive for ${candidate.title}...`
        });
        const extractDir = path.join(assetDir, "extracted");
        const extracted = safeExtractZipArchive({
          zipPath: originalFilePath,
          targetDir: extractDir
        });
        const modelCandidates = extracted.extractedFiles.filter((f) =>
          SUPPORTED_MODEL_EXTS.has(path.extname(f).toLowerCase())
        );
        if (modelCandidates.length === 0) {
          throw new Error("ZIP archive contained no supported 3D model (.glb/.gltf/.fbx/.obj/.blend).");
        }
        // Prefer glb -> gltf -> blend -> fbx -> obj
        modelCandidates.sort(
          (a, b) => extPriority(path.extname(a)) - extPriority(path.extname(b))
        );
        activeModelPath = modelCandidates[0]!;
        for (const f of extracted.extractedFiles) {
          if (TEXTURE_EXTS.has(path.extname(f).toLowerCase())) {
            supportingTextures.push(f);
          }
        }
      }

      // Download thumbnail best-effort
      let thumbnailPath: string | null = null;
      if (candidate.thumbnailUrl) {
        try {
          const thumbExt = path.extname(new URL(candidate.thumbnailUrl).pathname) || ".png";
          const safeThumbExt = [".png", ".jpg", ".jpeg", ".webp"].includes(thumbExt.toLowerCase())
            ? thumbExt.toLowerCase()
            : ".png";
          const destThumb = path.join(assetDir, `thumbnail${safeThumbExt}`);
          await safeDownloadFile({
            url: candidate.thumbnailUrl,
            destPath: destThumb,
            headers: { "User-Agent": userAgent },
            fetchFn: this.fetchFn,
            timeoutMs: 15_000,
            maxBytes: 15 * 1024 * 1024
          });
          thumbnailPath = destThumb;
        } catch {
          thumbnailPath = null;
        }
      }

      // Write attribution file automatically when required (CC BY)
      if (verifiedLicense.attributionRequired && verifiedLicense.attributionText) {
        fs.writeFileSync(
          path.join(assetDir, "ATTRIBUTION.txt"),
          `${verifiedLicense.attributionText}\nSource: ${candidate.sourceUrl}\nLicense: ${verifiedLicense.rawName}\n`,
          "utf8"
        );
      }

      // 5. CPU-only Blender validation for 3D models
      let validationReport: BlenderAssetValidationReport | null = null;
      let importStatus: LocalAssetRecord["importStatus"] = "downloaded";
      if (SUPPORTED_MODEL_EXTS.has(path.extname(activeModelPath).toLowerCase())) {
        this.emit({
          stage: "validate",
          status: "running",
          provider: candidate.provider,
          assetId: candidate.providerAssetId,
          assetName: candidate.title,
          percent: 84,
          message: `Validating ${candidate.title} in Blender (CPU-only)...`
        });
        validationReport = await this.validateModelInBlenderCpu(activeModelPath, assetDir);
        importStatus = validationReport.valid ? "validated" : "failed";
      } else {
        importStatus = "validated";
      }

      const fileSizeBytes = getDirSizeBytes(assetDir);
      const now = new Date().toISOString();
      const metadataPath = path.join(assetDir, "metadata.json");
      const mergedAnimations =
        candidate.animations && candidate.animations.length > 0
          ? candidate.animations
          : (validationReport?.animations ?? []);
      const isRigged = Boolean(validationReport?.rigged || candidate.rigged);
      const isAnimated = Boolean(
        mergedAnimations.length > 0 || validationReport?.animated || candidate.animated
      );

      const record: LocalAssetRecord = {
        id: crypto.randomUUID(),
        provider: candidate.provider,
        providerName: candidate.providerName,
        providerAssetId: candidate.providerAssetId,
        projectId: targetProject?.id ?? null,
        name: candidate.title,
        description: candidate.description,
        category: candidate.category,
        assetType: candidate.assetType,
        tags: candidate.tags,
        sourceUrl: candidate.sourceUrl,
        author: candidate.author,
        license: verifiedLicense,
        directoryPath: assetDir,
        filePath: activeModelPath,
        originalFilePath,
        supportingTextures: Array.from(new Set(supportingTextures)),
        thumbnailPath,
        metadataPath,
        fileSizeBytes,
        dimensionsMeters: validationReport?.dimensionsMeters ?? candidate.dimensionsMeters,
        polygonCount: validationReport?.polygonCount ?? candidate.polygonCount,
        materials:
          validationReport && validationReport.materialNames.length > 0
            ? validationReport.materialNames
            : candidate.materials,
        rigged: isRigged,
        animated: isAnimated,
        skeleton: validationReport?.skeleton ?? candidate.skeleton ?? null,
        animations: mergedAnimations,
        importStatus,
        validationReport,
        favorite: false,
        usedInProjectIds: targetProject ? [targetProject.id] : [],
        createdAt: now,
        updatedAt: now
      };

      fs.writeFileSync(metadataPath, JSON.stringify(record, null, 2), "utf8");
      this.deps.db.upsertLocalAsset(record);
      this.deps.db.recordAssetDownloadHistory({
        id: crypto.randomUUID(),
        provider: record.provider,
        providerName: record.providerName,
        providerAssetId: record.providerAssetId,
        assetName: record.name,
        projectId: targetProject?.id ?? null,
        licenseType: record.license.type,
        attributionRequired: record.license.attributionRequired,
        attributionText: record.license.attributionText,
        sourceUrl: record.sourceUrl,
        fileSizeBytes: record.fileSizeBytes,
        status: record.importStatus === "failed" ? "failed" : "completed",
        error:
          record.importStatus === "failed"
            ? record.validationReport?.errors.join("; ") || "Validation failed"
            : null,
        createdAt: now
      });

      this.emit({
        stage: "validate",
        status: record.importStatus === "failed" ? "failed" : "completed",
        provider: record.provider,
        assetId: record.providerAssetId,
        assetName: record.name,
        percent: 100,
        message:
          record.importStatus === "failed"
            ? `Validation failed for ${record.name}: ${record.validationReport?.errors[0] ?? "unknown error"}`
            : `Downloaded and validated ${record.name} (${record.polygonCount ?? 0} polys).`
      });

      return record;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.deps.db.recordAssetDownloadHistory({
        id: crypto.randomUUID(),
        provider: candidate.provider,
        providerName: candidate.providerName,
        providerAssetId: candidate.providerAssetId,
        assetName: candidate.title,
        projectId: targetProject?.id ?? null,
        licenseType: verifiedLicense.type,
        attributionRequired: verifiedLicense.attributionRequired,
        attributionText: verifiedLicense.attributionText,
        sourceUrl: candidate.sourceUrl,
        fileSizeBytes: 0,
        status: "failed",
        error: message,
        createdAt: new Date().toISOString()
      });
      this.emit({
        stage: "download",
        status: "failed",
        provider: candidate.provider,
        assetId: candidate.providerAssetId,
        assetName: candidate.title,
        percent: 100,
        message
      });
      throw err;
    }
  }

  async validateModelInBlenderCpu(
    modelPath: string,
    reportDir: string
  ): Promise<BlenderAssetValidationReport> {
    const blenderBin = this.deps.getBlenderBinaryPath() || "blender";
    const scriptPath = path.join(this.deps.workspaceRoot, "blender_engine", "asset_importer.py");
    const reportPath = path.join(reportDir, "blender_validation.json");

    try {
      await execFileAsync(
        blenderBin,
        [
          "--background",
          "--factory-startup",
          "--python",
          scriptPath,
          "--",
          "--input",
          modelPath,
          "--report",
          reportPath
        ],
        {
          timeout: 60_000,
          env: {
            ...process.env,
            SF_DISABLE_GPU_HIP: "1"
          }
        }
      );
    } catch (err) {
      // If script wrote a structured validation report before exiting with code 2, read it!
      if (!fs.existsSync(reportPath)) {
        return {
          valid: false,
          checkedAt: new Date().toISOString(),
          engine: "CPU",
          fileIntegrityOk: false,
          meshCount: 0,
          polygonCount: 0,
          materialCount: 0,
          materialNames: [],
          missingTextures: [],
          dimensionsMeters: [0, 0, 0],
          originMeters: [0, 0, 0],
          orientationEulerDeg: [0, 0, 0],
          optimized: false,
          errors: [err instanceof Error ? err.message : String(err)],
          warnings: []
        };
      }
    }

    const raw = JSON.parse(fs.readFileSync(reportPath, "utf8")) as Omit<
      BlenderAssetValidationReport,
      "checkedAt"
    >;
    return {
      ...raw,
      engine: "CPU",
      checkedAt: new Date().toISOString()
    };
  }

  /**
   * Intelligent asset discovery connected to the Animation Director's Persistent Asset Registry.
   * For each required non-environment/non-label object:
   * 1. Checks local cached library first for reusable assets.
   * 2. Searches all 3 free providers with primary + fallback query terms.
   * 3. Ranks candidates by semantic relevance, proportions, geometry, and format suitability.
   * 4. Downloads, validates on CPU in Blender, registers locally, and binds `localModelPath`
   *    onto the project's Asset Registry + `production.json`.
   * 5. Falls back cleanly to procedural Blender geometry when no suitable model meets the threshold.
   */
  async discoverAssetsForProject(input: {
    projectId: string;
    allowCcBy?: boolean;
    minSuitabilityScore?: number;
  }): Promise<AssetDiscoveryReport> {
    const project = this.deps.projectManager.getProject(input.projectId);
    if (!project) {
      throw new Error(`Project not found: ${input.projectId}`);
    }
    const bundle = this.deps.db.getProjectContentBundle(project);
    const registry: AssetRegistryDocument | null = bundle.assetRegistry ?? null;
    if (!registry || registry.assets.length === 0) {
      throw new Error(
        "Project has no Persistent Asset Registry yet. Generate an Animation Blueprint first."
      );
    }

    const threshold = input.minSuitabilityScore ?? 0.62;
    const settings = this.deps.db.getSettings();
    const allowCcBy =
      typeof input.allowCcBy === "boolean"
        ? input.allowCcBy
        : Boolean(settings.assetAllowCcBy);

    const results: AssetDiscoveryItemResult[] = [];
    let acquiredCount = 0;
    let reusedCount = 0;
    let proceduralFallbackCount = 0;

    const localLibrary = this.deps.db.listLocalAssets().filter((a) => a.importStatus !== "failed");
    const updatedAssets = [...registry.assets];

    for (let i = 0; i < updatedAssets.length; i += 1) {
      const target = updatedAssets[i]!;
      const pct = Math.round(((i + 1) / updatedAssets.length) * 95);

      // Skip abstract labels or cutaway shells that are best built procedurally
      if (target.role === "label" || target.role === "cutaway" || target.role === "environment") {
        proceduralFallbackCount += 1;
        results.push({
          objectName: target.objectName,
          persistentAssetId: target.assetId,
          status: "fallback_procedural",
          selectedAsset: null,
          attemptedQueries: [],
          evaluatedCount: 0,
          reason: `Role "${target.role}" is best handled by the procedural Blender engine.`
        });
        continue;
      }

      // Already bound to a valid local model?
      if (target.localModelPath && fs.existsSync(target.localModelPath)) {
        const existingLocal = target.localAssetId
          ? this.deps.db.getLocalAssetById(target.localAssetId)
          : null;
        reusedCount += 1;
        results.push({
          objectName: target.objectName,
          persistentAssetId: target.assetId,
          status: "reused_local",
          selectedAsset: existingLocal,
          attemptedQueries: [],
          evaluatedCount: 0,
          reason: "Already bound to a validated local 3D model."
        });
        continue;
      }

      this.emit({
        stage: "discover",
        status: "running",
        assetId: target.assetId,
        assetName: target.displayName,
        percent: pct,
        message: `Discovering free 3D asset for "${target.displayName}" (${i + 1}/${updatedAssets.length})...`
      });

      // Check existing local library for a strong match first (zero network requests!)
      let reusedMatch: LocalAssetRecord | null = null;
      for (const localItem of localLibrary) {
        if (!fs.existsSync(localItem.filePath)) continue;
        const asCand: RemoteAssetCandidate = {
          provider: localItem.provider,
          providerName: localItem.providerName,
          providerAssetId: localItem.providerAssetId,
          title: localItem.name,
          description: localItem.description,
          category: localItem.category,
          assetType: localItem.assetType,
          tags: localItem.tags,
          thumbnailUrl: null,
          sourceUrl: localItem.sourceUrl,
          author: localItem.author,
          license: localItem.license,
          isFree: true,
          downloadable: true,
          dimensionsMeters: localItem.dimensionsMeters,
          polygonCount: localItem.polygonCount,
          materials: localItem.materials,
          formats: [{ format: "glb", url: localItem.filePath, fileName: path.basename(localItem.filePath), sizeBytes: localItem.fileSizeBytes }],
          rankScore: 1,
          suitabilityNotes: ""
        };
        const evalRes = evaluateCandidateSuitability(target, asCand);
        if (evalRes.score >= threshold) {
          reusedMatch = localItem;
          break;
        }
      }

      if (reusedMatch) {
        const linked = await this.reuseLocalAssetInProject({
          localAssetId: reusedMatch.id,
          projectId: project.id,
          persistentAssetId: target.assetId
        });
        updatedAssets[i] = {
          ...target,
          localAssetId: linked.id,
          localModelPath: linked.filePath
        };
        reusedCount += 1;
        results.push({
          objectName: target.objectName,
          persistentAssetId: target.assetId,
          status: "reused_local",
          selectedAsset: linked,
          attemptedQueries: [],
          evaluatedCount: localLibrary.length,
          reason: `Reused cached local asset "${linked.name}" (${linked.providerName}).`
        });
        continue;
      }

      // Search remote free providers using primary + alternative fallback queries
      const queries = buildFallbackSearchQueries(target);
      const attemptedQueries: string[] = [];
      let evaluatedCount = 0;
      let bestCandidate: RemoteAssetCandidate | null = null;
      let bestScore = 0;
      let bestNotes = "";

      for (const q of queries) {
        attemptedQueries.push(q);
        const searchRes = await this.providers.searchAllProviders({
          query: q,
          allowCcBy,
          assetType: "model",
          limit: 8
        });
        for (const cand of searchRes.results) {
          evaluatedCount += 1;
          const evalRes = evaluateCandidateSuitability(target, cand);
          if (evalRes.score > bestScore) {
            bestScore = evalRes.score;
            bestCandidate = cand;
            bestNotes = evalRes.notes;
          }
        }
        if (bestScore >= threshold) break;
      }

      if (bestCandidate && bestScore >= threshold) {
        try {
          const localRec = await this.downloadAndValidateAsset({
            candidate: bestCandidate,
            projectId: project.id,
            allowCcBy
          });
          if (localRec.importStatus !== "failed") {
            updatedAssets[i] = {
              ...target,
              localAssetId: localRec.id,
              localModelPath: localRec.filePath
            };
            localLibrary.push(localRec);
            acquiredCount += 1;
            results.push({
              objectName: target.objectName,
              persistentAssetId: target.assetId,
              status: "acquired",
              selectedAsset: localRec,
              attemptedQueries,
              evaluatedCount,
              reason: `Acquired "${localRec.name}" (${(bestScore * 100).toFixed(0)}% match) — ${bestNotes}`
            });
            continue;
          }
        } catch (err) {
          this.deps.logger.warn("assets", "Candidate download/validation failed; falling back to procedural", {
            objectName: target.objectName,
            error: err instanceof Error ? err.message : String(err)
          });
        }
      }

      // Fallback cleanly to procedural Blender geometry engine
      proceduralFallbackCount += 1;
      results.push({
        objectName: target.objectName,
        persistentAssetId: target.assetId,
        status: "fallback_procedural",
        selectedAsset: null,
        attemptedQueries,
        evaluatedCount,
        reason:
          bestCandidate
            ? `Best candidate "${bestCandidate.title}" scored ${(bestScore * 100).toFixed(0)}% (< ${(threshold * 100).toFixed(0)}% threshold); using procedural Blender geometry instead of an unrelated model.`
            : "No suitable free CC0/CC-BY 3D model found; using procedural Blender geometry."
      });
    }

    // Persist updated Asset Registry & sync into production.json if present
    const nextRegistry: AssetRegistryDocument = {
      ...registry,
      assets: updatedAssets,
      updatedAt: new Date().toISOString()
    };
    this.saveUpdatedProjectAssetRegistry(project.id, project.workspacePath, nextRegistry);

    this.emit({
      stage: "discover",
      status: "completed",
      percent: 100,
      message: `Discovery complete: ${acquiredCount} downloaded, ${reusedCount} reused locally, ${proceduralFallbackCount} procedural.`
    });

    return {
      projectId: project.id,
      results,
      acquiredCount,
      reusedCount,
      proceduralFallbackCount,
      completedAt: new Date().toISOString()
    };
  }

  async reuseLocalAssetInProject(input: {
    localAssetId: string;
    projectId: string;
    persistentAssetId?: string | null;
  }): Promise<LocalAssetRecord> {
    const record = this.deps.db.getLocalAssetById(input.localAssetId);
    if (!record) {
      throw new Error(`Local asset not found: ${input.localAssetId}`);
    }
    const project = this.deps.projectManager.getProject(input.projectId);
    if (!project) {
      throw new Error(`Project not found: ${input.projectId}`);
    }
    if (!fs.existsSync(record.filePath)) {
      throw new Error(`Cached model file missing on disk: ${record.filePath}`);
    }

    const usedInProjectIds = Array.from(new Set([...record.usedInProjectIds, project.id]));
    const updated: LocalAssetRecord = {
      ...record,
      usedInProjectIds,
      updatedAt: new Date().toISOString()
    };
    this.deps.db.upsertLocalAsset(updated);

    // If a persistentAssetId is specified, bind it in the project's Asset Registry
    if (input.persistentAssetId) {
      const bundle = this.deps.db.getProjectContentBundle(project);
      if (bundle.assetRegistry) {
        const nextRegistry: AssetRegistryDocument = {
          ...bundle.assetRegistry,
          assets: bundle.assetRegistry.assets.map((a) =>
            a.assetId === input.persistentAssetId
              ? { ...a, localAssetId: updated.id, localModelPath: updated.filePath }
              : a
          ),
          updatedAt: new Date().toISOString()
        };
        this.saveUpdatedProjectAssetRegistry(project.id, project.workspacePath, nextRegistry);
      }
    }

    this.deps.db.recordAssetDownloadHistory({
      id: crypto.randomUUID(),
      provider: updated.provider,
      providerName: updated.providerName,
      providerAssetId: updated.providerAssetId,
      assetName: updated.name,
      projectId: project.id,
      licenseType: updated.license.type,
      attributionRequired: updated.license.attributionRequired,
      attributionText: updated.license.attributionText,
      sourceUrl: updated.sourceUrl,
      fileSizeBytes: updated.fileSizeBytes,
      status: "reused",
      error: null,
      createdAt: new Date().toISOString()
    });

    return updated;
  }

  toggleFavorite(localAssetId: string): LocalAssetRecord {
    const existing = this.deps.db.getLocalAssetById(localAssetId);
    if (!existing) throw new Error(`Local asset not found: ${localAssetId}`);
    return this.deps.db.upsertLocalAsset({
      ...existing,
      favorite: !existing.favorite,
      updatedAt: new Date().toISOString()
    });
  }

  async retryValidation(localAssetId: string): Promise<LocalAssetRecord> {
    const existing = this.deps.db.getLocalAssetById(localAssetId);
    if (!existing) throw new Error(`Local asset not found: ${localAssetId}`);
    if (!fs.existsSync(existing.filePath)) {
      throw new Error(`Model file missing on disk: ${existing.filePath}`);
    }
    const report = await this.validateModelInBlenderCpu(existing.filePath, existing.directoryPath);
    const updated: LocalAssetRecord = {
      ...existing,
      validationReport: report,
      importStatus: report.valid ? "validated" : "failed",
      dimensionsMeters: report.dimensionsMeters,
      polygonCount: report.polygonCount,
      materials: report.materialNames.length > 0 ? report.materialNames : existing.materials,
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(updated.metadataPath, JSON.stringify(updated, null, 2), "utf8");
    return this.deps.db.upsertLocalAsset(updated);
  }

  removeLocalAsset(localAssetId: string): AssetLibraryDashboardState {
    const existing = this.deps.db.getLocalAssetById(localAssetId);
    if (existing) {
      if (existing.directoryPath && fs.existsSync(existing.directoryPath)) {
        fs.rmSync(existing.directoryPath, { recursive: true, force: true });
      }
      this.deps.db.deleteLocalAsset(localAssetId);
    }
    return this.getDashboardState();
  }

  private saveUpdatedProjectAssetRegistry(
    projectId: string,
    workspacePath: string,
    registry: AssetRegistryDocument
  ): void {
    this.deps.db.saveProjectArtifact(projectId, "assetRegistry", registry);
    const regPath = path.join(workspacePath, "06_assets", "asset_registry.json");
    fs.mkdirSync(path.dirname(regPath), { recursive: true });
    fs.writeFileSync(regPath, JSON.stringify(registry, null, 2), "utf8");

    const prodPath = path.join(workspacePath, "production.json");
    if (fs.existsSync(prodPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(prodPath, "utf8")) as Record<string, unknown>;
        pkg.assetRegistry = registry;
        pkg.updatedAt = new Date().toISOString();
        fs.writeFileSync(prodPath, JSON.stringify(pkg, null, 2), "utf8");
      } catch {
        // Non-fatal
      }
    }
  }

  /**
   * Imports a user-owned local character or animation file (e.g. Mixamo FBX or local GLB)
   * into the unified local asset library and validates skeleton & animation clips in Blender (CPU-only).
   */
  async importLocalCharacterOrAnimation(params: {
    filePath: string;
    projectId?: string | null;
    title?: string;
    assetType?: "character_rigged" | "character_animated" | "animation_clip" | "model";
  }): Promise<LocalAssetRecord> {
    const srcPath = path.resolve(params.filePath);
    if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) {
      throw new Error(`File not found: ${srcPath}`);
    }
    const ext = path.extname(srcPath).toLowerCase();
    if (!SUPPORTED_MODEL_EXTS.has(ext)) {
      throw new Error(`Unsupported 3D character/animation format: ${ext}`);
    }

    const targetProject = params.projectId
      ? this.deps.projectManager.getProject(params.projectId)
      : null;
    const baseRoot = targetProject
      ? targetProject.workspacePath
      : path.join(this.deps.getProjectsRootDir(), "_shared_assets");

    const baseName = path.basename(srcPath, ext);
    const safeId = sanitizeSegment(`${baseName}_${Date.now().toString(36)}`, "mixamo_asset");
    const bucket = params.assetType === "animation_clip" ? "animations" : "characters";
    const assetDir = path.join(baseRoot, "assets", bucket, "mixamo_local", safeId);
    fs.mkdirSync(assetDir, { recursive: true });

    const destFile = path.join(assetDir, path.basename(srcPath));
    fs.copyFileSync(srcPath, destFile);

    const validationReport = await this.validateModelInBlenderCpu(destFile, assetDir);
    const isRigged = Boolean(validationReport.rigged);
    const anims = validationReport.animations ?? [];
    const isAnimated = Boolean(validationReport.animated || anims.length > 0);
    const inferredType =
      params.assetType ??
      (isAnimated ? "character_animated" : isRigged ? "character_rigged" : "model");

    const now = new Date().toISOString();
    const metadataPath = path.join(assetDir, "metadata.json");
    const record: LocalAssetRecord = {
      id: crypto.randomUUID(),
      provider: "mixamo_local",
      providerName: PROVIDER_DISPLAY_NAMES.mixamo_local,
      providerAssetId: safeId,
      projectId: targetProject?.id ?? null,
      name: params.title?.trim() || baseName.replace(/[_-]+/g, " "),
      description: `User-imported local ${ext.slice(1).toUpperCase()} character/animation (${
        validationReport.skeleton?.rigFamily ?? "static"
      }, ${anims.length} clip(s)).`,
      category: "characters",
      assetType: inferredType,
      tags: ["local", "mixamo", isRigged ? "rigged" : "", isAnimated ? "animated" : ""].filter(Boolean),
      sourceUrl: "local://mixamo-import",
      author: "User Import (Mixamo / Local)",
      license: {
        type: "PUBLIC_DOMAIN",
        rawName: "User-Provided Local Asset",
        commercialUse: true,
        attributionRequired: false,
        allowed: true,
        reason: "User-imported local file.",
        author: null,
        licenseUrl: null,
        attributionText: null
      },
      directoryPath: assetDir,
      filePath: destFile,
      originalFilePath: destFile,
      supportingTextures: [],
      thumbnailPath: null,
      metadataPath,
      fileSizeBytes: getDirSizeBytes(assetDir),
      dimensionsMeters: validationReport.dimensionsMeters,
      polygonCount: validationReport.polygonCount,
      materials: validationReport.materialNames,
      rigged: isRigged,
      animated: isAnimated,
      skeleton: validationReport.skeleton ?? null,
      animations: anims,
      importStatus: validationReport.valid ? "validated" : "failed",
      validationReport,
      favorite: false,
      usedInProjectIds: targetProject ? [targetProject.id] : [],
      createdAt: now,
      updatedAt: now
    };

    fs.writeFileSync(metadataPath, JSON.stringify(record, null, 2), "utf8");
    this.deps.db.upsertLocalAsset(record);
    this.deps.logger.info("assets:import", `Imported local character/animation "${record.name}"`, {
      rigged: isRigged,
      rigFamily: record.skeleton?.rigFamily,
      clips: anims.length
    });
    return record;
  }

  /**
   * Finds compatible animation clips in the unified local library for a given rigged character.
   * Rejects incompatible skeletons rather than blindly applying mismatched animations.
   */
  findCompatibleAnimationsForCharacter(
    characterAssetId: string,
    actionQuery?: string
  ): Array<{
    asset: LocalAssetRecord;
    compatible: boolean;
    mode: "embedded" | "direct" | "retarget" | "incompatible";
    confidence: number;
    matchingClips: string[];
    reason: string;
  }> {
    const character = this.deps.db.getLocalAssetById(characterAssetId);
    if (!character) {
      throw new Error(`Character asset not found: ${characterAssetId}`);
    }
    const q = (actionQuery ?? "").trim().toLowerCase();
    const charBones = new Set(character.skeleton?.boneNames ?? []);
    const charMap = character.skeleton?.humanoidMapping ?? {};
    const allAssets = this.deps.db.listLocalAssets();
    const results: Array<{
      asset: LocalAssetRecord;
      compatible: boolean;
      mode: "embedded" | "direct" | "retarget" | "incompatible";
      confidence: number;
      matchingClips: string[];
      reason: string;
    }> = [];

    for (const candidate of allAssets) {
      const anims = candidate.animations ?? [];
      if (anims.length === 0) continue;
      const matchingClips = q
        ? anims
            .filter(
              (a) =>
                a.name.toLowerCase().includes(q) || a.canonicalAction.toLowerCase().includes(q)
            )
            .map((a) => a.name)
        : anims.map((a) => a.name);
      if (q && matchingClips.length === 0) continue;

      if (candidate.id === character.id) {
        results.push({
          asset: candidate,
          compatible: true,
          mode: "embedded",
          confidence: 1.0,
          matchingClips,
          reason: "Embedded animation clips on the character's own armature."
        });
        continue;
      }

      const candBones = new Set(candidate.skeleton?.boneNames ?? []);
      const directOverlap = Array.from(charBones).filter((b) => candBones.has(b)).length;
      const directRatio =
        charBones.size > 0 && candBones.size > 0
          ? directOverlap / Math.min(charBones.size, candBones.size)
          : 0;

      if (directRatio >= 0.7) {
        results.push({
          asset: candidate,
          compatible: true,
          mode: "direct",
          confidence: Number(directRatio.toFixed(3)),
          matchingClips,
          reason: `Direct bone-name match (${directOverlap} shared bones).`
        });
        continue;
      }

      const candMap = candidate.skeleton?.humanoidMapping ?? {};
      const mappedCount = Object.keys(charMap).filter((k) => k in candMap).length;
      const retargetConf =
        mappedCount > 0 ? mappedCount / Math.max(1, Math.min(Object.keys(charMap).length, 10)) : 0;
      if (mappedCount >= 6 && retargetConf >= 0.65) {
        results.push({
          asset: candidate,
          compatible: true,
          mode: "retarget",
          confidence: Number(retargetConf.toFixed(3)),
          matchingClips,
          reason: `Safe humanoid bone retargeting (${mappedCount} core bones mapped).`
        });
      }
    }

    results.sort((a, b) => b.confidence - a.confidence);
    return results;
  }

  private pickBestDownloadFormat(
    formats: AssetDownloadFormat[],
    preferred?: string
  ): AssetDownloadFormat | null {
    if (formats.length === 0) return null;
    if (preferred) {
      const exact = formats.find((f) => f.format.toLowerCase() === preferred.toLowerCase());
      if (exact) return exact;
    }
    const order = ["glb", "gltf", "blend", "fbx", "obj", "zip", "hdr", "exr"];
    for (const fmt of order) {
      const found = formats.find((f) => f.format === fmt);
      if (found) return found;
    }
    return formats[0] ?? null;
  }
}

function extPriority(ext: string): number {
  const e = ext.toLowerCase();
  if (e === ".glb") return 1;
  if (e === ".gltf") return 2;
  if (e === ".blend") return 3;
  if (e === ".fbx") return 4;
  if (e === ".obj") return 5;
  return 9;
}

export { PROVIDER_DISPLAY_NAMES, collectFilesRecursive };

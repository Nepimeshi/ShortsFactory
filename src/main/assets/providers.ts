import fs from "node:fs";
import path from "node:path";
import type {
  AssetDownloadFormat,
  AssetLibraryCategory,
  AssetProviderId,
  AssetSearchRequest,
  ProviderSearchStatus,
  RemoteAssetCandidate
} from "../../shared/domainTypes.js";
import { evaluateAssetLicense } from "./licenseFilter.js";
import type { FetchLike } from "./safeDownloader.js";

export const POLYHAVEN_USER_AGENT =
  "ShortsFactory/1.0.0 (+https://shortsfactory.local; Free Educational 3D Studio)";
export const DEFAULT_USER_AGENT = "ShortsFactory/1.0.0 (Free Educational 3D Studio)";

export const PROVIDER_DISPLAY_NAMES: Record<AssetProviderId, string> = {
  shep3d: "3D Asset Server",
  polyhaven: "Poly Haven",
  grab3d: "Grab3D"
};

export interface ProviderClientOptions {
  fetchFn?: FetchLike;
  cacheDir?: string;
  shep3dBaseUrl?: string;
  polyhavenBaseUrl?: string;
  grab3dCatalogUrl?: string;
  minIntervalMs?: Partial<Record<AssetProviderId, number>>;
  cacheTtlMs?: number;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

export function mapToLibraryCategory(
  rawCategories: string[],
  tags: string[],
  title: string
): AssetLibraryCategory {
  const hay = `${rawCategories.join(" ")} ${tags.join(" ")} ${title}`.toLowerCase();
  if (/\b(engine|gear|machine|machinery|turbine|motor|pump|industrial|factory|tool|lathe|valve|piston)\b/.test(hay)) {
    return "machinery";
  }
  if (/\b(electronic|circuit|microchip|computer|laptop|phone|radio|sensor|oscilloscope|geiger|battery|camera|speaker|tv|screen|cable|server)\b/.test(hay)) {
    return "electronics";
  }
  if (/\b(science|lab|laboratory|microscope|telescope|beaker|flask|atom|molecule|physics|chemistry|magnet|solar|satellite|rocket|prism)\b/.test(hay)) {
    return "science";
  }
  if (/\b(anatomy|heart|brain|skeleton|skull|bone|organ|lung|cell|dna|human body|tooth|eye|muscle)\b/.test(hay)) {
    return "anatomy";
  }
  if (/\b(car|truck|vehicle|airplane|plane|ship|boat|train|bicycle|bike|motorcycle|bus|tank|submarine|helicopter|spacecraft)\b/.test(hay)) {
    return "vehicles";
  }
  if (/\b(building|house|tower|bridge|castle|skyscraper|barn|arch|pillar|wall|door|window|architect|city|street)\b/.test(hay)) {
    return "buildings";
  }
  if (/\b(environment|hdri|sky|studio|room|interior|landscape|terrain|desert|forest|mountain|island|stage|backdrop)\b/.test(hay)) {
    return "environments";
  }
  if (/\b(character|human|person|robot|astronaut|soldier|knight|figure|mannequin|avatar)\b/.test(hay)) {
    return "characters";
  }
  if (/\b(animal|dog|cat|bird|fish|horse|shark|insect|dinosaur|dragon|creature|wildlife|bear|wolf)\b/.test(hay)) {
    return "animals";
  }
  if (/\b(nature|tree|plant|flower|rock|stone|leaf|grass|wood|log|mushroom|coral|crystal|water|moss)\b/.test(hay)) {
    return "nature";
  }
  if (/\b(chair|table|lamp|cup|mug|bottle|book|clock|watch|key|pen|desk|sofa|couch|bed|kitchen|plate|bowl|box|bag|furniture)\b/.test(hay)) {
    return "everyday_objects";
  }
  return "other_props";
}

function tokenizeQuery(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function scoreTextMatch(tokens: string[], title: string, desc: string, tags: string[]): number {
  if (tokens.length === 0) return 0.5;
  const titleLower = title.toLowerCase();
  const descLower = desc.toLowerCase();
  const tagsLower = tags.join(" ").toLowerCase();

  let matched = 0;
  let score = 0;
  for (const tok of tokens) {
    if (titleLower.includes(tok)) {
      matched += 1;
      score += 3.0;
    } else if (tagsLower.includes(tok)) {
      matched += 1;
      score += 2.0;
    } else if (descLower.includes(tok)) {
      matched += 1;
      score += 1.0;
    }
  }
  if (matched === 0) return 0;
  const coverage = matched / tokens.length;
  return Number((coverage * 0.65 + Math.min(1, score / (tokens.length * 3)) * 0.35).toFixed(4));
}

export class FreeAssetProvidersClient {
  private readonly fetchFn: FetchLike;
  private readonly cacheDir: string | null;
  private readonly shep3dBaseUrl: string;
  private readonly polyhavenBaseUrl: string;
  private readonly grab3dCatalogUrl: string;
  private readonly minIntervalMs: Record<AssetProviderId, number>;
  private readonly cacheTtlMs: number;

  private readonly lastRequestAt = new Map<AssetProviderId, number>();
  private readonly rateLimitedUntil = new Map<AssetProviderId, number>();
  private readonly searchCache = new Map<string, CacheEntry<RemoteAssetCandidate[]>>();
  private polyhavenCatalogCache: CacheEntry<Record<string, Record<string, unknown>>> | null = null;
  private grab3dCatalogCache: CacheEntry<Array<Record<string, unknown>>> | null = null;

  constructor(options: ProviderClientOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.cacheDir = options.cacheDir ?? null;
    this.shep3dBaseUrl = (options.shep3dBaseUrl ?? "https://3d.shep.bot").replace(/\/+$/, "");
    this.polyhavenBaseUrl = (options.polyhavenBaseUrl ?? "https://api.polyhaven.com").replace(/\/+$/, "");
    this.grab3dCatalogUrl = options.grab3dCatalogUrl ?? "https://grab3d.com/api/v1/models.json";
    this.minIntervalMs = {
      shep3d: options.minIntervalMs?.shep3d ?? 350,
      polyhaven: options.minIntervalMs?.polyhaven ?? 250,
      grab3d: options.minIntervalMs?.grab3d ?? 250
    };
    this.cacheTtlMs = options.cacheTtlMs ?? 15 * 60 * 1000; // 15 minutes
  }

  private async enforceRateLimit(provider: AssetProviderId): Promise<void> {
    const now = Date.now();
    const blockedUntil = this.rateLimitedUntil.get(provider) ?? 0;
    if (blockedUntil > now) {
      const waitSec = Math.ceil((blockedUntil - now) / 1000);
      throw new RateLimitError(
        `${PROVIDER_DISPLAY_NAMES[provider]} rate limited; retry after ${waitSec}s`,
        blockedUntil - now
      );
    }
    const last = this.lastRequestAt.get(provider) ?? 0;
    const elapsed = now - last;
    const minWait = this.minIntervalMs[provider];
    if (elapsed < minWait) {
      await new Promise((r) => setTimeout(r, minWait - elapsed));
    }
    this.lastRequestAt.set(provider, Date.now());
  }

  private async fetchJson<T>(
    provider: AssetProviderId,
    url: string,
    userAgent = DEFAULT_USER_AGENT,
    timeoutMs = 15_000
  ): Promise<T> {
    await this.enforceRateLimit(provider);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.fetchFn(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": userAgent
        },
        signal: controller.signal
      });
      if (res.status === 429) {
        const retryHeader = res.headers.get("retry-after");
        const retrySeconds = retryHeader ? Math.max(1, Number(retryHeader) || 15) : 15;
        const retryMs = retrySeconds * 1000;
        this.rateLimitedUntil.set(provider, Date.now() + retryMs);
        throw new RateLimitError(
          `${PROVIDER_DISPLAY_NAMES[provider]} returned HTTP 429 (Retry-After: ${retrySeconds}s)`,
          retryMs
        );
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${PROVIDER_DISPLAY_NAMES[provider]}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async searchAllProviders(
    request: AssetSearchRequest
  ): Promise<{ results: RemoteAssetCandidate[]; providers: ProviderSearchStatus[]; cached: boolean }> {
    const providersToQuery: AssetProviderId[] =
      request.providers && request.providers.length > 0
        ? request.providers
        : ["shep3d", "polyhaven", "grab3d"];
    const allowCcBy = Boolean(request.allowCcBy);
    const limit = Math.max(1, Math.min(40, request.limit ?? 18));

    const settled = await Promise.all(
      providersToQuery.map(async (provider): Promise<{
        status: ProviderSearchStatus;
        candidates: RemoteAssetCandidate[];
      }> => {
        const started = Date.now();
        const cacheKey = JSON.stringify({
          provider,
          q: request.query.trim().toLowerCase(),
          assetType: request.assetType ?? "model",
          allowCcBy,
          limit
        });
        const cached = this.searchCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
          const filtered = this.filterByCategory(cached.value, request.category);
          return {
            status: {
              provider,
              providerName: PROVIDER_DISPLAY_NAMES[provider],
              status: "cached",
              count: filtered.length,
              tookMs: Date.now() - started
            },
            candidates: filtered
          };
        }

        try {
          let rawCandidates: RemoteAssetCandidate[] = [];
          if (provider === "shep3d") {
            rawCandidates = await this.searchShep3d(request.query, allowCcBy, limit, request.assetType);
          } else if (provider === "polyhaven") {
            rawCandidates = await this.searchPolyHaven(request.query, allowCcBy, limit, request.assetType);
          } else if (provider === "grab3d") {
            rawCandidates = await this.searchGrab3d(request.query, allowCcBy, limit);
          }

          this.searchCache.set(cacheKey, {
            expiresAt: Date.now() + this.cacheTtlMs,
            value: rawCandidates
          });

          const filtered = this.filterByCategory(rawCandidates, request.category);
          return {
            status: {
              provider,
              providerName: PROVIDER_DISPLAY_NAMES[provider],
              status: "ok",
              count: filtered.length,
              tookMs: Date.now() - started
            },
            candidates: filtered
          };
        } catch (err) {
          const isRate = err instanceof RateLimitError;
          return {
            status: {
              provider,
              providerName: PROVIDER_DISPLAY_NAMES[provider],
              status: isRate ? "rate_limited" : "error",
              count: 0,
              tookMs: Date.now() - started,
              error: err instanceof Error ? err.message : String(err)
            },
            candidates: []
          };
        }
      })
    );

    const allCandidates = settled.flatMap((s) => s.candidates);
    allCandidates.sort((a, b) => b.rankScore - a.rankScore);
    const statuses = settled.map((s) => s.status);
    const allCached = statuses.length > 0 && statuses.every((s) => s.status === "cached");
    return {
      results: allCandidates.slice(0, limit * 2),
      providers: statuses,
      cached: allCached
    };
  }

  private filterByCategory(
    candidates: RemoteAssetCandidate[],
    category?: AssetLibraryCategory | "all"
  ): RemoteAssetCandidate[] {
    if (!category || category === "all") return candidates;
    return candidates.filter((c) => c.category === category);
  }

  // -------------------------------------------------------------------------
  // Provider A: 3D Asset Server (https://3d.shep.bot)
  // -------------------------------------------------------------------------

  private async searchShep3d(
    query: string,
    allowCcBy: boolean,
    limit: number,
    assetType: AssetSearchRequest["assetType"] = "model"
  ): Promise<RemoteAssetCandidate[]> {
    const params = new URLSearchParams({
      q: query.trim(),
      free: "true",
      downloadable: "true",
      limit: String(limit)
    });
    if (assetType && assetType !== "all") {
      params.set("type", assetType);
    }
    const url = `${this.shep3dBaseUrl}/v1/search?${params.toString()}`;
    const payload = await this.fetchJson<{ results?: Array<Record<string, unknown>> }>(
      "shep3d",
      url,
      DEFAULT_USER_AGENT
    );
    const results = Array.isArray(payload.results) ? payload.results : [];
    const tokens = tokenizeQuery(query);
    const candidates: RemoteAssetCandidate[] = [];

    for (const item of results) {
      const id = String(item.id ?? "").trim();
      const title = String(item.title ?? item.name ?? "").trim();
      if (!id || !title) continue;

      const priceObj = (item.price ?? {}) as Record<string, unknown>;
      const isFree = priceObj.free === true;
      const downloadable = item.downloadable === true;
      if (!isFree || !downloadable) continue;

      const licObj = (item.license ?? {}) as Record<string, unknown>;
      const rawLicense =
        typeof item.license === "string"
          ? item.license
          : String(licObj.name ?? licObj.id ?? "");
      const author =
        typeof item.author === "string"
          ? item.author
          : typeof item.creator === "string"
            ? item.creator
            : null;
      const sourceUrl = String(item.url ?? `${this.shep3dBaseUrl}/asset/${encodeURIComponent(id)}`);
      const license = evaluateAssetLicense({
        rawLicense,
        commercialUse:
          typeof licObj.commercialUse === "boolean" ? licObj.commercialUse : null,
        attributionRequired:
          typeof licObj.attributionRequired === "boolean" ? licObj.attributionRequired : null,
        isFree,
        author,
        title,
        sourceUrl,
        licenseUrl: typeof licObj.url === "string" ? licObj.url : null,
        allowCcBy
      });
      if (!license.allowed) continue;

      const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t)) : [];
      const categories = Array.isArray(item.categories)
        ? item.categories.map((c) => String(c))
        : item.category
          ? [String(item.category)]
          : [];
      const description = String(item.description ?? item.summary ?? "");
      const resolutions = Array.isArray(item.resolutions)
        ? item.resolutions.map((r) => String(r))
        : [];
      const preferredRes = resolutions.includes("2k")
        ? "2k"
        : resolutions.includes("1k")
          ? "1k"
          : resolutions[0] ?? null;

      const formats: AssetDownloadFormat[] = [];
      if (Array.isArray(item.formats)) {
        for (const f of item.formats) {
          const fmt = String(f).toLowerCase();
          if (fmt === "glb" || fmt === "gltf" || fmt === "fbx" || fmt === "blend" || fmt === "obj") {
            const dlParams = new URLSearchParams({ format: fmt });
            if (preferredRes) dlParams.set("resolution", preferredRes);
            formats.push({
              format: fmt,
              resolution: preferredRes,
              url: `${this.shep3dBaseUrl}/v1/assets/${encodeURIComponent(id)}/download?${dlParams.toString()}`,
              fileName: `${id.replace(/[^a-z0-9._-]+/gi, "_")}.${fmt}`,
              sizeBytes: null
            });
          }
        }
      }
      if (formats.length === 0) {
        const dlParams = new URLSearchParams({ format: "glb" });
        if (preferredRes) dlParams.set("resolution", preferredRes);
        formats.push({
          format: "glb",
          resolution: preferredRes,
          url: `${this.shep3dBaseUrl}/v1/assets/${encodeURIComponent(id)}/download?${dlParams.toString()}`,
          fileName: `${id.replace(/[^a-z0-9._-]+/gi, "_")}.glb`,
          sizeBytes: null
        });
      }

      const rawType = String(item.type ?? "model").toLowerCase();
      const mappedType: RemoteAssetCandidate["assetType"] =
        rawType === "hdri"
          ? "hdri"
          : rawType === "material"
            ? "material"
            : rawType === "texture"
              ? "texture"
              : "model";

      const apiScore = typeof item.score === "number" ? Math.min(1, Math.max(0, item.score)) : 0.6;
      const textScore = scoreTextMatch(tokens, title, description, tags);
      const rankScore = Number((apiScore * 0.5 + textScore * 0.5).toFixed(4));

      candidates.push({
        provider: "shep3d",
        providerName: PROVIDER_DISPLAY_NAMES.shep3d,
        providerAssetId: id,
        title,
        description,
        category: mapToLibraryCategory(categories, tags, title),
        assetType: mappedType,
        tags,
        thumbnailUrl:
          typeof item.thumbnail === "string"
            ? item.thumbnail
            : typeof item.thumbnailUrl === "string"
              ? item.thumbnailUrl
              : `${this.shep3dBaseUrl}/og/asset.png?id=${encodeURIComponent(id)}`,
        sourceUrl,
        author,
        license,
        isFree: true,
        downloadable: true,
        dimensionsMeters: null,
        polygonCount: typeof item.polycount === "number" ? item.polycount : null,
        materials: [],
        formats,
        rankScore,
        suitabilityNotes: `Direct free download via 3D Asset Server (${license.rawName}).`
      });
    }

    return candidates;
  }

  async resolveShep3dDetails(
    candidate: RemoteAssetCandidate,
    allowCcBy: boolean
  ): Promise<RemoteAssetCandidate> {
    try {
      const url = `${this.shep3dBaseUrl}/v1/assets/${encodeURIComponent(candidate.providerAssetId)}`;
      const detail = await this.fetchJson<Record<string, unknown>>(
        "shep3d",
        url,
        DEFAULT_USER_AGENT
      );
      const priceObj = (detail.price ?? { free: candidate.isFree }) as Record<string, unknown>;
      const licObj = (detail.license ?? {}) as Record<string, unknown>;
      const rawLicense =
        typeof detail.license === "string"
          ? detail.license
          : String(licObj.name ?? candidate.license.rawName);
      const verifiedLicense = evaluateAssetLicense({
        rawLicense,
        commercialUse:
          typeof licObj.commercialUse === "boolean"
            ? licObj.commercialUse
            : candidate.license.commercialUse,
        attributionRequired:
          typeof licObj.attributionRequired === "boolean"
            ? licObj.attributionRequired
            : candidate.license.attributionRequired,
        isFree: priceObj.free === true,
        author: typeof detail.author === "string" ? detail.author : candidate.author,
        title: candidate.title,
        sourceUrl: candidate.sourceUrl,
        licenseUrl: typeof licObj.url === "string" ? licObj.url : candidate.license.licenseUrl,
        allowCcBy
      });

      const formats: AssetDownloadFormat[] = [];
      if (Array.isArray(detail.files)) {
        for (const f of detail.files as Array<Record<string, unknown>>) {
          const fileUrl = String(f.url ?? "");
          const fmt = String(f.format ?? "").toLowerCase();
          if (
            fileUrl &&
            (fmt === "glb" || fmt === "gltf" || fmt === "fbx" || fmt === "blend" || fmt === "obj" || fmt === "zip")
          ) {
            formats.push({
              format: fmt,
              resolution: typeof f.resolution === "string" ? f.resolution : null,
              url: fileUrl,
              fileName: String(f.name ?? path.basename(new URL(fileUrl).pathname)),
              sizeBytes: typeof f.size === "number" ? f.size : null
            });
          }
        }
      }

      return {
        ...candidate,
        description:
          typeof detail.description === "string" && detail.description.trim()
            ? detail.description
            : candidate.description,
        license: verifiedLicense,
        formats: formats.length > 0 ? formats : candidate.formats
      };
    } catch {
      return candidate;
    }
  }

  // -------------------------------------------------------------------------
  // Provider B: Poly Haven (https://api.polyhaven.com)
  // -------------------------------------------------------------------------

  private async getPolyHavenCatalog(
    typeParam: "models" | "hdris" | "textures"
  ): Promise<Record<string, Record<string, unknown>>> {
    if (typeParam === "models" && this.polyhavenCatalogCache && this.polyhavenCatalogCache.expiresAt > Date.now()) {
      return this.polyhavenCatalogCache.value;
    }
    const data = await this.fetchJson<Record<string, Record<string, unknown>>>(
      "polyhaven",
      `${this.polyhavenBaseUrl}/assets?t=${typeParam}`,
      POLYHAVEN_USER_AGENT
    );
    if (typeParam === "models") {
      this.polyhavenCatalogCache = {
        expiresAt: Date.now() + this.cacheTtlMs,
        value: data
      };
    }
    return data;
  }

  private async searchPolyHaven(
    query: string,
    allowCcBy: boolean,
    limit: number,
    assetType: AssetSearchRequest["assetType"] = "model"
  ): Promise<RemoteAssetCandidate[]> {
    const typeParam: "models" | "hdris" | "textures" =
      assetType === "hdri"
        ? "hdris"
        : assetType === "material" || assetType === "texture"
          ? "textures"
          : "models";
    const catalog = await this.getPolyHavenCatalog(typeParam);
    const tokens = tokenizeQuery(query);

    const scored: Array<{ id: string; item: Record<string, unknown>; score: number }> = [];
    for (const [id, item] of Object.entries(catalog)) {
      const title = String(item.name ?? id);
      const desc = String(item.description ?? "");
      const tags = [
        ...(Array.isArray(item.tags) ? item.tags.map((t) => String(t)) : []),
        ...(Array.isArray(item.categories) ? item.categories.map((c) => String(c)) : [])
      ];
      const score = scoreTextMatch(tokens, title, desc, tags);
      if (score > 0 || tokens.length === 0) {
        scored.push({ id, item, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, limit);
    const candidates: RemoteAssetCandidate[] = [];

    for (const entry of top) {
      const { id, item, score } = entry;
      const title = String(item.name ?? id);
      const description = String(item.description ?? "");
      const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t)) : [];
      const categories = Array.isArray(item.categories)
        ? item.categories.map((c) => String(c))
        : [];
      const authorsObj = (item.authors ?? {}) as Record<string, unknown>;
      const author = Object.keys(authorsObj).join(", ") || "Poly Haven";
      const sourceUrl = `https://polyhaven.com/a/${encodeURIComponent(id)}`;
      const license = evaluateAssetLicense({
        rawLicense: "CC0-1.0",
        commercialUse: true,
        attributionRequired: false,
        isFree: true,
        author,
        title,
        sourceUrl,
        licenseUrl: "https://polyhaven.com/license",
        allowCcBy
      });

      // Poly Haven dimensions are reported in millimeters -> convert to meters
      let dimensionsMeters: [number, number, number] | null = null;
      if (Array.isArray(item.dimensions) && item.dimensions.length === 3) {
        const x = Number(item.dimensions[0]);
        const y = Number(item.dimensions[1]);
        const z = Number(item.dimensions[2]);
        if (
          Number.isFinite(x) &&
          Number.isFinite(y) &&
          Number.isFinite(z) &&
          x > 0 &&
          y > 0 &&
          z > 0
        ) {
          dimensionsMeters = [
            Number((x / 1000).toFixed(3)),
            Number((y / 1000).toFixed(3)),
            Number((z / 1000).toFixed(3))
          ];
        }
      }

      const mappedType: RemoteAssetCandidate["assetType"] =
        typeParam === "hdris" ? "hdri" : typeParam === "textures" ? "material" : "model";

      candidates.push({
        provider: "polyhaven",
        providerName: PROVIDER_DISPLAY_NAMES.polyhaven,
        providerAssetId: id,
        title,
        description,
        category: mapToLibraryCategory(categories, tags, title),
        assetType: mappedType,
        tags,
        thumbnailUrl: `https://cdn.polyhaven.com/asset_img/thumbs/${encodeURIComponent(id)}.png?width=512`,
        sourceUrl,
        author,
        license,
        isFree: true,
        downloadable: true,
        dimensionsMeters,
        polygonCount: typeof item.polycount === "number" ? item.polycount : null,
        materials: [],
        formats: [],
        rankScore: score,
        suitabilityNotes: `Official Poly Haven CC0 ${mappedType} (files resolved on download).`
      });
    }

    return candidates;
  }

  async resolvePolyHavenFiles(
    candidate: RemoteAssetCandidate,
    preferredResolution: "1k" | "2k" | "4k" = "2k"
  ): Promise<AssetDownloadFormat[]> {
    const filesObj = await this.fetchJson<Record<string, unknown>>(
      "polyhaven",
      `${this.polyhavenBaseUrl}/files/${encodeURIComponent(candidate.providerAssetId)}`,
      POLYHAVEN_USER_AGENT
    );
    const formats: AssetDownloadFormat[] = [];
    const resOrder = [preferredResolution, "2k", "1k", "4k"];

    const extractEntry = (
      formatKey: "gltf" | "blend" | "fbx",
      innerKey: string
    ): void => {
      const container = filesObj[formatKey] as Record<string, Record<string, unknown>> | undefined;
      if (!container) return;
      for (const res of resOrder) {
        const resObj = container[res];
        if (!resObj) continue;
        const inner = (resObj[innerKey] ?? resObj[formatKey]) as Record<string, unknown> | undefined;
        if (!inner || typeof inner.url !== "string") continue;
        const includeRaw = (inner.include ?? {}) as Record<string, Record<string, unknown>>;
        const includeFiles = Object.entries(includeRaw)
          .filter(([, meta]) => typeof meta?.url === "string")
          .map(([relPath, meta]) => ({
            relativePath: relPath,
            url: String(meta.url),
            sizeBytes: typeof meta.size === "number" ? meta.size : null
          }));
        formats.push({
          format: formatKey,
          resolution: res,
          url: inner.url,
          fileName: path.basename(new URL(inner.url).pathname),
          sizeBytes: typeof inner.size === "number" ? inner.size : null,
          includeFiles
        });
        break;
      }
    };

    extractEntry("gltf", "gltf");
    extractEntry("blend", "blend");
    extractEntry("fbx", "fbx");

    // HDRI support
    const hdriContainer = filesObj.hdri as Record<string, Record<string, unknown>> | undefined;
    if (hdriContainer) {
      for (const res of resOrder) {
        const resObj = hdriContainer[res];
        const hdr = (resObj?.hdr ?? resObj?.exr) as Record<string, unknown> | undefined;
        if (hdr && typeof hdr.url === "string") {
          formats.push({
            format: resObj?.hdr ? "hdr" : "exr",
            resolution: res,
            url: hdr.url,
            fileName: path.basename(new URL(hdr.url).pathname),
            sizeBytes: typeof hdr.size === "number" ? hdr.size : null
          });
          break;
        }
      }
    }

    return formats;
  }

  // -------------------------------------------------------------------------
  // Provider C: Grab3D (https://grab3d.com/api/v1/models.json)
  // -------------------------------------------------------------------------

  private async getGrab3dCatalog(): Promise<Array<Record<string, unknown>>> {
    if (this.grab3dCatalogCache && this.grab3dCatalogCache.expiresAt > Date.now()) {
      return this.grab3dCatalogCache.value;
    }

    const diskCachePath = this.cacheDir ? path.join(this.cacheDir, "grab3d-models-cache.json") : null;
    if (diskCachePath && fs.existsSync(diskCachePath)) {
      try {
        const stat = fs.statSync(diskCachePath);
        if (Date.now() - stat.mtimeMs < 6 * 60 * 60 * 1000) {
          const parsed = JSON.parse(fs.readFileSync(diskCachePath, "utf8")) as {
            models?: Array<Record<string, unknown>>;
          };
          if (Array.isArray(parsed.models)) {
            this.grab3dCatalogCache = {
              expiresAt: Date.now() + this.cacheTtlMs,
              value: parsed.models
            };
            return parsed.models;
          }
        }
      } catch {
        // Re-fetch on corrupt cache
      }
    }

    const payload = await this.fetchJson<{ models?: Array<Record<string, unknown>> }>(
      "grab3d",
      this.grab3dCatalogUrl,
      DEFAULT_USER_AGENT,
      25_000
    );
    const models = Array.isArray(payload.models) ? payload.models : [];
    this.grab3dCatalogCache = {
      expiresAt: Date.now() + this.cacheTtlMs,
      value: models
    };

    if (diskCachePath && models.length > 0) {
      try {
        fs.mkdirSync(path.dirname(diskCachePath), { recursive: true });
        fs.writeFileSync(diskCachePath, JSON.stringify({ models }), "utf8");
      } catch {
        // Non-fatal cache write failure
      }
    }
    return models;
  }

  private async searchGrab3d(
    query: string,
    allowCcBy: boolean,
    limit: number
  ): Promise<RemoteAssetCandidate[]> {
    const models = await this.getGrab3dCatalog();
    const tokens = tokenizeQuery(query);
    const scored: Array<{ item: Record<string, unknown>; score: number }> = [];

    for (const item of models) {
      const nameObj = (item.name ?? {}) as Record<string, unknown>;
      const title =
        typeof item.name === "string"
          ? item.name
          : String(nameObj.en ?? item.slug ?? "");
      const summary = String(item.summary ?? "");
      const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t)) : [];
      const textScore = scoreTextMatch(tokens, title, summary, tags);
      if (textScore <= 0 && tokens.length > 0) continue;

      const tier = String(item.tier ?? "").toLowerCase();
      const detailBonus = tier.includes("high") ? 0.08 : 0;
      scored.push({
        item,
        score: Number(Math.min(1, textScore + detailBonus).toFixed(4))
      });
    }

    scored.sort((a, b) => b.score - a.score);
    const candidates: RemoteAssetCandidate[] = [];

    for (const { item, score } of scored.slice(0, limit)) {
      const slug = String(item.slug ?? "").trim();
      const nameObj = (item.name ?? {}) as Record<string, unknown>;
      const title =
        typeof item.name === "string" ? item.name : String(nameObj.en ?? slug);
      if (!slug || !title) continue;

      const summary = String(item.summary ?? "");
      const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t)) : [];
      const categories = [String(item.category ?? ""), String(item.categoryName ?? "")].filter(Boolean);
      const sourceUrl = `https://grab3d.com/models/${encodeURIComponent(slug)}`;
      const originObj = (item.origin ?? {}) as Record<string, unknown>;
      const license = evaluateAssetLicense({
        rawLicense: String(item.license ?? ""),
        commercialUse: true,
        attributionRequired: false,
        isFree: true,
        author: "Grab3D",
        title,
        sourceUrl,
        licenseUrl: typeof originObj.licenseUrl === "string" ? originObj.licenseUrl : null,
        allowCcBy
      });
      if (!license.allowed) continue;

      const specs = (item.specs ?? {}) as Record<string, unknown>;
      let dimensionsMeters: [number, number, number] | null = null;
      if (Array.isArray(specs.dimensionsMeters) && specs.dimensionsMeters.length === 3) {
        const dims = specs.dimensionsMeters.map((v) => Number(v));
        if (dims.every((n) => Number.isFinite(n) && n > 0)) {
          dimensionsMeters = [dims[0]!, dims[1]!, dims[2]!];
        }
      }

      const rawFiles = Array.isArray(item.files) ? (item.files as Array<Record<string, unknown>>) : [];
      const formats: AssetDownloadFormat[] = [];
      for (const f of rawFiles) {
        const rawFmt = String(f.format ?? "").toLowerCase();
        const url = String(f.url ?? "");
        if (!url) continue;
        const mappedFmt: AssetDownloadFormat["format"] | null =
          rawFmt === "glb"
            ? "glb"
            : rawFmt === "gltf"
              ? "gltf"
              : rawFmt === "fbx"
                ? "fbx"
                : rawFmt === "blend"
                  ? "blend"
                  : rawFmt === "obj-zip"
                    ? "zip"
                    : rawFmt === "obj"
                      ? "obj"
                      : null;
        if (!mappedFmt) continue;
        formats.push({
          format: mappedFmt,
          variant: typeof f.variant === "string" ? f.variant : null,
          url,
          fileName: String(f.file ?? `${slug}.${mappedFmt}`),
          sizeBytes: typeof f.bytes === "number" ? f.bytes : null
        });
      }
      if (formats.length === 0) continue;

      // Prioritize full GLB -> light GLB -> blend -> fbx
      formats.sort((a, b) => formatPriority(a) - formatPriority(b));

      const media = (item.media ?? {}) as Record<string, unknown>;
      const thumbnailUrl =
        typeof media.thumbnailSmall === "string"
          ? media.thumbnailSmall
          : typeof media.thumbnail === "string"
            ? media.thumbnail
            : null;
      const maps = Array.isArray(specs.maps) ? specs.maps.map((m) => String(m)) : [];

      candidates.push({
        provider: "grab3d",
        providerName: PROVIDER_DISPLAY_NAMES.grab3d,
        providerAssetId: slug,
        title,
        description: summary,
        category: mapToLibraryCategory(categories, tags, title),
        assetType: "model",
        tags,
        thumbnailUrl,
        sourceUrl,
        author: "Grab3D",
        license,
        isFree: true,
        downloadable: true,
        dimensionsMeters,
        polygonCount: typeof specs.triangles === "number" ? specs.triangles : null,
        materials: maps,
        formats,
        detailTier: typeof item.tier === "string" ? item.tier : null,
        rankScore: score,
        suitabilityNotes: `Grab3D ${String(item.tier ?? "standard")} CC0 model (${formats[0]?.format.toUpperCase()}).`
      });
    }

    return candidates;
  }
}

function formatPriority(f: AssetDownloadFormat): number {
  const isFull = !f.variant || f.variant === "full";
  if (f.format === "glb" && isFull) return 1;
  if (f.format === "glb") return 2;
  if (f.format === "gltf") return 3;
  if (f.format === "blend" && isFull) return 4;
  if (f.format === "fbx" && isFull) return 5;
  if (f.format === "obj" || f.format === "zip") return 6;
  return 9;
}

export class RateLimitError extends Error {
  constructor(
    message: string,
    public readonly retryAfterMs: number
  ) {
    super(message);
    this.name = "RateLimitError";
  }
}

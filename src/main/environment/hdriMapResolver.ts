import fs from "node:fs";
import path from "node:path";
import type { EnvironmentPresetId } from "../../shared/domainTypes.js";
import type { AppLogger } from "../logging/logger.js";

export interface ResolvedHdriMap {
  hdriId: string;
  hdriName: string;
  license: "CC0";
  sourceUrl: string;
  localPath: string;
  reusedFromCache: boolean;
}

interface PolyHavenHdriCatalogEntry {
  name?: string;
  categories?: string[];
  tags?: string[];
  download_count?: number;
}

const PRESET_HDRI_KEYWORDS: Record<EnvironmentPresetId, string[]> = {
  cinematic_scientific: ["studio", "indoor", "laboratory", "clean", "softbox", "neutral"],
  futuristic_laboratory: ["studio", "indoor", "neon", "modern", "hall", "clean"],
  realistic_industrial: ["industrial", "workshop", "warehouse", "factory", "garage", "machine"],
  microscopic_visualization: ["studio", "soft", "dark", "blue", "indoor"],
  deep_space: ["night", "stars", "sky", "dark", "clear"],
  natural_documentary: ["outdoor", "nature", "sky", "daylight", "field", "hill"],
  architectural: ["interior", "architecture", "hall", "gallery", "museum", "atrium"],
  cinematic_abstract: ["studio", "neon", "colored", "dramatic", "indoor"],
  minimal_studio: ["studio", "small", "softbox", "photo", "clean"],
  dark_technical_visualization: ["studio", "dark", "night", "indoor", "warehouse", "contrast"]
};

const POLY_HAVEN_HEADERS = {
  "User-Agent": "ShortsFactory/1.0 (+https://github.com/Nepimeshi/ShortsFactory)",
  Accept: "application/json"
};

let cachedCatalog: Record<string, PolyHavenHdriCatalogEntry> | null = null;
let cachedCatalogAt = 0;

function scoreHdriEntry(
  id: string,
  entry: PolyHavenHdriCatalogEntry,
  queryTokens: string[]
): number {
  const hay = [
    id,
    entry.name ?? "",
    ...(entry.categories ?? []),
    ...(entry.tags ?? [])
  ]
    .join(" ")
    .toLowerCase();

  let score = 0;
  for (const tok of queryTokens) {
    if (tok.length >= 3 && hay.includes(tok)) {
      score += 10;
    }
  }
  const popularity = Number(entry.download_count ?? 0);
  if (Number.isFinite(popularity) && popularity > 0) {
    score += Math.min(5, Math.log10(popularity + 1));
  }
  return score;
}

export async function resolveFreeCc0HdriMap(params: {
  presetId: EnvironmentPresetId;
  queryHint?: string;
  cacheRootDir: string;
  logger?: AppLogger;
  fetchImpl?: typeof fetch;
}): Promise<ResolvedHdriMap | null> {
  const fetchFn = params.fetchImpl ?? fetch;
  const hdriCacheDir = path.join(params.cacheRootDir, "env-hdri-cache");
  fs.mkdirSync(hdriCacheDir, { recursive: true });

  const presetTokens = PRESET_HDRI_KEYWORDS[params.presetId] ?? ["studio", "indoor"];
  const hintTokens = (params.queryHint ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);
  const queryTokens = Array.from(new Set([...hintTokens, ...presetTokens]));

  try {
    // Cache Poly Haven HDRI catalog in memory for 30 minutes
    const now = Date.now();
    let catalog = cachedCatalog;
    if (!catalog || now - cachedCatalogAt > 30 * 60 * 1000) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const res = await fetchFn("https://api.polyhaven.com/assets?t=hdris", {
          headers: POLY_HAVEN_HEADERS,
          signal: controller.signal
        });
        if (!res.ok) {
          throw new Error(`Poly Haven HDRI catalog HTTP ${res.status}`);
        }
        catalog = (await res.json()) as Record<string, PolyHavenHdriCatalogEntry>;
        cachedCatalog = catalog;
        cachedCatalogAt = now;
      } finally {
        clearTimeout(timer);
      }
    }

    const ranked = Object.entries(catalog)
      .map(([id, entry]) => ({
        id,
        entry,
        score: scoreHdriEntry(id, entry, queryTokens)
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);

    if (ranked.length === 0) return null;

    // Pick best match; check local cache first
    for (const candidate of ranked) {
      const safeId = candidate.id.replace(/[^a-zA-Z0-9_-]/g, "_");
      const localPath = path.join(hdriCacheDir, `${safeId}_1k.hdr`);
      const hdriName = candidate.entry.name || candidate.id;
      const sourceUrl = `https://polyhaven.com/a/${candidate.id}`;

      if (fs.existsSync(localPath) && fs.statSync(localPath).size > 1024) {
        return {
          hdriId: candidate.id,
          hdriName,
          license: "CC0",
          sourceUrl,
          localPath,
          reusedFromCache: true
        };
      }

      // Fetch file manifest for 1k HDR (fast download, low CPU RAM)
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      let hdrUrl: string | null = null;
      try {
        const filesRes = await fetchFn(
          `https://api.polyhaven.com/files/${encodeURIComponent(candidate.id)}`,
          { headers: POLY_HAVEN_HEADERS, signal: controller.signal }
        );
        if (!filesRes.ok) continue;
        const filesJson = (await filesRes.json()) as {
          hdri?: Record<string, { hdr?: { url?: string } }>;
        };
        hdrUrl =
          filesJson.hdri?.["1k"]?.hdr?.url ??
          filesJson.hdri?.["2k"]?.hdr?.url ??
          null;
      } finally {
        clearTimeout(timer);
      }

      if (!hdrUrl) continue;

      const dlController = new AbortController();
      const dlTimer = setTimeout(() => dlController.abort(), 25000);
      try {
        const binRes = await fetchFn(hdrUrl, {
          headers: POLY_HAVEN_HEADERS,
          signal: dlController.signal
        });
        if (!binRes.ok) continue;
        const buf = Buffer.from(await binRes.arrayBuffer());
        if (buf.length > 25 * 1024 * 1024) continue;
        const partPath = `${localPath}.part`;
        fs.writeFileSync(partPath, buf);
        fs.renameSync(partPath, localPath);
      } finally {
        clearTimeout(dlTimer);
      }

      if (fs.existsSync(localPath) && fs.statSync(localPath).size > 1024) {
        params.logger?.info(
          "environment:hdri",
          `Cached free CC0 HDRI map "${hdriName}" (${candidate.id})`,
          { localPath }
        );
        return {
          hdriId: candidate.id,
          hdriName,
          license: "CC0",
          sourceUrl,
          localPath,
          reusedFromCache: false
        };
      }
    }
  } catch (err) {
    params.logger?.warn(
      "environment:hdri",
      "Free CC0 HDRI map lookup unavailable; falling back to procedural World gradient dome",
      err instanceof Error ? err.message : String(err)
    );
  }

  return null;
}

export function resetHdriCatalogCacheForTests(): void {
  cachedCatalog = null;
  cachedCatalogAt = 0;
}

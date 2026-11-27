import React, { useMemo, useState } from "react";
import type {
  AssetDiscoveryReport,
  AssetLibraryCategory,
  AssetLibraryDashboardState,
  AssetLibraryProgressEvent,
  AssetProviderId,
  AssetSearchRequest,
  AssetSearchResponse,
  LocalAssetRecord,
  ProjectContentBundle,
  ProjectRecord,
  RemoteAssetCandidate
} from "../../shared/domainTypes.js";

interface AssetLibraryViewProps {
  activeProject: ProjectRecord | null;
  projectBundle: ProjectContentBundle | null;
  state: AssetLibraryDashboardState | null;
  progress: AssetLibraryProgressEvent | null;
  onRefreshState: () => Promise<void>;
  onSearchRemote: (request: AssetSearchRequest) => Promise<AssetSearchResponse>;
  onDownloadAsset: (input: {
    candidate: RemoteAssetCandidate;
    projectId?: string | null;
    preferredFormat?: string;
    allowCcBy?: boolean;
  }) => Promise<LocalAssetRecord>;
  onDiscoverForProject: (input: {
    projectId: string;
    allowCcBy?: boolean;
  }) => Promise<AssetDiscoveryReport>;
  onReuseInProject: (input: {
    localAssetId: string;
    projectId: string;
    persistentAssetId?: string | null;
  }) => Promise<LocalAssetRecord>;
  onToggleFavorite: (localAssetId: string) => Promise<LocalAssetRecord>;
  onRemoveAsset: (localAssetId: string) => Promise<void>;
  onRetryValidation: (localAssetId: string) => Promise<LocalAssetRecord>;
  onOpenAssetFolder: (localAssetId: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => Promise<void>;
}

const CATEGORIES: Array<{ id: AssetLibraryCategory | "all"; label: string }> = [
  { id: "all", label: "All Categories" },
  { id: "machinery", label: "Machinery" },
  { id: "electronics", label: "Electronics" },
  { id: "science", label: "Science" },
  { id: "anatomy", label: "Anatomy" },
  { id: "vehicles", label: "Vehicles" },
  { id: "buildings", label: "Buildings" },
  { id: "environments", label: "Environments" },
  { id: "characters", label: "Characters" },
  { id: "animals", label: "Animals" },
  { id: "nature", label: "Nature" },
  { id: "everyday_objects", label: "Everyday Objects" },
  { id: "other_props", label: "Other Props" }
];

const PROVIDERS: Array<{ id: AssetProviderId; name: string }> = [
  { id: "shep3d", name: "3D Asset Server" },
  { id: "polyhaven", name: "Poly Haven" },
  { id: "grab3d", name: "Grab3D" },
  { id: "gobkit", name: "Gobkit (CC0 Rigged/Animated)" },
  { id: "3dvalley", name: "3D Valley (CC0)" }
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDims(dims: [number, number, number] | null): string {
  if (!dims) return "—";
  return `${dims[0].toFixed(2)} × ${dims[1].toFixed(2)} × ${dims[2].toFixed(2)} m`;
}

export const AssetLibraryView: React.FC<AssetLibraryViewProps> = ({
  activeProject,
  projectBundle,
  state,
  progress,
  onRefreshState,
  onSearchRemote,
  onDownloadAsset,
  onDiscoverForProject,
  onReuseInProject,
  onToggleFavorite,
  onRemoveAsset,
  onRetryValidation,
  onOpenAssetFolder,
  onOpenExternalUrl
}) => {
  const [tab, setTab] = useState<"search" | "local" | "history">("search");
  const [query, setQuery] = useState("");
  const [selectedProviders, setSelectedProviders] = useState<AssetProviderId[]>([
    "shep3d",
    "polyhaven",
    "grab3d",
    "gobkit"
  ]);
  const [category, setCategory] = useState<AssetLibraryCategory | "all">("all");
  const [assetType, setAssetType] = useState<
    "model" | "character_rigged" | "character_animated" | "animation_clip" | "hdri" | "material" | "all"
  >("all");
  const [riggedOnly, setRiggedOnly] = useState(false);
  const [animatedOnly, setAnimatedOnly] = useState(false);
  const [actionQuery, setActionQuery] = useState("");
  const [allowCcByOverride, setAllowCcByOverride] = useState<boolean>(
    Boolean(state?.allowCcBy)
  );
  const [searchResponse, setSearchResponse] = useState<AssetSearchResponse | null>(null);
  const [discoveryReport, setDiscoveryReport] = useState<AssetDiscoveryReport | null>(null);

  const [localFilter, setLocalFilter] = useState("");
  const [localCategory, setLocalCategory] = useState<AssetLibraryCategory | "all">("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toggleProvider = (pid: AssetProviderId) => {
    setSelectedProviders((prev) =>
      prev.includes(pid)
        ? prev.length > 1
          ? prev.filter((p) => p !== pid)
          : prev
        : [...prev, pid]
    );
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setNotice(null);
    setBusyKey("search");
    try {
      const res = await onSearchRemote({
        query: query.trim() || (riggedOnly || animatedOnly ? "character" : "chair"),
        providers: selectedProviders,
        category,
        assetType,
        riggedOnly,
        animatedOnly,
        actionQuery: actionQuery.trim() || undefined,
        allowCcBy: allowCcByOverride,
        limit: 18
      });
      setSearchResponse(res);
      setTab("search");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownload = async (candidate: RemoteAssetCandidate) => {
    setError(null);
    setNotice(null);
    const key = `dl:${candidate.provider}:${candidate.providerAssetId}`;
    setBusyKey(key);
    try {
      const saved = await onDownloadAsset({
        candidate,
        projectId: activeProject?.id ?? null,
        allowCcBy: allowCcByOverride
      });
      await onRefreshState();
      setNotice(
        `Downloaded & CPU-validated "${saved.name}" (${saved.polygonCount ?? 0} polys, ${saved.license.rawName}) from ${saved.providerName}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleAutoDiscover = async () => {
    if (!activeProject) return;
    setError(null);
    setNotice(null);
    setBusyKey("discover");
    try {
      const report = await onDiscoverForProject({
        projectId: activeProject.id,
        allowCcBy: allowCcByOverride
      });
      setDiscoveryReport(report);
      await onRefreshState();
      setNotice(
        `Auto-discovery finished: ${report.acquiredCount} downloaded, ${report.reusedCount} reused locally, ${report.proceduralFallbackCount} procedural fallback.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const filteredLocalAssets = useMemo(() => {
    const items = state?.assets ?? [];
    const q = localFilter.trim().toLowerCase();
    return items.filter((item) => {
      if (favoritesOnly && !item.favorite) return false;
      if (localCategory !== "all" && item.category !== localCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.providerName.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q)) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [state?.assets, localFilter, localCategory, favoritesOnly]);

  const downloadedKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const a of state?.assets ?? []) {
      set.add(`${a.provider}:${a.providerAssetId}`);
    }
    return set;
  }, [state?.assets]);

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
            <h1 className="page-title">Free 3D Asset Library</h1>
            <span className="badge badge-ok">100% Free • CC0 Default</span>
            <span className="badge">Poly Haven • 3D Asset Server • Grab3D</span>
          </div>
          <p className="page-subtitle">
            Search free 3D models, HDRIs &amp; textures across public APIs, verify licenses, download
            automatically, validate on CPU in Blender, and reuse across projects — no API keys or
            paid subscriptions.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!activeProject || !projectBundle?.assetRegistry || busyKey !== null}
            onClick={() => void handleAutoDiscover()}
            title={
              projectBundle?.assetRegistry
                ? "Automatically discover, download, and CPU-validate free 3D assets for this project's Animation Blueprint"
                : "Generate an Animation Blueprint first to enable automatic asset discovery"
            }
          >
            {busyKey === "discover"
              ? "Auto-Discovering Assets..."
              : "Auto-Discover for Active Project"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busyKey !== null}
            onClick={() => void onRefreshState()}
          >
            Refresh Library
          </button>
        </div>
      </div>

      {/* Summary & Daily Usage Target bar */}
      <div className="card" style={{ marginBottom: 14, padding: "10px 14px" }}>
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "center", fontSize: 12.5 }}>
          <span>
            <strong>Local Assets:</strong> {state?.assets.length ?? 0}
          </span>
          <span>
            <strong>Local Storage:</strong> {formatBytes(state?.totalStorageBytes ?? 0)}
          </span>
          <span>
            <strong>Today&apos;s Acquired:</strong> {state?.todayAcquiredCount ?? 0} / target{" "}
            {state?.dailyUsageTarget ?? 2}{" "}
            <span style={{ color: "var(--text-secondary)" }}>(optional target, no daily cap)</span>
          </span>
          <span>
            <strong>License Mode:</strong>{" "}
            <span className="badge badge-ok">
              {allowCcByOverride ? "CC0 + CC BY (Auto Attribution)" : "CC0 / Public Domain Only"}
            </span>
          </span>
          <span>
            <strong>Attributions Tracked:</strong> {state?.attributionRecords.length ?? 0}
          </span>
        </div>
      </div>

      {progress && progress.status === "running" && (
        <div className="alert-banner" style={{ marginBottom: 14 }}>
          <strong>{progress.stage.toUpperCase()} ({progress.percent}%):</strong> {progress.message}
        </div>
      )}

      {error && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      {notice && (
        <div className="alert-banner" style={{ marginBottom: 14, borderColor: "var(--status-ok)" }}>
          {notice}
        </div>
      )}

      {/* Sub-tabs */}
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <button
          type="button"
          className={`btn btn-sm ${tab === "search" ? "btn-primary" : ""}`}
          onClick={() => setTab("search")}
        >
          Search Free Providers ({searchResponse?.results.length ?? 0})
        </button>
        <button
          type="button"
          className={`btn btn-sm ${tab === "local" ? "btn-primary" : ""}`}
          onClick={() => setTab("local")}
        >
          Local Asset Library ({state?.assets.length ?? 0})
        </button>
        <button
          type="button"
          className={`btn btn-sm ${tab === "history" ? "btn-primary" : ""}`}
          onClick={() => setTab("history")}
        >
          Download History &amp; Attribution ({state?.history.length ?? 0})
        </button>
      </div>

      {/* Discovery Report Banner */}
      {discoveryReport && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <strong>Automatic Project Asset Discovery Report</strong>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setDiscoveryReport(null)}
            >
              Dismiss
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
            {discoveryReport.results.map((r) => (
              <div
                key={r.persistentAssetId}
                style={{
                  display: "flex",
                  gap: 8,
                  alignItems: "center",
                  flexWrap: "wrap",
                  padding: "4px 0",
                  borderBottom: "1px solid var(--border-subtle)"
                }}
              >
                <span className="mono">{r.objectName}</span>
                <span
                  className={`badge ${
                    r.status === "acquired"
                      ? "badge-ok"
                      : r.status === "reused_local"
                        ? "badge-accent"
                        : "badge-warn"
                  }`}
                >
                  {r.status}
                </span>
                <span style={{ color: "var(--text-secondary)" }}>{r.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 1: REMOTE SEARCH */}
      {tab === "search" && (
        <div>
          <form className="card" onSubmit={(e) => void handleSearch(e)} style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
              <input
                className="input"
                style={{ flex: 2, minWidth: 220 }}
                placeholder="Search free 3D models (e.g. microscope, turbine, chair, telescope, car)..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select
                className="select"
                value={category}
                onChange={(e) => setCategory(e.target.value as AssetLibraryCategory | "all")}
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                className="select"
                value={assetType}
                onChange={(e) =>
                  setAssetType(
                    e.target.value as
                      | "model"
                      | "character_rigged"
                      | "character_animated"
                      | "animation_clip"
                      | "hdri"
                      | "material"
                      | "all"
                  )
                }
              >
                <option value="all">All Asset Types</option>
                <option value="character_animated">Animated Characters</option>
                <option value="character_rigged">Rigged Characters</option>
                <option value="animation_clip">Animation Clips</option>
                <option value="model">3D Models &amp; Props</option>
                <option value="hdri">HDRI Environment Maps</option>
                <option value="material">Materials / Textures</option>
              </select>
              <input
                className="input"
                style={{ maxWidth: 170 }}
                placeholder="Action (idle, walk, attack...)"
                value={actionQuery}
                onChange={(e) => setActionQuery(e.target.value)}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busyKey !== null}
              >
                {busyKey === "search" ? "Searching..." : "Search Providers"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busyKey !== null}
                onClick={async () => {
                  setError(null);
                  setNotice(null);
                  setBusyKey("import-local");
                  try {
                    const imported = await window.shortsFactory.importLocalCharacterOrAnimation({
                      projectId: activeProject?.id ?? null
                    });
                    if (imported) {
                      await onRefreshState();
                      setTab("local");
                      setNotice(
                        `Imported "${imported.name}" (${imported.skeleton?.boneCount ?? 0} bones, ${imported.animations?.length ?? 0} animation clip(s)).`
                      );
                    }
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  } finally {
                    setBusyKey(null);
                  }
                }}
              >
                Import Mixamo FBX / Local
              </button>
            </div>

            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", fontSize: 12.5 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ color: "var(--text-secondary)" }}>Providers:</span>
                {PROVIDERS.map((p) => (
                  <label key={p.id} style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={selectedProviders.includes(p.id)}
                      onChange={() => toggleProvider(p.id)}
                    />
                    <span>{p.name}</span>
                  </label>
                ))}
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={riggedOnly}
                  onChange={(e) => setRiggedOnly(e.target.checked)}
                />
                <span>Rigged Only</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={animatedOnly}
                  onChange={(e) => setAnimatedOnly(e.target.checked)}
                />
                <span>Animated Only</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={allowCcByOverride}
                  onChange={(e) => setAllowCcByOverride(e.target.checked)}
                />
                <span>Allow CC BY (auto-generate attribution)</span>
              </label>
            </div>
          </form>

          {searchResponse && (
            <>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                {searchResponse.providers.map((ps) => (
                  <span
                    key={ps.provider}
                    className={`badge ${
                      ps.status === "ok" || ps.status === "cached"
                        ? "badge-ok"
                        : ps.status === "rate_limited"
                          ? "badge-warn"
                          : "badge-err"
                    }`}
                    title={ps.error ?? undefined}
                  >
                    {ps.providerName}: {ps.status} ({ps.count}) • {ps.tookMs}ms
                  </span>
                ))}
              </div>

              {searchResponse.results.length === 0 ? (
                <div className="card">
                  <p style={{ color: "var(--text-secondary)", margin: 0 }}>
                    No free compatible models matched “{searchResponse.query}”. Try broader search
                    terms or let Blender&apos;s procedural geometry engine build custom objects.
                  </p>
                </div>
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))",
                    gap: 12
                  }}
                >
                  {searchResponse.results.map((cand) => {
                    const key = `${cand.provider}:${cand.providerAssetId}`;
                    const alreadyLocal = downloadedKeySet.has(key);
                    const isDownloading = busyKey === `dl:${key}`;
                    return (
                      <div key={key} className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {cand.thumbnailUrl && (
                          <img
                            src={cand.thumbnailUrl}
                            alt={cand.title}
                            style={{
                              width: "100%",
                              height: 150,
                              objectFit: "cover",
                              borderRadius: 6,
                              background: "var(--bg-input)"
                            }}
                          />
                        )}
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6 }}>
                          <strong style={{ fontSize: 14 }}>{cand.title}</strong>
                          <span className="badge badge-accent">{cand.providerName}</span>
                        </div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <span className="badge badge-ok">{cand.license.rawName}</span>
                          <span className="badge">{cand.category}</span>
                          {cand.polygonCount !== null && (
                            <span className="badge mono">{cand.polygonCount.toLocaleString()} polys</span>
                          )}
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                          {cand.description
                            ? cand.description.slice(0, 120) + (cand.description.length > 120 ? "…" : "")
                            : cand.suitabilityNotes}
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                          Dims: <span className="mono">{formatDims(cand.dimensionsMeters)}</span>
                          {cand.author ? ` • Author: ${cand.author}` : ""}
                        </div>
                        <div style={{ display: "flex", gap: 6, marginTop: "auto", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busyKey !== null}
                            onClick={() => void handleDownload(cand)}
                          >
                            {isDownloading
                              ? "Downloading..."
                              : alreadyLocal
                                ? "Use Cached Asset"
                                : "Download & Validate"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void onOpenExternalUrl(cand.sourceUrl)}
                          >
                            Source
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: LOCAL ASSET LIBRARY */}
      {tab === "local" && (
        <div>
          <div className="card" style={{ marginBottom: 14, padding: "10px 14px" }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 200 }}
                placeholder="Filter local downloaded assets..."
                value={localFilter}
                onChange={(e) => setLocalFilter(e.target.value)}
              />
              <select
                className="select"
                value={localCategory}
                onChange={(e) => setLocalCategory(e.target.value as AssetLibraryCategory | "all")}
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={favoritesOnly}
                  onChange={(e) => setFavoritesOnly(e.target.checked)}
                />
                <span>Favorites Only</span>
              </label>
            </div>
          </div>

          {filteredLocalAssets.length === 0 ? (
            <div className="card">
              <p style={{ color: "var(--text-secondary)", margin: 0 }}>
                No local 3D assets match your filter yet. Search free providers above to download and
                cache assets automatically.
              </p>
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(310px, 1fr))",
                gap: 12
              }}
            >
              {filteredLocalAssets.map((asset) => (
                <div key={asset.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                    <strong>{asset.name}</strong>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void onToggleFavorite(asset.id)}
                      title="Toggle favorite"
                    >
                      {asset.favorite ? "★ Favorite" : "☆ Favorite"}
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span className="badge badge-accent">{asset.providerName}</span>
                    <span className="badge badge-ok">{asset.license.rawName}</span>
                    <span
                      className={`badge ${
                        asset.importStatus === "validated" || asset.importStatus === "imported"
                          ? "badge-ok"
                          : asset.importStatus === "failed"
                            ? "badge-err"
                            : "badge-warn"
                      }`}
                    >
                      {asset.importStatus}
                    </span>
                    <span className="badge">{asset.category}</span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                    <div>
                      Dims: <span className="mono">{formatDims(asset.dimensionsMeters)}</span> •
                      Polys: <span className="mono">{asset.polygonCount?.toLocaleString() ?? "—"}</span>
                    </div>
                    <div>
                      Size: <span className="mono">{formatBytes(asset.fileSizeBytes)}</span> •
                      Materials: {asset.materials.length > 0 ? asset.materials.slice(0, 3).join(", ") : "—"}
                    </div>
                    <div>Reused in {asset.usedInProjectIds.length} project(s)</div>
                  </div>
                  {asset.validationReport && !asset.validationReport.valid && (
                    <div className="alert-banner alert-err" style={{ fontSize: 11.5, padding: "6px 8px" }}>
                      {asset.validationReport.errors.join("; ")}
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: "auto" }}>
                    {activeProject && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyKey !== null}
                        onClick={async () => {
                          setBusyKey(`reuse:${asset.id}`);
                          try {
                            await onReuseInProject({
                              localAssetId: asset.id,
                              projectId: activeProject.id
                            });
                            await onRefreshState();
                            setNotice(`Linked "${asset.name}" for reuse in "${activeProject.name}".`);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : String(err));
                          } finally {
                            setBusyKey(null);
                          }
                        }}
                      >
                        Reuse in Project
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busyKey !== null}
                      onClick={async () => {
                        setBusyKey(`retry:${asset.id}`);
                        try {
                          await onRetryValidation(asset.id);
                          await onRefreshState();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : String(err));
                        } finally {
                          setBusyKey(null);
                        }
                      }}
                    >
                      Retry Validation
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void onOpenAssetFolder(asset.id)}
                    >
                      Folder
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={busyKey !== null}
                      onClick={() => void onRemoveAsset(asset.id)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DOWNLOAD HISTORY & ATTRIBUTION */}
      {tab === "history" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>
              Attribution Records ({state?.attributionRecords.length ?? 0})
            </h3>
            {!state?.attributionRecords.length ? (
              <p style={{ color: "var(--text-secondary)", margin: 0 }}>
                No attribution-required (CC BY) assets currently downloaded. CC0 assets require no
                attribution.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {state.attributionRecords.map((rec) => (
                  <div
                    key={rec.localAssetId}
                    style={{
                      padding: 8,
                      border: "1px solid var(--border-subtle)",
                      borderRadius: 6,
                      fontSize: 12.5
                    }}
                  >
                    <div>
                      <strong>{rec.assetName}</strong> ({rec.providerName} • {rec.licenseRawName})
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {rec.attributionText}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Download History ({state?.history.length ?? 0})</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Asset</th>
                    <th>Provider</th>
                    <th>License</th>
                    <th>Size</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {!state?.history.length ? (
                    <tr>
                      <td colSpan={6} style={{ color: "var(--text-muted)" }}>
                        No download activity recorded yet.
                      </td>
                    </tr>
                  ) : (
                    state.history.map((h) => (
                      <tr key={h.id}>
                        <td className="mono" style={{ fontSize: 11 }}>
                          {new Date(h.createdAt).toLocaleString()}
                        </td>
                        <td>{h.assetName}</td>
                        <td>{h.providerName}</td>
                        <td>{h.licenseType}</td>
                        <td className="mono">{formatBytes(h.fileSizeBytes)}</td>
                        <td>
                          <span
                            className={`badge ${
                              h.status === "completed" || h.status === "reused"
                                ? "badge-ok"
                                : h.status === "skipped"
                                  ? "badge-warn"
                                  : "badge-err"
                            }`}
                            title={h.error ?? undefined}
                          >
                            {h.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

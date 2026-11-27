import React, { useEffect, useState } from "react";
import type {
  ProjectRecord,
  YoutubeAutomationConfig,
  YoutubeDashboardState,
  YoutubePrivacyStatus,
  YoutubeUploadDraft,
  YoutubeUploadRequest
} from "../../shared/domainTypes.js";

interface YouTubeStudioViewProps {
  state: YoutubeDashboardState | null;
  activeProject: ProjectRecord | null;
  onRefresh: () => Promise<void>;
  onImportOAuthClient: (input: {
    jsonContent?: string;
    sessionOnly?: boolean;
  }) => Promise<void>;
  onClearOAuthClient: () => Promise<void>;
  onConnectAccount: () => Promise<void>;
  onDisconnectAccount: () => Promise<void>;
  onRefreshAccount: () => Promise<void>;
  onPrepareDraft: (projectId: string) => Promise<YoutubeUploadDraft>;
  onEnqueueUpload: (input: YoutubeUploadRequest) => Promise<void>;
  onRetryUpload: (jobId: string) => Promise<void>;
  onRemoveUpload: (jobId: string) => Promise<void>;
  onRefreshUploadStatus: (jobId: string) => Promise<void>;
  onSaveAutomationConfig: (config: YoutubeAutomationConfig) => Promise<void>;
}

const YOUTUBE_CATEGORY_OPTIONS = [
  { id: "27", label: "Education (27)" },
  { id: "28", label: "Science & Technology (28)" },
  { id: "24", label: "Entertainment (24)" },
  { id: "22", label: "People & Blogs (22)" },
  { id: "26", label: "Howto & Style (26)" },
  { id: "1", label: "Film & Animation (1)" }
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const YouTubeStudioView: React.FC<YouTubeStudioViewProps> = ({
  state,
  activeProject,
  onRefresh,
  onImportOAuthClient,
  onClearOAuthClient,
  onConnectAccount,
  onDisconnectAccount,
  onRefreshAccount,
  onPrepareDraft,
  onEnqueueUpload,
  onRetryUpload,
  onRemoveUpload,
  onRefreshUploadStatus,
  onSaveAutomationConfig
}) => {
  const [subtab, setSubtab] = useState<"account" | "uploads" | "publishing" | "automation">(
    "uploads"
  );
  const [pastedOAuthJson, setPastedOAuthJson] = useState("");
  const [sessionOnlyOAuth, setSessionOnlyOAuth] = useState(false);

  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [draft, setDraft] = useState<YoutubeUploadDraft | null>(null);
  const [tagsText, setTagsText] = useState("");
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduleLocalInput, setScheduleLocalInput] = useState("");
  const [privacyConfirmed, setPrivacyConfirmed] = useState(true);

  const [autoDraft, setAutoDraft] = useState<YoutubeAutomationConfig | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    if (state?.automationConfig) {
      setAutoDraft(state.automationConfig);
    }
  }, [state?.automationConfig]);

  useEffect(() => {
    if (!state) return;
    if (!selectedProjectId) {
      const preferred =
        (activeProject &&
          state.readyProjects.find((p) => p.projectId === activeProject.id)?.projectId) ||
        state.readyProjects[0]?.projectId ||
        "";
      if (preferred) {
        setSelectedProjectId(preferred);
      }
    }
  }, [state, activeProject, selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId || !state) return;
    const match = state.readyProjects.find((p) => p.projectId === selectedProjectId);
    if (match) {
      setDraft(match);
      setTagsText(match.tags.join(", "));
      setScheduleEnabled(Boolean(match.publishAt));
    }
  }, [selectedProjectId, state?.readyProjects]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusyAction(label);
    setNotice(null);
    setErrorBanner(null);
    try {
      await fn();
      setNotice(`${label} succeeded.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  if (!state || !autoDraft) {
    return (
      <div className="card" style={{ padding: 24 }}>
        <h2>YouTube Publishing Studio</h2>
        <p style={{ color: "var(--text-muted)" }}>Loading YouTube integration state...</p>
      </div>
    );
  }

  const account = state.account;
  const isConnected = Boolean(account && account.authStatus === "connected" && state.oauthStatus.hasTokens);
  const scheduledJobs = state.uploadJobs.filter((j) => j.status === "scheduled");
  const publishedJobs = state.uploadJobs.filter((j) => j.status === "published");

  const resolvedPublishIso =
    scheduleEnabled && scheduleLocalInput
      ? (() => {
          const parsed = new Date(scheduleLocalInput);
          return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
        })()
      : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Top Header */}
      <div className="card" style={{ padding: 18 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 12,
            flexWrap: "wrap"
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2 style={{ margin: 0 }}>YouTube Publishing Studio</h2>
              <span className={`badge ${isConnected ? "badge-ok" : "badge"}`}>
                {isConnected ? `Connected: ${account?.channelTitle}` : "Optional — Not Connected"}
              </span>
              <span
                className={`badge ${
                  state.automationConfig.autoUploadCompletedVideos ? "badge-warn" : "badge"
                }`}
              >
                Auto-Upload: {state.automationConfig.autoUploadCompletedVideos ? "ENABLED" : "DISABLED (Default)"}
              </span>
            </div>
            <p style={{ margin: "6px 0 0", color: "var(--text-muted)", fontSize: 13 }}>
              Official YouTube Data API v3 integration with Google OAuth Desktop loopback flow, explicit privacy controls, resumable uploads, and optional automation. Manual & Phase 7 local exports work without a connected account.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="btn"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction("Refresh YouTube state", onRefresh)}
            >
              Refresh
            </button>
          </div>
        </div>

        {(errorBanner || notice) && (
          <div style={{ marginTop: 10 }}>
            {errorBanner && <div style={{ color: "var(--danger)", fontSize: 13 }}>{errorBanner}</div>}
            {notice && <div style={{ color: "var(--success)", fontSize: 13 }}>{notice}</div>}
          </div>
        )}
      </div>

      {/* Subtabs */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {(
          [
            ["account", `Account (${isConnected ? "Connected" : "Setup"})`],
            ["uploads", `Uploads & Queue (${state.uploadJobs.length})`],
            ["publishing", `Publishing (${scheduledJobs.length} Scheduled / ${publishedJobs.length} Published)`],
            ["automation", "Automation Preferences"]
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className={subtab === id ? "btn btn-primary" : "btn"}
            onClick={() => setSubtab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ACCOUNT SUBTAB */}
      {subtab === "account" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="card" style={{ padding: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div>
                <h3 style={{ margin: 0 }}>Connected YouTube Channel</h3>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                  OAuth Client: {state.oauthStatus.configured ? `Imported (${state.oauthStatus.clientIdHint}, storage=${state.oauthStatus.storageBackend})` : "Not imported yet"}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  className="btn btn-primary"
                  disabled={Boolean(busyAction) || !state.oauthStatus.configured}
                  onClick={() => void runAction("Connect YouTube via browser", onConnectAccount)}
                >
                  {isConnected ? "Reconnect Channel" : "Connect YouTube in Browser"}
                </button>
                {account && (
                  <>
                    <button
                      className="btn"
                      disabled={Boolean(busyAction)}
                      onClick={() => void runAction("Refresh channel details", onRefreshAccount)}
                    >
                      Verify Connection
                    </button>
                      <button
                        className="btn btn-danger"
                        disabled={Boolean(busyAction)}
                        onClick={() => {
                          if (window.confirm("Disconnect your YouTube account and remove stored OAuth tokens?")) {
                            void runAction("Disconnect YouTube account", onDisconnectAccount);
                          }
                        }}
                      >
                        Disconnect
                      </button>
                  </>
                )}
              </div>
            </div>

            {account ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  marginTop: 14,
                  padding: 12,
                  border: "1px solid var(--border)",
                  borderRadius: 6
                }}
              >
                {account.thumbnailUrl && (
                  <img
                    alt={account.channelTitle}
                    src={account.thumbnailUrl}
                    style={{ width: 52, height: 52, borderRadius: "50%" }}
                  />
                )}
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong>{account.channelTitle}</strong>
                    <span
                      className={`badge ${
                        account.authStatus === "connected"
                          ? "badge-ok"
                          : account.authStatus === "expired"
                            ? "badge-warn"
                            : "badge-err"
                      }`}
                    >
                      {account.authStatus}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                    Channel ID: <code className="mono">{account.channelId}</code>
                    {account.customUrl ? ` · ${account.customUrl}` : ""}
                    {account.subscriberCount ? ` · Subscribers: ${account.subscriberCount}` : ""}
                    {account.videoCount ? ` · Videos: ${account.videoCount}` : ""}
                  </div>
                  {account.lastError && (
                    <div style={{ fontSize: 12, color: "var(--danger)", marginTop: 4 }}>
                      {account.lastError}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p style={{ color: "var(--text-muted)", fontSize: 13, marginTop: 12 }}>
                No YouTube account is connected. Rest of Shorts Factory continues operating normally.
              </p>
            )}
          </div>

          <div className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: "0 0 8px" }}>Import Google OAuth Desktop Credentials (`client_secret_*.json`)</h3>
            <p style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 0 }}>
              1. Open Google Cloud Console and create/select a project. 2. Enable <strong>YouTube Data API v3</strong>. 3. Configure OAuth Consent Screen and add yourself as a Test User if unverified. 4. Create Credentials → OAuth Client ID → Application type: <strong>Desktop app</strong>. 5. Import the downloaded JSON below (stored encrypted via OS safeStorage; never sent to renderer or logs).
            </p>
            <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
              <button
                className="btn"
                disabled={Boolean(busyAction)}
                onClick={() => void runAction("Import OAuth JSON file", () => onImportOAuthClient({ sessionOnly: sessionOnlyOAuth }))}
              >
                Choose OAuth JSON File...
              </button>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={sessionOnlyOAuth}
                  onChange={(e) => setSessionOnlyOAuth(e.target.checked)}
                />
                Store in memory for current session only
              </label>
              {state.oauthStatus.configured && (
                <button
                  className="btn btn-danger btn-sm"
                  disabled={Boolean(busyAction)}
                  onClick={() => void runAction("Clear OAuth client credentials", onClearOAuthClient)}
                >
                  Clear Imported OAuth Client
                </button>
              )}
            </div>
            <textarea
              className="input mono"
              rows={4}
              placeholder='Or paste your {"installed": {"client_id": "...", ...}} JSON here...'
              value={pastedOAuthJson}
              onChange={(e) => setPastedOAuthJson(e.target.value)}
            />
            <div style={{ marginTop: 8 }}>
              <button
                className="btn btn-primary btn-sm"
                disabled={Boolean(busyAction) || !pastedOAuthJson.trim()}
                onClick={() =>
                  void runAction("Import pasted OAuth JSON", async () => {
                    await onImportOAuthClient({
                      jsonContent: pastedOAuthJson,
                      sessionOnly: sessionOnlyOAuth
                    });
                    setPastedOAuthJson("");
                  })
                }
              >
                Import Pasted JSON
              </button>
            </div>
          </div>
        </div>
      )}

      {/* UPLOADS & QUEUE SUBTAB */}
      {subtab === "uploads" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="card" style={{ padding: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h3 style={{ margin: 0 }}>Manual Upload Preparation</h3>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <select
                  className="select"
                  style={{ minWidth: 260 }}
                  value={selectedProjectId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setSelectedProjectId(pid);
                    if (pid) {
                      void onPrepareDraft(pid).then((fresh) => {
                        setDraft(fresh);
                        setTagsText(fresh.tags.join(", "));
                      });
                    }
                  }}
                >
                  <option value="">Select completed project with MP4...</option>
                  {state.readyProjects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.projectName} ({p.videoExists ? "MP4 ready" : "No MP4"})
                    </option>
                  ))}
                </select>
                {selectedProjectId && (
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      void onPrepareDraft(selectedProjectId).then((fresh) => {
                        setDraft(fresh);
                        setTagsText(fresh.tags.join(", "));
                      })
                    }
                  >
                    Reload Metadata
                  </button>
                )}
              </div>
            </div>

            {!draft ? (
              <p style={{ color: "var(--text-muted)", fontSize: 13, marginTop: 12 }}>
                No assembled MP4 video projects found yet. Assemble a final video in Phase 5 or run Phase 7 automation first.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
                {draft.validationErrors.length > 0 && (
                  <div style={{ color: "var(--danger)", fontSize: 12.5 }}>
                    Validation issues: {draft.validationErrors.join(" · ")}
                  </div>
                )}

                <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 14 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div>
                      <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                        Title ({draft.title.length}/100)
                      </label>
                      <input
                        className="input"
                        maxLength={100}
                        value={draft.title}
                        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                      />
                    </div>
                    <div>
                      <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                        Description
                      </label>
                      <textarea
                        className="input"
                        rows={4}
                        value={draft.description}
                        onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                      />
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <div>
                        <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                          Tags (comma-separated)
                        </label>
                        <input
                          className="input"
                          value={tagsText}
                          onChange={(e) => setTagsText(e.target.value)}
                        />
                      </div>
                      <div>
                        <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                          YouTube Category
                        </label>
                        <select
                          className="select"
                          value={draft.categoryId}
                          onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}
                        >
                          {YOUTUBE_CATEGORY_OPTIONS.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Thumbnail & Visibility Panel */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div>
                      <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                        Custom Thumbnail (JPEG / PNG)
                      </label>
                      <select
                        className="select"
                        value={draft.thumbnailRelativePath || ""}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            thumbnailRelativePath: e.target.value || null
                          })
                        }
                      >
                        <option value="">No custom thumbnail</option>
                        {draft.availableThumbnails.map((rel) => (
                          <option key={rel} value={rel}>
                            {rel}
                          </option>
                        ))}
                      </select>
                      {draft.thumbnailRelativePath && (
                        <img
                          alt="Selected thumbnail"
                          src={`sf-media://${encodeURIComponent(draft.projectId)}/${draft.thumbnailRelativePath.replace(/\\/g, "/").replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/")}`}
                          style={{
                            width: "100%",
                            maxHeight: 150,
                            objectFit: "cover",
                            borderRadius: 6,
                            marginTop: 8
                          }}
                        />
                      )}
                    </div>

                    <div>
                      <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                        Visibility / Privacy (Explicit)
                      </label>
                      <select
                        className="select"
                        value={draft.privacyStatus}
                        onChange={(e) => {
                          const nextPrivacy = e.target.value as YoutubePrivacyStatus;
                          setDraft({ ...draft, privacyStatus: nextPrivacy });
                        }}
                      >
                        <option value="private">Private (Default — Only you can view)</option>
                        <option value="unlisted">Unlisted (Shareable by link)</option>
                        <option value="public">Public (Visible immediately)</option>
                      </select>
                    </div>

                    <div>
                      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={scheduleEnabled}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setScheduleEnabled(checked);
                            if (checked && draft.privacyStatus !== "private") {
                              setDraft({ ...draft, privacyStatus: "private" });
                            }
                          }}
                        />
                        Schedule publish date & time (requires Privacy = Private)
                      </label>
                      {scheduleEnabled && (
                        <div style={{ marginTop: 6 }}>
                          <input
                            type="datetime-local"
                            className="input"
                            value={scheduleLocalInput}
                            onChange={(e) => setScheduleLocalInput(e.target.value)}
                          />
                          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
                            {resolvedPublishIso
                              ? `UTC publishAt: ${resolvedPublishIso} (YouTube handles scheduled release automatically after upload)`
                              : "Select a future local date & time."}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Explicit Privacy Confirmation + Upload Button */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    padding: 12,
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    flexWrap: "wrap"
                  }}
                >
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={privacyConfirmed}
                      onChange={(e) => setPrivacyConfirmed(e.target.checked)}
                    />
                    Confirm upload visibility:{" "}
                    <strong style={{ textTransform: "uppercase" }}>{draft.privacyStatus}</strong>
                    {scheduleEnabled && resolvedPublishIso
                      ? ` (scheduled for ${new Date(resolvedPublishIso).toLocaleString()})`
                      : ""}
                  </label>
                  <button
                    className="btn btn-primary"
                    disabled={
                      Boolean(busyAction) ||
                      !isConnected ||
                      !draft.videoExists ||
                      !privacyConfirmed
                    }
                    title={!isConnected ? "Connect YouTube account in Account tab first" : ""}
                    onClick={() => {
                      if (
                        draft.privacyStatus === "public" &&
                        !window.confirm(
                          `Upload "${draft.title}" immediately as PUBLIC visibility on YouTube?`
                        )
                      ) {
                        return;
                      }
                      void runAction("Queue YouTube upload", () =>
                        onEnqueueUpload({
                          projectId: draft.projectId,
                          title: draft.title,
                          description: draft.description,
                          tags: tagsText
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                          categoryId: draft.categoryId,
                          thumbnailRelativePath: draft.thumbnailRelativePath,
                          privacyStatus: draft.privacyStatus,
                          publishAt: scheduleEnabled ? resolvedPublishIso : null,
                          madeForKids: draft.madeForKids
                        })
                      );
                    }}
                  >
                    Upload to YouTube
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Persistent Upload Queue */}
          <div className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: "0 0 10px" }}>YouTube Upload Queue ({state.uploadJobs.length})</h3>
            {state.uploadJobs.length === 0 ? (
              <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
                No uploads queued yet.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {state.uploadJobs.map((job) => (
                  <div
                    key={job.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                      padding: 12,
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                      flexWrap: "wrap"
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      {job.thumbnailRelativePath && (
                        <img
                          alt={job.title}
                          src={`sf-media://${encodeURIComponent(job.projectId)}/${job.thumbnailRelativePath.replace(/\\/g, "/").replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/")}`}
                          style={{ width: 48, height: 64, objectFit: "cover", borderRadius: 4 }}
                        />
                      )}
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <strong>{job.title}</strong>
                          <span
                            className={`badge ${
                              job.status === "published" || job.status === "scheduled"
                                ? "badge-ok"
                                : job.status === "failed"
                                  ? "badge-err"
                                  : "badge-accent"
                            }`}
                          >
                            {job.status}
                          </span>
                          <span className="badge">{job.privacyStatus}</span>
                          <span className="badge">thumb: {job.thumbnailUploadStatus}</span>
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                          Progress: {job.progressPercent}% ({(job.uploadedBytes / (1024 * 1024)).toFixed(2)} /{" "}
                          {(job.totalBytes / (1024 * 1024)).toFixed(2)} MB) · Queued:{" "}
                          {new Date(job.createdAt).toLocaleString()}
                          {job.publishAt
                            ? ` · Scheduled: ${new Date(job.publishAt).toLocaleString()}`
                            : ""}
                        </div>
                        {job.youtubeUrl && (
                          <div style={{ fontSize: 12, marginTop: 3 }}>
                            URL:{" "}
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ padding: "1px 6px", fontSize: 11.5 }}
                              onClick={() => void window.shortsFactory.openSafeExternalUrl(job.youtubeUrl!)}
                            >
                              Open {job.youtubeUrl}
                            </button>
                          </div>
                        )}
                        {job.errorMessage && (
                          <div style={{ fontSize: 12, color: "var(--danger)", marginTop: 3 }}>
                            {job.authError ? "[Auth Error] " : ""}
                            {job.errorMessage}
                          </div>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {job.status === "failed" && (
                        <button
                          className="btn btn-sm"
                          onClick={() => void runAction("Retry upload", () => onRetryUpload(job.id))}
                        >
                          Retry
                        </button>
                      )}
                      {job.youtubeVideoId && (
                        <button
                          className="btn btn-sm"
                          onClick={() =>
                            void runAction("Check YouTube processing", () =>
                              onRefreshUploadStatus(job.id)
                            )
                          }
                        >
                          Check Status
                        </button>
                      )}
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => {
                          if (window.confirm(`Remove upload queue item "${job.title}"? (Local files are preserved.)`)) {
                            void runAction("Remove upload job", () => onRemoveUpload(job.id));
                          }
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* PUBLISHING SUBTAB */}
      {subtab === "publishing" && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <div className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: "0 0 10px" }}>Upcoming Scheduled Uploads ({scheduledJobs.length})</h3>
            {scheduledJobs.length === 0 ? (
              <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
                No scheduled uploads queued. Use the Uploads tab with Privacy set to Private and a future publish time.
              </p>
            ) : (
              scheduledJobs.map((job) => (
                <div
                  key={job.id}
                  style={{
                    padding: 10,
                    borderBottom: "1px solid var(--border)",
                    fontSize: 12.5
                  }}
                >
                  <strong>{job.title}</strong>
                  <div style={{ color: "var(--text-muted)" }}>
                    Publishes: {job.publishAt ? new Date(job.publishAt).toLocaleString() : "?"} ·
                    Privacy: {job.privacyStatus} · {job.youtubeUrl}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: "0 0 10px" }}>Published Videos ({publishedJobs.length})</h3>
            {publishedJobs.length === 0 ? (
              <p style={{ color: "var(--text-muted)", fontSize: 13 }}>No published uploads yet.</p>
            ) : (
              publishedJobs.map((job) => (
                <div
                  key={job.id}
                  style={{
                    padding: 10,
                    borderBottom: "1px solid var(--border)",
                    fontSize: 12.5
                  }}
                >
                  <strong>{job.title}</strong> ({job.privacyStatus})
                  <div style={{ color: "var(--text-muted)" }}>
                    Completed: {job.completedAt ? new Date(job.completedAt).toLocaleString() : "-"} ·{" "}
                    {job.youtubeUrl && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: "1px 6px", fontSize: 11.5 }}
                        onClick={() => void window.shortsFactory.openSafeExternalUrl(job.youtubeUrl!)}
                      >
                        Open {job.youtubeUrl}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* AUTOMATION SUBTAB */}
      {subtab === "automation" && (
        <div className="card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <h3 style={{ margin: "0 0 6px" }}>Optional YouTube Auto-Upload & Publishing Settings</h3>
            <p style={{ margin: 0, fontSize: 13, color: "var(--text-muted)" }}>
              Independent from Phase 7 production automation: turning on Phase 7 video generation never turns on YouTube uploading. All YouTube automation options below start disabled by default.
            </p>
          </div>

          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={autoDraft.autoUploadCompletedVideos}
              onChange={(e) =>
                setAutoDraft({ ...autoDraft, autoUploadCompletedVideos: e.target.checked })
              }
            />
            <div>
              <strong>Automatically upload completed videos to YouTube</strong>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                Disabled by default. When disabled, Phase 7 saves completed videos strictly locally for manual upload whenever desired.
              </div>
            </div>
          </label>

          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={autoDraft.autoPublishImmediately}
              onChange={(e) =>
                setAutoDraft({
                  ...autoDraft,
                  autoPublishImmediately: e.target.checked,
                  autoScheduleUploads: e.target.checked ? false : autoDraft.autoScheduleUploads
                })
              }
            />
            <div>
              <strong>Automatically publish immediately</strong>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                Disabled by default. Allows auto-uploaded videos to use your configured Default Privacy below right away instead of staying Private for review.
              </div>
            </div>
          </label>

          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={autoDraft.autoScheduleUploads}
              onChange={(e) =>
                setAutoDraft({
                  ...autoDraft,
                  autoScheduleUploads: e.target.checked,
                  autoPublishImmediately: e.target.checked ? false : autoDraft.autoPublishImmediately
                })
              }
            />
            <div>
              <strong>Automatically schedule uploads using preferred days & time</strong>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                Uploads automatically as Private with YouTube `publishAt` set to your next preferred local slot.
              </div>
            </div>
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                Default Privacy Setting (Private by default)
              </label>
              <select
                className="select"
                value={autoDraft.defaultPrivacyStatus}
                onChange={(e) =>
                  setAutoDraft({
                    ...autoDraft,
                    defaultPrivacyStatus: e.target.value as YoutubePrivacyStatus
                  })
                }
              >
                <option value="private">Private (Recommended Default)</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public</option>
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>Default Category</label>
              <select
                className="select"
                value={autoDraft.defaultCategoryId}
                onChange={(e) =>
                  setAutoDraft({ ...autoDraft, defaultCategoryId: e.target.value })
                }
              >
                {YOUTUBE_CATEGORY_OPTIONS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4 }}>
                Preferred Publishing Time
              </label>
              <input
                type="time"
                className="input"
                value={autoDraft.preferredPublishingTime}
                onChange={(e) =>
                  setAutoDraft({ ...autoDraft, preferredPublishingTime: e.target.value })
                }
              />
            </div>
          </div>

          <div>
            <div style={{ fontSize: 12, marginBottom: 6 }}>Preferred Publishing Days</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {WEEKDAYS.map((day, idx) => {
                const active = autoDraft.preferredPublishingDays.includes(idx);
                return (
                  <button
                    key={day}
                    className={active ? "btn btn-primary btn-sm" : "btn btn-sm"}
                    onClick={() => {
                      const next = active
                        ? autoDraft.preferredPublishingDays.filter((d) => d !== idx)
                        : [...autoDraft.preferredPublishingDays, idx].sort();
                      setAutoDraft({ ...autoDraft, preferredPublishingDays: next });
                    }}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              className="btn btn-primary"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction("Save YouTube automation preferences", () =>
                  onSaveAutomationConfig(autoDraft)
                )
              }
            >
              Save YouTube Automation Settings
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

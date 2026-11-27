import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AnimationBlueprintDocument,
  AppSettings,
  AssetDownloadHistoryEntry,
  AssetLicenseType,
  AssetProviderId,
  AssetRegistryDocument,
  AutomationActivityLog,
  AutomationConfig,
  AutomationJobRecord,
  AutomationJobStatus,
  AutomationMode,
  AutomationStageName,
  AutomationStageResult,
  ChatMessage,
  DashboardSummary,
  EnvironmentBlueprintDocument,
  IdeaItem,
  InspectionJobState,
  LocalAssetRecord,
  LogEntry,
  NarrationScript,
  PermissionLogEntry,
  ProductionJobRecord,
  ProductionPackageV2,
  ProjectContentBundle,
  ProjectInspectionSummary,
  ProjectRecord,
  QualityControlReport,
  ResearchReport,
  SessionRecord,
  StoryboardDocument,
  TopicHistoryEntry,
  TopicHistoryStatus,
  TtsProviderId,
  TtsUsageRecord,
  TtsUsageSummary,
  VisualStyleBible,
  VisualStylePreset,
  YoutubeAccountInfo,
  YoutubeAutomationConfig,
  YoutubePrivacyStatus,
  YoutubeThumbnailUploadStatus,
  YoutubeUploadJobRecord,
  YoutubeUploadStatus
} from "../../shared/domainTypes.js";
import type { UpdateProjectInput } from "../../shared/ipcTypes.js";
import { sanitizeLogText, type LogLevel } from "../logging/logger.js";
import {
  createDefaultAutomationConfig,
  getLocalDateKey
} from "../automation/types.js";
import { createDefaultYoutubeAutomationConfig } from "../youtube/types.js";

export class ShortsDatabase {
  private readonly db: DatabaseSync;
  private readonly defaultSettings: AppSettings;
  private isClosed = false;

  constructor(dbPath: string, defaultSettings: AppSettings) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.defaultSettings = defaultSettings;
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        topic TEXT NOT NULL,
        category TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        workspace_path TEXT NOT NULL,
        acp_session_id TEXT,
        model_id TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        cwd TEXT NOT NULL,
        model_id TEXT,
        mode_id TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        tool_calls_json TEXT,
        plan_json TEXT,
        stop_reason TEXT,
        usage_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS permission_logs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        tool_call_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT,
        target_paths_json TEXT NOT NULL,
        decision TEXT NOT NULL,
        option_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        stage TEXT NOT NULL,
        status TEXT NOT NULL,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        level TEXT NOT NULL,
        source TEXT NOT NULL,
        message TEXT NOT NULL,
        details TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ideas (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        target_duration_seconds INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        selected_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_artifacts (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        idea_json TEXT,
        research_json TEXT,
        script_json TEXT,
        storyboard_json TEXT,
        production_package_json TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS asset_library_items (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        provider_asset_id TEXT NOT NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        favorite INTEGER NOT NULL DEFAULT 0,
        import_status TEXT NOT NULL DEFAULT 'downloaded',
        file_size_bytes INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_asset_library_provider_key
        ON asset_library_items(provider, provider_asset_id);

      CREATE TABLE IF NOT EXISTS asset_download_history (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        provider_name TEXT NOT NULL,
        provider_asset_id TEXT NOT NULL,
        asset_name TEXT NOT NULL,
        project_id TEXT,
        license_type TEXT NOT NULL,
        attribution_required INTEGER NOT NULL DEFAULT 0,
        attribution_text TEXT,
        source_url TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_asset_download_history_created
        ON asset_download_history(created_at DESC);

      CREATE TABLE IF NOT EXISTS animation_inspection_reports (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        schema_version TEXT NOT NULL DEFAULT '1.0.0',
        can_proceed INTEGER NOT NULL DEFAULT 0,
        passed_shots INTEGER NOT NULL DEFAULT 0,
        warning_shots INTEGER NOT NULL DEFAULT 0,
        failed_shots INTEGER NOT NULL DEFAULT 0,
        manual_review_shots INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS animation_inspection_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        stage TEXT NOT NULL,
        current_shot_id TEXT,
        percent INTEGER NOT NULL DEFAULT 0,
        message TEXT NOT NULL,
        error TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS automation_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        batch_id TEXT,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        mode TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 100,
        current_stage TEXT NOT NULL,
        status TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 2,
        awaiting_approval INTEGER NOT NULL DEFAULT 0,
        stage_results_json TEXT NOT NULL,
        quality_report_json TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_automation_jobs_status_priority
        ON automation_jobs(status, priority, created_at);

      CREATE TABLE IF NOT EXISTS topic_history (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        normalized_key TEXT NOT NULL,
        category TEXT NOT NULL,
        status TEXT NOT NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_topic_history_norm_key
        ON topic_history(normalized_key);

      CREATE TABLE IF NOT EXISTS tts_usage_history (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        provider_id TEXT NOT NULL,
        characters_used INTEGER NOT NULL,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        date_key TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tts_usage_date_key
        ON tts_usage_history(date_key);

      CREATE TABLE IF NOT EXISTS automation_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT,
        project_id TEXT,
        level TEXT NOT NULL,
        stage TEXT NOT NULL,
        message TEXT NOT NULL,
        details TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schedule_runs (
        run_key TEXT PRIMARY KEY,
        date_key TEXT NOT NULL,
        triggered_at TEXT NOT NULL,
        jobs_created INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS youtube_accounts (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        channel_title TEXT NOT NULL,
        custom_url TEXT,
        thumbnail_url TEXT,
        subscriber_count TEXT,
        video_count TEXT,
        auth_status TEXT NOT NULL,
        last_error TEXT,
        connected_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS youtube_upload_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        project_name TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        category_id TEXT NOT NULL,
        video_relative_path TEXT NOT NULL,
        thumbnail_relative_path TEXT,
        privacy_status TEXT NOT NULL,
        publish_at TEXT,
        made_for_kids INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        thumbnail_upload_status TEXT NOT NULL DEFAULT 'pending',
        progress_percent REAL NOT NULL DEFAULT 0,
        uploaded_bytes INTEGER NOT NULL DEFAULT 0,
        total_bytes INTEGER NOT NULL DEFAULT 0,
        resumable_session_uri TEXT,
        youtube_video_id TEXT,
        youtube_url TEXT,
        processing_status TEXT,
        error_message TEXT,
        auth_error INTEGER NOT NULL DEFAULT 0,
        retry_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_youtube_upload_jobs_project
        ON youtube_upload_jobs(project_id, status, created_at);
    `);

    // Safe additive column migrations for Animation Director artifacts
    const artifactCols = new Set(
      (
        this.db.prepare("PRAGMA table_info(project_artifacts)").all() as Array<{ name: string }>
      ).map((c) => c.name)
    );
    for (const col of [
      "visual_style_bible_json",
      "asset_registry_json",
      "animation_blueprint_json",
      "environment_blueprint_json"
    ]) {
      if (!artifactCols.has(col)) {
        this.db.exec(`ALTER TABLE project_artifacts ADD COLUMN ${col} TEXT;`);
      }
    }
  }

  getSettings(): AppSettings {
    const rows = this.db
      .prepare("SELECT key, value_json FROM settings")
      .all() as Array<{ key: string; value_json: string }>;

    const result: AppSettings = { ...this.defaultSettings };
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.value_json);
        if (
          (row.key === "autoFitNarrationToStoryboard" ||
            row.key === "disableGpuHip" ||
            row.key === "enableHipRt" ||
            row.key === "assetAllowCcBy") &&
          typeof parsed === "boolean"
        ) {
          (result as unknown as Record<string, boolean>)[row.key] = parsed;
        } else if (row.key === "assetDailyUsageTarget" && typeof parsed === "number") {
          result.assetDailyUsageTarget = parsed;
        } else if (
          row.key === "assetPreferredResolution" &&
          (parsed === "1k" || parsed === "2k" || parsed === "4k")
        ) {
          result.assetPreferredResolution = parsed;
        } else if (
          row.key === "animationInspection" &&
          parsed &&
          typeof parsed === "object"
        ) {
          result.animationInspection = parsed as AppSettings["animationInspection"];
        } else if (row.key in result && typeof parsed === "string") {
          (result as unknown as Record<string, string>)[row.key] = parsed;
        }
      } catch {
        // Ignore malformed setting value
      }
    }
    return result;
  }

  getJsonSetting<T>(key: string): T | null {
    const row = this.db
      .prepare("SELECT value_json FROM settings WHERE key = ?")
      .get(key) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  setJsonSetting(key: string, value: unknown): void {
    const now = new Date().toISOString();
    if (value === null || value === undefined) {
      this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), now);
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT INTO settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    );

    const allowedKeys: Array<keyof AppSettings> = [
      "agyBinaryPath",
      "projectsRootDir",
      "blenderBinaryPath",
      "ffmpegBinaryPath",
      "defaultCategory"
    ];

    for (const key of allowedKeys) {
      const value = partial[key];
      if (typeof value === "string" && value.trim().length > 0) {
        stmt.run(key, JSON.stringify(value.trim()), now);
      }
    }
    for (const boolKey of [
      "autoFitNarrationToStoryboard",
      "disableGpuHip",
      "enableHipRt",
      "assetAllowCcBy"
    ] as const) {
      const boolVal = partial[boolKey];
      if (typeof boolVal === "boolean") {
        stmt.run(boolKey, JSON.stringify(boolVal), now);
      }
    }
    if (
      typeof partial.assetDailyUsageTarget === "number" &&
      Number.isFinite(partial.assetDailyUsageTarget)
    ) {
      stmt.run("assetDailyUsageTarget", JSON.stringify(partial.assetDailyUsageTarget), now);
    }
    if (
      partial.assetPreferredResolution === "1k" ||
      partial.assetPreferredResolution === "2k" ||
      partial.assetPreferredResolution === "4k"
    ) {
      stmt.run("assetPreferredResolution", JSON.stringify(partial.assetPreferredResolution), now);
    }
    if (partial.animationInspection && typeof partial.animationInspection === "object") {
      stmt.run("animationInspection", JSON.stringify(partial.animationInspection), now);
    }
    return this.getSettings();
  }

  listProjects(): ProjectRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, slug, topic, category, status, workspace_path, acp_session_id, model_id, notes, created_at, updated_at
         FROM projects
         ORDER BY updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((row) => this.mapProject(row));
  }

  getProject(id: string): ProjectRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, name, slug, topic, category, status, workspace_path, acp_session_id, model_id, notes, created_at, updated_at
         FROM projects WHERE id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    return row ? this.mapProject(row) : null;
  }

  createProject(project: ProjectRecord): ProjectRecord {
    this.db
      .prepare(
        `INSERT INTO projects (id, name, slug, topic, category, status, workspace_path, acp_session_id, model_id, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        project.id,
        project.name,
        project.slug,
        project.topic,
        project.category,
        project.status,
        project.workspacePath,
        project.acpSessionId,
        project.modelId,
        project.notes,
        project.createdAt,
        project.updatedAt
      );
    return project;
  }

  updateProject(input: UpdateProjectInput): ProjectRecord | null {
    const existing = this.getProject(input.id);
    if (!existing) return null;

    const updated: ProjectRecord = {
      ...existing,
      name: input.name !== undefined ? input.name : existing.name,
      topic: input.topic !== undefined ? input.topic : existing.topic,
      category: input.category !== undefined ? input.category : existing.category,
      status: input.status !== undefined ? input.status : existing.status,
      notes: input.notes !== undefined ? input.notes : existing.notes,
      acpSessionId:
        input.acpSessionId !== undefined ? input.acpSessionId : existing.acpSessionId,
      modelId: input.modelId !== undefined ? input.modelId : existing.modelId,
      updatedAt: new Date().toISOString()
    };

    this.db
      .prepare(
        `UPDATE projects
         SET name = ?, topic = ?, category = ?, status = ?, notes = ?, acp_session_id = ?, model_id = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        updated.name,
        updated.topic,
        updated.category,
        updated.status,
        updated.notes,
        updated.acpSessionId,
        updated.modelId,
        updated.updatedAt,
        updated.id
      );

    return updated;
  }

  listSessions(projectId?: string | null): SessionRecord[] {
    const rows = (
      projectId
        ? this.db
            .prepare(
              `SELECT id, project_id, title, cwd, model_id, mode_id, status, created_at, updated_at
               FROM sessions WHERE project_id = ? ORDER BY updated_at DESC`
            )
            .all(projectId)
        : this.db
            .prepare(
              `SELECT id, project_id, title, cwd, model_id, mode_id, status, created_at, updated_at
               FROM sessions ORDER BY updated_at DESC`
            )
            .all()
    ) as Array<Record<string, unknown>>;

    return rows.map((row) => this.mapSession(row));
  }

  getSession(id: string): SessionRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, project_id, title, cwd, model_id, mode_id, status, created_at, updated_at
         FROM sessions WHERE id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    return row ? this.mapSession(row) : null;
  }

  upsertSession(session: SessionRecord): SessionRecord {
    this.db
      .prepare(
        `INSERT INTO sessions (id, project_id, title, cwd, model_id, mode_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           project_id = COALESCE(excluded.project_id, sessions.project_id),
           title = excluded.title,
           cwd = excluded.cwd,
           model_id = COALESCE(excluded.model_id, sessions.model_id),
           mode_id = COALESCE(excluded.mode_id, sessions.mode_id),
           status = excluded.status,
           updated_at = excluded.updated_at`
      )
      .run(
        session.id,
        session.projectId,
        session.title,
        session.cwd,
        session.modelId,
        session.modeId,
        session.status,
        session.createdAt,
        session.updatedAt
      );

    return session;
  }

  updateSessionMeta(
    id: string,
    patch: { modelId?: string | null; modeId?: string | null; status?: "active" | "closed"; title?: string }
  ): void {
    const existing = this.getSession(id);
    if (!existing) return;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE sessions SET model_id = ?, mode_id = ?, status = ?, title = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        patch.modelId !== undefined ? patch.modelId : existing.modelId,
        patch.modeId !== undefined ? patch.modeId : existing.modeId,
        patch.status !== undefined ? patch.status : existing.status,
        patch.title !== undefined ? patch.title : existing.title,
        now,
        id
      );
  }

  listMessages(sessionId: string): ChatMessage[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, role, content, tool_calls_json, plan_json, stop_reason, usage_json, created_at
         FROM messages
         WHERE session_id = ?
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(sessionId) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      sessionId: String(row.session_id),
      role: String(row.role) as ChatMessage["role"],
      content: String(row.content),
      toolCalls: row.tool_calls_json ? JSON.parse(String(row.tool_calls_json)) : undefined,
      plan: row.plan_json ? JSON.parse(String(row.plan_json)) : undefined,
      stopReason: row.stop_reason ? String(row.stop_reason) : null,
      usage: row.usage_json ? JSON.parse(String(row.usage_json)) : null,
      isStreaming: false,
      createdAt: String(row.created_at)
    }));
  }

  upsertMessage(message: ChatMessage): void {
    this.db
      .prepare(
        `INSERT INTO messages (id, session_id, role, content, tool_calls_json, plan_json, stop_reason, usage_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           content = excluded.content,
           tool_calls_json = excluded.tool_calls_json,
           plan_json = excluded.plan_json,
           stop_reason = excluded.stop_reason,
           usage_json = excluded.usage_json`
      )
      .run(
        message.id,
        message.sessionId,
        message.role,
        message.content,
        message.toolCalls ? JSON.stringify(message.toolCalls) : null,
        message.plan ? JSON.stringify(message.plan) : null,
        message.stopReason ?? null,
        message.usage ? JSON.stringify(message.usage) : null,
        message.createdAt
      );
  }

  recordPermissionLog(entry: PermissionLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO permission_logs (id, session_id, tool_call_id, title, kind, target_paths_json, decision, option_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.sessionId,
        entry.toolCallId,
        entry.title,
        entry.kind,
        JSON.stringify(entry.targetPaths),
        entry.decision,
        entry.optionId,
        entry.createdAt
      );
  }

  listPermissionLogs(limit = 100): PermissionLogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, tool_call_id, title, kind, target_paths_json, decision, option_id, created_at
         FROM permission_logs
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      sessionId: String(row.session_id),
      toolCallId: String(row.tool_call_id),
      title: String(row.title),
      kind: row.kind ? String(row.kind) : null,
      targetPaths: JSON.parse(String(row.target_paths_json ?? "[]")),
      decision: String(row.decision),
      optionId: row.option_id ? String(row.option_id) : null,
      createdAt: String(row.created_at)
    }));
  }

  recordAppLog(
    level: LogLevel,
    source: string,
    message: string,
    details: string | null
  ): LogEntry {
    const createdAt = new Date().toISOString();
    if (this.isClosed) {
      return { id: 0, level, source, message, details, createdAt };
    }
    const res = this.db
      .prepare(
        `INSERT INTO app_logs (level, source, message, details, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(level, source, message, details, createdAt);

    return {
      id: Number(res.lastInsertRowid),
      level,
      source,
      message,
      details,
      createdAt
    };
  }

  listAppLogs(limit = 200): LogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, level, source, message, details, created_at
         FROM app_logs
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: Number(row.id),
      level: String(row.level) as LogEntry["level"],
      source: String(row.source),
      message: String(row.message),
      details: row.details ? String(row.details) : null,
      createdAt: String(row.created_at)
    }));
  }

  createJob(job: ProductionJobRecord): ProductionJobRecord {
    this.db
      .prepare(
        `INSERT INTO jobs (id, project_id, stage, status, error_message, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        job.id,
        job.projectId,
        job.stage,
        job.status,
        job.errorMessage,
        job.createdAt,
        job.updatedAt
      );
    return job;
  }

  updateJob(
    id: string,
    status: ProductionJobRecord["status"],
    errorMessage: string | null = null
  ): void {
    if (this.isClosed) return;
    this.db
      .prepare(`UPDATE jobs SET status = ?, error_message = ?, updated_at = ? WHERE id = ?`)
      .run(status, errorMessage, new Date().toISOString(), id);
  }

  listJobs(projectId?: string | null): ProductionJobRecord[] {
    const rows = (
      projectId
        ? this.db
            .prepare(
              `SELECT id, project_id, stage, status, error_message, created_at, updated_at
               FROM jobs WHERE project_id = ? ORDER BY created_at DESC`
            )
            .all(projectId)
        : this.db
            .prepare(
              `SELECT id, project_id, stage, status, error_message, created_at, updated_at
               FROM jobs ORDER BY created_at DESC LIMIT 100`
            )
            .all()
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      stage: String(r.stage),
      status: String(r.status) as ProductionJobRecord["status"],
      errorMessage: r.error_message ? String(r.error_message) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }));
  }

  getDashboardSummary(): DashboardSummary {
    const projectCountRow = this.db
      .prepare("SELECT COUNT(*) AS count FROM projects")
      .get() as { count: number };

    const activeJobsRow = this.db
      .prepare("SELECT COUNT(*) AS count FROM jobs WHERE status IN ('queued', 'running')")
      .get() as { count: number };

    const completedRow = this.db
      .prepare("SELECT COUNT(*) AS count FROM jobs WHERE status = 'completed' AND stage = 'video_assembly'")
      .get() as { count: number };

    const failedRow = this.db
      .prepare("SELECT COUNT(*) AS count FROM jobs WHERE status = 'failed'")
      .get() as { count: number };

    return {
      activeJobs: Number(activeJobsRow.count ?? 0),
      completedVideos: Number(completedRow.count ?? 0),
      failedJobs: Number(failedRow.count ?? 0),
      totalProjects: Number(projectCountRow.count ?? 0)
    };
  }

  saveIdeas(ideas: IdeaItem[]): void {
    const stmt = this.db.prepare(
      `INSERT INTO ideas (id, title, category, target_duration_seconds, payload_json, selected_project_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         category = excluded.category,
         target_duration_seconds = excluded.target_duration_seconds,
         payload_json = excluded.payload_json`
    );
    for (const idea of ideas) {
      stmt.run(
        idea.id,
        idea.title,
        idea.category,
        idea.targetDurationSeconds,
        JSON.stringify(idea),
        idea.selectedProjectId ?? null,
        idea.createdAt
      );
    }
  }

  listIdeas(): IdeaItem[] {
    const rows = this.db
      .prepare(
        `SELECT payload_json, selected_project_id FROM ideas ORDER BY created_at DESC, rowid DESC`
      )
      .all() as Array<{ payload_json: string; selected_project_id: string | null }>;

    return rows.map((r) => {
      const parsed = JSON.parse(r.payload_json) as IdeaItem;
      return {
        ...parsed,
        selectedProjectId: r.selected_project_id ?? parsed.selectedProjectId ?? null
      };
    });
  }

  getIdea(id: string): IdeaItem | null {
    const row = this.db
      .prepare(`SELECT payload_json, selected_project_id FROM ideas WHERE id = ?`)
      .get(id) as { payload_json: string; selected_project_id: string | null } | undefined;

    if (!row) return null;
    const parsed = JSON.parse(row.payload_json) as IdeaItem;
    return {
      ...parsed,
      selectedProjectId: row.selected_project_id ?? parsed.selectedProjectId ?? null
    };
  }

  markIdeaDeveloped(ideaId: string, projectId: string): void {
    this.db
      .prepare(`UPDATE ideas SET selected_project_id = ? WHERE id = ?`)
      .run(projectId, ideaId);
  }

  saveProjectArtifact(
    projectId: string,
    kind:
      | "idea"
      | "research"
      | "script"
      | "storyboard"
      | "visualStyleBible"
      | "assetRegistry"
      | "animationBlueprint"
      | "environmentBlueprint"
      | "productionPackage",
    payload: unknown
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO project_artifacts (project_id, updated_at)
         VALUES (?, ?)
         ON CONFLICT(project_id) DO NOTHING`
      )
      .run(projectId, now);

    const columnMap = {
      idea: "idea_json",
      research: "research_json",
      script: "script_json",
      storyboard: "storyboard_json",
      visualStyleBible: "visual_style_bible_json",
      assetRegistry: "asset_registry_json",
      animationBlueprint: "animation_blueprint_json",
      environmentBlueprint: "environment_blueprint_json",
      productionPackage: "production_package_json"
    } as const;

    const col = columnMap[kind];
    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO project_artifacts (project_id, updated_at)
           VALUES (?, ?)
           ON CONFLICT(project_id) DO NOTHING`
        )
        .run(projectId, now);

      this.db
        .prepare(`UPDATE project_artifacts SET ${col} = ?, updated_at = ? WHERE project_id = ?`)
        .run(JSON.stringify(payload), now, projectId);
    });
  }

  runInTransaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  pruneOldLogs(keepCount = 500): { prunedAppLogs: number; prunedAutomationLogs: number } {
    const safeKeep = Math.max(50, Math.round(keepCount));
    return this.runInTransaction(() => {
      const appDel = this.db
        .prepare(
          `DELETE FROM app_logs WHERE id NOT IN (
             SELECT id FROM app_logs ORDER BY id DESC LIMIT ?
           )`
        )
        .run(safeKeep);
      const autoDel = this.db
        .prepare(
          `DELETE FROM automation_logs WHERE id NOT IN (
             SELECT id FROM automation_logs ORDER BY id DESC LIMIT ?
           )`
        )
        .run(safeKeep);
      return {
        prunedAppLogs: Number(appDel.changes ?? 0),
        prunedAutomationLogs: Number(autoDel.changes ?? 0)
      };
    });
  }

  getProjectContentBundle(project: ProjectRecord): ProjectContentBundle {
    const row = this.db
      .prepare(
        `SELECT idea_json, research_json, script_json, storyboard_json,
                visual_style_bible_json, asset_registry_json, animation_blueprint_json,
                environment_blueprint_json, production_package_json
         FROM project_artifacts WHERE project_id = ?`
      )
      .get(project.id) as
      | {
          idea_json: string | null;
          research_json: string | null;
          script_json: string | null;
          storyboard_json: string | null;
          visual_style_bible_json: string | null;
          asset_registry_json: string | null;
          animation_blueprint_json: string | null;
          environment_blueprint_json: string | null;
          production_package_json: string | null;
        }
      | undefined;

    const readDiskFallback = <T>(relPath: string): T | null => {
      const fullPath = path.join(project.workspacePath, relPath);
      if (!fs.existsSync(fullPath)) return null;
      try {
        return JSON.parse(fs.readFileSync(fullPath, "utf8")) as T;
      } catch {
        return null;
      }
    };

    const productionPackage = row?.production_package_json
      ? (JSON.parse(row.production_package_json) as ProductionPackageV2)
      : readDiskFallback<ProductionPackageV2>("production.json");

    return {
      project,
      idea: row?.idea_json
        ? (JSON.parse(row.idea_json) as IdeaItem)
        : readDiskFallback<IdeaItem>(path.join("02_idea", "idea.json")),
      research: row?.research_json
        ? (JSON.parse(row.research_json) as ResearchReport)
        : readDiskFallback<ResearchReport>(path.join("01_research", "research.json")),
      script: row?.script_json
        ? (JSON.parse(row.script_json) as NarrationScript)
        : readDiskFallback<NarrationScript>(path.join("03_script", "script.json")),
      storyboard: row?.storyboard_json
        ? (JSON.parse(row.storyboard_json) as StoryboardDocument)
        : readDiskFallback<StoryboardDocument>(path.join("04_storyboard", "storyboard.json")),
      visualStyleBible: row?.visual_style_bible_json
        ? (JSON.parse(row.visual_style_bible_json) as VisualStyleBible)
        : readDiskFallback<VisualStyleBible>(path.join("05_scene_plans", "visual_style_bible.json")) ??
          productionPackage?.visualStyleBible ??
          null,
      assetRegistry: row?.asset_registry_json
        ? (JSON.parse(row.asset_registry_json) as AssetRegistryDocument)
        : readDiskFallback<AssetRegistryDocument>(path.join("06_assets", "asset_registry.json")) ??
          productionPackage?.assetRegistry ??
          null,
      animationBlueprint: row?.animation_blueprint_json
        ? (JSON.parse(row.animation_blueprint_json) as AnimationBlueprintDocument)
        : readDiskFallback<AnimationBlueprintDocument>(
            path.join("05_scene_plans", "animation_blueprint.json")
          ) ??
          productionPackage?.animationBlueprint ??
          null,
      environmentBlueprint: row?.environment_blueprint_json
        ? (JSON.parse(row.environment_blueprint_json) as EnvironmentBlueprintDocument)
        : readDiskFallback<EnvironmentBlueprintDocument>(
            path.join("05_scene_plans", "environment_blueprint.json")
          ) ??
          productionPackage?.environmentBlueprint ??
          null,
      productionPackage
    };
  }

  getCustomVisualStylePresets(): VisualStylePreset[] {
    const raw = this.getJsonSetting<VisualStylePreset[]>("visualStylePresets");
    return Array.isArray(raw) ? raw : [];
  }

  saveCustomVisualStylePresets(presets: VisualStylePreset[]): void {
    this.setJsonSetting("visualStylePresets", presets);
  }

  // ---- Phase 7 Autonomous Batch Production & Automation ----

  getAutomationConfig(): AutomationConfig {
    const defaults = createDefaultAutomationConfig();
    const row = this.db
      .prepare("SELECT value_json FROM settings WHERE key = 'automation_config'")
      .get() as { value_json: string } | undefined;
    if (!row) {
      return defaults;
    }
    try {
      const parsed = JSON.parse(row.value_json) as Partial<AutomationConfig>;
      return {
        ...defaults,
        ...parsed,
        blender: {
          ...defaults.blender,
          ...(parsed.blender ?? {})
        },
        categories: Array.isArray(parsed.categories) && parsed.categories.length > 0
          ? parsed.categories
          : defaults.categories,
        activeDays: Array.isArray(parsed.activeDays)
          ? parsed.activeDays
          : defaults.activeDays,
        preferredTopics: Array.isArray(parsed.preferredTopics)
          ? parsed.preferredTopics
          : defaults.preferredTopics,
        excludedTopics: Array.isArray(parsed.excludedTopics)
          ? parsed.excludedTopics
          : defaults.excludedTopics
      };
    } catch {
      return defaults;
    }
  }

  saveAutomationConfig(config: AutomationConfig): AutomationConfig {
    const defaults = createDefaultAutomationConfig();
    const sanitized: AutomationConfig = {
      ...defaults,
      ...config,
      dailyTargetCount: Math.max(1, Math.min(20, Math.round(config.dailyTargetCount || 1))),
      targetDurationSeconds: Math.max(15, Math.min(60, Math.round(config.targetDurationSeconds || 38))),
      dailyCharacterBudget: Math.max(500, Math.round(config.dailyCharacterBudget || 20000)),
      perVideoCharacterLimit: Math.max(300, Math.round(config.perVideoCharacterLimit || 3500)),
      maxAutoRegenerations: Math.max(0, Math.min(5, Math.round(config.maxAutoRegenerations ?? 3))),
      minFreeDiskGb: Math.max(1, Number(config.minFreeDiskGb || 5)),
      minFreeMemoryMb: Math.max(512, Math.round(config.minFreeMemoryMb || 1536)),
      maxRetriesPerStage: Math.max(0, Math.min(5, Math.round(config.maxRetriesPerStage ?? 2))),
      durationToleranceSeconds: Math.max(0.5, Number(config.durationToleranceSeconds || 1.5)),
      blender: {
        ...defaults.blender,
        ...(config.blender ?? {}),
        samples: Math.max(8, Math.min(256, Math.round(config.blender?.samples ?? defaults.blender.samples))),
        resScale: Math.max(0.25, Math.min(1.0, Number(config.blender?.resScale ?? defaults.blender.resScale))),
        maxConcurrentProcesses: Math.max(
          1,
          Math.min(4, Math.round(config.blender?.maxConcurrentProcesses ?? 1))
        )
      }
    };

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at)
         VALUES ('automation_config', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(sanitized), now);
    return sanitized;
  }

  upsertAutomationJob(job: AutomationJobRecord): AutomationJobRecord {
    const now = new Date().toISOString();
    const updatedAt = job.updatedAt || now;
    this.db
      .prepare(
        `INSERT INTO automation_jobs (
           id, project_id, batch_id, title, category, mode, priority,
           current_stage, status, retry_count, max_retries, awaiting_approval,
           stage_results_json, quality_report_json, error_message,
           created_at, started_at, completed_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           project_id = excluded.project_id,
           batch_id = excluded.batch_id,
           title = excluded.title,
           category = excluded.category,
           mode = excluded.mode,
           priority = excluded.priority,
           current_stage = excluded.current_stage,
           status = excluded.status,
           retry_count = excluded.retry_count,
           max_retries = excluded.max_retries,
           awaiting_approval = excluded.awaiting_approval,
           stage_results_json = excluded.stage_results_json,
           quality_report_json = excluded.quality_report_json,
           error_message = excluded.error_message,
           started_at = excluded.started_at,
           completed_at = excluded.completed_at,
           updated_at = excluded.updated_at`
      )
      .run(
        job.id,
        job.projectId,
        job.batchId,
        job.title,
        job.category,
        job.mode,
        job.priority,
        job.currentStage,
        job.status,
        job.retryCount,
        job.maxRetries,
        job.awaitingApproval ? 1 : 0,
        JSON.stringify(job.stageResults),
        job.qualityReport ? JSON.stringify(job.qualityReport) : null,
        job.errorMessage ? sanitizeLogText(job.errorMessage) : null,
        job.createdAt,
        job.startedAt,
        job.completedAt,
        updatedAt
      );
    return { ...job, updatedAt };
  }

  getAutomationJob(jobId: string): AutomationJobRecord | null {
    const row = this.db
      .prepare("SELECT * FROM automation_jobs WHERE id = ?")
      .get(jobId) as Record<string, unknown> | undefined;
    return row ? this.mapAutomationJob(row) : null;
  }

  listAutomationJobs(limit = 100): AutomationJobRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM automation_jobs
         ORDER BY
           CASE status
             WHEN 'running' THEN 0
             WHEN 'awaiting_approval' THEN 1
             WHEN 'queued' THEN 2
             WHEN 'paused' THEN 3
             WHEN 'failed' THEN 4
             WHEN 'completed' THEN 5
             ELSE 6
           END,
           priority ASC,
           created_at DESC
         LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapAutomationJob(row));
  }

  recordTopicHistory(entry: TopicHistoryEntry): TopicHistoryEntry {
    this.db
      .prepare(
        `INSERT INTO topic_history (
           id, title, normalized_key, category, status, project_id, notes, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           project_id = excluded.project_id,
           notes = excluded.notes`
      )
      .run(
        entry.id,
        entry.title,
        entry.normalizedKey,
        entry.category,
        entry.status,
        entry.projectId,
        entry.notes,
        entry.createdAt
      );
    return entry;
  }

  updateTopicHistoryStatus(
    topicId: string,
    status: TopicHistoryStatus,
    notes?: string
  ): TopicHistoryEntry | null {
    if (notes !== undefined) {
      this.db
        .prepare("UPDATE topic_history SET status = ?, notes = ? WHERE id = ?")
        .run(status, notes, topicId);
    } else {
      this.db
        .prepare("UPDATE topic_history SET status = ? WHERE id = ?")
        .run(status, topicId);
    }
    const row = this.db
      .prepare("SELECT * FROM topic_history WHERE id = ?")
      .get(topicId) as Record<string, unknown> | undefined;
    return row ? this.mapTopicHistory(row) : null;
  }

  listTopicHistory(limit = 200): TopicHistoryEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM topic_history ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapTopicHistory(row));
  }

  recordTtsUsage(record: TtsUsageRecord): TtsUsageRecord {
    this.db
      .prepare(
        `INSERT INTO tts_usage_history (
           id, project_id, provider_id, characters_used, estimated_cost_usd, date_key, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.projectId,
        record.providerId,
        record.charactersUsed,
        record.estimatedCostUsd,
        record.dateKey,
        record.createdAt
      );
    return record;
  }

  getTtsUsageSummary(dailyBudget: number, dateKey = getLocalDateKey()): TtsUsageSummary {
    const dailyRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(characters_used), 0) AS chars,
                COALESCE(SUM(estimated_cost_usd), 0) AS cost
         FROM tts_usage_history WHERE date_key = ?`
      )
      .get(dateKey) as { chars: number; cost: number };

    const totalRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(characters_used), 0) AS chars,
                COALESCE(SUM(estimated_cost_usd), 0) AS cost
         FROM tts_usage_history`
      )
      .get() as { chars: number; cost: number };

    const dailyCharactersUsed = Number(dailyRow?.chars ?? 0);
    return {
      dateKey,
      dailyCharactersUsed,
      totalCharactersUsed: Number(totalRow?.chars ?? 0),
      estimatedDailyCostUsd: Number((dailyRow?.cost ?? 0).toFixed(4)),
      estimatedTotalCostUsd: Number((totalRow?.cost ?? 0).toFixed(4)),
      dailyBudget,
      remainingDailyBudget: Math.max(0, dailyBudget - dailyCharactersUsed)
    };
  }

  recordAutomationLog(params: {
    jobId?: string | null;
    projectId?: string | null;
    level: "info" | "warn" | "error";
    stage: AutomationStageName | "scheduler" | "recovery" | "system";
    message: string;
    details?: string | null;
  }): AutomationActivityLog {
    const createdAt = new Date().toISOString();
    const safeMessage = sanitizeLogText(params.message);
    const safeDetails = params.details ? sanitizeLogText(params.details) : null;
    const result = this.db
      .prepare(
        `INSERT INTO automation_logs (job_id, project_id, level, stage, message, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.jobId ?? null,
        params.projectId ?? null,
        params.level,
        params.stage,
        safeMessage,
        safeDetails,
        createdAt
      );
    return {
      id: Number(result.lastInsertRowid),
      jobId: params.jobId ?? null,
      projectId: params.projectId ?? null,
      level: params.level,
      stage: params.stage,
      message: safeMessage,
      details: safeDetails,
      createdAt
    };
  }

  listAutomationLogs(limit = 200): AutomationActivityLog[] {
    const rows = this.db
      .prepare("SELECT * FROM automation_logs ORDER BY id DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id),
      jobId: row.job_id ? String(row.job_id) : null,
      projectId: row.project_id ? String(row.project_id) : null,
      level: String(row.level) as "info" | "warn" | "error",
      stage: String(row.stage) as AutomationActivityLog["stage"],
      message: String(row.message),
      details: row.details ? String(row.details) : null,
      createdAt: String(row.created_at)
    }));
  }

  hasScheduleRunForKey(runKey: string): boolean {
    const row = this.db
      .prepare("SELECT 1 AS found FROM schedule_runs WHERE run_key = ?")
      .get(runKey) as { found: number } | undefined;
    return Boolean(row?.found);
  }

  markScheduleRunKey(runKey: string, dateKey: string, jobsCreated: number): void {
    const triggeredAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO schedule_runs (run_key, date_key, triggered_at, jobs_created)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(run_key) DO UPDATE SET jobs_created = excluded.jobs_created`
      )
      .run(runKey, dateKey, triggeredAt, jobsCreated);
  }

  getLatestScheduleDateKey(): string | null {
    const row = this.db
      .prepare("SELECT date_key FROM schedule_runs ORDER BY triggered_at DESC LIMIT 1")
      .get() as { date_key: string } | undefined;
    return row ? String(row.date_key) : null;
  }

  countAutomationJobsCreatedOnDate(dateKey: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM automation_jobs WHERE substr(created_at, 1, 10) = ?")
      .get(dateKey) as { count: number } | undefined;
    return Number(row?.count ?? 0);
  }

  // ---- Phase 8 YouTube Integration & Optional Auto-Publishing ----

  getYoutubeAutomationConfig(): YoutubeAutomationConfig {
    const defaults = createDefaultYoutubeAutomationConfig();
    const row = this.db
      .prepare("SELECT value_json FROM settings WHERE key = 'youtube_automation_config'")
      .get() as { value_json: string } | undefined;
    if (!row) return defaults;
    try {
      const parsed = JSON.parse(row.value_json) as Partial<YoutubeAutomationConfig>;
      return {
        ...defaults,
        ...parsed,
        autoUploadCompletedVideos: Boolean(parsed.autoUploadCompletedVideos),
        autoPublishImmediately: Boolean(parsed.autoPublishImmediately),
        autoScheduleUploads: Boolean(parsed.autoScheduleUploads),
        defaultMadeForKids: Boolean(parsed.defaultMadeForKids),
        preferredPublishingDays: Array.isArray(parsed.preferredPublishingDays)
          ? parsed.preferredPublishingDays
          : defaults.preferredPublishingDays
      };
    } catch {
      return defaults;
    }
  }

  saveYoutubeAutomationConfig(config: YoutubeAutomationConfig): YoutubeAutomationConfig {
    const defaults = createDefaultYoutubeAutomationConfig();
    const sanitized: YoutubeAutomationConfig = {
      autoUploadCompletedVideos: Boolean(config.autoUploadCompletedVideos),
      autoPublishImmediately: Boolean(config.autoPublishImmediately),
      autoScheduleUploads: Boolean(config.autoScheduleUploads),
      defaultPrivacyStatus:
        config.defaultPrivacyStatus === "public" ||
        config.defaultPrivacyStatus === "unlisted" ||
        config.defaultPrivacyStatus === "private"
          ? config.defaultPrivacyStatus
          : defaults.defaultPrivacyStatus,
      defaultCategoryId: String(config.defaultCategoryId || defaults.defaultCategoryId),
      preferredPublishingDays: Array.isArray(config.preferredPublishingDays)
        ? config.preferredPublishingDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : defaults.preferredPublishingDays,
      preferredPublishingTime: /^\d{1,2}:\d{2}$/.test(config.preferredPublishingTime || "")
        ? config.preferredPublishingTime
        : defaults.preferredPublishingTime,
      defaultMadeForKids: Boolean(config.defaultMadeForKids)
    };
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at)
         VALUES ('youtube_automation_config', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(sanitized), now);
    return sanitized;
  }

  upsertYoutubeAccount(account: YoutubeAccountInfo): YoutubeAccountInfo {
    this.db
      .prepare(
        `INSERT INTO youtube_accounts (
           id, channel_id, channel_title, custom_url, thumbnail_url,
           subscriber_count, video_count, auth_status, last_error,
           connected_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           channel_id = excluded.channel_id,
           channel_title = excluded.channel_title,
           custom_url = excluded.custom_url,
           thumbnail_url = excluded.thumbnail_url,
           subscriber_count = excluded.subscriber_count,
           video_count = excluded.video_count,
           auth_status = excluded.auth_status,
           last_error = excluded.last_error,
           updated_at = excluded.updated_at`
      )
      .run(
        account.id,
        account.channelId,
        account.channelTitle,
        account.customUrl,
        account.thumbnailUrl,
        account.subscriberCount,
        account.videoCount,
        account.authStatus,
        account.lastError ? sanitizeLogText(account.lastError) : null,
        account.connectedAt,
        account.updatedAt
      );
    return account;
  }

  getActiveYoutubeAccount(): YoutubeAccountInfo | null {
    const row = this.db
      .prepare("SELECT * FROM youtube_accounts ORDER BY updated_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      channelId: String(row.channel_id),
      channelTitle: String(row.channel_title),
      customUrl: row.custom_url ? String(row.custom_url) : null,
      thumbnailUrl: row.thumbnail_url ? String(row.thumbnail_url) : null,
      subscriberCount: row.subscriber_count ? String(row.subscriber_count) : null,
      videoCount: row.video_count ? String(row.video_count) : null,
      authStatus: String(row.auth_status) as YoutubeAccountInfo["authStatus"],
      lastError: row.last_error ? String(row.last_error) : null,
      connectedAt: String(row.connected_at),
      updatedAt: String(row.updated_at)
    };
  }

  deleteAllYoutubeAccounts(): void {
    this.db.prepare("DELETE FROM youtube_accounts").run();
  }

  upsertYoutubeUploadJob(job: YoutubeUploadJobRecord): YoutubeUploadJobRecord {
    const now = new Date().toISOString();
    const updatedAt = job.updatedAt || now;
    this.db
      .prepare(
        `INSERT INTO youtube_upload_jobs (
           id, project_id, project_name, title, description, tags_json, category_id,
           video_relative_path, thumbnail_relative_path, privacy_status, publish_at,
           made_for_kids, status, thumbnail_upload_status, progress_percent,
           uploaded_bytes, total_bytes, resumable_session_uri, youtube_video_id,
           youtube_url, processing_status, error_message, auth_error, retry_count,
           created_at, started_at, completed_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           description = excluded.description,
           tags_json = excluded.tags_json,
           category_id = excluded.category_id,
           video_relative_path = excluded.video_relative_path,
           thumbnail_relative_path = excluded.thumbnail_relative_path,
           privacy_status = excluded.privacy_status,
           publish_at = excluded.publish_at,
           made_for_kids = excluded.made_for_kids,
           status = excluded.status,
           thumbnail_upload_status = excluded.thumbnail_upload_status,
           progress_percent = excluded.progress_percent,
           uploaded_bytes = excluded.uploaded_bytes,
           total_bytes = excluded.total_bytes,
           resumable_session_uri = excluded.resumable_session_uri,
           youtube_video_id = excluded.youtube_video_id,
           youtube_url = excluded.youtube_url,
           processing_status = excluded.processing_status,
           error_message = excluded.error_message,
           auth_error = excluded.auth_error,
           retry_count = excluded.retry_count,
           started_at = excluded.started_at,
           completed_at = excluded.completed_at,
           updated_at = excluded.updated_at`
      )
      .run(
        job.id,
        job.projectId,
        job.projectName,
        job.title,
        job.description,
        JSON.stringify(job.tags),
        job.categoryId,
        job.videoRelativePath,
        job.thumbnailRelativePath,
        job.privacyStatus,
        job.publishAt,
        job.madeForKids ? 1 : 0,
        job.status,
        job.thumbnailUploadStatus,
        job.progressPercent,
        job.uploadedBytes,
        job.totalBytes,
        job.resumableSessionUri,
        job.youtubeVideoId,
        job.youtubeUrl,
        job.processingStatus,
        job.errorMessage ? sanitizeLogText(job.errorMessage) : null,
        job.authError ? 1 : 0,
        job.retryCount,
        job.createdAt,
        job.startedAt,
        job.completedAt,
        updatedAt
      );
    return { ...job, updatedAt };
  }

  getYoutubeUploadJob(jobId: string): YoutubeUploadJobRecord | null {
    const row = this.db
      .prepare("SELECT * FROM youtube_upload_jobs WHERE id = ?")
      .get(jobId) as Record<string, unknown> | undefined;
    return row ? this.mapYoutubeUploadJob(row) : null;
  }

  listYoutubeUploadJobs(limit = 150): YoutubeUploadJobRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM youtube_upload_jobs
         ORDER BY
           CASE status
             WHEN 'uploading' THEN 0
             WHEN 'processing' THEN 1
             WHEN 'waiting' THEN 2
             WHEN 'scheduled' THEN 3
             WHEN 'failed' THEN 4
             WHEN 'published' THEN 5
             ELSE 6
           END,
           created_at DESC
         LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapYoutubeUploadJob(row));
  }

  deleteYoutubeUploadJob(jobId: string): void {
    this.db.prepare("DELETE FROM youtube_upload_jobs WHERE id = ?").run(jobId);
  }

  close(): void {
    if (!this.isClosed) {
      this.isClosed = true;
      this.db.close();
    }
  }

  private mapProject(row: Record<string, unknown>): ProjectRecord {
    return {
      id: String(row.id),
      name: String(row.name),
      slug: String(row.slug),
      topic: String(row.topic),
      category: String(row.category),
      status: String(row.status) as ProjectRecord["status"],
      workspacePath: String(row.workspace_path),
      acpSessionId: row.acp_session_id ? String(row.acp_session_id) : null,
      modelId: row.model_id ? String(row.model_id) : null,
      notes: String(row.notes ?? ""),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }

  private mapSession(row: Record<string, unknown>): SessionRecord {
    return {
      id: String(row.id),
      projectId: row.project_id ? String(row.project_id) : null,
      title: String(row.title),
      cwd: String(row.cwd),
      modelId: row.model_id ? String(row.model_id) : null,
      modeId: row.mode_id ? String(row.mode_id) : null,
      status: String(row.status) as SessionRecord["status"],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }

  private mapAutomationJob(row: Record<string, unknown>): AutomationJobRecord {
    let stageResults: AutomationStageResult[] = [];
    try {
      stageResults = JSON.parse(String(row.stage_results_json || "[]")) as AutomationStageResult[];
    } catch {
      stageResults = [];
    }
    let qualityReport: QualityControlReport | null = null;
    if (row.quality_report_json) {
      try {
        qualityReport = JSON.parse(String(row.quality_report_json)) as QualityControlReport;
      } catch {
        qualityReport = null;
      }
    }
    return {
      id: String(row.id),
      projectId: row.project_id ? String(row.project_id) : null,
      batchId: row.batch_id ? String(row.batch_id) : null,
      title: String(row.title),
      category: String(row.category),
      mode: String(row.mode) as AutomationMode,
      priority: Number(row.priority ?? 100),
      currentStage: String(row.current_stage) as AutomationStageName,
      status: String(row.status) as AutomationJobStatus,
      retryCount: Number(row.retry_count ?? 0),
      maxRetries: Number(row.max_retries ?? 2),
      awaitingApproval: Number(row.awaiting_approval ?? 0) === 1,
      stageResults,
      qualityReport,
      errorMessage: row.error_message ? String(row.error_message) : null,
      createdAt: String(row.created_at),
      startedAt: row.started_at ? String(row.started_at) : null,
      completedAt: row.completed_at ? String(row.completed_at) : null,
      updatedAt: String(row.updated_at)
    };
  }

  private mapTopicHistory(row: Record<string, unknown>): TopicHistoryEntry {
    return {
      id: String(row.id),
      title: String(row.title),
      normalizedKey: String(row.normalized_key),
      category: String(row.category),
      status: String(row.status) as TopicHistoryStatus,
      projectId: row.project_id ? String(row.project_id) : null,
      notes: String(row.notes ?? ""),
      createdAt: String(row.created_at)
    };
  }

  private mapYoutubeUploadJob(row: Record<string, unknown>): YoutubeUploadJobRecord {
    let tags: string[] = [];
    try {
      tags = JSON.parse(String(row.tags_json || "[]")) as string[];
    } catch {
      tags = [];
    }
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      projectName: String(row.project_name),
      title: String(row.title),
      description: String(row.description),
      tags,
      categoryId: String(row.category_id),
      videoRelativePath: String(row.video_relative_path),
      thumbnailRelativePath: row.thumbnail_relative_path
        ? String(row.thumbnail_relative_path)
        : null,
      privacyStatus: String(row.privacy_status) as YoutubePrivacyStatus,
      publishAt: row.publish_at ? String(row.publish_at) : null,
      madeForKids: Number(row.made_for_kids ?? 0) === 1,
      status: String(row.status) as YoutubeUploadStatus,
      thumbnailUploadStatus: String(
        row.thumbnail_upload_status ?? "pending"
      ) as YoutubeThumbnailUploadStatus,
      progressPercent: Number(row.progress_percent ?? 0),
      uploadedBytes: Number(row.uploaded_bytes ?? 0),
      totalBytes: Number(row.total_bytes ?? 0),
      resumableSessionUri: row.resumable_session_uri
        ? String(row.resumable_session_uri)
        : null,
      youtubeVideoId: row.youtube_video_id ? String(row.youtube_video_id) : null,
      youtubeUrl: row.youtube_url ? String(row.youtube_url) : null,
      processingStatus: row.processing_status ? String(row.processing_status) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      authError: Number(row.auth_error ?? 0) === 1,
      retryCount: Number(row.retry_count ?? 0),
      createdAt: String(row.created_at),
      startedAt: row.started_at ? String(row.started_at) : null,
      completedAt: row.completed_at ? String(row.completed_at) : null,
      updatedAt: String(row.updated_at)
    };
  }

  // -------------------------------------------------------------------------
  // Free 3D Asset Library Persistence
  // -------------------------------------------------------------------------

  listLocalAssets(): LocalAssetRecord[] {
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM asset_library_items
         ORDER BY favorite DESC, updated_at DESC`
      )
      .all() as Array<{ payload_json: string }>;
    const items: LocalAssetRecord[] = [];
    for (const row of rows) {
      try {
        items.push(JSON.parse(row.payload_json) as LocalAssetRecord);
      } catch {
        // Ignore corrupt row
      }
    }
    return items;
  }

  getLocalAssetById(id: string): LocalAssetRecord | null {
    const row = this.db
      .prepare("SELECT payload_json FROM asset_library_items WHERE id = ?")
      .get(id) as { payload_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.payload_json) as LocalAssetRecord;
    } catch {
      return null;
    }
  }

  getLocalAssetByProviderKey(
    provider: AssetProviderId,
    providerAssetId: string
  ): LocalAssetRecord | null {
    const row = this.db
      .prepare(
        `SELECT payload_json FROM asset_library_items
         WHERE provider = ? AND provider_asset_id = ?
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(provider, providerAssetId) as { payload_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.payload_json) as LocalAssetRecord;
    } catch {
      return null;
    }
  }

  upsertLocalAsset(record: LocalAssetRecord): LocalAssetRecord {
    const now = record.updatedAt || new Date().toISOString();
    const normalized: LocalAssetRecord = { ...record, updatedAt: now };
    this.db
      .prepare(
        `INSERT INTO asset_library_items
          (id, provider, provider_asset_id, project_id, name, category, favorite, import_status, file_size_bytes, payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          project_id = excluded.project_id,
          name = excluded.name,
          category = excluded.category,
          favorite = excluded.favorite,
          import_status = excluded.import_status,
          file_size_bytes = excluded.file_size_bytes,
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at`
      )
      .run(
        normalized.id,
        normalized.provider,
        normalized.providerAssetId,
        normalized.projectId,
        normalized.name,
        normalized.category,
        normalized.favorite ? 1 : 0,
        normalized.importStatus,
        normalized.fileSizeBytes,
        JSON.stringify(normalized),
        normalized.createdAt,
        normalized.updatedAt
      );
    return normalized;
  }

  deleteLocalAsset(id: string): void {
    this.db.prepare("DELETE FROM asset_library_items WHERE id = ?").run(id);
  }

  recordAssetDownloadHistory(entry: AssetDownloadHistoryEntry): AssetDownloadHistoryEntry {
    this.db
      .prepare(
        `INSERT INTO asset_download_history
          (id, provider, provider_name, provider_asset_id, asset_name, project_id, license_type, attribution_required, attribution_text, source_url, file_size_bytes, status, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.provider,
        entry.providerName,
        entry.providerAssetId,
        entry.assetName,
        entry.projectId,
        entry.licenseType,
        entry.attributionRequired ? 1 : 0,
        entry.attributionText,
        entry.sourceUrl,
        entry.fileSizeBytes,
        entry.status,
        entry.error,
        entry.createdAt
      );
    return entry;
  }

  listAssetDownloadHistory(limit = 100): AssetDownloadHistoryEntry[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM asset_download_history
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(Math.max(1, Math.min(500, limit))) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      provider: String(row.provider) as AssetProviderId,
      providerName: String(row.provider_name),
      providerAssetId: String(row.provider_asset_id),
      assetName: String(row.asset_name),
      projectId: row.project_id ? String(row.project_id) : null,
      licenseType: String(row.license_type) as AssetLicenseType,
      attributionRequired: Number(row.attribution_required ?? 0) === 1,
      attributionText: row.attribution_text ? String(row.attribution_text) : null,
      sourceUrl: String(row.source_url),
      fileSizeBytes: Number(row.file_size_bytes ?? 0),
      status: String(row.status) as AssetDownloadHistoryEntry["status"],
      error: row.error ? String(row.error) : null,
      createdAt: String(row.created_at)
    }));
  }

  countTodayCompletedAssetDownloads(): number {
    const todayPrefix = getLocalDateKey(new Date());
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM asset_download_history
         WHERE status = 'completed' AND substr(created_at, 1, 10) = ?`
      )
      .get(todayPrefix) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  // -------------------------------------------------------------------------
  // Step 4: Animation Inspection Reports & Job Persistence
  // -------------------------------------------------------------------------

  saveInspectionSummary(summary: ProjectInspectionSummary): ProjectInspectionSummary {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO animation_inspection_reports
          (project_id, schema_version, can_proceed, passed_shots, warning_shots, failed_shots, manual_review_shots, payload_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
          schema_version = excluded.schema_version,
          can_proceed = excluded.can_proceed,
          passed_shots = excluded.passed_shots,
          warning_shots = excluded.warning_shots,
          failed_shots = excluded.failed_shots,
          manual_review_shots = excluded.manual_review_shots,
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at`
      )
      .run(
        summary.projectId,
        summary.schemaVersion,
        summary.canProceedToFinalRender ? 1 : 0,
        summary.passedShots,
        summary.warningShots,
        summary.failedShots,
        summary.manualReviewShots,
        JSON.stringify(summary),
        now
      );
    return summary;
  }

  getInspectionSummary(projectId: string): ProjectInspectionSummary | null {
    const row = this.db
      .prepare("SELECT payload_json FROM animation_inspection_reports WHERE project_id = ?")
      .get(projectId) as { payload_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.payload_json) as ProjectInspectionSummary;
    } catch {
      return null;
    }
  }

  upsertInspectionJob(job: InspectionJobState): void {
    if (!job.jobId || !job.projectId) return;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO animation_inspection_jobs
          (id, project_id, status, stage, current_shot_id, percent, message, error, started_at, finished_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          stage = excluded.stage,
          current_shot_id = excluded.current_shot_id,
          percent = excluded.percent,
          message = excluded.message,
          error = excluded.error,
          finished_at = excluded.finished_at,
          updated_at = excluded.updated_at`
      )
      .run(
        job.jobId,
        job.projectId,
        job.status,
        job.stage,
        job.currentShotId,
        job.percent,
        job.message,
        job.error,
        job.startedAt ?? now,
        job.finishedAt,
        now
      );
  }

  listInspectionJobs(projectId?: string | null, limit = 50): InspectionJobState[] {
    const rows = (
      projectId
        ? this.db
            .prepare(
              `SELECT * FROM animation_inspection_jobs WHERE project_id = ?
               ORDER BY started_at DESC LIMIT ?`
            )
            .all(projectId, limit)
        : this.db
            .prepare(
              `SELECT * FROM animation_inspection_jobs
               ORDER BY started_at DESC LIMIT ?`
            )
            .all(limit)
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      jobId: String(r.id),
      projectId: String(r.project_id),
      status: String(r.status) as InspectionJobState["status"],
      stage: String(r.stage),
      currentShotId: r.current_shot_id ? String(r.current_shot_id) : null,
      percent: Number(r.percent ?? 0),
      message: String(r.message),
      error: r.error ? String(r.error) : null,
      startedAt: r.started_at ? String(r.started_at) : null,
      finishedAt: r.finished_at ? String(r.finished_at) : null
    }));
  }

  recoverInterruptedInspectionJobs(): number {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE animation_inspection_jobs
         SET status = 'cancelled', error = 'Interrupted by application restart; safe to re-run.', finished_at = ?, updated_at = ?
         WHERE status = 'running'`
      )
      .run(now, now);
    return Number(res.changes ?? 0);
  }
}

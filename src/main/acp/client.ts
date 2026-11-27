import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import type {
  AcpRuntimeInfo,
  ChatMessage,
  PendingPermissionRequest,
  PermissionDecision,
  PlanEntryRecord,
  SessionConfigOptionSummary,
  SessionRecord,
  ToolCallRecord,
  UsageSummary
} from "../../shared/domainTypes.js";
import type {
  AcpPlanEvent,
  AcpPromptCompleteEvent,
  AcpStreamChunkEvent,
  AcpToolCallEvent
} from "../../shared/ipcTypes.js";
import type { ShortsDatabase } from "../db/database.js";
import { sanitizeLogText, type AppLogger } from "../logging/logger.js";
import { AcpClientCapabilitiesHost } from "./clientCapabilitiesHandlers.js";
import { analyzeToolRisk, checkWorkspacePath } from "./workspaceGuard.js";

interface PendingPermissionInternal {
  request: PendingPermissionRequest;
  resolve: (decision: PermissionDecision) => void;
}

interface TurnAccumulator {
  sessionId: string;
  assistantMessageId: string;
  assistantText: string;
  thoughtMessageId: string | null;
  thoughtText: string;
  toolCalls: Map<string, ToolCallRecord>;
  plan: PlanEntryRecord[];
  createdAt: string;
  thoughtCreatedAt: string | null;
}

const RUNTIME_MODEL_NOTES =
  "Antigravity ACP runs as an isolated CLI subprocess (`agy acp`) and reports its runtime models, thinking level, and modes per session via `session/new` (`models`, `configOptions`, `modes`). Antigravity Desktop GUI model selections do not automatically control `agy acp`; configure the model here via ACP session config options.";

export class AntigravityAcpClient extends EventEmitter {
  private child: ChildProcess | null = null;
  private connection: acp.ClientConnection | null = null;
  private readonly capabilitiesHost: AcpClientCapabilitiesHost;
  private readonly pendingPermissions = new Map<string, PendingPermissionInternal>();
  private readonly turnAccumulators = new Map<string, TurnAccumulator>();
  private runtimeInfo: AcpRuntimeInfo;
  private stderrBuffer = "";

  constructor(
    private readonly db: ShortsDatabase,
    private readonly logger: AppLogger,
    private readonly getAgyPath: () => string,
    private readonly getApprovedRoots: () => string[]
  ) {
    super();

    this.capabilitiesHost = new AcpClientCapabilitiesHost(
      this.getApprovedRoots,
      this.logger,
      {
        requestCapabilityApproval: async (req) => {
          const decision = await this.enqueuePermission({
            sessionId: req.sessionId,
            toolCallId: `cap-${crypto.randomUUID().slice(0, 8)}`,
            title: req.title,
            toolName: req.toolName,
            kind: req.kind,
            locations: req.locations,
            diffs: req.diffs ?? [],
            rawInput: req.rawInput,
            options: [
              { optionId: "allow", name: "Allow", kind: "allow_once" },
              { optionId: "deny", name: "Deny", kind: "reject_once" }
            ]
          });
          return decision.outcome === "selected" && decision.optionId === "allow";
        }
      }
    );

    this.runtimeInfo = this.createInitialRuntimeInfo();
  }

  private createInitialRuntimeInfo(): AcpRuntimeInfo {
    return {
      status: "disconnected",
      activeSessionId: null,
      availableModels: [],
      currentModelId: null,
      availableModes: [],
      currentModeId: null,
      configOptions: [],
      availableCommands: [],
      usage: null,
      tier: null,
      lastError: null,
      pid: null,
      agyPath: this.getAgyPath(),
      isPromptRunning: false,
      runtimeNotes: RUNTIME_MODEL_NOTES
    };
  }

  getStatus(): AcpRuntimeInfo {
    return {
      ...this.runtimeInfo,
      agyPath: this.getAgyPath()
    };
  }

  getPendingPermissions(): PendingPermissionRequest[] {
    return Array.from(this.pendingPermissions.values()).map((entry) => entry.request);
  }

  /**
   * Honestly reports whether the currently connected ACP runtime advertises
   * native image prompt support (`capabilities.promptCapabilities.image === true`).
   */
  supportsImagePrompt(): { supported: boolean; reason: string } {
    if (this.runtimeInfo.status !== "connected" || !this.connection) {
      return {
        supported: false,
        reason: "Antigravity ACP is not connected; visual AI inspection is unavailable."
      };
    }
    const caps = this.runtimeInfo.capabilities as
      | { promptCapabilities?: { image?: boolean } }
      | undefined;
    if (caps?.promptCapabilities?.image === true) {
      return {
        supported: true,
        reason: "Connected Antigravity ACP agent advertises native image prompt support."
      };
    }
    return {
      supported: false,
      reason:
        "Connected Antigravity ACP agent does not advertise promptCapabilities.image; running deterministic technical inspection + manual visual review."
    };
  }

  /**
   * Sends a multimodal prompt containing actual base64 image content blocks
   * ONLY when the connected ACP agent advertises image capability.
   */
  async sendMultimodalPrompt(
    sessionId: string,
    text: string,
    images: Array<{ mimeType: string; base64: string }>
  ): Promise<{ stopReason: string; assistantText: string }> {
    const cap = this.supportsImagePrompt();
    if (!cap.supported) {
      throw new Error(cap.reason);
    }
    if (images.length === 0) {
      throw new Error("sendMultimodalPrompt requires at least one actual image payload.");
    }
    const conn = await this.ensureConnected();
    if (this.runtimeInfo.isPromptRunning) {
      throw new Error("A prompt turn is already running. Wait for completion or cancel it first.");
    }

    const accumulator: TurnAccumulator = {
      sessionId,
      assistantMessageId: `asst-${crypto.randomUUID()}`,
      assistantText: "",
      thoughtMessageId: null,
      thoughtText: "",
      toolCalls: new Map(),
      plan: [],
      createdAt: new Date().toISOString(),
      thoughtCreatedAt: null
    };
    this.turnAccumulators.set(sessionId, accumulator);
    this.updateStatus({ isPromptRunning: true, activeSessionId: sessionId });

    try {
      const promptBlocks: Array<Record<string, unknown>> = [
        { type: "text", text: text.trim() },
        ...images.map((img) => ({
          type: "image",
          data: img.base64,
          mimeType: img.mimeType
        }))
      ];
      const response = (await conn.agent.request(acp.methods.agent.session.prompt, {
        sessionId,
        prompt: promptBlocks as unknown as Array<{ type: "text"; text: string }>
      })) as { stopReason?: string };
      return {
        stopReason: response?.stopReason ?? "end_turn",
        assistantText: accumulator.assistantText
      };
    } finally {
      this.turnAccumulators.delete(sessionId);
      this.updateStatus({ isPromptRunning: false });
    }
  }

  async connect(): Promise<AcpRuntimeInfo> {
    if (this.runtimeInfo.status === "connected" && this.connection) {
      return this.getStatus();
    }
    if (this.runtimeInfo.status === "connecting") {
      return this.getStatus();
    }

    const agyPath = this.getAgyPath();
    const roots = this.getApprovedRoots();
    const spawnCwd = roots[0] ?? process.cwd();

    this.updateStatus({
      status: "connecting",
      lastError: null,
      agyPath
    });

    this.logger.info("acp", `Starting Antigravity ACP subprocess: ${agyPath} acp`, {
      cwd: spawnCwd
    });

    const sanitizedEnv: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (key !== "GEMINI_API_KEY" && value !== undefined) {
        sanitizedEnv[key] = value;
      }
    }

    try {
      const child = spawn(agyPath, ["acp"], {
        cwd: spawnCwd,
        stdio: ["pipe", "pipe", "pipe"],
        env: sanitizedEnv
      });
      this.child = child;
      this.stderrBuffer = "";

      child.stderr?.on("data", (chunk: Buffer) => {
        const text = sanitizeLogText(chunk.toString("utf8"));
        this.stderrBuffer = (this.stderrBuffer + text).slice(-8000);
        for (const line of text.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (trimmed) {
            this.logger.debug("acp:stderr", trimmed);
          }
        }
      });

      child.on("error", (err) => {
        this.logger.error("acp", "ACP subprocess spawn error", err);
        this.handleDisconnect(`Subprocess error: ${err.message}`, true);
      });

      child.on("exit", (code, signal) => {
        const expected = this.runtimeInfo.status === "disconnected";
        const msg = `Antigravity ACP exited (code=${code ?? "null"}, signal=${signal ?? "null"})`;
        if (!expected) {
          this.logger.warn("acp", msg, this.stderrBuffer.slice(-800));
          this.handleDisconnect(msg, code !== 0 && code !== null);
        } else {
          this.logger.info("acp", msg);
        }
      });

      if (!child.stdin || !child.stdout) {
        throw new Error("ACP child process stdio streams unavailable.");
      }

      const stream = acp.ndJsonStream(
        Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>
      );

      const app = acp
        .client({ name: "shortsfactory" })
        .onNotification(acp.methods.client.session.update, ({ params }) => {
          this.handleSessionUpdate(params);
        })
        .onRequest(acp.methods.client.session.requestPermission, async ({ params }) => {
          return this.handlePermissionRequest(params);
        })
        .onRequest(acp.methods.client.fs.readTextFile, async ({ params }) => {
          return this.capabilitiesHost.readTextFile(params);
        })
        .onRequest(acp.methods.client.fs.writeTextFile, async ({ params }) => {
          return this.capabilitiesHost.writeTextFile(params);
        })
        .onRequest(acp.methods.client.terminal.create, async ({ params }) => {
          return this.capabilitiesHost.createTerminal(params);
        })
        .onRequest(acp.methods.client.terminal.output, ({ params }) => {
          return this.capabilitiesHost.getTerminalOutput(params);
        })
        .onRequest(acp.methods.client.terminal.waitForExit, async ({ params }) => {
          return this.capabilitiesHost.waitForExit(params);
        })
        .onRequest(acp.methods.client.terminal.kill, ({ params }) => {
          return this.capabilitiesHost.killTerminal(params);
        })
        .onRequest(acp.methods.client.terminal.release, ({ params }) => {
          return this.capabilitiesHost.releaseTerminal(params);
        });

      const connection = app.connect(stream);
      this.connection = connection;

      connection.closed
        .then(() => {
          if (this.connection === connection && this.runtimeInfo.status === "connected") {
            this.handleDisconnect("ACP stream closed", false);
          }
        })
        .catch((err) => {
          this.logger.error("acp", "ACP connection closed with error", err);
          if (this.connection === connection) {
            this.handleDisconnect(err instanceof Error ? err.message : String(err), true);
          }
        });

      const initResponse = await connection.agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: {
          fs: {
            readTextFile: true,
            writeTextFile: true
          },
          terminal: true
        },
        clientInfo: {
          name: "ShortsFactory",
          version: "1.0.0"
        }
      });

      this.updateStatus({
        status: "connected",
        protocolVersion: initResponse.protocolVersion,
        agentInfo: initResponse.agentInfo ?? undefined,
        capabilities: (initResponse.agentCapabilities ?? {}) as Record<string, unknown>,
        authMethods: (initResponse.authMethods ?? []).map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description ?? null
        })),
        pid: child.pid ?? null,
        lastError: null
      });

      this.logger.info("acp", "Antigravity ACP initialized", {
        protocolVersion: initResponse.protocolVersion,
        agentInfo: initResponse.agentInfo
      });

      return this.getStatus();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error("acp", "Failed to initialize Antigravity ACP", error);
      await this.forceCleanupChild();
      this.updateStatus({
        status: "error",
        lastError: msg,
        pid: null,
        isPromptRunning: false
      });
      throw error;
    }
  }

  async disconnect(): Promise<AcpRuntimeInfo> {
    this.logger.info("acp", "Disconnecting Antigravity ACP client");
    this.rejectAllPendingPermissions();
    this.capabilitiesHost.releaseAll();

    const activeSessionId = this.runtimeInfo.activeSessionId;
    if (this.connection && activeSessionId && this.runtimeInfo.isPromptRunning) {
      try {
        await this.connection.agent.notify(acp.methods.agent.session.cancel, {
          sessionId: activeSessionId
        });
      } catch {
        // Ignore cancel failure during shutdown
      }
    }

    this.updateStatus({
      status: "disconnected",
      activeSessionId: null,
      pid: null,
      isPromptRunning: false
    });

    if (this.connection) {
      try {
        this.connection.close();
      } catch {
        // ignore
      }
      this.connection = null;
    }

    await this.forceCleanupChild();
    return this.getStatus();
  }

  async reconnect(): Promise<AcpRuntimeInfo> {
    await this.disconnect();
    return this.connect();
  }

  async createSession(input: {
    projectId?: string | null;
    cwd?: string;
    title?: string;
  }): Promise<{ session: SessionRecord; acp: AcpRuntimeInfo }> {
    const conn = await this.ensureConnected();
    const roots = this.getApprovedRoots();
    const targetCwd = input.cwd || roots[0] || process.cwd();

    const check = checkWorkspacePath(targetCwd, roots);
    if (!check.allowed) {
      throw new Error(check.reason ?? "Session working directory is outside approved workspaces.");
    }

    const res = await conn.agent.request(acp.methods.agent.session.new, {
      cwd: check.resolvedPath,
      mcpServers: []
    });

    this.applySessionMetadataFromResponse(res);

    const now = new Date().toISOString();
    const session: SessionRecord = {
      id: res.sessionId,
      projectId: input.projectId ?? null,
      title: input.title?.trim() || `Session ${res.sessionId.slice(0, 8)}`,
      cwd: check.resolvedPath,
      modelId: this.runtimeInfo.currentModelId,
      modeId: this.runtimeInfo.currentModeId,
      status: "active",
      createdAt: now,
      updatedAt: now
    };

    this.db.upsertSession(session);
    if (input.projectId) {
      this.db.updateProject({
        id: input.projectId,
        acpSessionId: res.sessionId,
        modelId: this.runtimeInfo.currentModelId
      });
    }

    this.updateStatus({
      activeSessionId: res.sessionId
    });

    this.logger.info("acp", `Created ACP session ${res.sessionId}`, {
      cwd: check.resolvedPath,
      modelId: this.runtimeInfo.currentModelId,
      modeId: this.runtimeInfo.currentModeId
    });

    return { session, acp: this.getStatus() };
  }

  async selectSession(sessionId: string): Promise<{
    session: SessionRecord | null;
    messages: ChatMessage[];
    acp: AcpRuntimeInfo;
  }> {
    const session = this.db.getSession(sessionId);
    const messages = this.db.listMessages(sessionId);

    if (this.connection && this.runtimeInfo.status === "connected" && session) {
      if (this.runtimeInfo.activeSessionId !== sessionId) {
        try {
          const resumed = await this.connection.agent.request(
            acp.methods.agent.session.resume,
            {
              sessionId,
              cwd: session.cwd,
              mcpServers: []
            }
          );
          this.applySessionMetadataFromResponse(resumed);
          this.updateStatus({ activeSessionId: sessionId });
          this.logger.info("acp", `Resumed ACP session ${sessionId}`);
        } catch (err) {
          this.logger.warn(
            "acp",
            `Could not resume ACP session ${sessionId}; showing saved history`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    }

    return {
      session,
      messages,
      acp: this.getStatus()
    };
  }

  async sendPrompt(
    sessionId: string,
    text: string
  ): Promise<{ stopReason: string; assistantText: string }> {
    const trimmed = text.trim();
    if (!trimmed) {
      throw new Error("Prompt cannot be empty.");
    }
    const conn = await this.ensureConnected();

    if (this.runtimeInfo.isPromptRunning) {
      throw new Error("A prompt turn is already running. Wait for completion or cancel it first.");
    }

    const userMsg: ChatMessage = {
      id: `user-${crypto.randomUUID()}`,
      sessionId,
      role: "user",
      content: trimmed,
      createdAt: new Date().toISOString()
    };
    this.db.upsertMessage(userMsg);

    const accumulator: TurnAccumulator = {
      sessionId,
      assistantMessageId: `asst-${crypto.randomUUID()}`,
      assistantText: "",
      thoughtMessageId: null,
      thoughtText: "",
      toolCalls: new Map(),
      plan: [],
      createdAt: new Date().toISOString(),
      thoughtCreatedAt: null
    };
    this.turnAccumulators.set(sessionId, accumulator);
    this.updateStatus({ isPromptRunning: true, activeSessionId: sessionId });

    try {
      const response = await conn.agent.request(acp.methods.agent.session.prompt, {
        sessionId,
        prompt: [{ type: "text", text: trimmed }]
      });

      const usage = (response as { usage?: UsageSummary | null }).usage ?? null;

      if (accumulator.thoughtMessageId && accumulator.thoughtText.trim()) {
        this.db.upsertMessage({
          id: accumulator.thoughtMessageId,
          sessionId,
          role: "thought",
          content: accumulator.thoughtText,
          createdAt: accumulator.thoughtCreatedAt ?? accumulator.createdAt
        });
      }

      const finalAssistant: ChatMessage = {
        id: accumulator.assistantMessageId,
        sessionId,
        role: "assistant",
        content: accumulator.assistantText,
        toolCalls: Array.from(accumulator.toolCalls.values()),
        plan: accumulator.plan.length > 0 ? accumulator.plan : undefined,
        stopReason: response.stopReason,
        usage,
        createdAt: accumulator.createdAt
      };
      this.db.upsertMessage(finalAssistant);

      const completeEvt: AcpPromptCompleteEvent = {
        sessionId,
        stopReason: response.stopReason,
        usage,
        error: null
      };
      this.emit("prompt-complete", completeEvt);
      this.logger.info("acp", `Prompt completed (${response.stopReason})`, {
        sessionId,
        usage
      });

      return {
        stopReason: response.stopReason,
        assistantText: accumulator.assistantText
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error("acp", "Prompt failed", error);

      if (accumulator.assistantText.trim() || accumulator.toolCalls.size > 0) {
        this.db.upsertMessage({
          id: accumulator.assistantMessageId,
          sessionId,
          role: "assistant",
          content: accumulator.assistantText,
          toolCalls: Array.from(accumulator.toolCalls.values()),
          stopReason: "error",
          createdAt: accumulator.createdAt
        });
      }

      this.emit("prompt-complete", {
        sessionId,
        stopReason: "error",
        error: msg
      } satisfies AcpPromptCompleteEvent);

      throw error;
    } finally {
      this.turnAccumulators.delete(sessionId);
      this.updateStatus({ isPromptRunning: false });
    }
  }

  async cancelTurn(sessionId: string): Promise<void> {
    if (!this.connection || this.runtimeInfo.status !== "connected") {
      return;
    }
    this.logger.info("acp", `Cancelling prompt turn for session ${sessionId}`);
    this.rejectPendingPermissionsForSession(sessionId);
    await this.connection.agent.notify(acp.methods.agent.session.cancel, {
      sessionId
    });
  }

  async setMode(sessionId: string, modeId: string): Promise<AcpRuntimeInfo> {
    const conn = await this.ensureConnected();
    await conn.agent.request(acp.methods.agent.session.setMode, {
      sessionId,
      modeId
    });
    this.db.updateSessionMeta(sessionId, { modeId });
    this.updateStatus({ currentModeId: modeId });
    this.logger.info("acp", `Session mode updated to ${modeId}`, { sessionId });
    return this.getStatus();
  }

  async setConfigOption(
    sessionId: string,
    configId: string,
    value: string | boolean
  ): Promise<AcpRuntimeInfo> {
    const conn = await this.ensureConnected();
    const payload: acp.SetSessionConfigOptionRequest =
      typeof value === "boolean"
        ? { sessionId, configId, type: "boolean", value }
        : { sessionId, configId, value };

    const res = await conn.agent.request(
      acp.methods.agent.session.setConfigOption,
      payload
    );

    if (res.configOptions) {
      this.applyConfigOptions(res.configOptions);
      this.db.updateSessionMeta(sessionId, {
        modelId: this.runtimeInfo.currentModelId,
        modeId: this.runtimeInfo.currentModeId
      });
    }
    this.logger.info("acp", `Updated config option ${configId}=${String(value)}`, {
      sessionId
    });
    return this.getStatus();
  }

  respondPermission(decision: PermissionDecision): void {
    const entry = this.pendingPermissions.get(decision.requestId);
    if (!entry) {
      return;
    }
    this.pendingPermissions.delete(decision.requestId);

    this.db.recordPermissionLog({
      id: decision.requestId,
      sessionId: entry.request.sessionId,
      toolCallId: entry.request.toolCallId,
      title: entry.request.title,
      kind: entry.request.kind ?? null,
      targetPaths: entry.request.locations.map((l) => l.path),
      decision: decision.outcome,
      optionId: decision.outcome === "selected" ? decision.optionId : null,
      createdAt: new Date().toISOString()
    });

    this.emit("permission-resolved", { requestId: decision.requestId });
    entry.resolve(decision);
  }

  private async ensureConnected(): Promise<acp.ClientConnection> {
    if (!this.connection || this.runtimeInfo.status !== "connected") {
      await this.connect();
    }
    if (!this.connection) {
      throw new Error("Antigravity ACP connection is not active.");
    }
    return this.connection;
  }

  private handleSessionUpdate(notification: acp.SessionNotification): void {
    const { sessionId, update } = notification;
    const acc = this.turnAccumulators.get(sessionId);

    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        if (update.content.type === "text") {
          const text = update.content.text;
          const messageId = acc?.assistantMessageId ?? `asst-${sessionId}`;
          if (acc) {
            acc.assistantText += text;
          }
          const evt: AcpStreamChunkEvent = {
            sessionId,
            messageId,
            kind: "agent_message_chunk",
            text
          };
          this.emit("stream-chunk", evt);
        }
        break;
      }
      case "agent_thought_chunk": {
        if (update.content.type === "text") {
          const text = update.content.text;
          if (acc && !acc.thoughtMessageId) {
            acc.thoughtMessageId = `thought-${crypto.randomUUID()}`;
            acc.thoughtCreatedAt = new Date().toISOString();
          }
          if (acc) {
            acc.thoughtText += text;
          }
          const evt: AcpStreamChunkEvent = {
            sessionId,
            messageId: acc?.thoughtMessageId ?? `thought-${sessionId}`,
            kind: "agent_thought_chunk",
            text
          };
          this.emit("stream-chunk", evt);
        }
        break;
      }
      case "tool_call":
      case "tool_call_update": {
        const existing = acc?.toolCalls.get(update.toolCallId);
        const merged: ToolCallRecord = {
          toolCallId: update.toolCallId,
          title: update.title ?? existing?.title ?? "Tool Call",
          name: update.name !== undefined ? update.name : existing?.name,
          kind: update.kind ?? existing?.kind,
          status: update.status ?? existing?.status,
          locations: update.locations ?? existing?.locations,
          content: update.content
            ? update.content.map((c) => {
                if (c.type === "diff") {
                  return {
                    type: "diff",
                    path: c.path,
                    oldText: c.oldText ?? null,
                    newText: c.newText
                  };
                }
                if (c.type === "content" && c.content.type === "text") {
                  return { type: "content", text: c.content.text };
                }
                if (c.type === "terminal") {
                  return { type: "terminal", terminalId: c.terminalId };
                }
                return { type: c.type };
              })
            : existing?.content,
          rawInput: update.rawInput !== undefined ? update.rawInput : existing?.rawInput,
          rawOutput: update.rawOutput !== undefined ? update.rawOutput : existing?.rawOutput
        };
        acc?.toolCalls.set(update.toolCallId, merged);
        this.emit("tool-call", { sessionId, toolCall: merged } satisfies AcpToolCallEvent);
        break;
      }
      case "plan": {
        const entries = update.entries.map((e) => ({
          content: e.content,
          priority: e.priority,
          status: e.status
        }));
        if (acc) {
          acc.plan = entries;
        }
        this.emit("plan", { sessionId, entries } satisfies AcpPlanEvent);
        break;
      }
      case "plan_update": {
        const entries: PlanEntryRecord[] =
          update.plan.type === "items"
            ? update.plan.entries.map((e) => ({
                content: e.content,
                priority: e.priority,
                status: e.status
              }))
            : [
                {
                  content: update.plan.content,
                  priority: "medium",
                  status: "in_progress"
                }
              ];
        if (acc) {
          acc.plan = entries;
        }
        this.emit("plan", { sessionId, entries } satisfies AcpPlanEvent);
        break;
      }
      case "available_commands_update": {
        this.updateStatus({
          availableCommands: update.availableCommands.map((c) => ({
            name: c.name,
            description: c.description
          }))
        });
        break;
      }
      case "current_mode_update": {
        this.updateStatus({ currentModeId: update.currentModeId });
        this.db.updateSessionMeta(sessionId, { modeId: update.currentModeId });
        break;
      }
      case "config_option_update": {
        if (update.configOptions) {
          this.applyConfigOptions(update.configOptions);
        }
        break;
      }
      case "usage_update": {
        this.updateStatus({
          usage: {
            used: update.used,
            size: update.size
          }
        });
        break;
      }
      case "notice": {
        this.logger.info("acp:notice", `${update.severity}: ${update.title}`, update.description ?? undefined);
        break;
      }
      default:
        break;
    }
  }

  private async handlePermissionRequest(
    params: acp.RequestPermissionRequest
  ): Promise<acp.RequestPermissionResponse> {
    const diffs: Array<{ path: string; oldText?: string | null; newText: string }> = [];
    for (const item of params.toolCall.content ?? []) {
      if (item.type === "diff") {
        diffs.push({
          path: item.path,
          oldText: item.oldText ?? null,
          newText: item.newText
        });
      }
    }

    const decision = await this.enqueuePermission({
      sessionId: params.sessionId,
      toolCallId: params.toolCall.toolCallId,
      title: params.toolCall.title ?? "Permission Request",
      toolName: params.toolCall.name ?? null,
      kind: params.toolCall.kind ?? null,
      locations: (params.toolCall.locations ?? []).map((l) => ({
        path: l.path,
        line: l.line ?? null
      })),
      diffs,
      rawInput: params.toolCall.rawInput,
      options: params.options.map((o) => ({
        optionId: o.optionId,
        name: o.name,
        kind: o.kind
      }))
    });

    if (decision.outcome === "selected") {
      return {
        outcome: {
          outcome: "selected",
          optionId: decision.optionId
        }
      };
    }

    return {
      outcome: { outcome: "cancelled" }
    };
  }

  private enqueuePermission(input: {
    sessionId: string;
    toolCallId: string;
    title: string;
    toolName?: string | null;
    kind?: string | null;
    locations: Array<{ path: string; line?: number | null }>;
    diffs: Array<{ path: string; oldText?: string | null; newText: string }>;
    rawInput?: unknown;
    options: Array<{
      optionId: string;
      name: string;
      kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
    }>;
  }): Promise<PermissionDecision> {
    const requestId = crypto.randomUUID();
    const risk = analyzeToolRisk({
      kind: input.kind,
      title: input.title,
      toolName: input.toolName,
      locations: input.locations,
      rawInput: input.rawInput,
      approvedRoots: this.getApprovedRoots()
    });

    let rawInputPreview: string | undefined;
    if (input.rawInput !== undefined) {
      const serialized =
        typeof input.rawInput === "string"
          ? input.rawInput
          : JSON.stringify(input.rawInput, null, 2);
      rawInputPreview = sanitizeLogText(serialized).slice(0, 3000);
    }

    const request: PendingPermissionRequest = {
      requestId,
      sessionId: input.sessionId,
      toolCallId: input.toolCallId,
      title: input.title,
      toolName: input.toolName ?? null,
      kind: input.kind ?? null,
      locations: input.locations,
      diffs: input.diffs,
      rawInputPreview,
      options: input.options,
      warnings: risk.warnings,
      insideApprovedWorkspace: risk.insideApprovedWorkspace,
      isDestructive: risk.isDestructive,
      createdAt: new Date().toISOString()
    };

    this.logger.info("acp:permission", `Permission requested: ${request.title}`, {
      requestId,
      kind: request.kind,
      insideApprovedWorkspace: request.insideApprovedWorkspace,
      isDestructive: request.isDestructive
    });

    return new Promise<PermissionDecision>((resolve) => {
      this.pendingPermissions.set(requestId, { request, resolve });
      this.emit("permission-request", request);
    });
  }

  private applySessionMetadataFromResponse(
    res: acp.NewSessionResponse | acp.ResumeSessionResponse | acp.LoadSessionResponse
  ): void {
    const raw = res as Record<string, unknown>;
    const models = raw.models as
      | {
          availableModels?: Array<{ modelId: string; name: string }>;
          currentModelId?: string;
        }
      | undefined;
    const meta = raw._meta as
      | {
          antigravity?: {
            tier?: { name?: string; id?: string; upgradeUri?: string };
          };
        }
      | undefined;

    if (res.configOptions) {
      this.applyConfigOptions(res.configOptions);
    }

    this.updateStatus({
      availableModels: models?.availableModels ?? this.runtimeInfo.availableModels,
      currentModelId: models?.currentModelId ?? this.runtimeInfo.currentModelId,
      availableModes:
        res.modes?.availableModes.map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description ?? null
        })) ?? this.runtimeInfo.availableModes,
      currentModeId: res.modes?.currentModeId ?? this.runtimeInfo.currentModeId,
      tier: meta?.antigravity?.tier ?? this.runtimeInfo.tier
    });
  }

  private applyConfigOptions(options: acp.SessionConfigOption[]): void {
    const summaries: SessionConfigOptionSummary[] = options.map((opt) => {
      if (opt.type === "boolean") {
        return {
          id: opt.id,
          name: opt.name,
          description: opt.description ?? null,
          category: opt.category ?? null,
          type: "boolean",
          currentValue: opt.currentValue
        };
      }

      const flatOptions: Array<{ value: string; name: string; description?: string | null }> = [];
      for (const item of opt.options) {
        if ("group" in item) {
          for (const sub of item.options) {
            flatOptions.push({
              value: sub.value,
              name: `${item.name}: ${sub.name}`,
              description: sub.description ?? null
            });
          }
        } else {
          flatOptions.push({
            value: item.value,
            name: item.name,
            description: item.description ?? null
          });
        }
      }

      return {
        id: opt.id,
        name: opt.name,
        description: opt.description ?? null,
        category: opt.category ?? null,
        type: "select",
        currentValue: opt.currentValue,
        options: flatOptions
      };
    });

    const modelOpt = summaries.find((o) => o.id === "model" || o.category === "model");
    const thoughtOpt = summaries.find(
      (o) => o.id === "thought_level" || o.category === "thought_level"
    );
    const modeOpt = summaries.find((o) => o.id === "mode" || o.category === "mode");

    let derivedModelId = this.runtimeInfo.currentModelId;
    if (modelOpt && typeof modelOpt.currentValue === "string") {
      if (thoughtOpt && typeof thoughtOpt.currentValue === "string") {
        const combined = `${modelOpt.currentValue}-${thoughtOpt.currentValue}`;
        const matched = this.runtimeInfo.availableModels.find((m) => m.modelId === combined);
        derivedModelId = matched ? matched.modelId : modelOpt.currentValue;
      } else {
        derivedModelId = modelOpt.currentValue;
      }
    }

    this.updateStatus({
      configOptions: summaries,
      currentModelId: derivedModelId,
      currentModeId:
        modeOpt && typeof modeOpt.currentValue === "string"
          ? modeOpt.currentValue
          : this.runtimeInfo.currentModeId
    });
  }

  private handleDisconnect(reason: string, isError: boolean): void {
    this.rejectAllPendingPermissions();
    this.capabilitiesHost.releaseAll();
    this.connection = null;
    this.child = null;

    for (const [sessionId] of this.turnAccumulators) {
      this.emit("prompt-complete", {
        sessionId,
        stopReason: "disconnected",
        error: reason
      } satisfies AcpPromptCompleteEvent);
    }
    this.turnAccumulators.clear();

    this.updateStatus({
      status: isError ? "error" : "disconnected",
      lastError: isError ? reason : null,
      pid: null,
      isPromptRunning: false
    });
  }

  private rejectAllPendingPermissions(): void {
    for (const [requestId, entry] of this.pendingPermissions) {
      this.pendingPermissions.delete(requestId);
      this.emit("permission-resolved", { requestId });
      entry.resolve({ requestId, outcome: "cancelled" });
    }
  }

  private rejectPendingPermissionsForSession(sessionId: string): void {
    for (const [requestId, entry] of this.pendingPermissions) {
      if (entry.request.sessionId === sessionId) {
        this.pendingPermissions.delete(requestId);
        this.emit("permission-resolved", { requestId });
        entry.resolve({ requestId, outcome: "cancelled" });
      }
    }
  }

  private async forceCleanupChild(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child) return;

    try {
      child.stdin?.end();
    } catch {
      // ignore
    }

    if (!child.killed && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            if (child.exitCode === null) {
              child.kill("SIGKILL");
            }
          } catch {
            // ignore
          }
          resolve();
        }, 1200);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  private updateStatus(patch: Partial<AcpRuntimeInfo>): void {
    this.runtimeInfo = {
      ...this.runtimeInfo,
      ...patch
    };
    this.emit("status", this.getStatus());
  }
}

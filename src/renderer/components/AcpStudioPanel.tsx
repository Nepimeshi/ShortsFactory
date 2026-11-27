import React, { useEffect, useRef, useState } from "react";
import type {
  AcpRuntimeInfo,
  ChatMessage,
  PlanEntryRecord,
  ProjectRecord,
  SessionRecord,
  ToolCallRecord
} from "../../shared/domainTypes.js";

interface AcpStudioPanelProps {
  acp: AcpRuntimeInfo;
  activeProject: ProjectRecord | null;
  sessions: SessionRecord[];
  activeSessionId: string | null;
  messages: ChatMessage[];
  activeToolCalls: ToolCallRecord[];
  activePlan: PlanEntryRecord[];
  onConnect: () => Promise<void>;
  onDisconnect: () => Promise<void>;
  onReconnect: () => Promise<void>;
  onCreateSession: () => Promise<void>;
  onSelectSession: (sessionId: string) => Promise<void>;
  onSendPrompt: (text: string) => Promise<void>;
  onCancelTurn: () => Promise<void>;
  onSetConfigOption: (configId: string, value: string | boolean) => Promise<void>;
  onSetMode: (modeId: string) => Promise<void>;
  quickPrompts?: Array<{ label: string; prompt: string }>;
}

export const AcpStudioPanel: React.FC<AcpStudioPanelProps> = ({
  acp,
  activeProject,
  sessions,
  activeSessionId,
  messages,
  activeToolCalls,
  activePlan,
  onConnect,
  onDisconnect,
  onReconnect,
  onCreateSession,
  onSelectSession,
  onSendPrompt,
  onCancelTurn,
  onSetConfigOption,
  onSetMode,
  quickPrompts
}) => {
  const [promptText, setPromptText] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, activeToolCalls]);

  const handleAction = async (label: string, fn: () => Promise<void>) => {
    setPanelError(null);
    setBusyAction(label);
    try {
      await fn();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSend = async () => {
    const text = promptText.trim();
    if (!text) return;
    setPromptText("");
    await handleAction("send", () => onSendPrompt(text));
  };

  const statusTone =
    acp.status === "connected"
      ? "status-ok"
      : acp.status === "connecting"
        ? "status-warn"
        : acp.status === "error"
          ? "status-err"
          : "status-idle";

  return (
    <div className="acp-panel">
      <div className="acp-toolbar">
        <div className="acp-toolbar-row">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className={`status-pill ${statusTone}`}>
              <span className="status-dot" />
              Antigravity ACP: {acp.status}
            </span>
            {acp.tier?.name && <span className="badge badge-accent">{acp.tier.name}</span>}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {acp.status === "disconnected" || acp.status === "error" ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyAction !== null}
                onClick={() => void handleAction("connect", onConnect)}
              >
                {busyAction === "connect" ? "Connecting..." : "Connect"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void handleAction("reconnect", onReconnect)}
                >
                  Reconnect
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void handleAction("disconnect", onDisconnect)}
                >
                  Stop
                </button>
              </>
            )}
          </div>
        </div>

        <div className="acp-toolbar-row">
          <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 180 }}>
            <select
              className="select"
              style={{ padding: "5px 8px", fontSize: 12 }}
              value={activeSessionId ?? ""}
              onChange={(e) => {
                if (e.target.value) {
                  void handleAction("select-session", () => onSelectSession(e.target.value));
                }
              }}
            >
              <option value="">
                {sessions.length === 0 ? "No sessions yet" : "Select an ACP session..."}
              </option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.id.slice(0, 8)})
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn btn-sm"
              disabled={busyAction !== null || acp.status === "connecting"}
              onClick={() => void handleAction("new-session", onCreateSession)}
            >
              + Session
            </button>
          </div>
        </div>

        {acp.configOptions.length > 0 && activeSessionId && (
          <div className="acp-toolbar-row">
            {acp.configOptions.map((opt) => (
              <div key={opt.id} style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{opt.name}:</span>
                {opt.type === "select" && opt.options ? (
                  <select
                    className="select"
                    style={{ width: "auto", padding: "3px 7px", fontSize: 11.5 }}
                    value={String(opt.currentValue)}
                    disabled={acp.isPromptRunning || busyAction !== null}
                    onChange={(e) =>
                      void handleAction(`cfg-${opt.id}`, () =>
                        onSetConfigOption(opt.id, e.target.value)
                      )
                    }
                  >
                    {opt.options.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="checkbox"
                    checked={Boolean(opt.currentValue)}
                    disabled={acp.isPromptRunning || busyAction !== null}
                    onChange={(e) =>
                      void handleAction(`cfg-${opt.id}`, () =>
                        onSetConfigOption(opt.id, e.target.checked)
                      )
                    }
                  />
                )}
              </div>
            ))}
          </div>
        )}

        {acp.configOptions.length === 0 && acp.availableModes.length > 0 && activeSessionId && (
          <div className="acp-toolbar-row">
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Mode:</span>
            <select
              className="select"
              style={{ width: "auto", padding: "3px 7px", fontSize: 11.5 }}
              value={acp.currentModeId ?? ""}
              disabled={acp.isPromptRunning || busyAction !== null}
              onChange={(e) =>
                void handleAction("mode", () => onSetMode(e.target.value))
              }
            >
              {acp.availableModes.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {(acp.lastError || panelError) && (
          <div className="alert-banner alert-err" style={{ fontSize: 12 }}>
            {panelError || acp.lastError}
          </div>
        )}
      </div>

      <div className="acp-messages">
        {!activeSessionId && (
          <div className="card" style={{ color: "var(--text-secondary)" }}>
            <div style={{ fontWeight: 600, color: "var(--text-primary)", marginBottom: 6 }}>
              Antigravity ACP Studio
            </div>
            <p style={{ margin: "0 0 10px" }}>
              Create or select a session to collaborate with Google Antigravity via the official{" "}
              <code className="mono">agy acp</code> protocol.
            </p>
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
              Workspace scope:{" "}
              <span className="mono">
                {activeProject ? activeProject.workspacePath : "Default ShortsFactory workspace"}
              </span>
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`msg-bubble ${
              msg.role === "user"
                ? "msg-user"
                : msg.role === "thought"
                  ? "msg-thought"
                  : ""
            }`}
          >
            <div className="msg-header">
              <span style={{ fontWeight: 600, textTransform: "uppercase" }}>
                {msg.role === "user"
                  ? "You"
                  : msg.role === "thought"
                    ? "Agent Reasoning"
                    : "Antigravity"}
                {msg.isStreaming ? " • Streaming..." : ""}
              </span>
              <span className="mono">
                {msg.stopReason ? `${msg.stopReason}` : ""}
                {msg.usage?.totalTokens ? ` • ${msg.usage.totalTokens} tok` : ""}
              </span>
            </div>

            {msg.role === "thought" ? (
              <details>
                <summary style={{ cursor: "pointer", fontSize: 12 }}>
                  View reasoning ({msg.content.length} chars)
                </summary>
                <div className="msg-body" style={{ marginTop: 6 }}>
                  {msg.content}
                </div>
              </details>
            ) : (
              <div className="msg-body">{msg.content || (msg.isStreaming ? "..." : "")}</div>
            )}

            {msg.toolCalls && msg.toolCalls.length > 0 && (
              <div style={{ marginTop: 8 }}>
                {msg.toolCalls.map((tc) => (
                  <ToolCallView key={tc.toolCallId} toolCall={tc} />
                ))}
              </div>
            )}
          </div>
        ))}

        {acp.isPromptRunning && activeToolCalls.length > 0 && (
          <div className="card">
            <div className="card-label" style={{ marginBottom: 6 }}>
              Active Tool Calls
            </div>
            {activeToolCalls.map((tc) => (
              <ToolCallView key={tc.toolCallId} toolCall={tc} />
            ))}
          </div>
        )}

        {activePlan.length > 0 && (
          <div className="card">
            <div className="card-label" style={{ marginBottom: 6 }}>
              Agent Plan
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {activePlan.map((entry, idx) => (
                <div key={idx} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                  <span className="badge">{entry.status}</span>
                  <span>{entry.content}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div ref={feedEndRef} />
      </div>

      <div className="acp-composer">
        {quickPrompts && quickPrompts.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {quickPrompts.map((qp) => (
              <button
                key={qp.label}
                type="button"
                className="btn btn-sm"
                onClick={() => setPromptText(qp.prompt)}
              >
                {qp.label}
              </button>
            ))}
          </div>
        )}

        <textarea
          className="textarea"
          rows={3}
          placeholder={
            activeSessionId
              ? "Ask Antigravity to brainstorm, research facts, or draft scripts... (Enter to send, Shift+Enter for newline)"
              : "Click '+ Session' above to start an Antigravity ACP session..."
          }
          value={promptText}
          onChange={(e) => setPromptText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (!acp.isPromptRunning && activeSessionId) {
                void handleSend();
              }
            }
          }}
        />

        <div className="composer-actions">
          <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Model: {acp.currentModelId ?? "Not detected"}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {acp.isPromptRunning ? (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => void handleAction("cancel", onCancelTurn)}
              >
                Cancel Turn
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!activeSessionId || !promptText.trim() || busyAction !== null}
                onClick={() => void handleSend()}
              >
                Send Prompt
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const ToolCallView: React.FC<{ toolCall: ToolCallRecord }> = ({ toolCall }) => {
  const statusBadge =
    toolCall.status === "completed"
      ? "badge-ok"
      : toolCall.status === "failed"
        ? "badge-err"
        : "badge-warn";

  return (
    <div className="tool-call-card">
      <div className="tool-call-head">
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <span style={{ fontWeight: 600 }}>{toolCall.title}</span>
          {toolCall.name && <span className="badge mono">{toolCall.name}</span>}
          {toolCall.kind && <span className="badge">{toolCall.kind}</span>}
        </div>
        <span className={`badge ${statusBadge}`}>{toolCall.status ?? "pending"}</span>
      </div>
      {toolCall.locations && toolCall.locations.length > 0 && (
        <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
          {toolCall.locations.map((l) => l.path).join(", ")}
        </div>
      )}
    </div>
  );
};

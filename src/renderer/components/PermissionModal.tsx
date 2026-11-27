import React from "react";
import type { PendingPermissionRequest, PermissionDecision } from "../../shared/domainTypes.js";
import { ShieldIcon } from "./Icons.js";

interface PermissionModalProps {
  request: PendingPermissionRequest;
  queueCount: number;
  onDecide: (decision: PermissionDecision) => void;
}

export const PermissionModal: React.FC<PermissionModalProps> = ({
  request,
  queueCount,
  onDecide
}) => {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="perm-title">
      <div className="modal-card">
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <ShieldIcon size={18} />
            <div>
              <div id="perm-title" style={{ fontWeight: 600, fontSize: 14.5 }}>
                Action Approval Required
              </div>
              <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                Session {request.sessionId.slice(0, 8)} • Tool ID {request.toolCallId}
              </div>
            </div>
          </div>
          {queueCount > 1 && (
            <span className="badge badge-warn">{queueCount} pending approvals</span>
          )}
        </div>

        <div className="modal-body">
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontWeight: 600, fontSize: 14 }}>{request.title}</span>
            {request.toolName && <span className="badge mono">{request.toolName}</span>}
            {request.kind && <span className="badge">{request.kind}</span>}
            <span
              className={`badge ${
                request.insideApprovedWorkspace ? "badge-ok" : "badge-err"
              }`}
            >
              {request.insideApprovedWorkspace
                ? "Inside Approved Workspace"
                : "Outside Approved Workspace"}
            </span>
          </div>

          {(request.isDestructive || request.warnings.length > 0) && (
            <div className={`alert-banner ${request.isDestructive ? "alert-err" : "alert-warn"}`}>
              <strong>Security / Impact Notice:</strong>
              <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
                {request.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {request.locations.length > 0 && (
            <div>
              <div className="field-label" style={{ marginBottom: 4 }}>
                Target Paths
              </div>
              <div className="diff-box" style={{ maxHeight: 110 }}>
                {request.locations
                  .map((loc) => (loc.line ? `${loc.path}:${loc.line}` : loc.path))
                  .join("\n")}
              </div>
            </div>
          )}

          {request.diffs.length > 0 && (
            <div>
              <div className="field-label" style={{ marginBottom: 4 }}>
                Proposed File Changes
              </div>
              {request.diffs.map((diff, idx) => (
                <div key={idx} style={{ marginBottom: 8 }}>
                  <div className="mono" style={{ fontSize: 11, color: "var(--text-secondary)", marginBottom: 3 }}>
                    {diff.path}
                  </div>
                  <div className="diff-box">
                    {diff.oldText ? `--- previous ---\n${diff.oldText}\n` : ""}
                    +++ new +++
                    {"\n"}
                    {diff.newText}
                  </div>
                </div>
              ))}
            </div>
          )}

          {request.rawInputPreview && (
            <div>
              <div className="field-label" style={{ marginBottom: 4 }}>
                Tool Input Payload
              </div>
              <div className="diff-box">{request.rawInputPreview}</div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn"
            onClick={() => onDecide({ requestId: request.requestId, outcome: "cancelled" })}
          >
            Cancel
          </button>
          {request.options.map((opt) => {
            const isAllow = opt.kind === "allow_once" || opt.kind === "allow_always";
            const isReject = opt.kind === "reject_once" || opt.kind === "reject_always";
            return (
              <button
                key={opt.optionId}
                type="button"
                className={`btn ${isAllow ? "btn-primary" : isReject ? "btn-danger" : ""}`}
                onClick={() =>
                  onDecide({
                    requestId: request.requestId,
                    outcome: "selected",
                    optionId: opt.optionId
                  })
                }
              >
                {opt.name}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

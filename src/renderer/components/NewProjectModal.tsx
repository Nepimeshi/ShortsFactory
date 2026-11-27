import React, { useState } from "react";
import type { CreateProjectInput } from "../../shared/ipcTypes.js";

const SHORT_CATEGORIES = [
  "Interesting Facts",
  "How Everyday Objects Work",
  "How Products Are Manufactured",
  "How Inventions Were Created",
  "Historical Inventions & Engineering",
  "Scientific Explanations",
  "Mechanical Systems",
  "Practical Knowledge & Life Hacks"
];

interface NewProjectModalProps {
  defaultCategory: string;
  onClose: () => void;
  onCreate: (input: CreateProjectInput, startSession: boolean) => Promise<void>;
}

export const NewProjectModal: React.FC<NewProjectModalProps> = ({
  defaultCategory,
  onClose,
  onCreate
}) => {
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [category, setCategory] = useState(
    SHORT_CATEGORIES.includes(defaultCategory) ? defaultCategory : SHORT_CATEGORIES[1]!
  );
  const [notes, setNotes] = useState("");
  const [startSession, setStartSession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !topic.trim()) {
      setError("Please enter both a project title and an educational topic.");
      return;
    }

    setSubmitting(true);
    try {
      await onCreate(
        {
          name: name.trim(),
          topic: topic.trim(),
          category,
          notes: notes.trim()
        },
        startSession
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="new-proj-title">
      <form className="modal-card" onSubmit={handleSubmit}>
        <div className="modal-header">
          <div id="new-proj-title" style={{ fontWeight: 600, fontSize: 15 }}>
            Create New Short Production Project
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="modal-body">
          {error && <div className="alert-banner alert-err">{error}</div>}

          <div className="field-group">
            <label className="field-label" htmlFor="proj-name">
              Project Name
            </label>
            <input
              id="proj-name"
              className="input"
              placeholder="e.g. How Mechanical Watches Keep Time"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="proj-category">
              Educational Category
            </label>
            <select
              id="proj-category"
              className="select"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {SHORT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="proj-topic">
              Topic / Core Question
            </label>
            <textarea
              id="proj-topic"
              className="textarea"
              rows={3}
              placeholder="Describe the core phenomenon, mechanism, or historical invention to explain..."
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="proj-notes">
              Production Notes (Optional)
            </label>
            <textarea
              id="proj-notes"
              className="textarea"
              rows={2}
              placeholder="Visual emphasis, target hook style, pacing notes..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={startSession}
              onChange={(e) => setStartSession(e.target.checked)}
            />
            <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              Start an Antigravity ACP workspace session immediately in the project folder
            </span>
          </label>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? "Creating..." : "Create Project"}
          </button>
        </div>
      </form>
    </div>
  );
};

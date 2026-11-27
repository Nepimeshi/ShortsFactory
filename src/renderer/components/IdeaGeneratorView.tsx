import React, { useMemo, useState } from "react";
import type { ContentGenerationProgress, IdeaItem } from "../../shared/domainTypes.js";

const IDEA_CATEGORIES = [
  "Science",
  "Engineering",
  "Manufacturing",
  "Inventions",
  "History",
  "Everyday Objects",
  "Technology",
  "Interesting Facts"
];

interface IdeaGeneratorViewProps {
  ideas: IdeaItem[];
  progress: ContentGenerationProgress | null;
  onGenerateIdeas: (input: {
    category: string;
    count: number;
    targetDurationSeconds: number;
    focusPrompt?: string;
  }) => Promise<void>;
  onDevelopIdea: (ideaId: string) => Promise<void>;
  onOpenProjectById: (projectId: string) => Promise<void>;
}

export const IdeaGeneratorView: React.FC<IdeaGeneratorViewProps> = ({
  ideas,
  progress,
  onGenerateIdeas,
  onDevelopIdea,
  onOpenProjectById
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>("Engineering");
  const [filterCategory, setFilterCategory] = useState<string>("All");
  const [count, setCount] = useState<number>(6);
  const [duration, setDuration] = useState<number>(40);
  const [focusPrompt, setFocusPrompt] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [developingId, setDevelopingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filteredIdeas = useMemo(() => {
    if (filterCategory === "All") return ideas;
    return ideas.filter(
      (i) => i.category.toLowerCase() === filterCategory.toLowerCase()
    );
  }, [ideas, filterCategory]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onGenerateIdeas({
        category: selectedCategory,
        count,
        targetDurationSeconds: duration,
        focusPrompt: focusPrompt.trim() || undefined
      });
      setFilterCategory("All");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDevelop = async (ideaId: string) => {
    setError(null);
    setDevelopingId(ideaId);
    try {
      await onDevelopIdea(ideaId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDevelopingId(null);
    }
  };

  const isRunningIdeas = busy || (progress?.stage === "ideas" && progress.status === "running");

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <h1 className="page-title">Idea Generator</h1>
            <span className="badge badge-ok">Phase 2 Active</span>
          </div>
          <p className="page-subtitle">
            Generate distinct, 3D-visualizable YouTube Shorts ideas powered by Antigravity ACP.
          </p>
        </div>
      </div>

      <form className="card" style={{ marginBottom: 16 }} onSubmit={handleGenerate}>
        <div className="card-header">
          <h2 className="card-title">Generation Controls</h2>
          {isRunningIdeas && <span className="badge badge-warn">Generating via Antigravity...</span>}
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: 12
          }}
        >
          <div className="field-group" style={{ marginBottom: 0 }}>
            <label className="field-label">Category</label>
            <select
              className="select"
              value={selectedCategory}
              disabled={isRunningIdeas}
              onChange={(e) => setSelectedCategory(e.target.value)}
            >
              {IDEA_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group" style={{ marginBottom: 0 }}>
            <label className="field-label">Idea Count (5–10)</label>
            <select
              className="select"
              value={count}
              disabled={isRunningIdeas}
              onChange={(e) => setCount(Number(e.target.value))}
            >
              {[5, 6, 7, 8, 9, 10].map((n) => (
                <option key={n} value={n}>
                  {n} ideas
                </option>
              ))}
            </select>
          </div>

          <div className="field-group" style={{ marginBottom: 0 }}>
            <label className="field-label">Preferred Duration</label>
            <select
              className="select"
              value={duration}
              disabled={isRunningIdeas}
              onChange={(e) => setDuration(Number(e.target.value))}
            >
              {[25, 30, 35, 40, 45, 50, 60].map((sec) => (
                <option key={sec} value={sec}>
                  {sec} seconds
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="field-group" style={{ marginTop: 12 }}>
          <label className="field-label">Optional Angle / Topic Focus</label>
          <input
            className="input"
            placeholder="e.g. Precision mechanical mechanisms, industrial glassmaking, forgotten 19th-century inventions..."
            value={focusPrompt}
            disabled={isRunningIdeas}
            onChange={(e) => setFocusPrompt(e.target.value)}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
            Uses active Antigravity ACP connection & validates structured JSON output.
          </div>
          <button type="submit" className="btn btn-primary" disabled={isRunningIdeas}>
            {isRunningIdeas ? "Generating Ideas..." : `Generate ${count} Ideas`}
          </button>
        </div>
      </form>

      {progress?.stage === "ideas" && (
        <div
          className={`alert-banner ${
            progress.status === "failed" ? "alert-err" : ""
          }`}
          style={{ marginBottom: 14 }}
        >
          <strong>Idea Generator:</strong> {progress.message}
        </div>
      )}

      {error && (
        <div className="alert-banner alert-err" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)", marginRight: 4 }}>
          Filter ({filteredIdeas.length}):
        </span>
        {["All", ...IDEA_CATEGORIES].map((cat) => (
          <button
            key={cat}
            type="button"
            className={`btn btn-sm ${filterCategory === cat ? "btn-primary" : ""}`}
            onClick={() => setFilterCategory(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      {filteredIdeas.length === 0 ? (
        <div className="card" style={{ color: "var(--text-secondary)" }}>
          No ideas in this filter yet. Choose a category above and click{" "}
          <strong>Generate {count} Ideas</strong>.
        </div>
      ) : (
        <div className="project-list" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))" }}>
          {filteredIdeas.map((idea) => {
            const scoreBadge =
              idea.storytellingPotentialScore >= 85
                ? "badge-ok"
                : idea.storytellingPotentialScore >= 70
                  ? "badge-accent"
                  : "badge-warn";

            return (
              <div key={idea.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <strong style={{ fontSize: 14.5 }}>{idea.title}</strong>
                  <span className={`badge ${scoreBadge}`}>
                    Score {idea.storytellingPotentialScore}/100
                  </span>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <span className="badge badge-accent">{idea.category}</span>
                  <span className="badge mono">{idea.targetDurationSeconds}s</span>
                  <span className="badge">{idea.noveltyAngle}</span>
                </div>

                <div
                  style={{
                    padding: "8px 10px",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--bg-input)",
                    border: "1px solid var(--border-subtle)",
                    fontSize: 12.5
                  }}
                >
                  <span style={{ color: "var(--text-muted)", fontSize: 11, textTransform: "uppercase" }}>
                    Opening Hook
                  </span>
                  <div style={{ marginTop: 3 }}>“{idea.openingHook}”</div>
                </div>

                <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{idea.summary}</div>

                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  <strong style={{ color: "var(--text-primary)" }}>3D Visual Concept:</strong>{" "}
                  {idea.visualConcept}
                </div>

                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  <strong>Storytelling Potential:</strong> {idea.storytellingRationale}
                </div>

                <div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>
                    CLAIMS TO VERIFY
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12, color: "var(--text-secondary)" }}>
                    {idea.keyClaimsToVerify.slice(0, 3).map((claim, idx) => (
                      <li key={idx}>{claim}</li>
                    ))}
                  </ul>
                </div>

                <div style={{ marginTop: "auto", paddingTop: 6, display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  {idea.selectedProjectId ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void onOpenProjectById(idea.selectedProjectId!)}
                    >
                      Open Developed Project →
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={developingId !== null}
                      onClick={() => void handleDevelop(idea.id)}
                    >
                      {developingId === idea.id ? "Creating Project..." : "Develop into Project →"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

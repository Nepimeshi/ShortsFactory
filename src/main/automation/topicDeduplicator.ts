import type { AutomationConfig, IdeaItem, TopicHistoryEntry } from "../../shared/domainTypes.js";

const STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "how",
  "why",
  "what",
  "when",
  "where",
  "who",
  "which",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "from",
  "by",
  "with",
  "and",
  "or",
  "that",
  "this",
  "really",
  "actually",
  "inside",
  "secret",
  "works",
  "work",
  "does",
  "do",
  "is",
  "are"
]);

export function normalizeTopicKey(title: string): string {
  const tokens = tokenizeTopic(title);
  if (tokens.length === 0) {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }
  return Array.from(new Set(tokens)).sort().join("-");
}

export function tokenizeTopic(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .map((token) => {
      if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
      if (token.length > 4 && token.endsWith("ing")) return token.slice(0, -3);
      if (token.length > 3 && token.endsWith("s")) return token.slice(0, -1);
      return token;
    })
    .filter((token) => token.length > 1 && !STOPWORDS.has(token));
}

export function computeTopicSimilarity(titleA: string, titleB: string): number {
  const normA = normalizeTopicKey(titleA);
  const normB = normalizeTopicKey(titleB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const setA = new Set(tokenizeTopic(titleA));
  const setB = new Set(tokenizeTopic(titleB));
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) {
      intersection += 1;
    }
  }
  const union = new Set([...setA, ...setB]).size;
  return union > 0 ? intersection / union : 0;
}

export function isTopicDuplicateOrExcluded(params: {
  candidateTitle: string;
  history: TopicHistoryEntry[];
  existingProjects: Array<{ topic: string; name: string }>;
  excludedTopics: string[];
  similarityThreshold?: number;
}): { duplicate: boolean; matchedAgainst: string | null; score: number } {
  const threshold = params.similarityThreshold ?? 0.52;
  const candidate = params.candidateTitle.trim();
  const candidateLower = candidate.toLowerCase();

  for (const excluded of params.excludedTopics) {
    const cleanExcluded = excluded.trim().toLowerCase();
    if (!cleanExcluded) continue;
    if (candidateLower.includes(cleanExcluded)) {
      return { duplicate: true, matchedAgainst: `excluded:${excluded}`, score: 1 };
    }
    const sim = computeTopicSimilarity(candidate, excluded);
    if (sim >= threshold) {
      return { duplicate: true, matchedAgainst: `excluded:${excluded}`, score: sim };
    }
  }

  for (const entry of params.history) {
    if (entry.status === "generated") continue;
    const sim = computeTopicSimilarity(candidate, entry.title);
    if (sim >= threshold || entry.normalizedKey === normalizeTopicKey(candidate)) {
      return { duplicate: true, matchedAgainst: entry.title, score: sim };
    }
  }

  for (const project of params.existingProjects) {
    const topicSim = computeTopicSimilarity(candidate, project.topic);
    const nameSim = computeTopicSimilarity(candidate, project.name);
    const best = Math.max(topicSim, nameSim);
    if (best >= threshold) {
      return { duplicate: true, matchedAgainst: project.topic || project.name, score: best };
    }
  }

  return { duplicate: false, matchedAgainst: null, score: 0 };
}

export function selectDistinctIdea(params: {
  ideas: IdeaItem[];
  history: TopicHistoryEntry[];
  existingProjects: Array<{ topic: string; name: string }>;
  config: AutomationConfig;
}): { selected: IdeaItem | null; skippedReasons: Array<{ title: string; reason: string }> } {
  const skippedReasons: Array<{ title: string; reason: string }> = [];
  const preferredLower = params.config.preferredTopics
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  const scored: Array<{ idea: IdeaItem; rankScore: number }> = [];

  for (const idea of params.ideas) {
    const check = isTopicDuplicateOrExcluded({
      candidateTitle: idea.title,
      history: params.history,
      existingProjects: params.existingProjects,
      excludedTopics: params.config.excludedTopics
    });
    if (check.duplicate) {
      skippedReasons.push({
        title: idea.title,
        reason: `Near-duplicate or excluded (${check.matchedAgainst}, score=${check.score.toFixed(2)})`
      });
      continue;
    }

    let boost = 0;
    const text = `${idea.title} ${idea.summary} ${idea.openingHook}`.toLowerCase();
    for (const pref of preferredLower) {
      if (text.includes(pref)) {
        boost += 25;
      }
    }
    scored.push({
      idea,
      rankScore: (idea.storytellingPotentialScore ?? 75) + boost
    });
  }

  if (scored.length === 0) {
    return { selected: null, skippedReasons };
  }

  scored.sort((a, b) => b.rankScore - a.rankScore);
  return { selected: scored[0]!.idea, skippedReasons };
}

export function pickNextRotationCategory(
  config: AutomationConfig,
  recentCategories: string[]
): string {
  const pool =
    config.categories.length > 0
      ? config.categories
      : ["science", "engineering", "technology"];
  if (!config.rotateCategories || pool.length === 1) {
    return pool[0]!;
  }
  const latest = recentCategories[0];
  if (!latest) return pool[0]!;
  const idx = pool.indexOf(latest);
  return idx >= 0 ? pool[(idx + 1) % pool.length]! : pool[0]!;
}

import type {
  IdeaItem,
  NarrationScript,
  ResearchReport
} from "../../shared/domainTypes.js";
import type { GenerateIdeasInput, GenerateScriptInput } from "../../shared/ipcTypes.js";

export function buildIdeaGenerationPrompt(
  input: GenerateIdeasInput,
  existingTitles: string[]
): string {
  const avoidBlock =
    existingTitles.length > 0
      ? `\nAvoid repeating or closely paraphrasing any of these already generated titles:\n${existingTitles
          .slice(0, 25)
          .map((t) => `- ${t}`)
          .join("\n")}\n`
      : "";

  return `You are the creative director for Shorts Factory, an automated 3D educational YouTube Shorts studio.
Do NOT inspect files in the workspace and do NOT run any shell commands or write any files.

Generate exactly ${input.count} distinct, original, high-retention educational YouTube Shorts ideas for:
- Category: ${input.category}
- Target Duration: ${input.targetDurationSeconds} seconds
${input.focusPrompt ? `- Additional creative focus: ${input.focusPrompt}` : ""}
${avoidBlock}
Requirements for every idea:
1. Explain concrete mechanisms, physical phenomena, manufacturing steps, or verifiable historical inventions that translate into compelling 3D cutaway / procedural Blender visualizations.
2. Each idea must be genuinely distinct in subject matter and angle (no repetitive generic trivia).
3. Include a punchy opening hook (first 2–3 seconds) and a realistic storytellingPotentialScore (1-100) with a concrete rationale.
4. List specific factual claims that must be verified during research.

Respond with ONLY a single valid JSON object matching this exact structure (no markdown commentary outside JSON):
{
  "ideas": [
    {
      "title": "Short punchy title",
      "category": "${input.category}",
      "targetDurationSeconds": ${input.targetDurationSeconds},
      "openingHook": "Exact 1-2 sentence opening hook",
      "summary": "2-3 sentence explanation of the educational core",
      "visualConcept": "Concrete 3D visual storytelling concept for Blender",
      "storytellingPotentialScore": 88,
      "storytellingRationale": "Why this builds curiosity and visual payoff in ${input.targetDurationSeconds}s",
      "keyClaimsToVerify": ["Claim 1", "Claim 2", "Claim 3"],
      "noveltyAngle": "What makes this explanation fresh"
    }
  ]
}`;
}

export function buildResearchPrompt(params: {
  topic: string;
  category: string;
  claimsToVerify: string[];
}): string {
  const claimsList =
    params.claimsToVerify.length > 0
      ? params.claimsToVerify.map((c, i) => `${i + 1}. ${c}`).join("\n")
      : "Identify the 4-6 most important factual claims about this topic.";

  return `You are the factual research verification lead for Shorts Factory.
Do NOT inspect files in the workspace, do NOT write files, and do NOT run bash/shell commands.

Topic to research: ${params.topic}
Category: ${params.category}
Claims to verify:
${claimsList}

Instructions:
1. Use your web search tool (\`search_web\`) to verify key factual claims from authoritative sources (government/patent offices, universities, museums, standards bodies, engineering institutions, or established encyclopedias/technical publishers).
2. NEVER invent URLs or claim a source supports something it did not state in your search results. Every URL in \`sources\` MUST be an exact URL returned by \`search_web\`, or \`null\` if no verifiable URL was returned.
3. Clearly distinguish \`verified\` facts (backed by search results) from \`uncertain\`, \`contradicted\`, or \`unverified\` claims.
4. Note any contradictions across sources in \`contradictions\`.
5. If web search is unavailable, fails, or yields incomplete verification for any claim, set \`researchStatus\` to \`"partial"\` or \`"limited"\` and explicitly document the limitation in \`limitations\`.

Respond with ONLY a single valid JSON object matching this exact schema:
{
  "researchStatus": "completed" | "partial" | "limited",
  "limitations": ["string describing any limitation or empty array if none"],
  "sources": [
    {
      "id": "src-1",
      "title": "Source title",
      "url": "https://... or null",
      "publisher": "Publisher or domain",
      "authorityTier": "primary_official" | "academic_museum" | "reputable_technical" | "secondary_reference",
      "supportsNotes": "What specific fact(s) this source supports"
    }
  ],
  "claims": [
    {
      "id": "claim-1",
      "claim": "Specific factual statement",
      "verificationStatus": "verified" | "uncertain" | "contradicted" | "unverified",
      "explanation": "Verification details and evidence",
      "sourceIds": ["src-1"]
    }
  ],
  "contradictions": ["Any contradictions found across sources, or empty array"],
  "keyTakeaways": ["Concise verified takeaway 1", "Takeaway 2"]
}`;
}

export function buildScriptPrompt(params: {
  title: string;
  topic: string;
  category: string;
  idea: IdeaItem | null;
  research: ResearchReport;
  input: GenerateScriptInput;
}): string {
  const verifiedFacts = params.research.claims
    .filter((c) => c.verificationStatus === "verified")
    .map((c) => `- [VERIFIED] ${c.claim} (${c.explanation})`)
    .join("\n");

  const uncertainFacts = params.research.claims
    .filter((c) => c.verificationStatus !== "verified")
    .map((c) => `- [${c.verificationStatus.toUpperCase()}] ${c.claim} (${c.explanation})`)
    .join("\n");

  const targetWords = Math.round((params.input.targetDurationSeconds / 60) * 145);

  return `You are an educational YouTube Shorts scriptwriter for Shorts Factory.
Do NOT inspect workspace files, write files, or run shell commands.

Project Title: ${params.title}
Topic: ${params.topic}
Category: ${params.category}
Target Duration: ${params.input.targetDurationSeconds} seconds (~${targetWords} spoken words at natural ~145 wpm pacing)
${params.idea ? `Opening Hook Concept: ${params.idea.openingHook}\nVisual Concept: ${params.idea.visualConcept}` : ""}
${params.input.toneNotes ? `Additional tone/direction notes: ${params.input.toneNotes}` : ""}

Verified Facts to use:
${verifiedFacts || "- None verified yet; stay strictly factual and avoid unverified specifics."}

Uncertain / Unverified Claims (DO NOT state these as settled facts):
${uncertainFacts || "- None"}

Script Requirements:
1. Natural spoken English meant to be heard aloud in a YouTube Short.
2. Strong opening hook in the first section (3-5s), logical progression, clear causal explanation, and memorable conclusion.
3. Divide into 4 to 7 sequential sections corresponding to visual 3D scenes whose durations sum closely to ${params.input.targetDurationSeconds} seconds.
4. Every section must include a concrete \`visualCueSummary\` describing what the 3D scene shows during those spoken lines.

Respond with ONLY a single valid JSON object matching this exact schema:
{
  "title": "${params.title}",
  "estimatedDurationSeconds": ${params.input.targetDurationSeconds},
  "openingHook": "The spoken opening hook sentence(s)",
  "conclusion": "The spoken closing takeaway sentence(s)",
  "fullNarrationText": "Complete narration text joined cleanly",
  "sections": [
    {
      "id": "sec-1",
      "sectionNumber": 1,
      "role": "hook" | "setup" | "mechanism" | "climax" | "conclusion",
      "durationSeconds": 5,
      "narrationText": "Exact spoken lines for this scene",
      "visualCueSummary": "What 3D object/action is visible"
    }
  ]
}`;
}

export function buildStoryboardPrompt(params: {
  title: string;
  topic: string;
  category: string;
  script: NarrationScript;
}): string {
  const sectionsText = params.script.sections
    .map(
      (s) =>
        `Section ${s.sectionNumber} (${s.id}, role=${s.role}, ${s.durationSeconds}s):
  Narration: "${s.narrationText}"
  Visual cue: ${s.visualCueSummary}`
    )
    .join("\n\n");

  return `You are a 3D Blender technical director converting an approved narration script into a concrete, Blender-producible storyboard for a 9:16 vertical YouTube Short (1080x1920).
Do NOT inspect workspace files, write files, or run shell commands.

Title: ${params.title}
Topic: ${params.topic}
Category: ${params.category}
Total Target Duration: ${params.script.estimatedDurationSeconds} seconds

Approved Script Sections:
${sectionsText}

CRITICAL STORYBOARD REQUIREMENTS:
1. Create one detailed scene per script section (matching \`sectionId\` and \`durationSeconds\`).
2. Describe concrete physical geometry, cutaways, transforms, keyframes, lighting rigs, and materials that Blender Python scripts can actually construct—NEVER vague artistic prose like "magical sparks" or "abstract energy".
3. Coordinates and dimensions MUST be realistic 3D vectors in meters \`[x, y, z]\` suitable for a vertical 9:16 frame (Z is up in Blender).
4. Include exact camera start/end positions, lookAt target, focal length in mm, and camera motion.
5. For every object's \`geometryType\`, you MUST pick one of these exact supported Blender builder values (do NOT invent custom \`procedural_*\` names): \`beveled_box\`, \`hollow_cylinder_cutaway\`, \`disc_membrane\`, \`stepped_cylinder\`, \`wire_or_tube\`, \`studio_environment\`, \`sphere_cluster\`, \`dumbbell_cluster\`, \`atom_with_shell\`, \`particle_with_trail\`, \`extruded_text_label\`, \`expanding_torus_ring\`, \`radial_arrows\`, \`beam_array\`, \`branching_structure\`, \`analog_gauge\`, \`speaker_cone\`, \`mechanical_gear_assembly\`.

Respond with ONLY a single valid JSON object matching this exact schema:
{
  "scenes": [
    {
      "sceneNumber": 1,
      "sectionId": "sec-1",
      "durationSeconds": 5,
      "narrationSegment": "Exact spoken narration for this scene",
      "visualDescription": "Concrete description of physical 3D action in Blender",
      "requiredObjects": [
        {
          "name": "unique_snake_case_object_name",
          "role": "hero" | "prop" | "environment" | "cutaway" | "label",
          "geometryType": "stepped_cylinder",
          "positionMeters": [0, 0, 0.5],
          "dimensionsMeters": [0.4, 0.4, 0.8],
          "materialAppearance": "Brushed steel, metallic=0.9, roughness=0.25, baseColor=#b8c0c8"
        }
      ],
      "camera": {
        "startPosition": [0.0, -2.4, 0.7],
        "endPosition": [0.3, -1.8, 0.6],
        "lookAt": [0.0, 0.0, 0.5],
        "lensMm": 50,
        "movement": "Smooth dolly-in with slight 8-degree orbit"
      },
      "animationInstructions": "Specific transforms/rotations/cutaway boolean reveals over scene frames",
      "lighting": "3-point studio area lights: warm key 400W top-left, cool rim 250W rear-right, dark charcoal cyclorama",
      "transition": "Cross-dissolve 0.3s or match-cut zoom",
      "sfxSuggestions": ["metallic click", "soft mechanical whirr"]
    }
  ]
}`;
}

export function buildJsonRepairPrompt(schemaName: string, rawResponse: string, errorMessage: string): string {
  return `Your previous response for ${schemaName} failed strict JSON schema validation with this error:
${errorMessage}

Previous output (excerpt):
${rawResponse.slice(0, 3500)}

Fix the JSON so it strictly satisfies the schema and reply with ONLY the corrected JSON object (no prose, no tools, no shell commands).`;
}

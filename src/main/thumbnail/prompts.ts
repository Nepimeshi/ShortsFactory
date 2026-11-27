import type {
  ChannelBrandingConfig,
  ProductionPackageV2,
  ResearchReport,
  YoutubeMetadataDocument
} from "../../shared/domainTypes.js";

export function buildThumbnailConceptPrompt(params: {
  projectName: string;
  topic: string;
  category: string;
  narrationText: string;
  production: ProductionPackageV2 | null;
  research: ResearchReport | null;
  availableFramesCount: number;
  hasFinalVideo: boolean;
  branding: ChannelBrandingConfig;
}): string {
  const objectList = (params.production?.objectSpecifications ?? [])
    .slice(0, 20)
    .map((o) => `- ${o.name} (role=${o.role}, geometry=${o.geometryType}, scenes=${o.sceneNumbers.join(",")})`)
    .join("\n");

  const scenesSummary = (params.production?.sceneDescriptions ?? [])
    .map((s) => `Scene ${s.sceneNumber} (${s.durationSeconds}s): ${s.visualDescription} | Lighting: ${s.lighting}`)
    .join("\n");

  const uncertainNotes = (params.research?.claims ?? [])
    .filter((c) => c.verificationStatus !== "verified")
    .map((c) => `- [${c.verificationStatus}] ${c.claim}`)
    .join("\n");

  return [
    "You are the Thumbnail Creative Director for Shorts Factory, an educational 3D YouTube Shorts studio.",
    "Inspect the project context and output ONLY a valid JSON object (no markdown prose outside JSON).",
    "",
    `Project Title: ${params.projectName}`,
    `Topic: ${params.topic}`,
    `Category: ${params.category}`,
    `Channel Brand Style: ${params.branding.thumbnailStyle} | Primary Hex: ${params.branding.primaryColorHex} | Text Treatment: ${params.branding.textTreatment}`,
    `Rendered Animation Frames on Disk: ${params.availableFramesCount} | Final Video Available: ${params.hasFinalVideo ? "yes" : "no (use 3D Blender assets directly)"}`,
    "",
    "Narration Script:",
    params.narrationText,
    "",
    "Storyboard 3D Scenes:",
    scenesSummary || "(None)",
    "",
    "Available Blender 3D Objects:",
    objectList || "(None — fallback to scene or imported artwork)",
    "",
    uncertainNotes ? `Uncertain/Contradicted Research Notes (DO NOT make misleading claims about these):\n${uncertainNotes}\n` : "",
    "Requirements:",
    "- Produce 3 DISTINCT thumbnail concepts designed specifically for 9:16 vertical YouTube Shorts.",
    "- Each concept must highlight a genuine 3D visual moment actually present in the video and communicate central curiosity immediately.",
    "- mainSubject MUST reference an exact 3D object name from the Available Blender 3D Objects list when available.",
    "- thumbnailTitle must be punchy and concise (2 to 5 words), supportingText optional (0 to 4 words).",
    "- textPlacement must be one of: \"top_safe\", \"upper_third\", \"center_bottom\", \"lower_third\".",
    "",
    "JSON schema:",
    `{
  "concepts": [
    {
      "conceptNumber": 1,
      "thumbnailTitle": "string (2-5 words)",
      "supportingText": "string (0-4 words)",
      "mainSubject": "exact 3D object name or subject",
      "visualFocalPoint": "string",
      "composition": "string",
      "cameraAngle": "string",
      "lighting": "string",
      "background": "string",
      "colorPalette": {
        "primaryHex": "#38BDF8",
        "secondaryHex": "#F59E0B",
        "accentHex": "#EF4444",
        "backgroundHex": "#0B0F17"
      },
      "typographyInstructions": "string",
      "contrastAndReadability": "string",
      "textPlacement": "top_safe",
      "contentRelationship": "how this connects truthfully to the narration and verified research",
      "targetSceneNumber": 1
    }
  ]
}`
  ].join("\n");
}

export function buildYoutubeMetadataPrompt(params: {
  projectName: string;
  topic: string;
  category: string;
  narrationText: string;
  research: ResearchReport | null;
  targetField?: string;
  existingDraft?: YoutubeMetadataDocument | null;
  branding: ChannelBrandingConfig;
}): string {
  const sourcesText = (params.research?.sources ?? [])
    .map((s) => `- [${s.id}] ${s.title} (${s.publisher}) URL: ${s.url ?? "none"}`)
    .join("\n");

  const claimsText = (params.research?.claims ?? [])
    .map((c) => `- [${c.verificationStatus}] ${c.claim} — ${c.explanation}`)
    .join("\n");

  return [
    "You are the YouTube Educational Packaging Editor for Shorts Factory.",
    "Output ONLY valid JSON matching the exact schema below. Do not add markdown commentary outside JSON.",
    "",
    `Project: ${params.projectName}`,
    `Topic: ${params.topic}`,
    `Category: ${params.category}`,
    `Channel Name (if configured): ${params.branding.channelName || "(unconfigured — do not invent one)"}`,
    params.targetField && params.targetField !== "all"
      ? `Focus Regeneration Field: ${params.targetField}`
      : "",
    "",
    "Narration Script:",
    params.narrationText,
    "",
    "Research Claims:",
    claimsText || "(None)",
    "",
    "Original Verified Research Sources (NEVER invent new URLs):",
    sourcesText || "(None)",
    "",
    params.existingDraft
      ? `Existing User Metadata Draft:\nSelected Title: ${params.existingDraft.selectedTitle}\nDescription: ${params.existingDraft.description}`
      : "",
    "",
    "Strict Validation Rules:",
    "1. titleOptions: EXACTLY 3 distinct educational titles (<= 90 chars each), curiosity-driven, accurate, zero fake promises or ranking claims.",
    "2. selectedTitle: one recommended title matching the strongest title option.",
    "3. description: clear explanation of what the viewer learns, natural keywords (no stuffing), and cite ONLY exact source URLs from Original Verified Research Sources if citing references.",
    "4. hashtags: 3 to 6 concise hashtags starting with # (e.g., \"#Physics\", \"#ScienceShorts\").",
    "5. tags: 5 to 12 SHORT search keyword phrases ONLY (2 to 4 words each, <= 38 chars, NO full explanatory sentences, NO trailing periods).",
    "6. pinnedComment: 1 thoughtful factual question or follow-up insight for viewers.",
    "7. promotionalDescription: 1-2 sentence teaser.",
    "",
    "JSON schema:",
    `{
  "titleOptions": [
    { "id": "title-1", "title": "string", "angle": "Curiosity / Mechanism / Surprise", "charCount": 42 },
    { "id": "title-2", "title": "string", "angle": "string", "charCount": 42 },
    { "id": "title-3", "title": "string", "angle": "string", "charCount": 42 }
  ],
  "selectedTitle": "string",
  "description": "string",
  "hashtags": ["#Shorts", "#Science", "#Physics"],
  "tags": ["geiger counter", "physics explained", "radiation detector", "science shorts"],
  "pinnedComment": "string",
  "promotionalDescription": "string"
}`
  ].join("\n");
}

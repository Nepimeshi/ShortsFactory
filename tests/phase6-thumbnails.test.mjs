import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildAndValidateProductionPackage } from "../dist-electron/main/main/content/validators.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";
import { ThumbnailMetadataService } from "../dist-electron/main/main/thumbnail/thumbnailService.js";
import {
  createDefaultChannelBranding,
  createDefaultThumbnailConfig
} from "../dist-electron/main/main/thumbnail/types.js";
import {
  validateShortSearchTag,
  validateThumbnailConceptsPayload,
  validateYoutubeMetadataPayload
} from "../dist-electron/main/main/thumbnail/validators.js";

const SAMPLE_PROD_PATH = path.resolve(
  "projects/how-one-invisible-particle-triggers-a-lightning--beb29823/production.json"
);
const SAMPLE_BLEND_PATH = path.resolve(
  "projects/how-one-invisible-particle-triggers-a-lightning--beb29823/07_blender/scene.blend"
);

test("Phase 6 validators strictly enforce concept count, short search tags, titles, hashtags, and research URL grounding", () => {
  const pkg = JSON.parse(fs.readFileSync(SAMPLE_PROD_PATH, "utf8"));

  // Confirm Phase 2 buildAndValidateProductionPackage fix strips long explanatory sentence tags
  const logger = new AppLogger();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p6-val-"));
  const db = new ShortsDatabase(path.join(tmpRoot, "test.sqlite"), {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: tmpRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "/usr/bin/ffmpeg",
    defaultCategory: "Science"
  });
  const pm = new ProjectManager(db, logger, () => tmpRoot);
  try {
    const project = pm.createProject({
      name: "Geiger Counter Avalanche",
      topic: "Physics",
      category: "Science"
    });
    const rebuilt = buildAndValidateProductionPackage({
      project,
      idea: {
        id: "i1",
        title: "Geiger Counter Avalanche",
        category: "Science",
        targetDurationSeconds: 40,
        openingHook: "Hook",
        summary: "Summary",
        visualConcept: "Visual",
        storytellingPotentialScore: 90,
        storytellingRationale: "Rationale",
        keyClaimsToVerify: ["Claim 1"],
        noveltyAngle: "explains both the exponential townsend avalanche and why clicks sound identical."
      },
      research: {
        schemaVersion: "2.0.0",
        ideaId: "i1",
        topic: "Physics",
        researchStatus: "completed",
        limitations: [],
        claims: [{ id: "c1", claim: "Avalanche creates pulse", verificationStatus: "verified", explanation: "Confirmed", sourceIds: ["src-1"] }],
        sources: pkg.researchReferences.sources.slice(0, 2),
        contradictions: [],
        keyTakeaways: ["Takeaway"],
        generatedAt: new Date().toISOString()
      },
      script: pkg.narration,
      storyboard: {
        schemaVersion: "2.0.0",
        totalDurationSeconds: 40,
        scenes: pkg.sceneDescriptions.map((s, idx) => ({
          sceneNumber: s.sceneNumber,
          durationSeconds: s.durationSeconds,
          narrationSegment: s.narrationSegment,
          visualDescription: s.visualDescription,
          requiredObjects: pkg.objectSpecifications.slice(0, 2),
          camera: pkg.cameraInstructions[idx],
          animationInstructions: "Scene animation",
          lighting: s.lighting,
          transition: s.transition,
          sfxSuggestions: s.sfxSuggestions
        })),
        updatedAt: new Date().toISOString()
      }
    });
    assert.ok(rebuilt.videoMetadata.tagsSuggested.every((t) => validateShortSearchTag(t).valid));

    // Reject long explanatory sentence inside tags
    assert.equal(
      validateShortSearchTag(
        "explains both the exponential townsend avalanche and why a geiger counter produces identical clicks for wildly different particle energies."
      ).valid,
      false
    );

    // Concept validation requires 3 distinct concepts
    assert.throws(
      () => validateThumbnailConceptsPayload({ concepts: [] }),
      /Expected exactly 3/
    );

    // Metadata validation rejects long sentence tags and surfaces invented URLs
    const branding = createDefaultChannelBranding();
    assert.throws(
      () =>
        validateYoutubeMetadataPayload({
          raw: {
            titleOptions: [
              { id: "1", title: "Title A", angle: "Hook", charCount: 7 },
              { id: "2", title: "Title B", angle: "Mech", charCount: 7 },
              { id: "3", title: "Title C", angle: "Surprise", charCount: 7 }
            ],
            selectedTitle: "Title A",
            description: "Learn physics cleanly.",
            hashtags: ["#Shorts", "#Physics"],
            tags: ["shorts", "this explains everything inside a full sentence about a counter.", "physics"],
            pinnedComment: "Question?"
          },
          research: null,
          script: null,
          branding
        }),
      /rejected/
    );

    // Grounding check flags unverified external URL
    const validMeta = validateYoutubeMetadataPayload({
      raw: {
        titleOptions: [
          { id: "1", title: "Inside a Geiger Tube", angle: "Mechanism", charCount: 20 },
          { id: "2", title: "One Particle Trigger", angle: "Hook", charCount: 20 },
          { id: "3", title: "500V Gas Avalanche", angle: "Scale", charCount: 18 }
        ],
        selectedTitle: "Inside a Geiger Tube",
        description: "Explanation grounded in sources: https://made-up-blog.example.com/fake",
        hashtags: ["Shorts", "#Science"],
        tags: ["geiger counter", "townsend avalanche", "radiation physics"],
        pinnedComment: "Did you know the click amplitude stays uniform?"
      },
      research: {
        schemaVersion: "2.0.0",
        ideaId: "i1",
        topic: "Geiger",
        researchStatus: "completed",
        limitations: [],
        claims: [
          { id: "c1", claim: "Uncertain pressure", verificationStatus: "uncertain", explanation: "Varies", sourceIds: [] }
        ],
        sources: pkg.researchReferences.sources.slice(0, 1),
        contradictions: ["Range 400V-900V"],
        keyTakeaways: ["Key"],
        generatedAt: new Date().toISOString()
      },
      script: pkg.narration,
      branding
    });
    assert.ok(validMeta.hashtags.includes("#Shorts"));
    assert.ok(validMeta.factCheckReport.warnings.some((w) => /Unverified URL/i.test(w)));
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Phase 6 generates concepts via ACP, renders isolated CPU Blender thumbnails without modifying scene.blend, verifies 2160x3840 & 1080x1920 outputs, manages metadata/versions, and saves publishing package", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p6-e2e-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const userDataDir = path.join(tmpRoot, "userdata");
  const dbPath = path.join(tmpRoot, "test.sqlite");

  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "/usr/bin/ffmpeg",
    defaultCategory: "Science"
  });
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);

  const sampleProd = JSON.parse(fs.readFileSync(SAMPLE_PROD_PATH, "utf8"));
  const project = pm.createProject({
    name: sampleProd.videoMetadata.title,
    topic: sampleProd.videoMetadata.topic,
    category: "Science"
  });

  // Seed production.json, research.json, script, and copied scene.blend
  const prod = structuredClone(sampleProd);
  prod.projectId = project.id;
  fs.writeFileSync(path.join(project.workspacePath, "production.json"), JSON.stringify(prod, null, 2));
  db.saveProjectArtifact(project.id, "script", prod.narration);
  db.saveProjectArtifact(project.id, "research", {
    schemaVersion: "2.0.0",
    ideaId: "i1",
    topic: prod.videoMetadata.topic,
    researchStatus: "completed",
    limitations: prod.researchReferences.limitations,
    claims: [
      { id: "c1", claim: "500V anode cascade yields ~10^9 electrons", verificationStatus: "verified", explanation: "Britannica/NIST", sourceIds: ["src-1"] }
    ],
    sources: prod.researchReferences.sources,
    contradictions: prod.researchReferences.contradictions,
    keyTakeaways: ["Exponential avalanche amplification"],
    generatedAt: new Date().toISOString()
  });

  const blendDest = path.join(project.workspacePath, "07_blender", "scene.blend");
  fs.mkdirSync(path.dirname(blendDest), { recursive: true });
  fs.copyFileSync(SAMPLE_BLEND_PATH, blendDest);
  const blendHashBefore = crypto.createHash("sha256").update(fs.readFileSync(blendDest)).digest("hex");

  // Mocked Antigravity ACP client returning valid JSON for concepts & YouTube metadata
  let promptMode = "concepts";
  const mockAcpClient = {
    getStatus: () => ({ status: "connected", activeSessionId: "sess-p6" }),
    connect: async () => ({ status: "connected" }),
    createSession: async () => ({ session: { id: "sess-p6" } }),
    sendPrompt: async (_sid, prompt) => {
      if (prompt.includes("Thumbnail Creative Director")) {
        promptMode = "concepts";
        return {
          stopReason: "end_turn",
          assistantText: JSON.stringify({
            concepts: [
              {
                conceptNumber: 1,
                thumbnailTitle: "ONE PARTICLE SPARK",
                supportingText: "500V CASCADE",
                mainSubject: "geiger_mueller_tube_cutaway",
                visualFocalPoint: "Glowing copper anode wire inside argon chamber",
                composition: "Hero cutaway angled vertically with clean top text headroom",
                cameraAngle: "Dramatic low close-up",
                lighting: "Rim cyan + bright copper key light",
                background: "Deep charcoal bokeh gradient",
                colorPalette: { primaryHex: "#38BDF8", secondaryHex: "#F59E0B", accentHex: "#EF4444", backgroundHex: "#0B0F17" },
                typographyInstructions: "Bold white sans headline top safe zone",
                contrastAndReadability: "Dark outline + drop shadow",
                textPlacement: "top_safe",
                contentRelationship: "Shows actual Geiger-Muller cutaway tube featured in Scene 1 & 2",
                targetSceneNumber: 1
              },
              {
                conceptNumber: 2,
                thumbnailTitle: "BILLIONS IN MICROSECONDS",
                supportingText: "ION AVALANCHE",
                mainSubject: "central_anode_wire",
                visualFocalPoint: "Central copper anode wire surrounded by electron cascade",
                composition: "Diagonal 3/4 interior macro view",
                cameraAngle: "3/4 elevated interior zoom",
                lighting: "High contrast rim separation",
                background: "Dark slate",
                colorPalette: { primaryHex: "#38BDF8", secondaryHex: "#60A5FA", accentHex: "#F59E0B", backgroundHex: "#0B0F17" },
                typographyInstructions: "Split highlight bottom line",
                contrastAndReadability: "Backdrop box",
                textPlacement: "upper_third",
                contentRelationship: "Illustrates the Townsend electron avalanche around the 500V wire",
                targetSceneNumber: 4
              },
              {
                conceptNumber: 3,
                thumbnailTitle: "WHY EVERY CLICK SOUNDS IDENTICAL",
                supportingText: "UNIFORM SURGE",
                mainSubject: "analog_voltage_gauge_assembly",
                visualFocalPoint: "Voltage gauge needle dropping in response",
                composition: "Foreground needle + tube silhouette",
                cameraAngle: "Tight macro focus",
                lighting: "Warm key + cool backlight",
                background: "Subtle blur",
                colorPalette: { primaryHex: "#F59E0B", secondaryHex: "#38BDF8", accentHex: "#FFFFFF", backgroundHex: "#0B0F17" },
                typographyInstructions: "Center-bottom punchy callout",
                contrastAndReadability: "Strong 6px outline",
                textPlacement: "lower_third",
                contentRelationship: "Matches conclusion explaining identical pulse clicks",
                targetSceneNumber: 6
              }
            ]
          })
        };
      }
      promptMode = "metadata";
      return {
        stopReason: "end_turn",
        assistantText: JSON.stringify({
          titleOptions: [
            { id: "title-1", title: "How One Particle Triggers a Lightning Avalanche", angle: "Mechanism", charCount: 47 },
            { id: "title-2", title: "Why Every Geiger Counter Click Sounds Identical", angle: "Curiosity", charCount: 47 },
            { id: "title-3", title: "Inside the 500V Gas Tube That Hears Atoms", angle: "Scale", charCount: 41 }
          ],
          selectedTitle: "How One Particle Triggers a Lightning Avalanche",
          description: `Inside a low-pressure argon tube, one ionizing particle triggers a microscopic Townsend avalanche onto a ~500 V central anode wire.\n\nSource reference: ${prod.researchReferences.sources[0].url}`,
          hashtags: ["#Shorts", "#Physics", "#GeigerCounter", "#Science"],
          tags: ["geiger counter", "townsend avalanche", "nuclear physics", "radiation detector", "science shorts"],
          pinnedComment: "Did you know low-energy and high-energy particles trigger roughly the same uniform voltage click?",
          promotionalDescription: "See how a single subatomic particle sets off billions of electrons in microseconds."
        })
      };
    }
  };

  const events = [];
  const svc = new ThumbnailMetadataService(
    db,
    pm,
    mockAcpClient,
    logger,
    path.resolve("."),
    userDataDir,
    () => "/usr/bin/blender",
    () => "/usr/bin/ffmpeg",
    (e) => events.push(e)
  );

  try {
    // Branding check (no invented channel name)
    const defBrand = svc.getBranding();
    assert.equal(defBrand.channelName, "");
    const savedBrand = svc.saveBranding({
      ...defBrand,
      channelName: "Optics & Mechanics",
      recurringBadgeText: "HOW IT WORKS"
    });
    assert.equal(savedBrand.channelName, "Optics & Mechanics");

    // 1. Concepts generation
    const concepts = await svc.generateThumbnailConcepts(project.id);
    assert.equal(concepts.length, 3);
    assert.ok(fs.existsSync(path.join(project.workspacePath, "12_thumbnail", "concepts", "concept_01.json")));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "12_thumbnail", "concepts", "concept_03.json")));

    // 2. Render 2 variations via real isolated CPU Blender using scene.blend (1080x1920 @ 4 samples for speed)
    const cfg = createDefaultThumbnailConfig(project.id, savedBrand);
    cfg.sourceMode = "blender_assets";
    cfg.resolutionPreset = "9:16_hd";
    cfg.samples = 4;
    cfg.variationsCount = 2;
    cfg.customHeadlineText = "ONE PARTICLE SPARK";
    cfg.customSupportingText = "500V CASCADE";

    const afterRender = await svc.generateThumbnails(cfg);
    assert.equal(afterRender.report?.variations.length, 2);
    assert.equal(afterRender.report?.finalValidation?.width, 1080);
    assert.equal(afterRender.report?.finalValidation?.height, 1920);
    assert.ok(fs.existsSync(path.join(project.workspacePath, afterRender.report.finalJpgRelativePath)));
    assert.ok(fs.existsSync(path.join(project.workspacePath, afterRender.report.finalPngRelativePath)));

    // Confirm animation scene.blend was NEVER modified!
    const blendHashAfter = crypto.createHash("sha256").update(fs.readFileSync(blendDest)).digest("hex");
    assert.equal(blendHashAfter, blendHashBefore, "Original animation scene.blend must remain untouched");

    // Select variation 2 as final and test 2160x3840 UHD primary Shorts export using existing rendered PNG
    await svc.selectFinalThumbnail({ projectId: project.id, variationIndex: 2 });
    const uhdCfg = {
      ...cfg,
      sourceMode: "rendered_frame",
      renderedFrameRelativePath: path.join("12_thumbnail", "previews", "thumbnail_01_raw.png").replace("12_thumbnail/", "")
    };
    // Put raw PNG inside 10_renders/previews so rendered_frame mode finds it cleanly
    const previewDir = path.join(project.workspacePath, "10_renders", "previews");
    fs.mkdirSync(previewDir, { recursive: true });
    fs.copyFileSync(
      path.join(project.workspacePath, "12_thumbnail", "previews", "thumbnail_01_raw.png"),
      path.join(previewDir, "scene_01_thumb.png")
    );
    uhdCfg.sourceMode = "rendered_frame";
    uhdCfg.renderedFrameRelativePath = path.join("10_renders", "previews", "scene_01_thumb.png");
    uhdCfg.resolutionPreset = "9:16_uhd";
    uhdCfg.variationsCount = 1;

    const afterUhd = await svc.generateThumbnails(uhdCfg);
    assert.equal(afterUhd.report?.finalValidation?.width, 2160);
    assert.equal(afterUhd.report?.finalValidation?.height, 3840);
    assert.ok((afterUhd.report?.versions.length ?? 0) >= 3, "Version history must be preserved");

    // 3. Metadata generation, single-field preserve edit, save & version restore
    const withMeta = await svc.generateYoutubeMetadata({ projectId: project.id, field: "all" });
    assert.equal(withMeta.metadata?.titleOptions.length, 3);
    assert.ok(fs.existsSync(path.join(project.workspacePath, "09_metadata", "description.txt")));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "09_metadata", "hashtags.txt")));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "09_metadata", "tags.txt")));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "09_metadata", "pinned_comment.txt")));

    const editedMeta = structuredClone(withMeta.metadata);
    editedMeta.description = "User customized factual description.";
    const savedEdited = svc.saveYoutubeMetadata(project.id, editedMeta);

    // Regenerate ONLY titles and confirm custom description was preserved!
    const regenTitlesOnly = await svc.generateYoutubeMetadata({
      projectId: project.id,
      field: "titles",
      existingDraft: savedEdited.metadata
    });
    assert.equal(regenTitlesOnly.metadata?.description, "User customized factual description.");

    // Restore an earlier version
    const prevVersionId = regenTitlesOnly.metadataVersions[regenTitlesOnly.metadataVersions.length - 1].versionId;
    const restored = svc.restoreMetadataVersion(project.id, prevVersionId);
    assert.ok(restored.metadata?.description.includes("Townsend avalanche"));

    // 4. Unified publishing package export (without Phase 5 MP4 still valid, and reopens cleanly)
    const pubPkg = svc.savePublishingPackage(project.id);
    assert.equal(pubPkg.validationPassed, true);
    assert.deepEqual(pubPkg.thumbnailDimensions, { width: 2160, height: 3840 });
    assert.equal(pubPkg.videoRelativePath, null);
    assert.ok(fs.existsSync(path.join(project.workspacePath, "publishing_package.json")));
    assert.equal(svc.getProjectStatus(project.id).publishingPackage?.finalTitle, pubPkg.finalTitle);
    assert.ok(events.length > 0);
  } finally {
    await svc.cancelGeneration();
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

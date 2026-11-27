import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AiContentService } from "../dist-electron/main/main/content/aiContentService.js";
import {
  buildAndValidateProductionPackage,
  extractJsonFromResponse,
  SchemaValidationError,
  validateIdeasPayload,
  validateProductionPackage,
  validateResearchPayload,
  validateScriptPayload,
  validateStoryboardPayload
} from "../dist-electron/main/main/content/validators.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

test("Phase 2 JSON validators enforce schemas, reject malformed inputs, and persist/reopen projects", async () => {
  // 1. JSON extraction from fenced markdown
  const extracted = extractJsonFromResponse("Here is the JSON:\n```json\n{\"ok\": true}\n```");
  assert.deepEqual(extracted, { ok: true });

  // 2. Idea validation rejects duplicates
  assert.throws(
    () =>
      validateIdeasPayload(
        {
          ideas: [
            {
              title: "Same Title",
              openingHook: "Hook 1",
              summary: "Summary 1",
              visualConcept: "Visual 1",
              storytellingPotentialScore: 80,
              storytellingRationale: "Good",
              keyClaimsToVerify: ["Claim 1"]
            },
            {
              title: "Same Title",
              openingHook: "Hook 2",
              summary: "Summary 2",
              visualConcept: "Visual 2",
              storytellingPotentialScore: 82,
              storytellingRationale: "Good",
              keyClaimsToVerify: ["Claim 2"]
            }
          ]
        },
        "Science",
        40
      ),
    SchemaValidationError
  );

  // 3. Research validation rejects invalid URLs and verified claims without sources
  assert.throws(
    () =>
      validateResearchPayload(
        {
          researchStatus: "completed",
          limitations: [],
          sources: [
            {
              id: "src-1",
              title: "Bad Source",
              url: "not-a-valid-url",
              publisher: "example",
              authorityTier: "primary_official",
              supportsNotes: "fact"
            }
          ],
          claims: [
            {
              id: "c-1",
              claim: "Fact",
              verificationStatus: "verified",
              explanation: "Explained",
              sourceIds: []
            }
          ],
          contradictions: [],
          keyTakeaways: ["Takeaway"]
        },
        "idea-1",
        "Topic"
      ),
    SchemaValidationError
  );

  // 4. Valid end-to-end save & reopen across database restart + error handling
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p2-val-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "shortsfactory.sqlite");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Engineering"
  };

  const logger = new AppLogger();
  let db = new ShortsDatabase(dbPath, settings);
  let pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);

  // Mock ACP client for deterministic save/reopen and failure-mode tests
  let nextResponse = "";
  let shouldFailPrompt = false;
  const mockAcpClient = {
    getStatus: () => ({ status: "connected", activeSessionId: "mock-sess" }),
    connect: async () => ({ status: "connected", activeSessionId: "mock-sess" }),
    createSession: async ({ projectId, cwd, title }) => {
      const now = new Date().toISOString();
      const session = {
        id: "mock-sess",
        projectId: projectId ?? null,
        title: title ?? "Mock",
        cwd,
        modelId: "mock-model",
        modeId: "default",
        status: "active",
        createdAt: now,
        updatedAt: now
      };
      db.upsertSession(session);
      return { session, acp: mockAcpClient.getStatus() };
    },
    sendPrompt: async () => {
      if (shouldFailPrompt) {
        throw new Error("Simulated Antigravity disconnection");
      }
      return { stopReason: "end_turn", assistantText: nextResponse };
    }
  };

  let service = new AiContentService(
    db,
    pm,
    mockAcpClient,
    logger,
    () => db.getSettings().projectsRootDir,
    () => {}
  );

  try {
    // Error handling: failing ACP call propagates cleanly
    shouldFailPrompt = true;
    await assert.rejects(
      () =>
        service.generateIdeas({
          category: "Engineering",
          count: 5,
          targetDurationSeconds: 40
        }),
      /Simulated Antigravity disconnection/
    );

    // Error handling: non-JSON response fails validation after repair attempt
    shouldFailPrompt = false;
    nextResponse = "Sorry, I cannot output JSON right now.";
    await assert.rejects(
      () =>
        service.generateIdeas({
          category: "Engineering",
          count: 5,
          targetDurationSeconds: 40
        }),
      /Could not locate JSON payload/
    );

    // Build valid idea -> project -> research -> script -> storyboard -> production.json
    const ideas = validateIdeasPayload(
      {
        ideas: [1, 2, 3, 4, 5].map((n) => ({
          title: `Mechanical Mechanism #${n}`,
          category: "Engineering",
          targetDurationSeconds: 35,
          openingHook: `Hook ${n}: Why does mechanism ${n} lock in place?`,
          summary: `Explanation of mechanism ${n}.`,
          visualConcept: `3D cutaway of mechanism ${n}.`,
          storytellingPotentialScore: 80 + n,
          storytellingRationale: "Clear visual mechanics",
          keyClaimsToVerify: [`Mechanism ${n} invented in 19th century`]
        }))
      },
      "Engineering",
      35
    );
    db.saveIdeas(ideas);

    const developed = service.developIdeaToProject(ideas[0].id);
    assert.ok(fs.existsSync(path.join(developed.project.workspacePath, "02_idea", "idea.json")));

    // Error handling: script before research should throw
    await assert.rejects(
      () =>
        service.generateScript({
          projectId: developed.project.id,
          targetDurationSeconds: 35
        }),
      /Run factual research/
    );

    const research = validateResearchPayload(
      {
        researchStatus: "completed",
        limitations: [],
        sources: [
          {
            id: "src-1",
            title: "Engineering Archive",
            url: "https://example.edu/archive",
            publisher: "example.edu",
            authorityTier: "academic_museum",
            supportsNotes: "Confirms mechanical principle"
          }
        ],
        claims: [
          {
            id: "c-1",
            claim: "Cam rotation drives pawl locking",
            verificationStatus: "verified",
            explanation: "Confirmed in archive",
            sourceIds: ["src-1"]
          }
        ],
        contradictions: [],
        keyTakeaways: ["Uses spring-loaded ratchet"]
      },
      ideas[0].id,
      developed.project.topic
    );
    db.saveProjectArtifact(developed.project.id, "research", research);

    // Error handling: storyboard before script should throw
    await assert.rejects(
      () => service.generateStoryboard(developed.project.id),
      /Generate or save a narration script/
    );

    const script = validateScriptPayload(
      {
        title: developed.project.name,
        openingHook: "Look inside this tiny click.",
        conclusion: "One angled tooth turns linear push into rotation.",
        sections: [
          {
            id: "sec-1",
            sectionNumber: 1,
            role: "hook",
            durationSeconds: 10,
            narrationText: "Every time you press this button, hidden cam teeth rotate.",
            visualCueSummary: "Cutaway barrel showing plunger and cam"
          },
          {
            id: "sec-2",
            sectionNumber: 2,
            role: "conclusion",
            durationSeconds: 15,
            narrationText: "That angled ramp locks the spring at two alternating depths.",
            visualCueSummary: "Close-up of cam teeth sliding into stop groove"
          }
        ]
      },
      25
    );
    service.saveScript(developed.project.id, script);

    const storyboard = validateStoryboardPayload({
      scenes: [
        {
          sceneNumber: 1,
          sectionId: "sec-1",
          durationSeconds: 10,
          narrationSegment: script.sections[0].narrationText,
          visualDescription: "Cutaway cylinder barrel reveals plunger and helical spring.",
          requiredObjects: [
            {
              name: "outer_barrel_cutaway",
              role: "cutaway",
              geometryType: "procedural_cylinder_shell",
              positionMeters: [0, 0, 0.5],
              dimensionsMeters: [0.2, 0.2, 1.2],
              materialAppearance: "Translucent smoked acrylic, roughness=0.15"
            }
          ],
          camera: {
            startPosition: [0, -2.0, 0.6],
            endPosition: [0.2, -1.5, 0.5],
            lookAt: [0, 0, 0.5],
            lensMm: 50,
            movement: "Slow dolly-in"
          },
          animationInstructions: "Plunger translates -0.15m along Z over frames 1-90.",
          lighting: "Warm key area light 300W + cool rim 200W",
          transition: "Match-cut zoom",
          sfxSuggestions: ["crisp mechanical click"]
        }
      ]
    });
    service.saveStoryboard(developed.project.id, storyboard);

    const pkg = buildAndValidateProductionPackage({
      project: developed.project,
      idea: ideas[0],
      research,
      script,
      storyboard
    });
    validateProductionPackage(pkg);
    assert.equal(pkg.schemaVersion, "2.0.0");

    const prodPath = path.join(developed.project.workspacePath, "production.json");
    assert.ok(fs.existsSync(prodPath));

    // Close DB and reopen fresh instance to confirm reopening restores full project bundle
    db.close();
    db = new ShortsDatabase(dbPath, settings);
    pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
    service = new AiContentService(
      db,
      pm,
      mockAcpClient,
      logger,
      () => db.getSettings().projectsRootDir,
      () => {}
    );

    const reopened = service.getProjectBundle(developed.project.id);
    assert.equal(reopened.project.name, developed.project.name);
    assert.equal(reopened.research?.sources.length, 1);
    assert.equal(reopened.script?.sections.length, 2);
    assert.equal(reopened.storyboard?.scenes.length, 1);
    assert.equal(reopened.productionPackage?.schemaVersion, "2.0.0");
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

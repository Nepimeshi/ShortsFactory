import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { AntigravityAcpClient } from "../dist-electron/main/main/acp/client.js";
import { AiContentService } from "../dist-electron/main/main/content/aiContentService.js";
import { validateProductionPackage } from "../dist-electron/main/main/content/validators.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

test("Phase 2 live Antigravity ACP pipeline: ideas -> project -> research -> script -> storyboard -> production.json", async () => {
  const workspaceRoot = path.resolve(".");
  const tmpRoot = fs.mkdtempSync(path.join(workspaceRoot, ".sf-p2-live-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  fs.mkdirSync(projectsRoot, { recursive: true });

  const db = new ShortsDatabase(path.join(tmpRoot, "test.sqlite"), {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Inventions"
  });
  const logger = new AppLogger();
  logger.attachStore((level, source, message, details) =>
    db.recordAppLog(level, source, message, details)
  );
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  const acpClient = new AntigravityAcpClient(
    db,
    logger,
    () => "/home/misagh/.local/bin/agy",
    () => [projectsRoot]
  );

  // Deny any unexpected file/shell requests during JSON-only generation prompts
  acpClient.on("permission-request", (req) => {
    acpClient.respondPermission({ requestId: req.requestId, outcome: "cancelled" });
  });

  const progressEvents = [];
  const service = new AiContentService(
    db,
    pm,
    acpClient,
    logger,
    () => db.getSettings().projectsRootDir,
    (evt) => progressEvents.push(evt)
  );

  try {
    await acpClient.connect();

    // 1. Generate 5 distinct ideas
    const ideas = await service.generateIdeas({
      category: "Inventions",
      count: 5,
      targetDurationSeconds: 35,
      focusPrompt: "19th century everyday mechanical inventions"
    });
    assert.equal(ideas.length, 5);
    assert.ok(ideas.every((i) => i.openingHook.length > 0 && i.storytellingPotentialScore >= 1));

    // 2. Select first idea and develop into project
    const developed = service.developIdeaToProject(ideas[0].id);
    assert.ok(fs.existsSync(path.join(developed.project.workspacePath, "02_idea", "idea.json")));

    // 3. Run web-grounded research
    const research = await service.runResearch(developed.project.id);
    assert.ok(research.claims.length >= 1);
    assert.ok(fs.existsSync(path.join(developed.project.workspacePath, "01_research", "research.json")));

    // 4. Generate narration script
    const script = await service.generateScript({
      projectId: developed.project.id,
      targetDurationSeconds: 35
    });
    assert.ok(script.sections.length >= 3);
    assert.ok(fs.existsSync(path.join(developed.project.workspacePath, "03_script", "script.json")));
    assert.ok(fs.existsSync(path.join(developed.project.workspacePath, "03_script", "narration.txt")));

    // 5. Generate 3D Blender storyboard & production.json
    const storyboard = await service.generateStoryboard(developed.project.id);
    assert.ok(storyboard.scenes.length >= 3);
    assert.ok(fs.existsSync(path.join(developed.project.workspacePath, "04_storyboard", "storyboard.json")));
    assert.ok(fs.existsSync(path.join(developed.project.workspacePath, "05_scene_plans", "scene_plans.json")));

    const prodJsonPath = path.join(developed.project.workspacePath, "production.json");
    assert.ok(fs.existsSync(prodJsonPath));
    const parsedPkg = JSON.parse(fs.readFileSync(prodJsonPath, "utf8"));
    const validatedPkg = validateProductionPackage(parsedPkg);
    assert.equal(validatedPkg.schemaVersion, "2.0.0");
    assert.equal(validatedPkg.projectId, developed.project.id);

    // 6. Verify progress events fired
    assert.ok(progressEvents.some((e) => e.stage === "ideas" && e.status === "completed"));
    assert.ok(progressEvents.some((e) => e.stage === "research" && e.status === "completed"));
    assert.ok(progressEvents.some((e) => e.stage === "script" && e.status === "completed"));
    assert.ok(progressEvents.some((e) => e.stage === "storyboard" && e.status === "completed"));
  } finally {
    await acpClient.disconnect();
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

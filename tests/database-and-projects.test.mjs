import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { PROJECT_SUBDIRECTORIES, ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

test("ShortsDatabase and ProjectManager persist projects, sessions, messages, and logs", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-db-test-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "shortsfactory.sqlite");

  const defaultSettings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "How Everyday Objects Work"
  };

  const logger = new AppLogger(path.join(tmpRoot, "logs"));
  const db = new ShortsDatabase(dbPath, defaultSettings);
  logger.attachStore((level, source, message, details) =>
    db.recordAppLog(level, source, message, details)
  );

  try {
    // Settings round-trip
    assert.equal(db.getSettings().agyBinaryPath, defaultSettings.agyBinaryPath);
    const updatedSettings = db.updateSettings({ defaultCategory: "Mechanical Systems" });
    assert.equal(updatedSettings.defaultCategory, "Mechanical Systems");

    // Project creation and directory layout
    const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
    const project = pm.createProject({
      name: "Ballpoint Pen Mechanism",
      topic: "How a retractable ballpoint pen click mechanism works",
      category: "Mechanical Systems",
      notes: "Focus on cam body and plunger rotation"
    });

    assert.ok(fs.existsSync(project.workspacePath));
    assert.ok(fs.existsSync(path.join(project.workspacePath, "project.json")));
    for (const sub of PROJECT_SUBDIRECTORIES) {
      assert.ok(fs.existsSync(path.join(project.workspacePath, sub)), `Missing subdir ${sub}`);
    }

    const structure = pm.getProjectStructure(project.id);
    assert.ok(structure.some((e) => e.name === "07_blender" && e.isDirectory));
    assert.ok(structure.some((e) => e.name === "05_scene_plans" && e.isDirectory));

    // Reopen / list
    const listed = pm.listProjects();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, project.id);

    // Session & message persistence
    const now = new Date().toISOString();
    db.upsertSession({
      id: "sess-1",
      projectId: project.id,
      title: "Pen Session",
      cwd: project.workspacePath,
      modelId: "gemini-4-hydrogen-high",
      modeId: "default",
      status: "active",
      createdAt: now,
      updatedAt: now
    });

    db.upsertMessage({
      id: "msg-1",
      sessionId: "sess-1",
      role: "user",
      content: "Explain the cam gear",
      createdAt: now
    });
    db.upsertMessage({
      id: "msg-2",
      sessionId: "sess-1",
      role: "assistant",
      content: "A retractable pen uses angled cam teeth...",
      stopReason: "end_turn",
      createdAt: now
    });

    const msgs = db.listMessages("sess-1");
    assert.equal(msgs.length, 2);
    assert.equal(msgs[1].stopReason, "end_turn");

    const summary = db.getDashboardSummary();
    assert.equal(summary.totalProjects, 1);
    assert.equal(summary.activeJobs, 0);

    const logs = db.listAppLogs(20);
    assert.ok(logs.length >= 1);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

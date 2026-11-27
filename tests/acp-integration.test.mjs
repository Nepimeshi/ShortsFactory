import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { AntigravityAcpClient } from "../dist-electron/main/main/acp/client.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";

test("AntigravityAcpClient connects, creates session, streams prompt, and handles permission denial", async () => {
  const workspaceRoot = path.resolve(".");
  const tmpRoot = fs.mkdtempSync(path.join(workspaceRoot, ".sf-acp-test-"));
  const workspaceDir = path.join(tmpRoot, "project");
  fs.mkdirSync(workspaceDir, { recursive: true });

  const db = new ShortsDatabase(path.join(tmpRoot, "test.sqlite"), {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: workspaceDir,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Interesting Facts"
  });
  const logger = new AppLogger();
  logger.attachStore((level, source, message, details) =>
    db.recordAppLog(level, source, message, details)
  );

  const client = new AntigravityAcpClient(
    db,
    logger,
    () => "/home/misagh/.local/bin/agy",
    () => [workspaceDir]
  );

  let permissionRequestsSeen = 0;
  client.on("permission-request", (req) => {
    permissionRequestsSeen++;
    client.respondPermission({
      requestId: req.requestId,
      outcome: "cancelled"
    });
  });

  try {
    const status = await client.connect();
    assert.equal(status.status, "connected");
    assert.equal(status.protocolVersion, 1);
    assert.equal(status.agentInfo?.name, "Antigravity ACP Server");

    const { session, acp } = await client.createSession({
      cwd: workspaceDir,
      title: "ACP Integration Test"
    });
    assert.ok(session.id);
    assert.ok(acp.availableModels.length > 0);
    assert.ok(acp.currentModelId);
    assert.equal(acp.currentModeId, "default");

    const chunks = [];
    client.on("stream-chunk", (evt) => {
      if (evt.kind === "agent_message_chunk") {
        chunks.push(evt.text);
      }
    });

    const promptRes = await client.sendPrompt(
      session.id,
      "Reply with exactly: SHORTSFACTORY_PHASE1_OK"
    );
    assert.equal(promptRes.stopReason, "end_turn");
    assert.ok(chunks.join("").includes("SHORTSFACTORY_PHASE1_OK"));

    // Verify interactive permission rejection prevents file write inside project workspace
    const deniedTarget = path.join(workspaceDir, "should-not-exist.txt");
    await client.sendPrompt(
      session.id,
      `Create a file at ${deniedTarget} with content "blocked". Do not run shell commands.`
    );
    assert.ok(permissionRequestsSeen >= 1, "Expected at least one permission request");
    assert.equal(fs.existsSync(deniedTarget), false);

    // Permission decision should be logged in SQLite
    const permLogs = db.listPermissionLogs(10);
    assert.ok(permLogs.length >= 1);
    assert.equal(permLogs[0].decision, "cancelled");
  } finally {
    await client.disconnect();
    assert.equal(client.getStatus().status, "disconnected");
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

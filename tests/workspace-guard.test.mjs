import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AcpClientCapabilitiesHost } from "../dist-electron/main/main/acp/clientCapabilitiesHandlers.js";
import { analyzeToolRisk, checkWorkspacePath } from "../dist-electron/main/main/acp/workspaceGuard.js";
import { AppLogger, sanitizeLogText } from "../dist-electron/main/main/logging/logger.js";

test("WorkspaceGuard enforces approved roots, blocks .gemini/.env, and flags destructive tools", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-guard-test-"));
  const approvedDir = path.join(tmpRoot, "approved");
  const outsideDir = path.join(tmpRoot, "outside");
  fs.mkdirSync(approvedDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const sampleFile = path.join(approvedDir, "notes.txt");
  fs.writeFileSync(sampleFile, "line1\nline2\nline3\n", "utf8");

  try {
    const okCheck = checkWorkspacePath(sampleFile, [approvedDir]);
    assert.equal(okCheck.allowed, true);
    assert.equal(okCheck.insideWorkspace, true);

    const outsideCheck = checkWorkspacePath(path.join(outsideDir, "secret.txt"), [approvedDir]);
    assert.equal(outsideCheck.allowed, false);
    assert.equal(outsideCheck.insideWorkspace, false);

    const envCheck = checkWorkspacePath("/home/misagh/ShortsFactory/.gemini/.env", [
      "/home/misagh/ShortsFactory"
    ]);
    assert.equal(envCheck.allowed, false);
    assert.equal(envCheck.sensitive, true);

    const risk = analyzeToolRisk({
      kind: "execute",
      title: "Run rm -rf /tmp/foo",
      rawInput: { command: "rm -rf /tmp/foo" },
      locations: [{ path: path.join(outsideDir, "foo") }],
      approvedRoots: [approvedDir]
    });
    assert.equal(risk.isDestructive, true);
    assert.equal(risk.insideApprovedWorkspace, false);
    assert.ok(risk.warnings.length >= 2);

    assert.equal(
      sanitizeLogText("GEMINI_API_KEY=secret123 Bearer abcdefg"),
      "[REDACTED] [REDACTED]"
    );

    const logger = new AppLogger();
    const host = new AcpClientCapabilitiesHost(() => [approvedDir], logger, {
      requestCapabilityApproval: async () => false
    });

    const readRes = await host.readTextFile({
      sessionId: "s1",
      path: sampleFile,
      line: 2,
      limit: 1
    });
    assert.equal(readRes.content, "line2");

    await assert.rejects(() =>
      host.readTextFile({
        sessionId: "s1",
        path: "/home/misagh/ShortsFactory/.gemini/.env"
      })
    );

    await assert.rejects(() =>
      host.writeTextFile({
        sessionId: "s1",
        path: path.join(approvedDir, "denied.txt"),
        content: "should not write"
      })
    );
    assert.equal(fs.existsSync(path.join(approvedDir, "denied.txt")), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

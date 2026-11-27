import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawn } from "node:child_process";

import {
  escapeFfmpegFilterPath,
  formatSafeStorageBackendName,
  isPathInsideRoot,
  resolveDefaultAgyPath,
  resolveDefaultBlenderPath,
  resolveDefaultFfmpegPath,
  resolveDefaultFfprobePath,
  resolveDefaultPythonPath,
  resolveNvidiaSmiPath,
  resolveWindowIconPath,
  terminateChildProcess
} from "../dist-electron/main/main/system/platform.js";
import { analyzeToolRisk } from "../dist-electron/main/main/acp/workspaceGuard.js";
import { TtsCredentialStore } from "../dist-electron/main/main/tts/credentialStore.js";
import { YoutubeCredentialStore } from "../dist-electron/main/main/youtube/credentialStore.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { buildIcoFromPng } from "../scripts/generate-win-icon.mjs";

test("Windows Antigravity CLI discovery checks %LOCALAPPDATA%\\agy\\bin\\agy.exe first", () => {
  const expected = "C:\\Users\\Alice\\AppData\\Local\\agy\\bin\\agy.exe";
  const found = resolveDefaultAgyPath({
    platform: "win32",
    homedir: "C:\\Users\\Alice",
    env: { LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local", PATH: "C:\\Windows\\System32" },
    existsSync: (p) => p === expected
  });
  assert.equal(found, expected);

  const fallback = resolveDefaultAgyPath({
    platform: "win32",
    homedir: "C:\\Users\\Alice",
    env: { LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local", PATH: "" },
    existsSync: () => false
  });
  assert.equal(fallback, "agy.exe");
});

test("Windows Blender discovery prefers newest installed Blender version under Program Files", () => {
  const existing = new Set([
    "C:\\Program Files\\Blender Foundation",
    "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe",
    "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe"
  ]);
  const found = resolveDefaultBlenderPath({
    platform: "win32",
    homedir: "C:\\Users\\Alice",
    env: { ProgramFiles: "C:\\Program Files", PATH: "" },
    existsSync: (p) => existing.has(p),
    readdirSync: (dir) =>
      dir === "C:\\Program Files\\Blender Foundation" ? ["Blender 4.2", "Blender 5.3"] : []
  });
  assert.equal(found, "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe");
});

test("Windows FFmpeg & sibling FFprobe discovery supports custom paths with spaces and Unicode", () => {
  const customFfmpeg = "D:\\Tools Studio\\FFmpeg 動画\\bin\\ffmpeg.exe";
  const siblingFfprobe = "D:\\Tools Studio\\FFmpeg 動画\\bin\\ffprobe.exe";
  const existing = new Set([customFfmpeg, siblingFfprobe]);

  const ffmpeg = resolveDefaultFfmpegPath(customFfmpeg, {
    platform: "win32",
    existsSync: (p) => existing.has(p)
  });
  assert.equal(ffmpeg, customFfmpeg);

  const ffprobe = resolveDefaultFfprobePath(ffmpeg, {
    platform: "win32",
    existsSync: (p) => existing.has(p)
  });
  assert.equal(ffprobe, siblingFfprobe);
});

test("Windows Python, nvidia-smi, and ICO icon resolution", () => {
  const venvPy = "C:\\Users\\Alice\\Shorts Factory\\.venv\\Scripts\\python.exe";
  assert.equal(
    resolveDefaultPythonPath("C:\\Users\\Alice\\Shorts Factory", {
      platform: "win32",
      existsSync: (p) => p === venvPy
    }),
    venvPy
  );

  const nvsmi = "C:\\Windows\\System32\\nvidia-smi.exe";
  assert.equal(
    resolveNvidiaSmiPath({
      platform: "win32",
      env: { SystemRoot: "C:\\Windows", PATH: "" },
      existsSync: (p) => p === nvsmi
    }),
    nvsmi
  );

  const winIcon = "C:\\Users\\Alice\\ShortsFactory\\resources\\icon.ico";
  assert.equal(
    resolveWindowIconPath("C:\\Users\\Alice\\ShortsFactory", {
      platform: "win32",
      existsSync: (p) => p === winIcon
    }),
    winIcon
  );
});

test("Windows path handling: case-insensitivity, drive letters, spaces, Unicode, and FFmpeg escaping", () => {
  assert.equal(
    isPathInsideRoot(
      "c:\\Users\\Alice Smith\\Shorts Factory\\プロジェクト\\11_video\\final.mp4",
      "C:\\Users\\Alice Smith\\Shorts Factory\\プロジェクト",
      "win32"
    ),
    true
  );
  assert.equal(
    isPathInsideRoot(
      "D:\\OtherDrive\\secret.txt",
      "C:\\Users\\Alice Smith\\Shorts Factory",
      "win32"
    ),
    false
  );
  assert.equal(
    escapeFfmpegFilterPath("C:\\Windows\\Fonts\\segoeuib.ttf"),
    "C\\:/Windows/Fonts/segoeuib.ttf"
  );
});

test("WorkspaceGuard flags Windows destructive commands", () => {
  const risk = analyzeToolRisk({
    kind: "execute",
    title: "Cleanup",
    rawInput: { command: "rmdir /s /q C:\\Users\\Alice\\Projects" },
    approvedRoots: []
  });
  assert.equal(risk.isDestructive, true);
  assert.ok(risk.warnings.some((w) => w.includes("rmdir /s")));
});

test("Secure credential stores report windows-dpapi on win32 and never store plaintext", () => {
  assert.equal(formatSafeStorageBackendName("", true, "session-only", "win32"), "windows-dpapi");
  assert.equal(formatSafeStorageBackendName("kwallet6", true, "session-only", "linux"), "kwallet6");
  assert.equal(formatSafeStorageBackendName("", false, "session-only", "win32"), "session-only");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-win-cred-"));
  try {
    const logger = new AppLogger(path.join(tmpDir, "logs"));
    const fakeDpapi = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(`DPAPI::${s}`, "utf8"),
      decryptString: (b) => b.toString("utf8").replace(/^DPAPI::/, "")
    };

    const ttsStore = new TtsCredentialStore(tmpDir, fakeDpapi, logger);
    ttsStore.saveCredential("elevenlabs", "sk-test-secret-9999", false);
    const rawTts = fs.readFileSync(path.join(tmpDir, "tts-credentials.enc.json"), "utf8");
    assert.equal(rawTts.includes("sk-test-secret-9999"), false);
    assert.equal(ttsStore.getCredential("elevenlabs").credential?.secret, "sk-test-secret-9999");

    // When encryption is unavailable, must NOT write plaintext to disk
    const noEncDir = path.join(tmpDir, "no-enc");
    const sessionStore = new YoutubeCredentialStore(noEncDir, {
      isEncryptionAvailable: () => false,
      encryptString: () => {
        throw new Error("unavailable");
      },
      decryptString: () => {
        throw new Error("unavailable");
      }
    }, logger);
    sessionStore.importOAuthClient(
      JSON.stringify({ installed: { client_id: "1234567890-test.apps.googleusercontent.com" } }),
      false
    );
    assert.equal(fs.existsSync(path.join(noEncDir, "youtube-credentials.enc.json")), false);
    assert.equal(sessionStore.getStatus().source, "session");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("SQLite database initializes cleanly in paths with spaces and Unicode", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf win テスト "));
  try {
    const dbPath = path.join(tmpDir, "data", "shortsfactory.sqlite");
    const db = new ShortsDatabase(dbPath, {
      agyBinaryPath: "agy.exe",
      projectsRootDir: path.join(tmpDir, "My Projects 動画"),
      blenderBinaryPath: "blender.exe",
      ffmpegBinaryPath: "ffmpeg.exe",
      defaultCategory: "How Everyday Objects Work"
    });
    const settings = db.getSettings();
    assert.equal(settings.agyBinaryPath, "agy.exe");
    assert.equal(settings.blenderBinaryPath, "blender.exe");
    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("terminateChildProcess cleanly terminates a running subprocess", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
    windowsHide: true
  });
  await terminateChildProcess(child, { graceMs: 800 });
  assert.ok(child.killed || child.exitCode !== null || child.signalCode !== null);
});

test("Windows icon generator and packaging config are valid", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const pngPath = path.join(root, "resources", "icon.png");
  const icoPath = path.join(root, "resources", "icon.ico");
  const builderYml = path.join(root, "electron-builder.yml");

  assert.ok(fs.existsSync(pngPath), "resources/icon.png must exist");
  assert.ok(fs.existsSync(icoPath), "resources/icon.ico must exist");
  assert.ok(fs.existsSync(builderYml), "electron-builder.yml must exist");

  const icoBuf = buildIcoFromPng(fs.readFileSync(pngPath));
  assert.equal(icoBuf.readUInt16LE(0), 0); // reserved
  assert.equal(icoBuf.readUInt16LE(2), 1); // ICO type
  assert.equal(icoBuf.readUInt16LE(4), 1); // 1 image

  const ymlContent = fs.readFileSync(builderYml, "utf8");
  assert.match(ymlContent, /target:\s*nsis/);
  assert.match(ymlContent, /target:\s*portable/);
  assert.match(ymlContent, /asar:\s*false/);
});

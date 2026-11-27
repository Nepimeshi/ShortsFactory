import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { AppSettings, EnvironmentStatus, ToolBinaryStatus } from "../../shared/domainTypes.js";
import { resolveDefaultPythonPath } from "./platform.js";

const execFileAsync = promisify(execFile);

function stripApiKeys(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (key !== "GEMINI_API_KEY" && value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

async function probeBinary(
  binaryPath: string,
  args: string[],
  extractVersion: (stdout: string, stderr: string) => string | null,
  sanitizeEnv = false
): Promise<ToolBinaryStatus> {
  if (!binaryPath || !binaryPath.trim()) {
    return {
      installed: false,
      path: binaryPath,
      version: null,
      error: "Binary path is empty"
    };
  }

  try {
    if (path.isAbsolute(binaryPath) && !fs.existsSync(binaryPath)) {
      return {
        installed: false,
        path: binaryPath,
        version: null,
        error: `Executable not found at ${binaryPath}`
      };
    }

    const { stdout, stderr } = await execFileAsync(binaryPath, args, {
      timeout: 5000,
      windowsHide: true,
      env: sanitizeEnv ? stripApiKeys(process.env) : process.env
    });

    const version = extractVersion(stdout, stderr);
    return {
      installed: true,
      path: binaryPath,
      version: version ?? "Detected",
      error: null
    };
  } catch (error) {
    const err = error as Error & { stderr?: string; stdout?: string; code?: string | number };
    const detail = [err.stderr, err.message].filter(Boolean).join(" ").trim();
    return {
      installed: false,
      path: binaryPath,
      version: null,
      error: detail || "Failed to execute binary"
    };
  }
}

export async function probeEnvironment(
  settings: AppSettings,
  workspaceRoot: string
): Promise<EnvironmentStatus> {
  const pythonVenvPath = resolveDefaultPythonPath(workspaceRoot);

  const [antigravityCli, blender, ffmpeg, pythonVenv] = await Promise.all([
    probeBinary(
      settings.agyBinaryPath,
      ["--version"],
      (stdout) => stdout.trim().split("\n")[0]?.trim() || null,
      true
    ),
    probeBinary(
      settings.blenderBinaryPath,
      ["--version"],
      (stdout) => stdout.trim().split("\n")[0]?.trim() || null
    ),
    probeBinary(
      settings.ffmpegBinaryPath,
      ["-version"],
      (stdout) => stdout.trim().split("\n")[0]?.trim() || null
    ),
    probeBinary(
      pythonVenvPath,
      ["--version"],
      (stdout, stderr) => (stdout || stderr).trim().split("\n")[0]?.trim() || null
    )
  ]);

  return {
    antigravityCli,
    blender,
    ffmpeg,
    pythonVenv,
    ttsProvider: {
      status: "unconfigured",
      providerName: "No provider configured",
      detail: "Phase 4 will attach a hosted TTS provider to the provider-independent TtsProvider interface."
    },
    nodeVersion: process.versions.node,
    platform: `${process.platform} (${process.arch})`,
    checkedAt: new Date().toISOString()
  };
}

import { type ChildProcess, execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface PlatformProbeDeps {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  existsSync?: (targetPath: string) => boolean;
  readdirSync?: (dirPath: string) => string[];
}

function getPlatform(deps?: PlatformProbeDeps): NodeJS.Platform {
  return deps?.platform ?? process.platform;
}

function getEnv(deps?: PlatformProbeDeps): NodeJS.ProcessEnv {
  return deps?.env ?? process.env;
}

function getHomedir(deps?: PlatformProbeDeps): string {
  return deps?.homedir ?? os.homedir();
}

function getExists(deps?: PlatformProbeDeps): (targetPath: string) => boolean {
  return deps?.existsSync ?? fs.existsSync;
}

function getReaddir(deps?: PlatformProbeDeps): (dirPath: string) => string[] {
  return (
    deps?.readdirSync ??
    ((dirPath: string) => {
      try {
        return fs.readdirSync(dirPath);
      } catch {
        return [];
      }
    })
  );
}

function pathApi(platform: NodeJS.Platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

export function isWindowsPlatform(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32";
}

export function isLinuxPlatform(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "linux";
}

/**
 * Searches PATH entries for an executable name (supporting Windows PATHEXT / .exe).
 */
export function findExecutableInPath(
  names: string[],
  deps?: PlatformProbeDeps
): string | null {
  const platform = getPlatform(deps);
  const env = getEnv(deps);
  const exists = getExists(deps);
  const p = pathApi(platform);
  const delimiter = platform === "win32" ? ";" : ":";
  const rawPath = env.PATH ?? env.Path ?? "";
  if (!rawPath) return null;

  const dirs = rawPath
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);

  for (const dir of dirs) {
    for (const name of names) {
      const candidate = p.join(dir, name);
      if (exists(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * Resolves the Antigravity CLI executable (`agy` on Linux, `agy.exe` on Windows).
 * On Windows, checks the official default install location `%LOCALAPPDATA%\agy\bin\agy.exe` first.
 */
export function resolveDefaultAgyPath(deps?: PlatformProbeDeps): string {
  const platform = getPlatform(deps);
  const env = getEnv(deps);
  const home = getHomedir(deps);
  const exists = getExists(deps);
  const p = pathApi(platform);

  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA || p.join(home, "AppData", "Local");
    const candidates = [
      p.join(localAppData, "agy", "bin", "agy.exe"),
      p.join(home, ".local", "bin", "agy.exe"),
      p.join(localAppData, "Programs", "agy", "agy.exe")
    ];
    for (const c of candidates) {
      if (exists(c)) return c;
    }
    const inPath = findExecutableInPath(["agy.exe", "agy.cmd", "agy"], deps);
    return inPath ?? "agy.exe";
  }

  const candidates = [
    p.join(home, ".local", "bin", "agy"),
    "/usr/local/bin/agy",
    "/usr/bin/agy"
  ];
  for (const c of candidates) {
    if (exists(c)) return c;
  }
  return findExecutableInPath(["agy"], deps) ?? "agy";
}

function compareBlenderVersionDirs(a: string, b: string): number {
  const extract = (name: string): number[] => {
    const m = name.match(/(\d+(?:\.\d+)*)/);
    if (!m) return [0];
    return m[1]!.split(".").map((n) => Number.parseInt(n, 10) || 0);
  };
  const va = extract(a);
  const vb = extract(b);
  const len = Math.max(va.length, vb.length);
  for (let i = 0; i < len; i++) {
    const diff = (vb[i] ?? 0) - (va[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

/**
 * Resolves Blender executable (`blender` on Linux, `blender.exe` on Windows).
 * On Windows, scans standard `Program Files\Blender Foundation\Blender *` directories
 * (newest version first) and PATH.
 */
export function resolveDefaultBlenderPath(deps?: PlatformProbeDeps): string {
  const platform = getPlatform(deps);
  const env = getEnv(deps);
  const home = getHomedir(deps);
  const exists = getExists(deps);
  const readdir = getReaddir(deps);
  const p = pathApi(platform);

  if (platform === "win32") {
    const programFiles = env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files";
    const localAppData = env.LOCALAPPDATA || p.join(home, "AppData", "Local");
    const roots = [
      p.join(programFiles, "Blender Foundation"),
      p.join(localAppData, "Programs", "Blender Foundation")
    ];
    for (const root of roots) {
      if (!exists(root)) continue;
      const subdirs = readdir(root)
        .filter((name) => /^blender/i.test(name))
        .sort(compareBlenderVersionDirs);
      for (const dir of subdirs) {
        const candidate = p.join(root, dir, "blender.exe");
        if (exists(candidate)) {
          return candidate;
        }
      }
    }
    const inPath = findExecutableInPath(["blender.exe"], deps);
    return inPath ?? "blender.exe";
  }

  const candidates = ["/usr/bin/blender", "/usr/local/bin/blender"];
  for (const c of candidates) {
    if (exists(c)) return c;
  }
  return findExecutableInPath(["blender"], deps) ?? "blender";
}

/**
 * Resolves FFmpeg executable (`ffmpeg` on Linux, `ffmpeg.exe` on Windows).
 */
export function resolveDefaultFfmpegPath(
  configuredPath = "",
  deps?: PlatformProbeDeps
): string {
  const platform = getPlatform(deps);
  const env = getEnv(deps);
  const home = getHomedir(deps);
  const exists = getExists(deps);
  const p = pathApi(platform);

  const cleaned = configuredPath.trim();
  if (cleaned) {
    const isAbs = p.isAbsolute(cleaned);
    if (!isAbs || exists(cleaned)) {
      return cleaned;
    }
  }

  if (platform === "win32") {
    const inPath = findExecutableInPath(["ffmpeg.exe"], deps);
    if (inPath) return inPath;

    const programFiles = env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files";
    const localAppData = env.LOCALAPPDATA || p.join(home, "AppData", "Local");
    const candidates = [
      p.join(localAppData, "Microsoft", "WinGet", "Links", "ffmpeg.exe"),
      "C:\\ffmpeg\\bin\\ffmpeg.exe",
      p.join(programFiles, "ffmpeg", "bin", "ffmpeg.exe"),
      "C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe"
    ];
    for (const c of candidates) {
      if (exists(c)) return c;
    }
    return "ffmpeg.exe";
  }

  const candidates = ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"];
  for (const c of candidates) {
    if (exists(c)) return c;
  }
  return findExecutableInPath(["ffmpeg"], deps) ?? "ffmpeg";
}

/**
 * Resolves FFprobe executable alongside a resolved FFmpeg path or from standard locations.
 */
export function resolveDefaultFfprobePath(
  ffmpegPath = "",
  deps?: PlatformProbeDeps
): string {
  const platform = getPlatform(deps);
  const env = getEnv(deps);
  const home = getHomedir(deps);
  const exists = getExists(deps);
  const p = pathApi(platform);
  const binaryName = platform === "win32" ? "ffprobe.exe" : "ffprobe";

  const cleaned = ffmpegPath.trim();
  if (cleaned && p.isAbsolute(cleaned)) {
    const sibling = p.join(p.dirname(cleaned), binaryName);
    if (exists(sibling)) {
      return sibling;
    }
  }

  if (platform === "win32") {
    const inPath = findExecutableInPath(["ffprobe.exe"], deps);
    if (inPath) return inPath;

    const programFiles = env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files";
    const localAppData = env.LOCALAPPDATA || p.join(home, "AppData", "Local");
    const candidates = [
      p.join(localAppData, "Microsoft", "WinGet", "Links", "ffprobe.exe"),
      "C:\\ffmpeg\\bin\\ffprobe.exe",
      p.join(programFiles, "ffmpeg", "bin", "ffprobe.exe"),
      "C:\\ProgramData\\chocolatey\\bin\\ffprobe.exe"
    ];
    for (const c of candidates) {
      if (exists(c)) return c;
    }
    return "ffprobe.exe";
  }

  const candidates = ["/usr/bin/ffprobe", "/usr/local/bin/ffprobe"];
  for (const c of candidates) {
    if (exists(c)) return c;
  }
  return findExecutableInPath(["ffprobe"], deps) ?? "ffprobe";
}

/**
 * Resolves Python executable for optional local scripts / safe ZIP extraction.
 */
export function resolveDefaultPythonPath(
  workspaceRoot?: string,
  deps?: PlatformProbeDeps
): string {
  const platform = getPlatform(deps);
  const exists = getExists(deps);
  const p = pathApi(platform);

  if (workspaceRoot) {
    const venvCandidate =
      platform === "win32"
        ? p.join(workspaceRoot, ".venv", "Scripts", "python.exe")
        : p.join(workspaceRoot, ".venv", "bin", "python");
    if (exists(venvCandidate)) {
      return venvCandidate;
    }
  }

  if (platform === "win32") {
    return findExecutableInPath(["python.exe", "python3.exe", "py.exe"], deps) ?? "python";
  }

  return findExecutableInPath(["python3", "python"], deps) ?? "python3";
}

/**
 * Resolves the best window icon file for the current OS (.ico on Windows, .png on Linux).
 */
export function resolveWindowIconPath(
  workspaceRoot: string,
  deps?: PlatformProbeDeps
): string | undefined {
  const platform = getPlatform(deps);
  const exists = getExists(deps);
  const p = pathApi(platform);

  const candidates =
    platform === "win32"
      ? [
          p.join(workspaceRoot, "resources", "icon.ico"),
          p.join(workspaceRoot, "resources", "icon.png")
        ]
      : [p.join(workspaceRoot, "resources", "icon.png")];

  for (const c of candidates) {
    if (exists(c)) return c;
  }
  return undefined;
}

/**
 * Resolves `nvidia-smi` executable across Linux and Windows.
 */
export function resolveNvidiaSmiPath(deps?: PlatformProbeDeps): string {
  const platform = getPlatform(deps);
  const env = getEnv(deps);
  const exists = getExists(deps);
  const p = pathApi(platform);

  if (platform === "win32") {
    const inPath = findExecutableInPath(["nvidia-smi.exe"], deps);
    if (inPath) return inPath;
    const systemRoot = env.SystemRoot || env.WINDIR || "C:\\Windows";
    const programFiles = env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files";
    const candidates = [
      p.join(systemRoot, "System32", "nvidia-smi.exe"),
      p.join(programFiles, "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe")
    ];
    for (const c of candidates) {
      if (exists(c)) return c;
    }
    return "nvidia-smi.exe";
  }

  return "nvidia-smi";
}

/**
 * Formats a human-readable OS secure credential backend name without altering Linux behavior.
 */
export function formatSafeStorageBackendName(
  rawBackend: string | undefined | null,
  persistentAvailable: boolean,
  fallbackSessionLabel: string,
  platform: NodeJS.Platform = process.platform
): string {
  if (!persistentAvailable) {
    return fallbackSessionLabel;
  }
  const cleaned = rawBackend?.trim();
  if (cleaned) {
    return cleaned;
  }
  if (platform === "win32") {
    return "windows-dpapi";
  }
  return "os-safeStorage";
}

/**
 * Escapes an absolute path for FFmpeg filter arguments (`ass='...'`, `drawtext=fontfile='...'`),
 * handling Windows drive letters (`C:\...` -> `C\:/...`) and special filter characters.
 */
export function escapeFfmpegFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

/**
 * Checks whether `targetPath` is inside `rootPath`, respecting case-insensitivity on Windows.
 */
export function isPathInsideRoot(
  targetPath: string,
  rootPath: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const p = pathApi(platform);
  const resolvedTarget = p.resolve(targetPath);
  const resolvedRoot = p.resolve(rootPath);
  const normTarget = platform === "win32" ? resolvedTarget.toLowerCase() : resolvedTarget;
  const normRoot = platform === "win32" ? resolvedRoot.toLowerCase() : resolvedRoot;
  const rel = p.relative(normRoot, normTarget);
  return rel === "" || (!rel.startsWith("..") && !p.isAbsolute(rel));
}

/**
 * Cross-platform graceful process termination with forced tree-kill escalation.
 * - Linux/POSIX: sends SIGTERM, escalates to SIGKILL after graceMs.
 * - Windows: calls child.kill(), escalates to `taskkill /PID <pid> /T /F` after graceMs.
 */
export async function terminateChildProcess(
  child: ChildProcess | null | undefined,
  options?: {
    graceMs?: number;
    onEscalate?: () => void;
    platform?: NodeJS.Platform;
  }
): Promise<boolean> {
  if (!child || child.exitCode !== null || child.killed) {
    return false;
  }
  const platform = options?.platform ?? process.platform;
  const graceMs = options?.graceMs ?? 1500;

  try {
    if (platform === "win32") {
      child.kill();
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    return false;
  }

  return new Promise<boolean>((resolve) => {
    let escalated = false;
    const timer = setTimeout(() => {
      if (child.exitCode !== null) {
        resolve(false);
        return;
      }
      escalated = true;
      try {
        options?.onEscalate?.();
      } catch {
        // ignore callback errors
      }
      try {
        if (platform === "win32" && typeof child.pid === "number") {
          execFile(
            "taskkill",
            ["/PID", String(child.pid), "/T", "/F"],
            { windowsHide: true },
            () => {
              // best-effort tree kill
            }
          );
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        // ignore
      }
      resolve(escalated);
    }, graceMs);

    child.once("exit", () => {
      clearTimeout(timer);
      resolve(escalated);
    });
  });
}

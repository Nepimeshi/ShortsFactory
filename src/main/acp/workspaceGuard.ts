import fs from "node:fs";
import path from "node:path";
import { isPathInsideRoot } from "../system/platform.js";

export interface PathSafetyCheck {
  allowed: boolean;
  insideWorkspace: boolean;
  sensitive: boolean;
  resolvedPath: string;
  reason?: string;
}

const DESTRUCTIVE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+|--recursive|--force)/i, label: "Recursive or forced file deletion (rm)" },
  { pattern: /\brm\b/i, label: "File deletion command (rm)" },
  { pattern: /\bmkfs\b|\bdd\b|\bshred\b|\bwipefs\b/i, label: "Low-level disk or destructive overwrite command" },
  { pattern: /\bchmod\b|\bchown\b/i, label: "Filesystem permission or ownership modification" },
  { pattern: /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|push\s+--force)/i, label: "Destructive Git operation" },
  { pattern: /\bsudo\b|\bsu\b/i, label: "Privilege escalation command" },
  { pattern: /\bkill\b|\bpkill\b|\bkillall\b|\btaskkill\b/i, label: "Process termination command" },
  { pattern: /\b(del|erase)\s+\/[a-z]*[sfq]/i, label: "Windows recursive or forced file deletion (del)" },
  { pattern: /\b(rmdir|rd)\s+\/[a-z]*[sq]/i, label: "Windows directory deletion (rmdir /s)" },
  { pattern: /\bRemove-Item\b.*(-Recurse|-Force)/i, label: "PowerShell recursive or forced deletion (Remove-Item)" },
  { pattern: /\bformat\s+[a-zA-Z]:|\bdiskpart\b|\bicacls\b|\btakeown\b/i, label: "Windows disk or ACL modification command" },
  { pattern: /\bcurl\b.*\|\s*(sh|bash)|\bwget\b.*\|\s*(sh|bash)|\birm\b.*\|\s*iex/i, label: "Remote script pipe execution" }
];

function resolveWithExistingAncestor(targetPath: string): string {
  const abs = path.resolve(targetPath);
  if (fs.existsSync(abs)) {
    return fs.realpathSync(abs);
  }
  const parts: string[] = [];
  let current = abs;
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) {
      return abs;
    }
    parts.unshift(path.basename(current));
    current = parent;
  }
  return path.join(fs.realpathSync(current), ...parts);
}

export function isSensitivePath(targetPath: string): boolean {
  const normalized = path.resolve(targetPath).replace(/\\/g, "/");
  const base = path.basename(normalized);
  if (normalized.includes("/.gemini/.env") || normalized.endsWith("/.gemini/.env")) {
    return true;
  }
  if (base === ".env" && normalized.includes("/.gemini/")) {
    return true;
  }
  return false;
}

export function checkWorkspacePath(
  targetPath: string,
  approvedRoots: string[]
): PathSafetyCheck {
  if (!targetPath || !path.isAbsolute(targetPath)) {
    return {
      allowed: false,
      insideWorkspace: false,
      sensitive: false,
      resolvedPath: targetPath,
      reason: "Path must be absolute."
    };
  }

  const resolvedPath = resolveWithExistingAncestor(targetPath);

  if (isSensitivePath(resolvedPath) || isSensitivePath(targetPath)) {
    return {
      allowed: false,
      insideWorkspace: false,
      sensitive: true,
      resolvedPath,
      reason: "Access to .gemini/.env is strictly prohibited."
    };
  }

  const resolvedRoots = approvedRoots
    .filter((root) => Boolean(root))
    .map((root) => resolveWithExistingAncestor(root));

  const insideWorkspace = resolvedRoots.some((root) =>
    isPathInsideRoot(resolvedPath, root)
  );

  if (!insideWorkspace) {
    return {
      allowed: false,
      insideWorkspace: false,
      sensitive: false,
      resolvedPath,
      reason: `Path "${resolvedPath}" is outside approved project workspaces.`
    };
  }

  return {
    allowed: true,
    insideWorkspace: true,
    sensitive: false,
    resolvedPath
  };
}

export function analyzeToolRisk(params: {
  kind?: string | null;
  title?: string | null;
  toolName?: string | null;
  locations?: Array<{ path: string; line?: number | null }>;
  rawInput?: unknown;
  approvedRoots: string[];
}): {
  warnings: string[];
  insideApprovedWorkspace: boolean;
  isDestructive: boolean;
} {
  const warnings: string[] = [];
  let insideApprovedWorkspace = true;
  let isDestructive = false;

  const candidatePaths: string[] = [];
  if (params.locations) {
    for (const loc of params.locations) {
      if (loc.path) candidatePaths.push(loc.path);
    }
  }

  if (params.rawInput && typeof params.rawInput === "object") {
    const record = params.rawInput as Record<string, unknown>;
    for (const key of ["Path", "path", "TargetFile", "targetFile", "cwd", "Cwd"]) {
      if (typeof record[key] === "string" && path.isAbsolute(record[key] as string)) {
        candidatePaths.push(record[key] as string);
      }
    }
  }

  for (const p of candidatePaths) {
    const check = checkWorkspacePath(p, params.approvedRoots);
    if (check.sensitive) {
      insideApprovedWorkspace = false;
      isDestructive = true;
      warnings.push(`Blocked sensitive file reference: ${p}`);
    } else if (!check.insideWorkspace) {
      insideApprovedWorkspace = false;
      warnings.push(`Path outside approved workspace: ${p}`);
    }
  }

  if (params.kind === "delete") {
    isDestructive = true;
    warnings.push("Tool requests file deletion.");
  }

  if (params.kind === "execute") {
    warnings.push("Tool requests shell/terminal command execution.");
  }

  const inputText =
    typeof params.rawInput === "string"
      ? params.rawInput
      : params.rawInput
        ? JSON.stringify(params.rawInput)
        : "";

  const combinedText = `${params.title ?? ""} ${params.toolName ?? ""} ${inputText}`;
  for (const rule of DESTRUCTIVE_PATTERNS) {
    if (rule.pattern.test(combinedText)) {
      isDestructive = true;
      warnings.push(rule.label);
    }
  }

  return {
    warnings: Array.from(new Set(warnings)),
    insideApprovedWorkspace,
    isDestructive
  };
}

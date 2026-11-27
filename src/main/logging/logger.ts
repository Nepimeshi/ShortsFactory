import fs from "node:fs";
import path from "node:path";
import type { LogEntry } from "../../shared/domainTypes.js";

export type LogLevel = "info" | "warn" | "error" | "debug";

const SECRET_PATTERNS: RegExp[] = [
  /GEMINI_API_KEY\s*=\s*\S+/gi,
  /ELEVENLABS_API_KEY\s*=\s*\S+/gi,
  /GOOGLE_TTS_API_KEY\s*=\s*\S+/gi,
  /xi-api-key["']?\s*[:=]\s*["']?[^\s"']+/gi,
  /sk_[0-9a-fA-F]{20,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /GOCSPX-[0-9A-Za-z\-_]{10,}/g,
  /ya29\.[0-9A-Za-z\-_]{16,}/g,
  /1\/\/[0-9A-Za-z\-_]{20,}/g,
  /"?(?:client_secret|refresh_token|access_token)"?\s*:\s*"[^"]+"/gi
];

export function sanitizeLogText(input: string): string {
  let out = input;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  return out;
}

export class AppLogger {
  private readonly logFilePath: string | null;
  private readonly maxFileBytes: number;
  private readonly maxArchives: number;
  private persistFn:
    | ((level: LogLevel, source: string, message: string, details: string | null) => LogEntry)
    | null = null;
  private readonly listeners = new Set<(entry: LogEntry) => void>();
  private fallbackId = 1;

  constructor(logDir?: string, maxFileBytes = 2 * 1024 * 1024, maxArchives = 3) {
    this.maxFileBytes = Math.max(64 * 1024, maxFileBytes);
    this.maxArchives = Math.max(1, maxArchives);
    if (logDir) {
      fs.mkdirSync(logDir, { recursive: true });
      this.logFilePath = path.join(logDir, "shortsfactory.log");
    } else {
      this.logFilePath = null;
    }
  }

  getLogFileInfo(): { path: string | null; sizeBytes: number } {
    if (!this.logFilePath || !fs.existsSync(this.logFilePath)) {
      return { path: this.logFilePath, sizeBytes: 0 };
    }
    try {
      return {
        path: this.logFilePath,
        sizeBytes: fs.statSync(this.logFilePath).size
      };
    } catch {
      return { path: this.logFilePath, sizeBytes: 0 };
    }
  }

  private rotateIfNeeded(): void {
    if (!this.logFilePath || !fs.existsSync(this.logFilePath)) return;
    try {
      const size = fs.statSync(this.logFilePath).size;
      if (size < this.maxFileBytes) return;

      for (let i = this.maxArchives - 1; i >= 1; i--) {
        const src = `${this.logFilePath}.${i}`;
        const dst = `${this.logFilePath}.${i + 1}`;
        if (fs.existsSync(src)) {
          fs.renameSync(src, dst);
        }
      }
      fs.renameSync(this.logFilePath, `${this.logFilePath}.1`);
    } catch {
      // Ignore rotation failure when file locked
    }
  }

  attachStore(
    fn: (level: LogLevel, source: string, message: string, details: string | null) => LogEntry
  ): void {
    this.persistFn = fn;
  }

  subscribe(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  log(level: LogLevel, source: string, message: string, details?: unknown): LogEntry {
    const safeMessage = sanitizeLogText(message);
    let safeDetails: string | null = null;
    if (details !== undefined && details !== null) {
      const raw =
        typeof details === "string"
          ? details
          : details instanceof Error
            ? `${details.name}: ${details.message}${details.stack ? `\n${details.stack}` : ""}`
            : JSON.stringify(details);
      safeDetails = sanitizeLogText(raw).slice(0, 4000);
    }

    const entry: LogEntry = this.persistFn
      ? this.persistFn(level, source, safeMessage, safeDetails)
      : {
          id: this.fallbackId++,
          level,
          source,
          message: safeMessage,
          details: safeDetails,
          createdAt: new Date().toISOString()
        };

    if (this.logFilePath) {
      const line = `[${entry.createdAt}] [${level.toUpperCase()}] [${source}] ${safeMessage}${
        safeDetails ? ` | ${safeDetails}` : ""
      }\n`;
      try {
        this.rotateIfNeeded();
        fs.appendFileSync(this.logFilePath, line, "utf8");
      } catch {
        // Ignore file write errors if disk is unavailable
      }
    }

    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        // Do not allow UI listener failures to break logging
      }
    }

    return entry;
  }

  info(source: string, message: string, details?: unknown): LogEntry {
    return this.log("info", source, message, details);
  }

  warn(source: string, message: string, details?: unknown): LogEntry {
    return this.log("warn", source, message, details);
  }

  error(source: string, message: string, details?: unknown): LogEntry {
    return this.log("error", source, message, details);
  }

  debug(source: string, message: string, details?: unknown): LogEntry {
    return this.log("debug", source, message, details);
  }
}

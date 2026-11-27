import fs from "node:fs";
import path from "node:path";

/**
 * Atomically writes text or binary content to a file using a same-directory temporary file
 * followed by fs.renameSync, preventing truncated JSON/reports on sudden power loss or crash.
 */
export function writeFileAtomic(
  targetPath: string,
  content: string | Buffer,
  options?: { encoding?: BufferEncoding; mode?: number }
): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );
  try {
    if (typeof content === "string") {
      fs.writeFileSync(tmpPath, content, {
        encoding: options?.encoding ?? "utf8",
        mode: options?.mode
      });
    } else {
      fs.writeFileSync(tmpPath, content, { mode: options?.mode });
    }
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function writeJsonAtomic(targetPath: string, value: unknown): void {
  writeFileAtomic(targetPath, JSON.stringify(value, null, 2), { encoding: "utf8" });
}

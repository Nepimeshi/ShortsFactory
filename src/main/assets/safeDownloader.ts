import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { resolveDefaultPythonPath } from "../system/platform.js";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface SafeDownloadOptions {
  url: string;
  destPath: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  fetchFn?: FetchLike;
  onProgress?: (downloadedBytes: number, totalBytes: number | null) => void;
}

export interface SafeDownloadResult {
  destPath: string;
  bytes: number;
  resumed: boolean;
}

export function assertSafeDownloadUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid download URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Blocked unsupported download protocol: ${parsed.protocol}`);
  }
  return parsed;
}

export function sanitizeSegment(raw: string, fallback = "asset"): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^\.+|\.+$/g, "")
    .replace(/^-+|-+$/g, "");
  return cleaned.slice(0, 96) || fallback;
}

/**
 * Safely downloads a file using a `.part` temporary file, supports HTTP Range resume
 * when a previous download was interrupted, validates byte limits, and commits atomically.
 */
export async function safeDownloadFile(options: SafeDownloadOptions): Promise<SafeDownloadResult> {
  const parsed = assertSafeDownloadUrl(options.url);
  const fetchImpl = options.fetchFn ?? fetch;
  const maxBytes = options.maxBytes ?? 512 * 1024 * 1024; // 512 MB safety ceiling
  const timeoutMs = options.timeoutMs ?? 90_000;

  fs.mkdirSync(path.dirname(options.destPath), { recursive: true });
  const partPath = `${options.destPath}.part`;

  let existingBytes = 0;
  if (fs.existsSync(partPath)) {
    const stat = fs.statSync(partPath);
    if (stat.isFile() && stat.size > 0) {
      existingBytes = stat.size;
    }
  }

  const headers: Record<string, string> = {
    ...(options.headers ?? {})
  };
  if (existingBytes > 0) {
    headers["Range"] = `bytes=${existingBytes}-`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(parsed.toString(), {
      method: "GET",
      headers,
      redirect: "follow",
      signal: controller.signal
    });

    if (!response.ok && response.status !== 206) {
      throw new Error(`Download failed with HTTP ${response.status} (${parsed.hostname})`);
    }

    const resumed = existingBytes > 0 && response.status === 206;
    if (existingBytes > 0 && !resumed) {
      // Server ignored Range header and sent full body; reset .part file
      existingBytes = 0;
      fs.rmSync(partPath, { force: true });
    }

    const contentLengthHeader = response.headers.get("content-length");
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : null;
    const totalExpected =
      contentLength !== null && Number.isFinite(contentLength)
        ? existingBytes + contentLength
        : null;

    if (totalExpected !== null && totalExpected > maxBytes) {
      throw new Error(`Download exceeds maximum allowed size (${totalExpected} > ${maxBytes} bytes).`);
    }

    let downloaded = existingBytes;
    const flags = resumed ? "a" : "w";

    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const fd = fs.openSync(partPath, flags);
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            downloaded += value.byteLength;
            if (downloaded > maxBytes) {
              throw new Error(`Download exceeded safety limit (${maxBytes} bytes).`);
            }
            fs.writeSync(fd, value);
            options.onProgress?.(downloaded, totalExpected);
          }
        }
      } finally {
        fs.closeSync(fd);
      }
    } else {
      const buf = Buffer.from(await response.arrayBuffer());
      downloaded += buf.byteLength;
      if (downloaded > maxBytes) {
        throw new Error(`Download exceeded safety limit (${maxBytes} bytes).`);
      }
      if (resumed) {
        fs.appendFileSync(partPath, buf);
      } else {
        fs.writeFileSync(partPath, buf);
      }
      options.onProgress?.(downloaded, totalExpected);
    }

    if (downloaded <= 0) {
      throw new Error("Downloaded file is empty (0 bytes).");
    }

    // Atomic commit
    fs.renameSync(partPath, options.destPath);
    return {
      destPath: options.destPath,
      bytes: downloaded,
      resumed
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface SafeExtractResult {
  extractedFiles: string[];
  totalUnpackedBytes: number;
}

/**
 * Safely extracts a ZIP archive into `targetDir` while preserving the original ZIP.
 * Strictly blocks:
 * - Path traversal (`..`, absolute paths, Windows drive prefixes)
 * - Symlinks inside ZIP archives
 * - Zip bombs (file count or unpacked byte ceiling)
 */
export function safeExtractZipArchive(params: {
  zipPath: string;
  targetDir: string;
  maxFiles?: number;
  maxUnpackedBytes?: number;
  pythonBinary?: string;
}): SafeExtractResult {
  const maxFiles = params.maxFiles ?? 500;
  const maxUnpackedBytes = params.maxUnpackedBytes ?? 512 * 1024 * 1024;
  const pythonBin = params.pythonBinary || resolveDefaultPythonPath();

  fs.mkdirSync(params.targetDir, { recursive: true });

  const pyScript = `
import json, os, stat, sys, zipfile

zip_path = sys.argv[1]
target_dir = os.path.realpath(sys.argv[2])
max_files = int(sys.argv[3])
max_bytes = int(sys.argv[4])

extracted = []
total_bytes = 0

with zipfile.ZipFile(zip_path, "r") as zf:
    infos = zf.infolist()
    if len(infos) > max_files:
        raise ValueError(f"Archive contains too many entries ({len(infos)} > {max_files})")
    for info in infos:
        name = info.filename
        if not name or name.startswith("/") or name.startswith("\\\\"):
            raise ValueError(f"Unsafe absolute archive path blocked: {name}")
        if ":" in name.split("/")[0]:
            raise ValueError(f"Unsafe drive-prefixed archive path blocked: {name}")
        norm_parts = name.replace("\\\\", "/").split("/")
        if any(part == ".." for part in norm_parts):
            raise ValueError(f"ZIP path traversal blocked: {name}")
        # Block symlinks stored via Unix external_attr
        mode = (info.external_attr >> 16) & 0o170000
        if mode == stat.S_IFLNK:
            raise ValueError(f"Symlink entry blocked in archive: {name}")
        total_bytes += info.file_size
        if total_bytes > max_bytes:
            raise ValueError(f"Archive unpacked size exceeds safety limit ({total_bytes} > {max_bytes})")

    for info in infos:
        if info.is_dir():
            continue
        rel = os.path.normpath(info.filename.replace("\\\\", "/"))
        dest = os.path.realpath(os.path.join(target_dir, rel))
        if not (dest == target_dir or dest.startswith(target_dir + os.sep)):
            raise ValueError(f"Resolved archive path escapes target directory: {info.filename}")
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with zf.open(info, "r") as src, open(dest, "wb") as dst:
            while True:
                chunk = src.read(65536)
                if not chunk:
                    break
                dst.write(chunk)
        extracted.append(dest)

print(json.dumps({"extractedFiles": extracted, "totalUnpackedBytes": total_bytes}))
`;

  try {
    const stdout = execFileSync(
      pythonBin,
      ["-c", pyScript, params.zipPath, params.targetDir, String(maxFiles), String(maxUnpackedBytes)],
      { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }
    );
    return JSON.parse(stdout.trim()) as SafeExtractResult;
  } catch (err) {
    const stderr =
      err && typeof err === "object" && "stderr" in err
        ? String((err as { stderr?: unknown }).stderr ?? "")
        : "";
    throw new Error(
      `Safe ZIP extraction failed: ${stderr.trim() || (err instanceof Error ? err.message : String(err))}`
    );
  }
}

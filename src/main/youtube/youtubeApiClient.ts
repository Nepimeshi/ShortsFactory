import fs from "node:fs";
import path from "node:path";
import type { YoutubePrivacyStatus } from "../../shared/domainTypes.js";
import { readImageDimensions } from "../automation/qualityValidator.js";
import type { FetchLike } from "./oauthClient.js";
import { YOUTUBE_API_BASE_URL, YOUTUBE_UPLOAD_BASE_URL } from "./types.js";

export class YoutubeApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly reason: string | null,
    public readonly isAuthError: boolean,
    public readonly isQuotaError: boolean,
    public readonly isRetryable: boolean
  ) {
    super(message);
    this.name = "YoutubeApiError";
  }
}

export interface YoutubeVideoInsertPayload {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacyStatus: YoutubePrivacyStatus;
  publishAt: string | null;
  madeForKids: boolean;
}

export interface YoutubeVideoResource {
  id: string;
  processingStatus?: string | null;
  privacyStatus?: string | null;
  uploadStatus?: string | null;
}

export interface YoutubeApiClientDeps {
  fetchFn?: FetchLike;
  chunkBytes?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}

const DEFAULT_CHUNK_BYTES = 4 * 1024 * 1024;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseGoogleApiError(resp: Response, context: string): Promise<YoutubeApiError> {
  let message = `${context} failed (HTTP ${resp.status})`;
  let reason: string | null = null;
  try {
    const body = (await resp.json()) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    if (body.error?.message) {
      message = `${context}: ${body.error.message}`;
    }
    reason = body.error?.errors?.[0]?.reason ?? null;
  } catch {
    // ignore unparseable error body
  }

  const isAuthError = resp.status === 401 || reason === "authError" || reason === "unauthorized";
  const isQuotaError =
    reason === "quotaExceeded" ||
    reason === "dailyLimitExceeded" ||
    reason === "uploadLimitExceeded" ||
    (resp.status === 403 && reason !== null && reason.toLowerCase().includes("limit"));
  const isRetryable =
    !isAuthError &&
    !isQuotaError &&
    (resp.status === 429 || resp.status >= 500 || resp.status === 408);

  return new YoutubeApiError(message, resp.status, reason, isAuthError, isQuotaError, isRetryable);
}

/**
 * Low-level official YouTube Data API v3 HTTP client implementing:
 * - Resumable video upload initialization & Content-Range resume/progress
 * - Exponential backoff for transient failures
 * - Video processing polling (videos.list)
 * - Custom thumbnail uploads (thumbnails.set)
 */
export class YoutubeDataApiClient {
  private readonly fetchFn: FetchLike;
  private readonly chunkBytes: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(deps: YoutubeApiClientDeps = {}) {
    this.fetchFn = deps.fetchFn ?? fetch;
    this.chunkBytes = Math.max(256 * 1024, deps.chunkBytes ?? DEFAULT_CHUNK_BYTES);
    this.maxRetries = Math.max(0, deps.maxRetries ?? 3);
    this.retryBaseDelayMs = Math.max(0, deps.retryBaseDelayMs ?? 1500);
    this.sleepFn = deps.sleepFn ?? defaultSleep;
  }

  async initiateResumableUpload(params: {
    getAccessToken: () => Promise<string>;
    totalBytes: number;
    mimeType: string;
    payload: YoutubeVideoInsertPayload;
  }): Promise<string> {
    const body = {
      snippet: {
        title: params.payload.title,
        description: params.payload.description,
        tags: params.payload.tags,
        categoryId: params.payload.categoryId
      },
      status: {
        privacyStatus: params.payload.privacyStatus,
        selfDeclaredMadeForKids: params.payload.madeForKids,
        ...(params.payload.publishAt ? { publishAt: params.payload.publishAt } : {})
      }
    };

    const resp = await this.withRetry(async () => {
      const token = await params.getAccessToken();
      return this.fetchFn(
        `${YOUTUBE_UPLOAD_BASE_URL}/videos?uploadType=resumable&part=snippet,status`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": String(params.totalBytes),
            "X-Upload-Content-Type": params.mimeType
          },
          body: JSON.stringify(body)
        }
      );
    }, "YouTube resumable upload initialization");

    const location = resp.headers.get("location") || resp.headers.get("Location");
    if (!location) {
      throw new Error("YouTube resumable upload did not return a Location session URI.");
    }
    return location;
  }

  async queryResumableOffset(params: {
    sessionUri: string;
    totalBytes: number;
  }): Promise<{ uploadedBytes: number; completedVideo: YoutubeVideoResource | null }> {
    const resp = await this.fetchFn(params.sessionUri, {
      method: "PUT",
      headers: {
        "Content-Range": `bytes */${params.totalBytes}`
      }
    });

    if (resp.status === 200 || resp.status === 201) {
      const parsed = (await resp.json()) as { id?: string };
      return {
        uploadedBytes: params.totalBytes,
        completedVideo: parsed.id ? { id: parsed.id } : null
      };
    }

    if (resp.status === 308) {
      const rangeHeader = resp.headers.get("range") || resp.headers.get("Range");
      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=0-(\d+)/i);
        if (match && match[1]) {
          return {
            uploadedBytes: Number.parseInt(match[1], 10) + 1,
            completedVideo: null
          };
        }
      }
      return { uploadedBytes: 0, completedVideo: null };
    }

    if (resp.status === 404 || resp.status === 410) {
      // Session expired remotely; caller should start a fresh session
      return { uploadedBytes: -1, completedVideo: null };
    }

    throw await parseGoogleApiError(resp, "YouTube resumable offset check");
  }

  async uploadFileChunks(params: {
    filePath: string;
    mimeType: string;
    sessionUri: string;
    startByte: number;
    totalBytes: number;
    onProgress: (uploadedBytes: number, totalBytes: number) => void;
    shouldCancel?: () => boolean;
  }): Promise<YoutubeVideoResource> {
    let offset = Math.max(0, params.startByte);
    const fd = fs.openSync(params.filePath, "r");

    try {
      while (offset < params.totalBytes) {
        if (params.shouldCancel?.()) {
          throw new Error("YouTube upload cancelled.");
        }

        const chunkSize = Math.min(this.chunkBytes, params.totalBytes - offset);
        const buffer = Buffer.allocUnsafe(chunkSize);
        const bytesRead = fs.readSync(fd, buffer, 0, chunkSize, offset);
        const slice = bytesRead === chunkSize ? buffer : buffer.subarray(0, bytesRead);
        const endByte = offset + slice.length - 1;

        const resp = await this.withRetry(async () => {
          return this.fetchFn(params.sessionUri, {
            method: "PUT",
            headers: {
              "Content-Length": String(slice.length),
              "Content-Range": `bytes ${offset}-${endByte}/${params.totalBytes}`,
              "Content-Type": params.mimeType
            },
            body: new Uint8Array(slice)
          });
        }, "YouTube video chunk upload");

        if (resp.status === 200 || resp.status === 201) {
          const data = (await resp.json()) as {
            id?: string;
            status?: { privacyStatus?: string; uploadStatus?: string };
          };
          if (!data.id) {
            throw new Error("YouTube finished upload without returning a video ID.");
          }
          params.onProgress(params.totalBytes, params.totalBytes);
          return {
            id: data.id,
            privacyStatus: data.status?.privacyStatus ?? null,
            uploadStatus: data.status?.uploadStatus ?? null
          };
        }

        if (resp.status === 308) {
          const rangeHeader = resp.headers.get("range") || resp.headers.get("Range");
          if (rangeHeader) {
            const match = rangeHeader.match(/bytes=0-(\d+)/i);
            if (match && match[1]) {
              offset = Number.parseInt(match[1], 10) + 1;
            } else {
              offset = endByte + 1;
            }
          } else {
            offset = endByte + 1;
          }
          params.onProgress(offset, params.totalBytes);
          continue;
        }

        throw await parseGoogleApiError(resp, "YouTube video chunk upload");
      }

      throw new Error("Upload loop ended before YouTube returned final video resource.");
    } finally {
      fs.closeSync(fd);
    }
  }

  async getVideoProcessingStatus(params: {
    getAccessToken: () => Promise<string>;
    videoId: string;
  }): Promise<YoutubeVideoResource | null> {
    const resp = await this.withRetry(async () => {
      const token = await params.getAccessToken();
      return this.fetchFn(
        `${YOUTUBE_API_BASE_URL}/videos?part=status,processingDetails&id=${encodeURIComponent(
          params.videoId
        )}`,
        {
          headers: { Authorization: `Bearer ${token}` }
        }
      );
    }, "YouTube video processing poll");

    const data = (await resp.json()) as {
      items?: Array<{
        id: string;
        status?: { uploadStatus?: string; privacyStatus?: string };
        processingDetails?: { processingStatus?: string };
      }>;
    };
    const item = data.items?.[0];
    if (!item) return null;
    return {
      id: item.id,
      processingStatus: item.processingDetails?.processingStatus ?? null,
      uploadStatus: item.status?.uploadStatus ?? null,
      privacyStatus: item.status?.privacyStatus ?? null
    };
  }

  async uploadThumbnail(params: {
    getAccessToken: () => Promise<string>;
    videoId: string;
    thumbnailPath: string;
  }): Promise<void> {
    if (!fs.existsSync(params.thumbnailPath)) {
      throw new Error(`Thumbnail file not found: ${params.thumbnailPath}`);
    }
    const stat = fs.statSync(params.thumbnailPath);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error("Thumbnail file is empty.");
    }
    if (stat.size > 2 * 1024 * 1024) {
      throw new Error(
        `Thumbnail file (${(stat.size / (1024 * 1024)).toFixed(2)} MB) exceeds YouTube 2 MB limit.`
      );
    }
    const ext = path.extname(params.thumbnailPath).toLowerCase();
    if (ext !== ".jpg" && ext !== ".jpeg" && ext !== ".png") {
      throw new Error(`Unsupported thumbnail format "${ext}". Use JPEG (.jpg) or PNG (.png).`);
    }
    const dims = readImageDimensions(params.thumbnailPath);
    if (!dims || dims.width < 320 || dims.height < 180) {
      throw new Error("Thumbnail image header is invalid or below minimum dimensions.");
    }

    const mimeType = ext === ".png" ? "image/png" : "image/jpeg";
    const imageBytes = fs.readFileSync(params.thumbnailPath);

    await this.withRetry(async () => {
      const token = await params.getAccessToken();
      return this.fetchFn(
        `${YOUTUBE_UPLOAD_BASE_URL}/thumbnails/set?videoId=${encodeURIComponent(
          params.videoId
        )}&uploadType=media`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": mimeType,
            "Content-Length": String(imageBytes.length)
          },
          body: new Uint8Array(imageBytes)
        }
      );
    }, "YouTube thumbnails.set");
  }

  private async withRetry(
    op: () => Promise<Response>,
    context: string
  ): Promise<Response> {
    let attempt = 0;
    while (true) {
      try {
        const resp = await op();
        if (resp.ok || resp.status === 308) {
          return resp;
        }
        const apiErr = await parseGoogleApiError(resp, context);
        if (!apiErr.isRetryable || attempt >= this.maxRetries) {
          throw apiErr;
        }
        const delay =
          this.retryBaseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
        attempt += 1;
        await this.sleepFn(delay);
      } catch (err) {
        if (err instanceof YoutubeApiError) {
          throw err;
        }
        if (attempt >= this.maxRetries) {
          throw new YoutubeApiError(
            `${context} network error: ${err instanceof Error ? err.message : String(err)}`,
            0,
            "networkError",
            false,
            false,
            true
          );
        }
        const delay =
          this.retryBaseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
        attempt += 1;
        await this.sleepFn(delay);
      }
    }
  }
}

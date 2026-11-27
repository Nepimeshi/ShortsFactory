import fs from "node:fs";
import path from "node:path";
import type { YoutubeOAuthConfigStatus } from "../../shared/domainTypes.js";
import type { AppLogger } from "../logging/logger.js";
import { formatSafeStorageBackendName } from "../system/platform.js";
import type { SafeStorageLike } from "../tts/credentialStore.js";
import type { YoutubeOAuthClientCredentials, YoutubeOAuthTokens } from "./types.js";

interface StoredYoutubeSecrets {
  oauthClient?: YoutubeOAuthClientCredentials;
  tokens?: YoutubeOAuthTokens;
}

function maskClientId(clientId: string | null): string | null {
  if (!clientId) return null;
  const trimmed = clientId.trim();
  if (trimmed.length <= 16) return "••••";
  return `${trimmed.slice(0, 8)}••••${trimmed.slice(-14)}`;
}

export function parseDesktopOAuthClientJson(rawJson: string): YoutubeOAuthClientCredentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Invalid OAuth client file: expected valid JSON.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid OAuth client JSON structure.");
  }

  const record = parsed as Record<string, unknown>;
  const root =
    (record.installed as Record<string, unknown> | undefined) ??
    (record.web as Record<string, unknown> | undefined) ??
    record;

  if (record.web && !record.installed) {
    throw new Error(
      "Google OAuth credentials appear to be a 'Web application' client. Shorts Factory requires an 'installed' (Desktop app) OAuth client JSON."
    );
  }

  const clientId = typeof root.client_id === "string" ? root.client_id.trim() : "";
  if (!clientId) {
    throw new Error("OAuth client JSON is missing installed.client_id.");
  }

  const clientSecret =
    typeof root.client_secret === "string" && root.client_secret.trim().length > 0
      ? root.client_secret.trim()
      : null;
  const projectId =
    typeof root.project_id === "string" && root.project_id.trim().length > 0
      ? root.project_id.trim()
      : null;
  const redirectUris = Array.isArray(root.redirect_uris)
    ? root.redirect_uris.filter((u): u is string => typeof u === "string")
    : ["http://localhost"];

  return {
    clientId,
    clientSecret,
    projectId,
    redirectUris
  };
}

/**
 * Encrypts imported Google OAuth Desktop credentials and OAuth tokens using Electron safeStorage,
 * keeping sensitive values out of SQLite, logs, and renderer state.
 */
export class YoutubeCredentialStore {
  private readonly storePath: string;
  private sessionSecrets: StoredYoutubeSecrets = {};

  constructor(
    userDataDir: string,
    private readonly safeStorageImpl: SafeStorageLike | null,
    private readonly logger: AppLogger
  ) {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.storePath = path.join(userDataDir, "youtube-credentials.enc.json");
  }

  isPersistentEncryptionAvailable(): boolean {
    try {
      return Boolean(this.safeStorageImpl && this.safeStorageImpl.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  getStorageBackendName(): string {
    const persistent = this.isPersistentEncryptionAvailable();
    if (!persistent) {
      return "session-only";
    }
    try {
      const raw = this.safeStorageImpl?.getSelectedStorageBackend?.();
      return formatSafeStorageBackendName(raw, true, "session-only");
    } catch {
      return formatSafeStorageBackendName(null, true, "session-only");
    }
  }

  importOAuthClient(rawJson: string, sessionOnly = false): YoutubeOAuthConfigStatus {
    const client = parseDesktopOAuthClientJson(rawJson);
    const current = this.readSecrets();
    const updated: StoredYoutubeSecrets = {
      ...current,
      oauthClient: client
    };
    this.writeSecrets(updated, sessionOnly);
    this.logger.info(
      "youtube:auth",
      `Imported Google OAuth Desktop client (project=${client.projectId ?? "unspecified"})`
    );
    return this.getStatus();
  }

  clearOAuthClient(): YoutubeOAuthConfigStatus {
    this.sessionSecrets = {};
    if (fs.existsSync(this.storePath)) {
      fs.unlinkSync(this.storePath);
    }
    this.logger.info("youtube:auth", "Cleared stored Google OAuth client and tokens");
    return this.getStatus();
  }

  saveTokens(tokens: YoutubeOAuthTokens, sessionOnly = false): void {
    const current = this.readSecrets();
    const merged: StoredYoutubeSecrets = {
      ...current,
      tokens: {
        ...tokens,
        refreshToken: tokens.refreshToken ?? current.tokens?.refreshToken ?? null
      }
    };
    this.writeSecrets(merged, sessionOnly);
    this.logger.info("youtube:auth", "Updated encrypted YouTube OAuth session tokens");
  }

  clearTokens(): void {
    const current = this.readSecrets();
    const updated: StoredYoutubeSecrets = {
      oauthClient: current.oauthClient
    };
    const wasSessionOnly = Boolean(this.sessionSecrets.oauthClient || this.sessionSecrets.tokens);
    this.writeSecrets(updated, wasSessionOnly && !this.isPersistentEncryptionAvailable());
    this.logger.info("youtube:auth", "Cleared stored YouTube OAuth tokens");
  }

  getOAuthClient(): YoutubeOAuthClientCredentials | null {
    return this.readSecrets().oauthClient ?? null;
  }

  getTokens(): YoutubeOAuthTokens | null {
    return this.readSecrets().tokens ?? null;
  }

  getStatus(): YoutubeOAuthConfigStatus {
    const persistent = this.isPersistentEncryptionAvailable();
    const secrets = this.readSecrets();
    const hasSession = Boolean(this.sessionSecrets.oauthClient || this.sessionSecrets.tokens);
    const source = secrets.oauthClient
      ? hasSession && !persistent
        ? "session"
        : persistent && fs.existsSync(this.storePath)
          ? "keychain"
          : hasSession
            ? "session"
            : "none"
      : "none";

    return {
      configured: Boolean(secrets.oauthClient?.clientId),
      projectId: secrets.oauthClient?.projectId ?? null,
      clientIdHint: maskClientId(secrets.oauthClient?.clientId ?? null),
      storageBackend: this.getStorageBackendName(),
      persistentStorageAvailable: persistent,
      hasTokens: Boolean(secrets.tokens?.refreshToken || secrets.tokens?.accessToken),
      source
    };
  }

  private readSecrets(): StoredYoutubeSecrets {
    if (this.sessionSecrets.oauthClient || this.sessionSecrets.tokens) {
      return this.sessionSecrets;
    }
    if (!this.isPersistentEncryptionAvailable() || !fs.existsSync(this.storePath)) {
      return {};
    }
    try {
      const payload = JSON.parse(fs.readFileSync(this.storePath, "utf8")) as {
        encryptedPayload?: string;
      };
      if (!payload.encryptedPayload) return {};
      const decrypted = this.safeStorageImpl!.decryptString(
        Buffer.from(payload.encryptedPayload, "base64")
      );
      return JSON.parse(decrypted) as StoredYoutubeSecrets;
    } catch (err) {
      this.logger.warn(
        "youtube:auth",
        "Failed to decrypt YouTube credentials from secure storage",
        err instanceof Error ? err.message : String(err)
      );
      return {};
    }
  }

  private writeSecrets(secrets: StoredYoutubeSecrets, sessionOnly: boolean): void {
    if (sessionOnly || !this.isPersistentEncryptionAvailable()) {
      this.sessionSecrets = secrets;
      return;
    }
    this.sessionSecrets = {};
    const encryptedPayload = this.safeStorageImpl!.encryptString(
      JSON.stringify(secrets)
    ).toString("base64");
    fs.writeFileSync(
      this.storePath,
      JSON.stringify({ schemaVersion: "8.0.0", encryptedPayload }, null, 2),
      { encoding: "utf8", mode: 0o600 }
    );
  }
}

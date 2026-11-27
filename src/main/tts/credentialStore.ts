import fs from "node:fs";
import path from "node:path";
import type {
  TtsCredentialSource,
  TtsProviderCredentialStatus,
  TtsProviderId
} from "../../shared/domainTypes.js";
import type { AppLogger } from "../logging/logger.js";
import { formatSafeStorageBackendName } from "../system/platform.js";
import type { ProviderCredential } from "./types.js";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
  getSelectedStorageBackend?(): string;
}

interface StoredSecretMap {
  [providerId: string]: string; // base64 encrypted payload
}

function maskSecretHint(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return "empty";
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { client_email?: string; project_id?: string };
      if (parsed.client_email) {
        return `Service Account (${parsed.client_email})`;
      }
      if (parsed.project_id) {
        return `Service Account (${parsed.project_id})`;
      }
    } catch {
      return "JSON credential";
    }
  }
  if (trimmed.length <= 8) return "••••";
  return `••••${trimmed.slice(-4)}`;
}

export class TtsCredentialStore {
  private readonly storePath: string;
  private readonly sessionSecrets = new Map<TtsProviderId, string>();

  constructor(
    userDataDir: string,
    private readonly safeStorageImpl: SafeStorageLike | null,
    private readonly logger: AppLogger
  ) {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.storePath = path.join(userDataDir, "tts-credentials.enc.json");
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
      return "session-or-env-only";
    }
    try {
      const raw = this.safeStorageImpl?.getSelectedStorageBackend?.();
      return formatSafeStorageBackendName(raw, true, "session-or-env-only");
    } catch {
      return formatSafeStorageBackendName(null, true, "session-or-env-only");
    }
  }

  saveCredential(
    providerId: TtsProviderId,
    secret: string,
    sessionOnly = false
  ): TtsProviderCredentialStatus {
    const cleaned = secret.trim();
    if (!cleaned) {
      throw new Error("Credential value cannot be empty.");
    }

    if (sessionOnly || !this.isPersistentEncryptionAvailable()) {
      this.sessionSecrets.set(providerId, cleaned);
      this.logger.info(
        "tts:credentials",
        `Stored ${providerId} credential in memory for current session only`
      );
      return this.getStatus(providerId);
    }

    const encrypted = this.safeStorageImpl!.encryptString(cleaned).toString("base64");
    const map = this.readEncryptedMap();
    map[providerId] = encrypted;
    this.writeEncryptedMap(map);
    this.sessionSecrets.delete(providerId);

    this.logger.info(
      "tts:credentials",
      `Saved ${providerId} credential to OS secure storage (${this.getStorageBackendName()})`
    );
    return this.getStatus(providerId);
  }

  clearCredential(providerId: TtsProviderId): TtsProviderCredentialStatus {
    this.sessionSecrets.delete(providerId);
    const map = this.readEncryptedMap();
    if (providerId in map) {
      delete map[providerId];
      this.writeEncryptedMap(map);
    }
    this.logger.info("tts:credentials", `Cleared stored credential for ${providerId}`);
    return this.getStatus(providerId);
  }

  getCredential(providerId: TtsProviderId): {
    credential: ProviderCredential | null;
    source: TtsCredentialSource;
  } {
    const sessionVal = this.sessionSecrets.get(providerId);
    if (sessionVal) {
      return {
        credential: { providerId, secret: sessionVal },
        source: "session"
      };
    }

    if (this.isPersistentEncryptionAvailable()) {
      const map = this.readEncryptedMap();
      const b64 = map[providerId];
      if (b64) {
        try {
          const decrypted = this.safeStorageImpl!.decryptString(Buffer.from(b64, "base64"));
          if (decrypted.trim()) {
            return {
              credential: { providerId, secret: decrypted.trim() },
              source: "keychain"
            };
          }
        } catch (err) {
          this.logger.warn(
            "tts:credentials",
            `Failed to decrypt ${providerId} credential from OS keychain`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    }

    const envVal = this.readEnvCredential(providerId);
    if (envVal) {
      return {
        credential: { providerId, secret: envVal },
        source: "env"
      };
    }

    return { credential: null, source: "none" };
  }

  getStatus(providerId: TtsProviderId): TtsProviderCredentialStatus {
    const displayName =
      providerId === "elevenlabs" ? "ElevenLabs" : "Google Cloud Text-to-Speech";
    const { credential, source } = this.getCredential(providerId);
    return {
      providerId,
      displayName,
      configured: Boolean(credential),
      source,
      storageBackend: this.getStorageBackendName(),
      persistentStorageAvailable: this.isPersistentEncryptionAvailable(),
      hint: credential ? maskSecretHint(credential.secret) : null
    };
  }

  listStatuses(): TtsProviderCredentialStatus[] {
    return [this.getStatus("elevenlabs"), this.getStatus("google_cloud")];
  }

  private readEnvCredential(providerId: TtsProviderId): string | null {
    if (providerId === "elevenlabs") {
      return process.env.ELEVENLABS_API_KEY?.trim() || null;
    }
    if (process.env.GOOGLE_TTS_API_KEY?.trim()) {
      return process.env.GOOGLE_TTS_API_KEY.trim();
    }
    const gacPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
    if (gacPath && fs.existsSync(gacPath)) {
      try {
        return fs.readFileSync(gacPath, "utf8").trim();
      } catch {
        return null;
      }
    }
    return null;
  }

  private readEncryptedMap(): StoredSecretMap {
    if (!fs.existsSync(this.storePath)) {
      return {};
    }
    try {
      return JSON.parse(fs.readFileSync(this.storePath, "utf8")) as StoredSecretMap;
    } catch {
      return {};
    }
  }

  private writeEncryptedMap(map: StoredSecretMap): void {
    fs.writeFileSync(this.storePath, JSON.stringify(map, null, 2), {
      encoding: "utf8",
      mode: 0o600
    });
  }
}

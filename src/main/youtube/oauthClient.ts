import crypto from "node:crypto";
import http from "node:http";
import type { YoutubeAccountInfo } from "../../shared/domainTypes.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";
import type { YoutubeCredentialStore } from "./credentialStore.js";
import {
  YOUTUBE_API_BASE_URL,
  YOUTUBE_OAUTH_AUTH_URL,
  YOUTUBE_OAUTH_REVOKE_URL,
  YOUTUBE_OAUTH_TOKEN_URL,
  YOUTUBE_REQUIRED_SCOPES,
  type YoutubeOAuthTokens
} from "./types.js";

export type FetchLike = typeof fetch;

export interface YoutubeOAuthClientDeps {
  db: ShortsDatabase;
  credentialStore: YoutubeCredentialStore;
  logger: AppLogger;
  openExternal: (url: string) => Promise<void>;
  fetchFn?: FetchLike;
  authTimeoutMs?: number;
}

export class YoutubeAuthError extends Error {
  constructor(
    message: string,
    public readonly kind: "missing_config" | "cancelled" | "expired" | "revoked" | "network"
  ) {
    super(message);
    this.name = "YoutubeAuthError";
  }
}

function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64UrlEncode(crypto.randomBytes(48));
  const codeChallenge = base64UrlEncode(
    crypto.createHash("sha256").update(codeVerifier).digest()
  );
  return { codeVerifier, codeChallenge };
}

/**
 * Implements Google's official OAuth 2.0 Installed-App loopback flow with state & PKCE,
 * token refresh, revocation handling, and channel lookup via YouTube Data API v3.
 */
export class YoutubeOAuthClient {
  private readonly fetchFn: FetchLike;
  private readonly authTimeoutMs: number;

  constructor(private readonly deps: YoutubeOAuthClientDeps) {
    this.fetchFn = deps.fetchFn ?? fetch;
    this.authTimeoutMs = deps.authTimeoutMs ?? 180_000;
  }

  async connectInteractive(): Promise<YoutubeAccountInfo> {
    const client = this.deps.credentialStore.getOAuthClient();
    if (!client) {
      throw new YoutubeAuthError(
        "Import your Google OAuth Desktop client JSON before connecting a YouTube account.",
        "missing_config"
      );
    }

    const state = base64UrlEncode(crypto.randomBytes(24));
    const { codeVerifier, codeChallenge } = createPkcePair();

    const { port, codePromise, closeServer } = await this.startLoopbackListener(state);
    const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;

    const authUrl = new URL(YOUTUBE_OAUTH_AUTH_URL);
    authUrl.searchParams.set("client_id", client.clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", YOUTUBE_REQUIRED_SCOPES.join(" "));
    authUrl.searchParams.set("access_type", "offline");
    authUrl.searchParams.set("prompt", "consent");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    let code: string;
    try {
      await this.deps.openExternal(authUrl.toString());
      this.deps.logger.info("youtube:oauth", "Opened system browser for Google OAuth consent");
      code = await codePromise;
    } finally {
      closeServer();
    }

    const tokenBody = new URLSearchParams({
      code,
      client_id: client.clientId,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: codeVerifier
    });
    if (client.clientSecret) {
      tokenBody.set("client_secret", client.clientSecret);
    }

    const tokenResp = await this.fetchFn(YOUTUBE_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenBody.toString()
    });

    const tokenJson = (await tokenResp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!tokenResp.ok || typeof tokenJson.access_token !== "string") {
      const errMsg =
        typeof tokenJson.error_description === "string"
          ? tokenJson.error_description
          : typeof tokenJson.error === "string"
            ? tokenJson.error
            : `OAuth token exchange failed (HTTP ${tokenResp.status}).`;
      throw new YoutubeAuthError(errMsg, "revoked");
    }

    const expiresInSec = Number(tokenJson.expires_in ?? 3600);
    const tokens: YoutubeOAuthTokens = {
      accessToken: tokenJson.access_token,
      refreshToken:
        typeof tokenJson.refresh_token === "string" ? tokenJson.refresh_token : null,
      expiresAt: new Date(Date.now() + Math.max(60, expiresInSec) * 1000).toISOString(),
      scope:
        typeof tokenJson.scope === "string"
          ? tokenJson.scope
          : YOUTUBE_REQUIRED_SCOPES.join(" "),
      tokenType:
        typeof tokenJson.token_type === "string" ? tokenJson.token_type : "Bearer"
    };
    this.deps.credentialStore.saveTokens(tokens);

    return this.fetchAndPersistChannelInfo(tokens.accessToken);
  }

  async ensureValidAccessToken(): Promise<string> {
    const tokens = this.deps.credentialStore.getTokens();
    if (!tokens) {
      this.markAccountError("expired", "No active YouTube OAuth session. Reconnect your account.");
      throw new YoutubeAuthError(
        "YouTube account is not connected. Connect your account first.",
        "expired"
      );
    }

    const expiresMs = Date.parse(tokens.expiresAt);
    if (Number.isFinite(expiresMs) && expiresMs - Date.now() > 60_000 && tokens.accessToken) {
      return tokens.accessToken;
    }

    return this.refreshAccessToken();
  }

  async refreshAccessToken(): Promise<string> {
    const client = this.deps.credentialStore.getOAuthClient();
    const tokens = this.deps.credentialStore.getTokens();

    if (!client || !tokens?.refreshToken) {
      this.markAccountError(
        "expired",
        "Access token expired and no refresh token is available. Reconnect your account."
      );
      throw new YoutubeAuthError(
        "Session expired and cannot refresh without reconnect.",
        "expired"
      );
    }

    const body = new URLSearchParams({
      client_id: client.clientId,
      grant_type: "refresh_token",
      refresh_token: tokens.refreshToken
    });
    if (client.clientSecret) {
      body.set("client_secret", client.clientSecret);
    }

    let resp: Response;
    try {
      resp = await this.fetchFn(YOUTUBE_OAUTH_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString()
      });
    } catch (err) {
      throw new YoutubeAuthError(
        `Network failure refreshing YouTube OAuth token: ${
          err instanceof Error ? err.message : String(err)
        }`,
        "network"
      );
    }

    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok || typeof json.access_token !== "string") {
      const errorCode = typeof json.error === "string" ? json.error : "";
      const isRevoked =
        errorCode === "invalid_grant" ||
        errorCode === "unauthorized_client" ||
        resp.status === 400 ||
        resp.status === 401;
      const reasonMsg =
        typeof json.error_description === "string"
          ? json.error_description
          : `Google rejected token refresh (${errorCode || `HTTP ${resp.status}`}).`;

      this.markAccountError(isRevoked ? "revoked" : "expired", reasonMsg);
      throw new YoutubeAuthError(reasonMsg, isRevoked ? "revoked" : "expired");
    }

    const expiresInSec = Number(json.expires_in ?? 3600);
    const updated: YoutubeOAuthTokens = {
      accessToken: json.access_token,
      refreshToken:
        typeof json.refresh_token === "string"
          ? json.refresh_token
          : tokens.refreshToken,
      expiresAt: new Date(Date.now() + Math.max(60, expiresInSec) * 1000).toISOString(),
      scope: typeof json.scope === "string" ? json.scope : tokens.scope,
      tokenType: typeof json.token_type === "string" ? json.token_type : "Bearer"
    };
    this.deps.credentialStore.saveTokens(updated);

    const existing = this.deps.db.getActiveYoutubeAccount();
    if (existing) {
      this.deps.db.upsertYoutubeAccount({
        ...existing,
        authStatus: "connected",
        lastError: null,
        updatedAt: new Date().toISOString()
      });
    }
    return updated.accessToken;
  }

  async fetchAndPersistChannelInfo(explicitToken?: string): Promise<YoutubeAccountInfo> {
    const accessToken = explicitToken ?? (await this.ensureValidAccessToken());
    const url = `${YOUTUBE_API_BASE_URL}/channels?part=snippet,statistics&mine=true`;
    const resp = await this.fetchFn(url, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (resp.status === 401) {
      this.markAccountError("expired", "Google rejected access token while loading channel.");
      throw new YoutubeAuthError("YouTube access token is no longer valid.", "expired");
    }
    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      throw new Error(`Failed to fetch YouTube channel (HTTP ${resp.status}): ${errText}`);
    }

    const data = (await resp.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          title?: string;
          customUrl?: string;
          thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
        };
        statistics?: {
          subscriberCount?: string;
          videoCount?: string;
        };
      }>;
    };

    const first = data.items?.[0];
    if (!first) {
      throw new Error(
        "Authenticated Google account has no active YouTube channel created yet."
      );
    }

    const now = new Date().toISOString();
    const existing = this.deps.db.getActiveYoutubeAccount();
    const account: YoutubeAccountInfo = {
      id: "primary-youtube-account",
      channelId: first.id,
      channelTitle: first.snippet?.title?.trim() || "YouTube Channel",
      customUrl: first.snippet?.customUrl ?? null,
      thumbnailUrl:
        first.snippet?.thumbnails?.medium?.url ??
        first.snippet?.thumbnails?.default?.url ??
        null,
      subscriberCount: first.statistics?.subscriberCount ?? null,
      videoCount: first.statistics?.videoCount ?? null,
      authStatus: "connected",
      lastError: null,
      connectedAt: existing?.connectedAt ?? now,
      updatedAt: now
    };
    this.deps.db.upsertYoutubeAccount(account);
    this.deps.logger.info(
      "youtube:oauth",
      `Connected YouTube channel "${account.channelTitle}" (${account.channelId})`
    );
    return account;
  }

  async disconnect(): Promise<void> {
    const tokens = this.deps.credentialStore.getTokens();
    const tokenToRevoke = tokens?.refreshToken || tokens?.accessToken;
    if (tokenToRevoke) {
      try {
        await this.fetchFn(
          `${YOUTUBE_OAUTH_REVOKE_URL}?token=${encodeURIComponent(tokenToRevoke)}`,
          { method: "POST" }
        );
      } catch {
        // Best-effort remote revoke; always clean up local credentials cleanly
      }
    }
    this.deps.credentialStore.clearTokens();
    this.deps.db.deleteAllYoutubeAccounts();
    this.deps.logger.info("youtube:oauth", "Disconnected YouTube account");
  }

  private markAccountError(
    status: "expired" | "revoked",
    message: string
  ): void {
    const existing = this.deps.db.getActiveYoutubeAccount();
    if (!existing) return;
    this.deps.db.upsertYoutubeAccount({
      ...existing,
      authStatus: status,
      lastError: message,
      updatedAt: new Date().toISOString()
    });
  }

  private async startLoopbackListener(expectedState: string): Promise<{
    port: number;
    codePromise: Promise<string>;
    closeServer: () => void;
  }> {
    let settleResolve!: (code: string) => void;
    let settleReject!: (err: Error) => void;
    const codePromise = new Promise<string>((resolve, reject) => {
      settleResolve = resolve;
      settleReject = reject;
    });

    let settled = false;
    let timeoutHandle: NodeJS.Timeout | null = null;
    const finishSuccess = (code: string) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      settleResolve(code);
    };
    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      settleReject(err);
    };

    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        if (reqUrl.pathname !== "/oauth2callback") {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }
        const errParam = reqUrl.searchParams.get("error");
        const stateParam = reqUrl.searchParams.get("state");
        const codeParam = reqUrl.searchParams.get("code");

        if (errParam) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            "<html><body><h2>YouTube Authorization Cancelled</h2><p>You can close this tab and return to Shorts Factory.</p></body></html>"
          );
          finishError(new YoutubeAuthError(`Google OAuth declined: ${errParam}`, "cancelled"));
          return;
        }
        if (!stateParam || stateParam !== expectedState) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<html><body><h2>OAuth State Validation Failed</h2></body></html>");
          finishError(new YoutubeAuthError("OAuth state validation mismatch.", "revoked"));
          return;
        }
        if (!codeParam) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<html><body><h2>Missing authorization code</h2></body></html>");
          finishError(new YoutubeAuthError("Missing authorization code from Google.", "cancelled"));
          return;
        }

        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          "<html><body style='font-family:sans-serif;padding:32px'><h2>YouTube Connected</h2><p>Authorization complete. You may close this browser tab and return to Shorts Factory.</p></body></html>"
        );
        finishSuccess(codeParam);
      } catch (err) {
        finishError(err instanceof Error ? err : new Error(String(err)));
      }
    });

    const port = await new Promise<number>((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      server.once("error", onError);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", onError);
        const addr = server.address();
        if (!addr || typeof addr === "string") {
          server.close();
          reject(new Error("Failed to bind localhost loopback OAuth callback server."));
          return;
        }
        resolve(addr.port);
      });
    });

    timeoutHandle = setTimeout(() => {
      finishError(new YoutubeAuthError("Google OAuth sign-in timed out.", "cancelled"));
    }, this.authTimeoutMs);
    timeoutHandle.unref?.();

    return {
      port,
      codePromise,
      closeServer: () => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        server.close();
      }
    };
  }
}

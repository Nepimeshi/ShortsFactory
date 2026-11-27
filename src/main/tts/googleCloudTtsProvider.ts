import crypto from "node:crypto";
import type { TtsVoiceInfo } from "../../shared/domainTypes.js";
import type {
  ProviderCredential,
  TtsConnectionTestResult,
  TtsProviderAdapter,
  TtsProviderSynthesisRequest,
  TtsProviderSynthesisResult,
  TtsSynthesizeSection
} from "./types.js";

const TTS_BASE_V1 = "https://texttospeech.googleapis.com/v1";
const TTS_BASE_V1BETA1 = "https://texttospeech.googleapis.com/v1beta1";

interface ServiceAccountJson {
  type?: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildMarkedSsml(sections: TtsSynthesizeSection[]): string {
  const parts = sections.map(
    (s) => `<mark name="${escapeXml(s.sectionId)}"/>${escapeXml(s.text.trim())}`
  );
  return `<speak>${parts.join(" ")}</speak>`;
}

export class GoogleCloudTtsProvider implements TtsProviderAdapter {
  readonly providerId = "google_cloud" as const;
  readonly displayName = "Google Cloud Text-to-Speech";

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async testConnection(credential: ProviderCredential): Promise<TtsConnectionTestResult> {
    const voices = await this.listVoices(credential);
    return {
      ok: true,
      providerId: this.providerId,
      message: `Google Cloud TTS connected (${voices.length} voices available)`
    };
  }

  async listVoices(credential: ProviderCredential): Promise<TtsVoiceInfo[]> {
    const auth = await this.resolveAuth(credential.secret);
    const url = auth.apiKey
      ? `${TTS_BASE_V1}/voices?key=${encodeURIComponent(auth.apiKey)}`
      : `${TTS_BASE_V1}/voices`;

    const res = await this.fetchWithAuth(url, { method: "GET" }, auth.bearerToken);
    const data = (await res.json()) as {
      voices?: Array<{
        name: string;
        languageCodes?: string[];
        ssmlGender?: string;
        naturalSampleRateHertz?: number;
      }>;
    };

    return (data.voices ?? []).map((v) => ({
      providerId: this.providerId,
      voiceId: v.name,
      name: v.name,
      language: v.languageCodes?.[0] ?? null,
      accent: v.languageCodes?.[0] ?? null,
      gender: v.ssmlGender ? v.ssmlGender.toLowerCase() : null,
      description: v.naturalSampleRateHertz ? `${v.naturalSampleRateHertz} Hz` : null,
      previewUrl: null
    }));
  }

  async synthesize(
    credential: ProviderCredential,
    request: TtsProviderSynthesisRequest,
    signal?: AbortSignal
  ): Promise<TtsProviderSynthesisResult> {
    if (!request.text.trim()) {
      throw new Error("Narration text cannot be empty.");
    }
    if (!request.voiceId.trim()) {
      throw new Error("Select a Google Cloud voice before generating narration.");
    }

    const cfg = request.googleCloud ?? {
      languageCode: "en-US",
      speakingRate: 1.0,
      pitch: 0.0,
      audioEncoding: "MP3"
    };

    const auth = await this.resolveAuth(credential.secret);
    const useMarks = Boolean(request.sections && request.sections.length > 0);
    const endpointBase = useMarks ? TTS_BASE_V1BETA1 : TTS_BASE_V1;
    const url = auth.apiKey
      ? `${endpointBase}/text:synthesize?key=${encodeURIComponent(auth.apiKey)}`
      : `${endpointBase}/text:synthesize`;

    const inputPayload = useMarks
      ? { ssml: buildMarkedSsml(request.sections!) }
      : { text: request.text };

    const inferredLang =
      request.voiceId.split("-").length >= 2
        ? `${request.voiceId.split("-")[0]}-${request.voiceId.split("-")[1]}`
        : cfg.languageCode;

    const body: Record<string, unknown> = {
      input: inputPayload,
      voice: {
        languageCode: cfg.languageCode || inferredLang,
        name: request.voiceId
      },
      audioConfig: {
        audioEncoding: cfg.audioEncoding,
        speakingRate: cfg.speakingRate,
        pitch: cfg.pitch
      }
    };

    if (useMarks) {
      body.enableTimePointing = ["SSML_MARK"];
    }

    const res = await this.fetchWithAuth(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal
      },
      auth.bearerToken
    );

    const data = (await res.json()) as {
      audioContent?: string;
      timepoints?: Array<{ markName?: string; timeSeconds?: number }>;
    };

    if (!data.audioContent) {
      throw new Error("Google Cloud TTS returned no audioContent.");
    }

    const audioBuffer = Buffer.from(data.audioContent, "base64");
    if (audioBuffer.length === 0) {
      throw new Error("Google Cloud TTS returned empty audio bytes.");
    }

    const sectionMarks = (data.timepoints ?? [])
      .filter(
        (tp): tp is { markName: string; timeSeconds: number } =>
          typeof tp.markName === "string" && typeof tp.timeSeconds === "number"
      )
      .map((tp) => ({ sectionId: tp.markName, timeSeconds: tp.timeSeconds }));

    const ext =
      cfg.audioEncoding === "LINEAR16"
        ? "wav"
        : cfg.audioEncoding === "OGG_OPUS"
          ? "ogg"
          : "mp3";
    const mimeType =
      ext === "wav" ? "audio/wav" : ext === "ogg" ? "audio/ogg" : "audio/mpeg";

    return {
      audioBuffer,
      fileExtension: ext,
      mimeType,
      words: [],
      sectionMarks,
      alignmentAvailable: sectionMarks.length > 0,
      timingGranularity: sectionMarks.length > 0 ? "section_marks" : "none",
      usageMetadata: {
        characterCount: request.text.length,
        audioEncoding: cfg.audioEncoding,
        marksReturned: sectionMarks.length
      }
    };
  }

  private async resolveAuth(
    secret: string
  ): Promise<{ apiKey?: string; bearerToken?: string }> {
    const trimmed = secret.trim();
    if (!trimmed.startsWith("{")) {
      return { apiKey: trimmed };
    }

    let sa: ServiceAccountJson;
    try {
      sa = JSON.parse(trimmed) as ServiceAccountJson;
    } catch {
      throw new Error("Google Cloud credential looks like JSON but could not be parsed.");
    }

    if (!sa.client_email || !sa.private_key) {
      throw new Error("Google Cloud service account JSON must include client_email and private_key.");
    }

    const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        iss: sa.client_email,
        scope: "https://www.googleapis.com/auth/cloud-platform",
        aud: tokenUri,
        iat: now,
        exp: now + 3600
      })
    ).toString("base64url");

    const signingInput = `${header}.${payload}`;
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(signingInput);
    const signature = signer.sign(sa.private_key).toString("base64url");
    const assertion = `${signingInput}.${signature}`;

    const tokenRes = await this.fetchImpl(tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion
      }).toString()
    });

    if (!tokenRes.ok) {
      const text = await tokenRes.text().catch(() => "");
      throw new Error(`Google Cloud OAuth token exchange failed (${tokenRes.status}): ${text}`);
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      throw new Error("Google Cloud OAuth response missing access_token.");
    }
    return { bearerToken: tokenData.access_token };
  }

  private async fetchWithAuth(
    url: string,
    init: RequestInit,
    bearerToken?: string
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    if (bearerToken) {
      headers.set("Authorization", `Bearer ${bearerToken}`);
    }

    const res = await this.fetchImpl(url, { ...init, headers });
    if (res.ok) {
      return res;
    }

    const errText = await res.text().catch(() => "");
    if (res.status === 401 || res.status === 403) {
      throw new Error(`Google Cloud TTS authentication/permission error (${res.status}): ${errText.slice(0, 300)}`);
    }
    if (res.status === 429) {
      throw new Error(`Google Cloud TTS quota/rate limit exceeded (429): ${errText.slice(0, 300)}`);
    }
    throw new Error(`Google Cloud TTS error (${res.status}): ${errText.slice(0, 300)}`);
  }
}

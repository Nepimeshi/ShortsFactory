import type { TtsVoiceInfo, WordTiming } from "../../shared/domainTypes.js";
import type {
  ProviderCredential,
  TtsConnectionTestResult,
  TtsProviderAdapter,
  TtsProviderSynthesisRequest,
  TtsProviderSynthesisResult
} from "./types.js";

const BASE_URL = "https://api.elevenlabs.io/v1";

interface ElevenLabsCharAlignment {
  characters?: string[];
  character_start_times_seconds?: number[];
  character_end_times_seconds?: number[];
}

export function charAlignmentToWordTimings(
  characters: string[],
  starts: number[],
  ends: number[]
): WordTiming[] {
  const len = Math.min(characters.length, starts.length, ends.length);
  const words: WordTiming[] = [];
  let buf = "";
  let wordStart: number | null = null;
  let wordEnd = 0;

  for (let i = 0; i < len; i++) {
    const ch = characters[i] ?? "";
    const s = starts[i] ?? 0;
    const e = ends[i] ?? s;

    if (/\s/.test(ch)) {
      if (buf.length > 0 && wordStart !== null) {
        words.push({
          word: buf,
          startSeconds: Number(wordStart.toFixed(3)),
          endSeconds: Number(Math.max(wordStart, wordEnd).toFixed(3))
        });
        buf = "";
        wordStart = null;
      }
    } else {
      if (wordStart === null) {
        wordStart = s;
      }
      buf += ch;
      wordEnd = e;
    }
  }

  if (buf.length > 0 && wordStart !== null) {
    words.push({
      word: buf,
      startSeconds: Number(wordStart.toFixed(3)),
      endSeconds: Number(Math.max(wordStart, wordEnd).toFixed(3))
    });
  }

  return words;
}

function wrapPcm16MonoAsWav(pcm: Buffer, sampleRate = 44100): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export class ElevenLabsTtsProvider implements TtsProviderAdapter {
  readonly providerId = "elevenlabs" as const;
  readonly displayName = "ElevenLabs";

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async testConnection(credential: ProviderCredential): Promise<TtsConnectionTestResult> {
    const res = await this.fetchWithRetry(
      `${BASE_URL}/user`,
      {
        method: "GET",
        headers: { "xi-api-key": credential.secret }
      },
      15000
    );

    const data = (await res.json()) as {
      subscription?: {
        tier?: string;
        character_count?: number;
        character_limit?: number;
      };
    };

    const used = data.subscription?.character_count;
    const limit = data.subscription?.character_limit;
    const tier = data.subscription?.tier ?? "unknown";
    const quotaText =
      typeof used === "number" && typeof limit === "number"
        ? ` (${used}/${limit} chars used, tier: ${tier})`
        : ` (tier: ${tier})`;

    return {
      ok: true,
      providerId: this.providerId,
      message: `ElevenLabs connected${quotaText}`,
      accountInfo: data.subscription ?? {}
    };
  }

  async listVoices(credential: ProviderCredential): Promise<TtsVoiceInfo[]> {
    const res = await this.fetchWithRetry(
      `${BASE_URL}/voices`,
      {
        method: "GET",
        headers: { "xi-api-key": credential.secret }
      },
      20000
    );

    const data = (await res.json()) as {
      voices?: Array<{
        voice_id: string;
        name: string;
        description?: string | null;
        preview_url?: string | null;
        labels?: Record<string, string>;
      }>;
    };

    const list = data.voices ?? [];
    return list.map((v) => ({
      providerId: this.providerId,
      voiceId: v.voice_id,
      name: v.name,
      language: v.labels?.language ?? null,
      accent: v.labels?.accent ?? null,
      gender: v.labels?.gender ?? null,
      description: v.description ?? v.labels?.description ?? null,
      previewUrl: v.preview_url ?? null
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
      throw new Error("Select an ElevenLabs voice before generating narration.");
    }

    const cfg = request.elevenlabs ?? {
      modelId: "eleven_multilingual_v2",
      stability: 0.5,
      similarityBoost: 0.75,
      style: 0.0,
      speed: 1.0,
      useSpeakerBoost: true,
      outputFormat: "mp3_44100_128"
    };

    const url = `${BASE_URL}/text-to-speech/${encodeURIComponent(
      request.voiceId
    )}/stream/with-timestamps?output_format=${encodeURIComponent(cfg.outputFormat)}`;

    const body = {
      text: request.text,
      model_id: cfg.modelId,
      voice_settings: {
        stability: cfg.stability,
        similarity_boost: cfg.similarityBoost,
        style: cfg.style,
        use_speaker_boost: cfg.useSpeakerBoost,
        speed: cfg.speed
      }
    };

    const res = await this.fetchWithRetry(
      url,
      {
        method: "POST",
        headers: {
          "xi-api-key": credential.secret,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body),
        signal
      },
      120000
    );

    const rawText = await res.text();
    const audioChunks: Buffer[] = [];
    const allChars: string[] = [];
    const allStarts: number[] = [];
    const allEnds: number[] = [];

    for (const line of rawText.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let parsed: {
        audio_base64?: string | null;
        alignment?: ElevenLabsCharAlignment | null;
        normalized_alignment?: ElevenLabsCharAlignment | null;
      };
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue;
      }

      if (parsed.audio_base64) {
        audioChunks.push(Buffer.from(parsed.audio_base64, "base64"));
      }

      const align = parsed.alignment ?? parsed.normalized_alignment;
      if (
        align?.characters &&
        align.character_start_times_seconds &&
        align.character_end_times_seconds
      ) {
        allChars.push(...align.characters);
        allStarts.push(...align.character_start_times_seconds);
        allEnds.push(...align.character_end_times_seconds);
      }
    }

    const combinedAudio = Buffer.concat(audioChunks);
    if (combinedAudio.length === 0) {
      throw new Error("ElevenLabs returned an empty audio stream.");
    }

    const isPcm = cfg.outputFormat.startsWith("pcm_");
    const audioBuffer = isPcm ? wrapPcm16MonoAsWav(combinedAudio, 44100) : combinedAudio;
    const words =
      allChars.length > 0 ? charAlignmentToWordTimings(allChars, allStarts, allEnds) : [];

    return {
      audioBuffer,
      fileExtension: isPcm ? "wav" : "mp3",
      mimeType: isPcm ? "audio/wav" : "audio/mpeg",
      words,
      sectionMarks: [],
      alignmentAvailable: words.length > 0,
      timingGranularity: words.length > 0 ? "word_exact" : "none",
      usageMetadata: {
        characterCount: request.text.length,
        modelId: cfg.modelId,
        outputFormat: cfg.outputFormat,
        requestId: res.headers.get("request-id") ?? null
      }
    };
  }

  private async fetchWithRetry(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<Response> {
    const maxAttempts = 3;
    let lastErr: Error | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const timeoutCtrl = new AbortController();
      const timer = setTimeout(() => timeoutCtrl.abort(), timeoutMs);
      const mergedSignal = init.signal
        ? AbortSignal.any([init.signal, timeoutCtrl.signal])
        : timeoutCtrl.signal;

      try {
        const res = await this.fetchImpl(url, { ...init, signal: mergedSignal });
        clearTimeout(timer);

        if (res.ok) {
          return res;
        }

        const errBody = await res.text().catch(() => "");
        const mapped = this.mapHttpError(res.status, errBody);

        if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
          lastErr = mapped;
          await new Promise((r) => setTimeout(r, 500 * attempt));
          continue;
        }
        throw mapped;
      } catch (err) {
        clearTimeout(timer);
        if (init.signal?.aborted) {
          throw new Error("ElevenLabs request was cancelled.");
        }
        const e = err instanceof Error ? err : new Error(String(err));
        if (
          attempt < maxAttempts &&
          (e.name === "AbortError" || e.message.includes("fetch") || e.message.includes("network"))
        ) {
          lastErr = e;
          await new Promise((r) => setTimeout(r, 500 * attempt));
          continue;
        }
        throw e;
      }
    }

    throw lastErr ?? new Error("ElevenLabs request failed after retries.");
  }

  private mapHttpError(status: number, rawBody: string): Error {
    let detail = rawBody.slice(0, 300);
    try {
      const parsed = JSON.parse(rawBody) as { detail?: { message?: string } | string };
      if (typeof parsed.detail === "string") detail = parsed.detail;
      else if (parsed.detail?.message) detail = parsed.detail.message;
    } catch {
      // keep raw
    }

    if (status === 401 || status === 403) {
      return new Error(`ElevenLabs authentication failed (${status}): ${detail || "Invalid API key."}`);
    }
    if (status === 402 || status === 429) {
      return new Error(`ElevenLabs quota or rate limit exceeded (${status}): ${detail}`);
    }
    if (status === 404) {
      return new Error(`ElevenLabs voice or endpoint not found (404): ${detail}`);
    }
    return new Error(`ElevenLabs API error (${status}): ${detail}`);
  }
}

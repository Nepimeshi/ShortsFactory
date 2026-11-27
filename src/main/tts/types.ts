import type {
  ElevenLabsVoiceSettings,
  GoogleCloudVoiceSettings,
  TtsProviderId,
  TtsVoiceInfo,
  WordTiming
} from "../../shared/domainTypes.js";

export interface ProviderCredential {
  providerId: TtsProviderId;
  secret: string;
}

export interface TtsConnectionTestResult {
  ok: boolean;
  providerId: TtsProviderId;
  message: string;
  accountInfo?: Record<string, unknown>;
}

export interface TtsSynthesizeSection {
  sectionId: string;
  sceneNumber: number;
  text: string;
}

export interface TtsProviderSynthesisRequest {
  text: string;
  sections?: TtsSynthesizeSection[];
  voiceId: string;
  elevenlabs?: ElevenLabsVoiceSettings;
  googleCloud?: GoogleCloudVoiceSettings;
}

export interface TtsProviderSynthesisResult {
  audioBuffer: Buffer;
  fileExtension: "mp3" | "wav" | "ogg";
  mimeType: string;
  words: WordTiming[];
  sectionMarks: Array<{ sectionId: string; timeSeconds: number }>;
  alignmentAvailable: boolean;
  timingGranularity: "word_exact" | "section_marks" | "none";
  usageMetadata: Record<string, unknown> | null;
}

export interface TtsProviderAdapter {
  readonly providerId: TtsProviderId;
  readonly displayName: string;
  testConnection(credential: ProviderCredential): Promise<TtsConnectionTestResult>;
  listVoices(credential: ProviderCredential): Promise<TtsVoiceInfo[]>;
  synthesize(
    credential: ProviderCredential,
    request: TtsProviderSynthesisRequest,
    signal?: AbortSignal
  ): Promise<TtsProviderSynthesisResult>;
}

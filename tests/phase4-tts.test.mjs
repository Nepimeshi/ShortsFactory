import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger, sanitizeLogText } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";
import { TtsCredentialStore } from "../dist-electron/main/main/tts/credentialStore.js";
import {
  ElevenLabsTtsProvider,
  charAlignmentToWordTimings
} from "../dist-electron/main/main/tts/elevenLabsProvider.js";
import {
  GoogleCloudTtsProvider,
  buildMarkedSsml
} from "../dist-electron/main/main/tts/googleCloudTtsProvider.js";
import {
  computeNextAutoFitSpeed
} from "../dist-electron/main/main/tts/durationFitter.js";
import { formatSrt, formatVtt } from "../dist-electron/main/main/tts/subtitleGenerator.js";
import { TtsService } from "../dist-electron/main/main/tts/ttsService.js";

const SAMPLE_PROD_PATH = path.resolve(
  "projects/how-one-invisible-particle-triggers-a-lightning--beb29823/production.json"
);

function createValidMp3Buffer(durationSeconds = 1.2) {
  const tmpFile = path.join(os.tmpdir(), `sf-tone-${crypto.randomUUID()}.mp3`);
  try {
    execFileSync(
      "/usr/bin/ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=mono",
        "-t",
        String(durationSeconds),
        "-q:a",
        "9",
        "-acodec",
        "libmp3lame",
        tmpFile
      ],
      { stdio: "ignore" }
    );
    return fs.readFileSync(tmpFile);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

test("Phase 4 credential store encrypts secrets via safeStorage, falls back to session-only, and redacts logs", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p4-creds-"));
  const logger = new AppLogger();
  const fakeKey = "sk_test_supersecret_1234567890abcdef";

  const mockSafeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "kwallet6",
    encryptString: (text) => Buffer.from(`ENC:${Buffer.from(text, "utf8").toString("base64")}`, "utf8"),
    decryptString: (buf) => {
      const str = buf.toString("utf8");
      assert.ok(str.startsWith("ENC:"));
      return Buffer.from(str.slice(4), "base64").toString("utf8");
    }
  };

  try {
    const store = new TtsCredentialStore(tmpRoot, mockSafeStorage, logger);
    assert.equal(store.isPersistentEncryptionAvailable(), true);
    assert.equal(store.getStorageBackendName(), "kwallet6");

    const savedStatus = store.saveCredential("elevenlabs", fakeKey, false);
    assert.equal(savedStatus.configured, true);
    assert.equal(savedStatus.source, "keychain");
    assert.equal(savedStatus.persistentStorageAvailable, true);
    assert.equal(savedStatus.hint, "••••cdef");

    const encFile = path.join(tmpRoot, "tts-credentials.enc.json");
    assert.ok(fs.existsSync(encFile));
    const rawDisk = fs.readFileSync(encFile, "utf8");
    assert.equal(rawDisk.includes(fakeKey), false, "Plaintext secret must never be written to disk");

    // Re-open store from disk
    const storeReloaded = new TtsCredentialStore(tmpRoot, mockSafeStorage, logger);
    const resolved = storeReloaded.getCredential("elevenlabs");
    assert.equal(resolved.credential?.secret, fakeKey);
    assert.equal(resolved.source, "keychain");

    storeReloaded.clearCredential("elevenlabs");
    assert.equal(storeReloaded.getCredential("elevenlabs").credential, null);

    // Fallback when OS safeStorage encryption is unavailable
    const insecureDir = path.join(tmpRoot, "no-keyring");
    const sessionStore = new TtsCredentialStore(insecureDir, null, logger);
    assert.equal(sessionStore.isPersistentEncryptionAvailable(), false);
    const sessStatus = sessionStore.saveCredential("elevenlabs", fakeKey, false);
    assert.equal(sessStatus.configured, true);
    assert.equal(sessStatus.source, "session");
    assert.equal(sessStatus.persistentStorageAvailable, false);
    assert.equal(fs.existsSync(path.join(insecureDir, "tts-credentials.enc.json")), false);

    // Log redaction checks
    const dirty =
      `xi-api-key: ${fakeKey} ELEVENLABS_API_KEY=${fakeKey} GOOGLE_TTS_API_KEY=AIzaFakeKey123 ` +
      `-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----`;
    const clean = sanitizeLogText(dirty);
    assert.equal(clean.includes(fakeKey), false);
    assert.equal(clean.includes("AIzaFakeKey123"), false);
    assert.equal(clean.includes("ABC"), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Phase 4 ElevenLabs provider handles connection, voice listing, word timing parsing, retries, and cancellation", async () => {
  const calls = [];
  let synthAttempt = 0;

  const mockFetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? "GET" });

    if (String(url).endsWith("/v1/user")) {
      return new Response(
        JSON.stringify({ subscription: { tier: "creator", character_count: 1200, character_limit: 100000 } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (String(url).endsWith("/v1/voices")) {
      return new Response(
        JSON.stringify({
          voices: [
            {
              voice_id: "voice_adam_123",
              name: "Adam Narrator",
              description: "Warm documentary voice",
              preview_url: "https://cdn.example.com/adam.mp3",
              labels: { accent: "american", gender: "male", language: "en" }
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (String(url).includes("/stream/with-timestamps")) {
      synthAttempt++;
      if (synthAttempt === 1) {
        return new Response(JSON.stringify({ detail: { message: "Rate limit" } }), { status: 429 });
      }
      if (init?.signal?.aborted) {
        throw new Error("Aborted");
      }
      const chunk1 = JSON.stringify({
        audio_base64: Buffer.from("ID3dummy1").toString("base64"),
        alignment: {
          characters: ["H", "e", "l", "l", "o", " "],
          character_start_times_seconds: [0.0, 0.05, 0.1, 0.15, 0.2, 0.25],
          character_end_times_seconds: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3]
        }
      });
      const chunk2 = JSON.stringify({
        audio_base64: Buffer.from("ID3dummy2").toString("base64"),
        alignment: {
          characters: ["w", "o", "r", "l", "d", "!"],
          character_start_times_seconds: [0.3, 0.36, 0.42, 0.48, 0.54, 0.6],
          character_end_times_seconds: [0.36, 0.42, 0.48, 0.54, 0.6, 0.68]
        }
      });
      return new Response(`${chunk1}\n${chunk2}\n`, {
        status: 200,
        headers: { "request-id": "req_el_001" }
      });
    }

    return new Response("Not Found", { status: 404 });
  };

  const provider = new ElevenLabsTtsProvider(mockFetch);
  const cred = { providerId: "elevenlabs", secret: "sk_test_mock_key_9999" };

  const conn = await provider.testConnection(cred);
  assert.equal(conn.ok, true);
  assert.match(conn.message, /1200\/100000/);

  const voices = await provider.listVoices(cred);
  assert.equal(voices.length, 1);
  assert.equal(voices[0].voiceId, "voice_adam_123");

  const res = await provider.synthesize(cred, {
    text: "Hello world!",
    voiceId: "voice_adam_123"
  });
  assert.equal(synthAttempt, 2, "Should retry once after 429");
  assert.equal(res.alignmentAvailable, true);
  assert.equal(res.timingGranularity, "word_exact");
  assert.deepEqual(res.words, [
    { word: "Hello", startSeconds: 0, endSeconds: 0.25 },
    { word: "world!", startSeconds: 0.3, endSeconds: 0.68 }
  ]);
  assert.equal(res.usageMetadata?.requestId, "req_el_001");

  const directWords = charAlignmentToWordTimings(
    ["O", "n", "e", " ", "t", "w", "o"],
    [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4],
    [0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.48]
  );
  assert.equal(directWords.length, 2);

  // Authentication error check
  const errProvider = new ElevenLabsTtsProvider(async () => new Response('{"detail":"Bad key"}', { status: 401 }));
  await assert.rejects(() => errProvider.testConnection(cred), /authentication failed \(401\)/i);

  // Cancellation check
  const cancelCtrl = new AbortController();
  cancelCtrl.abort();
  await assert.rejects(
    () =>
      provider.synthesize(
        cred,
        { text: "Hello world!", voiceId: "voice_adam_123" },
        cancelCtrl.signal
      ),
    /cancelled/i
  );
});

test("Phase 4 Google Cloud TTS adapter supports API keys, Service Account JWT OAuth, and SSML mark timepoints", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const saJson = JSON.stringify({
    type: "service_account",
    client_email: "shorts@test-project.iam.gserviceaccount.com",
    private_key: privatePem,
    token_uri: "https://oauth2.googleapis.com/token"
  });

  let sawBearerHeader = false;
  let sawSsmlMarkRequest = false;

  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u === "https://oauth2.googleapis.com/token") {
      return new Response(JSON.stringify({ access_token: "mock-oauth-bearer-123" }), { status: 200 });
    }
    if (u.includes("/v1/voices")) {
      return new Response(
        JSON.stringify({
          voices: [
            { name: "en-US-Neural2-D", languageCodes: ["en-US"], ssmlGender: "MALE", naturalSampleRateHertz: 24000 }
          ]
        }),
        { status: 200 }
      );
    }
    if (u.includes("/v1beta1/text:synthesize")) {
      const authHeader = new Headers(init?.headers).get("Authorization");
      if (authHeader === "Bearer mock-oauth-bearer-123") {
        sawBearerHeader = true;
      }
      const parsedBody = JSON.parse(String(init?.body ?? "{}"));
      sawSsmlMarkRequest =
        Array.isArray(parsedBody.enableTimePointing) &&
        parsedBody.enableTimePointing.includes("SSML_MARK") &&
        typeof parsedBody.input?.ssml === "string";

      return new Response(
        JSON.stringify({
          audioContent: Buffer.from("fake-mp3-payload").toString("base64"),
          timepoints: [
            { markName: "s1", timeSeconds: 0.0 },
            { markName: "s2", timeSeconds: 1.45 }
          ]
        }),
        { status: 200 }
      );
    }
    return new Response("Unexpected URL", { status: 404 });
  };

  const gcp = new GoogleCloudTtsProvider(mockFetch);

  // SSML builder escaping check
  const ssml = buildMarkedSsml([
    { sectionId: "s1", sceneNumber: 1, text: "A & B <test>" },
    { sectionId: "s2", sceneNumber: 2, text: "Next scene." }
  ]);
  assert.ok(ssml.includes('<mark name="s1"/>A &amp; B &lt;test&gt;'));
  assert.ok(ssml.includes('<mark name="s2"/>Next scene.'));

  // API key test
  const apiVoices = await gcp.listVoices({ providerId: "google_cloud", secret: "AIzaMockKey1234" });
  assert.equal(apiVoices.length, 1);
  assert.equal(apiVoices[0].voiceId, "en-US-Neural2-D");

  // Service Account OAuth + SSML timepoint synthesis
  const res = await gcp.synthesize(
    { providerId: "google_cloud", secret: saJson },
    {
      text: "Scene one narration. Scene two narration.",
      sections: [
        { sectionId: "s1", sceneNumber: 1, text: "Scene one narration." },
        { sectionId: "s2", sceneNumber: 2, text: "Scene two narration." }
      ],
      voiceId: "en-US-Neural2-D"
    }
  );
  assert.equal(sawBearerHeader, true);
  assert.equal(sawSsmlMarkRequest, true);
  assert.equal(res.alignmentAvailable, true);
  assert.equal(res.timingGranularity, "section_marks");
  assert.deepEqual(res.sectionMarks, [
    { sectionId: "s1", timeSeconds: 0 },
    { sectionId: "s2", timeSeconds: 1.45 }
  ]);
});

test("Phase 4 TtsService generates narration, measures real duration with ffprobe, detects conflicts, writes SRT/VTT, converts WAV, and preserves Blender/production files", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p4-service-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const userDataDir = path.join(tmpRoot, "userdata");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const mp3Full = createValidMp3Buffer(2.4);
  const mp3Scene = createValidMp3Buffer(1.1);

  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "/usr/bin/ffmpeg",
    defaultCategory: "Science"
  };

  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  const credStore = new TtsCredentialStore(userDataDir, null, logger);
  credStore.saveCredential("elevenlabs", "sk_test_fake_123456", true);
  credStore.saveCredential("google_cloud", "AIzaFakeKey1234", true);

  const progressEvents = [];

  const sampleProd = JSON.parse(fs.readFileSync(SAMPLE_PROD_PATH, "utf8"));
  const project = pm.createProject({
    name: "Phase 4 Voice Studio Test",
    topic: sampleProd.videoMetadata.topic,
    category: "Science"
  });

  // Seed Phase 2 script & production.json
  const testProd = structuredClone(sampleProd);
  testProd.projectId = project.id;
  testProd.videoMetadata.targetDurationSeconds = 1.2;
  testProd.renderingSettings.fps = 30;
  testProd.animationTimings = [
    { sceneNumber: 1, startFrame: 1, endFrame: 18, durationSeconds: 0.6 },
    { sceneNumber: 2, startFrame: 19, endFrame: 36, durationSeconds: 0.6 }
  ];
  const prodPath = path.join(project.workspacePath, "production.json");
  fs.writeFileSync(prodPath, JSON.stringify(testProd, null, 2));
  const prodBefore = fs.readFileSync(prodPath, "utf8");

  const shortSections = testProd.narration.sections.slice(0, 2).map((s, idx) => ({
    id: `sec-${idx + 1}`,
    sectionNumber: s.sectionNumber,
    role: s.role,
    durationSeconds: 0.6, // deliberately short target so 2.4s audio triggers durationExceeded + conflict warning
    narrationText: idx === 0 ? "Invisible particle triggers lightning." : "Gas atoms ionize in cascade.",
    visualCueSummary: s.visualCueSummary
  }));
  const scriptDoc = {
    schemaVersion: "2.0.0",
    title: testProd.narration.title,
    targetDurationSeconds: 1.2,
    estimatedDurationSeconds: 1.2,
    wordCount: 9,
    openingHook: shortSections[0].narrationText,
    conclusion: shortSections[1].narrationText,
    fullNarrationText: shortSections.map((s) => s.narrationText).join(" "),
    sections: shortSections,
    updatedAt: new Date().toISOString()
  };
  db.saveProjectArtifact(project.id, "script", scriptDoc);

  // Mocked ElevenLabs adapter returning word timings + real MP3 bytes
  const mockWordAdapter = {
    providerId: "elevenlabs",
    displayName: "ElevenLabs",
    testConnection: async () => ({ ok: true, providerId: "elevenlabs", message: "OK" }),
    listVoices: async () => [{ providerId: "elevenlabs", voiceId: "v1", name: "Adam", language: "en", accent: "us", gender: "male", description: null, previewUrl: null }],
    synthesize: async (_cred, req) => ({
      audioBuffer: req.text.includes("triggers") && req.text.includes("cascade") ? mp3Full : mp3Scene,
      fileExtension: "mp3",
      mimeType: "audio/mpeg",
      words: [
        { word: "Invisible", startSeconds: 0.0, endSeconds: 0.25 },
        { word: "particle", startSeconds: 0.26, endSeconds: 0.55 },
        { word: "triggers", startSeconds: 0.56, endSeconds: 0.9 },
        { word: "lightning.", startSeconds: 0.91, endSeconds: 1.2 },
        { word: "Gas", startSeconds: 1.25, endSeconds: 1.45 },
        { word: "atoms", startSeconds: 1.46, endSeconds: 1.7 },
        { word: "ionize", startSeconds: 1.71, endSeconds: 1.98 },
        { word: "in", startSeconds: 1.99, endSeconds: 2.1 },
        { word: "cascade.", startSeconds: 2.11, endSeconds: 2.38 }
      ],
      sectionMarks: [],
      alignmentAvailable: true,
      timingGranularity: "word_exact",
      usageMetadata: { characterCount: req.text.length }
    })
  };

  // Mocked Google adapter returning NO alignment to exercise honest scene_by_scene fallback
  let googleSynthCalls = 0;
  const mockNoAlignAdapter = {
    providerId: "google_cloud",
    displayName: "Google Cloud Text-to-Speech",
    testConnection: async () => ({ ok: true, providerId: "google_cloud", message: "OK" }),
    listVoices: async () => [],
    synthesize: async () => {
      googleSynthCalls++;
      return {
        audioBuffer: mp3Scene,
        fileExtension: "mp3",
        mimeType: "audio/mpeg",
        words: [],
        sectionMarks: [],
        alignmentAvailable: false,
        timingGranularity: "none",
        usageMetadata: { calls: googleSynthCalls }
      };
    }
  };

  const service = new TtsService(
    db,
    pm,
    credStore,
    logger,
    () => db.getSettings().ffmpegBinaryPath,
    (evt) => progressEvents.push(evt),
    { elevenlabs: mockWordAdapter, google_cloud: mockNoAlignAdapter }
  );

  try {
    const voiceSettings = {
      providerId: "elevenlabs",
      voiceId: "v1",
      voiceName: "Adam",
      elevenlabs: {
        modelId: "eleven_multilingual_v2",
        stability: 0.5,
        similarityBoost: 0.75,
        style: 0,
        speed: 1.0,
        useSpeakerBoost: true,
        outputFormat: "mp3_44100_128"
      }
    };

    const status = await service.generateFullNarration({
      projectId: project.id,
      settings: voiceSettings,
      mode: "continuous_full"
    });

    assert.equal(status.hasScript, true);
    assert.ok(status.primaryAudioRelativePath?.endsWith("narration_voiceover.mp3"));
    assert.ok(status.alignment);
    assert.equal(status.alignment.timingPrecision, "word_exact");
    assert.ok(status.alignment.totalAudioDurationSeconds > 2.0);
    assert.equal(status.alignment.durationExceeded, true, "Should warn when narration exceeds target");
    assert.equal(status.alignment.scenes.length, 2);
    assert.ok(status.subtitleCues.length >= 2);
    assert.ok(status.subtitlesSrt?.includes("-->"));
    assert.ok(status.subtitlesVtt?.startsWith("WEBVTT"));

    // Confirm production.json was NOT altered by duration warning
    assert.equal(fs.readFileSync(prodPath, "utf8"), prodBefore);

    // Confirm audio bytes reader enforces 08_audio boundary and serves base64
    const bytes = service.readProjectAudioBytes(project.id, status.primaryAudioRelativePath);
    assert.equal(bytes.mimeType, "audio/mpeg");
    assert.ok(bytes.base64.length > 100);
    assert.throws(
      () => service.readProjectAudioBytes(project.id, "../production.json"),
      /outside/i
    );

    // Edit subtitle cues and confirm SRT/VTT regeneration
    const editedCues = [
      { index: 1, startSeconds: 0.1, endSeconds: 1.2, text: "Edited line one", sceneNumber: 1 },
      { index: 2, startSeconds: 1.25, endSeconds: 2.35, text: "Edited line two", sceneNumber: 2 }
    ];
    const afterSubEdit = service.saveSubtitleCues(project.id, editedCues);
    assert.ok(afterSubEdit.subtitlesSrt?.includes("Edited line one"));
    assert.ok(afterSubEdit.subtitlesVtt?.includes("00:00:01.250 --> 00:00:02.350"));

    // Regenerate subtitles from alignment resets to auto-generated cues
    const afterSubRegen = service.regenerateSubtitles(project.id);
    assert.ok(afterSubRegen.subtitlesSrt?.includes("Invisible particle"));

    // Single-scene regeneration + WAV conversion via real ffmpeg
    const afterSceneRegen = await service.regenerateSingleScene({
      projectId: project.id,
      sceneNumber: 1,
      settings: voiceSettings
    });
    assert.equal(afterSceneRegen.alignment?.scenes[0]?.alignmentStatus, "scene_measured");
    assert.ok(afterSceneRegen.alignment?.scenes[0]?.sceneAudioPath?.endsWith("scene_01.mp3"));

    const afterWav = await service.convertNarrationToWav(project.id);
    assert.ok(afterWav.wavAudioRelativePath?.endsWith("narration_voiceover.wav"));
    assert.ok(fs.existsSync(path.join(project.workspacePath, afterWav.wavAudioRelativePath)));

    // Alignment unavailable fallback check (continuous request -> falls back to scene-by-scene measurement)
    const fallbackStatus = await service.generateFullNarration({
      projectId: project.id,
      settings: {
        providerId: "google_cloud",
        voiceId: "en-US-Neural2-D",
        voiceName: "en-US-Neural2-D"
      },
      mode: "continuous_full"
    });
    assert.equal(fallbackStatus.alignment?.timingPrecision, "scene_measured");
    assert.equal(googleSynthCalls, 3, "Should run 1 full pass + 2 scene passes when alignment unavailable");
    assert.ok(progressEvents.length >= 2);
    assert.ok(formatSrt(editedCues).includes("00:00:00,100 --> 00:00:01,200"));
    assert.ok(formatVtt(editedCues).startsWith("WEBVTT"));
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Phase 4 automatic duration fitting adjusts synthesis speed, enforces limits/cost controls, preserves versions, and reports scene boundary drift", async () => {
  // 1. Unit tests for speed formula, clamping, and credit-saving stop checks
  const firstCalc = computeNextAutoFitSpeed({
    providerId: "elevenlabs",
    currentSpeed: 1.0,
    actualDurationSeconds: 9.3,
    targetDurationSeconds: 8.0,
    previousAttempts: []
  });
  assert.equal(firstCalc.nextSpeed, 1.16);
  assert.equal(firstCalc.clamped, false);

  const clampedCalc = computeNextAutoFitSpeed({
    providerId: "elevenlabs",
    currentSpeed: 1.0,
    actualDurationSeconds: 12.0,
    targetDurationSeconds: 8.0,
    previousAttempts: []
  });
  assert.equal(clampedCalc.nextSpeed, 1.2);
  assert.equal(clampedCalc.clamped, true);
  assert.equal(clampedCalc.clampReason, "max_limit");

  const alreadyAtLimitCalc = computeNextAutoFitSpeed({
    providerId: "elevenlabs",
    currentSpeed: 1.2,
    actualDurationSeconds: 10.5,
    targetDurationSeconds: 8.0,
    previousAttempts: [
      {
        attemptNumber: 1,
        speedUsed: 1.2,
        measuredDurationSeconds: 10.5,
        targetDurationSeconds: 8.0,
        deltaSeconds: 2.5,
        withinTolerance: false,
        audioRelativePath: "v1.mp3",
        timingPrecision: "word_exact",
        createdAt: new Date().toISOString()
      }
    ]
  });
  assert.equal(alreadyAtLimitCalc.noFurtherAdjustmentPossible, true);

  // 2. End-to-end TtsService auto-fit scenarios
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-p4-autofit-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const userDataDir = path.join(tmpRoot, "userdata");
  const dbPath = path.join(tmpRoot, "test.sqlite");

  const mp3_9_3 = createValidMp3Buffer(9.3);
  const mp3_8_1 = createValidMp3Buffer(8.1);
  const mp3_11_5 = createValidMp3Buffer(11.5);
  const mp3_9_8 = createValidMp3Buffer(9.8);

  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "/usr/bin/ffmpeg",
    defaultCategory: "Science",
    autoFitNarrationToStoryboard: true
  };

  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  const credStore = new TtsCredentialStore(userDataDir, null, logger);
  credStore.saveCredential("elevenlabs", "sk_test_autofit_9999", true);

  const sampleProd = JSON.parse(fs.readFileSync(SAMPLE_PROD_PATH, "utf8"));
  const project = pm.createProject({
    name: "Auto-Fit Timing Test",
    topic: sampleProd.videoMetadata.topic,
    category: "Science"
  });

  // Production package targeting 8.0s total (Scene 1: 4.0s frames 1..120, Scene 2: 4.0s frames 121..240)
  const testProd = structuredClone(sampleProd);
  testProd.projectId = project.id;
  testProd.videoMetadata.targetDurationSeconds = 8;
  testProd.renderingSettings.fps = 30;
  testProd.animationTimings = [
    { sceneNumber: 1, startFrame: 1, endFrame: 120, durationSeconds: 4 },
    { sceneNumber: 2, startFrame: 121, endFrame: 240, durationSeconds: 4 }
  ];
  const prodPath = path.join(project.workspacePath, "production.json");
  fs.writeFileSync(prodPath, JSON.stringify(testProd, null, 2));
  const prodSnapshot = fs.readFileSync(prodPath, "utf8");

  const scriptSections = [
    {
      id: "sec-1",
      sectionNumber: 1,
      role: "hook",
      durationSeconds: 4,
      narrationText: "One particle enters.",
      visualCueSummary: "Window"
    },
    {
      id: "sec-2",
      sectionNumber: 2,
      role: "setup",
      durationSeconds: 4,
      narrationText: "Cascades multiply fast.",
      visualCueSummary: "Wire"
    }
  ];
  db.saveProjectArtifact(project.id, "script", {
    schemaVersion: "2.0.0",
    title: "Auto-fit Test",
    targetDurationSeconds: 8,
    estimatedDurationSeconds: 8,
    wordCount: 6,
    openingHook: "One particle enters.",
    conclusion: "Cascades multiply fast.",
    fullNarrationText: "One particle enters. Cascades multiply fast.",
    sections: scriptSections,
    updatedAt: new Date().toISOString()
  });

  // Scenario mode switched via variable
  let scenario = "converge";
  let synthCount = 0;
  const seenSpeeds = [];

  const mockAdapter = {
    providerId: "elevenlabs",
    displayName: "ElevenLabs",
    testConnection: async () => ({ ok: true, providerId: "elevenlabs", message: "OK" }),
    listVoices: async () => [],
    synthesize: async (_cred, req) => {
      synthCount++;
      const spd = req.elevenlabs?.speed ?? 1.0;
      seenSpeeds.push(spd);

      if (scenario === "converge") {
        // Attempt 1 @ 1.0x -> 9.3s (+1.3s outside tolerance -> regen @ 1.16x -> 8.1s within ±1s!)
        const isFirst = synthCount === 1;
        // Total duration matches ~8.1s on 2nd pass, but Scene 1 takes 5.3s & Scene 2 takes 2.8s (drift!)
        const words = isFirst
          ? [
              { word: "One", startSeconds: 0.0, endSeconds: 1.8 },
              { word: "particle", startSeconds: 1.85, endSeconds: 3.9 },
              { word: "enters.", startSeconds: 3.95, endSeconds: 5.8 },
              { word: "Cascades", startSeconds: 5.85, endSeconds: 7.0 },
              { word: "multiply", startSeconds: 7.05, endSeconds: 8.2 },
              { word: "fast.", startSeconds: 8.25, endSeconds: 9.25 }
            ]
          : [
              { word: "One", startSeconds: 0.0, endSeconds: 1.7 },
              { word: "particle", startSeconds: 1.75, endSeconds: 3.5 },
              { word: "enters.", startSeconds: 3.55, endSeconds: 5.3 },
              { word: "Cascades", startSeconds: 5.35, endSeconds: 6.2 },
              { word: "multiply", startSeconds: 6.25, endSeconds: 7.1 },
              { word: "fast.", startSeconds: 7.15, endSeconds: 8.05 }
            ];
        return {
          audioBuffer: isFirst ? mp3_9_3 : mp3_8_1,
          fileExtension: "mp3",
          mimeType: "audio/mpeg",
          words,
          sectionMarks: [],
          alignmentAvailable: true,
          timingGranularity: "word_exact",
          usageMetadata: { speedUsed: spd }
        };
      }

      // Limit scenario: 1.0x -> 11.5s, 1.2x -> 9.8s (must stop cleanly at speed limit!)
      return {
        audioBuffer: spd < 1.15 ? mp3_11_5 : mp3_9_8,
        fileExtension: "mp3",
        mimeType: "audio/mpeg",
        words: [
          { word: "One", startSeconds: 0.0, endSeconds: 1.5 },
          { word: "particle", startSeconds: 1.6, endSeconds: 3.0 },
          { word: "enters.", startSeconds: 3.1, endSeconds: 4.9 },
          { word: "Cascades", startSeconds: 5.0, endSeconds: 6.5 },
          { word: "multiply", startSeconds: 6.6, endSeconds: 8.0 },
          { word: "fast.", startSeconds: 8.1, endSeconds: 9.75 }
        ],
        sectionMarks: [],
        alignmentAvailable: true,
        timingGranularity: "word_exact",
        usageMetadata: { speedUsed: spd }
      };
    }
  };

  const progressMessages = [];
  const service = new TtsService(
    db,
    pm,
    credStore,
    logger,
    () => db.getSettings().ffmpegBinaryPath,
    (evt) => progressMessages.push(evt.message),
    { elevenlabs: mockAdapter }
  );

  const baseVoiceSettings = {
    providerId: "elevenlabs",
    voiceId: "v1",
    voiceName: "Adam",
    elevenlabs: {
      modelId: "eleven_multilingual_v2",
      stability: 0.5,
      similarityBoost: 0.75,
      style: 0,
      speed: 1.0,
      useSpeakerBoost: true,
      outputFormat: "mp3_44100_128"
    }
  };

  try {
    // Default setting autoFitNarrationToStoryboard === true should trigger auto-fit automatically
    assert.equal(db.getSettings().autoFitNarrationToStoryboard, true);
    const updatedPref = db.updateSettings({ autoFitNarrationToStoryboard: false });
    assert.equal(updatedPref.autoFitNarrationToStoryboard, false);
    db.updateSettings({ autoFitNarrationToStoryboard: true });

    // A. Auto-fit convergence + preserved versions + scene-level boundary drift report
    const fitResult = await service.generateFullNarration({
      projectId: project.id,
      settings: baseVoiceSettings,
      mode: "continuous_full"
      // autoFit omitted -> follows SQLite setting (true)
    });

    assert.equal(synthCount, 2, "Should converge after 1 regen and stop without wasting a 3rd call");
    assert.deepEqual(seenSpeeds, [1.0, 1.16]);
    assert.equal(fitResult.alignment?.autoFit?.status, "matched");
    assert.equal(fitResult.alignment?.autoFit?.regenerationsUsed, 1);
    assert.equal(fitResult.alignment?.autoFit?.finalSpeed, 1.16);
    assert.equal(fitResult.voiceSettings?.elevenlabs?.speed, 1.16);
    assert.ok(fitResult.audioVersions && fitResult.audioVersions.length === 2, "Both takes must be preserved in versions/");

    // Total duration fits ±1s tolerance, BUT scene 1 & 2 still have boundary drift reported!
    assert.equal(fitResult.alignment?.sceneSyncSummary?.totalDurationWithinTolerance, true);
    assert.equal(fitResult.alignment?.sceneSyncSummary?.originalBlenderTimelinePreserved, true);
    assert.ok((fitResult.alignment?.sceneSyncSummary?.mismatchedScenesCount ?? 0) >= 1);
    assert.equal(fs.readFileSync(prodPath, "utf8"), prodSnapshot, "Blender/production.json must remain untouched");
    assert.ok(progressMessages.some((m) => /Measuring audio duration/i.test(m)));
    assert.ok(progressMessages.some((m) => /Adjusting speech speed/i.test(m)));
    assert.ok(progressMessages.some((m) => /synchronized/i.test(m)));

    // B. Explicit manual mode (autoFit: false) skips auto-regeneration
    const callsBeforeManual = synthCount;
    scenario = "limit";
    const manualResult = await service.generateFullNarration({
      projectId: project.id,
      settings: baseVoiceSettings,
      mode: "continuous_full",
      autoFit: false
    });
    assert.equal(synthCount - callsBeforeManual, 1, "Manual mode must run only 1 synthesis call");
    assert.equal(manualResult.alignment?.autoFit?.status, "not_run");

    // C. Speed limit safeguard: stops at 1.20x without burning extra credits
    synthCount = 0;
    const limitResult = await service.generateFullNarration({
      projectId: project.id,
      settings: baseVoiceSettings,
      mode: "continuous_full",
      autoFit: true,
      maxRegenerations: 2
    });
    assert.equal(synthCount, 2, "Should stop after hitting clamped 1.20x limit (1.0x -> 1.2x), saving 3rd call");
    assert.equal(limitResult.alignment?.autoFit?.status, "speed_limit_reached");
    assert.equal(limitResult.alignment?.autoFit?.clampedToSpeedLimit, true);
    assert.equal(limitResult.alignment?.autoFit?.finalSpeed, 1.2);
    assert.match(limitResult.alignment?.autoFit?.reasonMessage ?? "", /speed limit/i);
    assert.ok((limitResult.audioVersions?.length ?? 0) >= 5, "All prior audio versions preserved on disk");
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

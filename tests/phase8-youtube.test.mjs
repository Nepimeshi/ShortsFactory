import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";
import {
  parseDesktopOAuthClientJson,
  YoutubeCredentialStore
} from "../dist-electron/main/main/youtube/credentialStore.js";
import { YoutubeOAuthClient } from "../dist-electron/main/main/youtube/oauthClient.js";
import { YoutubeDataApiClient } from "../dist-electron/main/main/youtube/youtubeApiClient.js";
import {
  computeNextScheduledPublishIso,
  validatePublishSchedule,
  YoutubePublisherService
} from "../dist-electron/main/main/youtube/youtubeService.js";

function createTestPngBuffer(width = 1080, height = 1920) {
  const buf = Buffer.alloc(33, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

function createFakeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "mock-keychain",
    encryptString: (text) => Buffer.from(Buffer.from(text, "utf8").toString("base64"), "utf8"),
    decryptString: (buf) => Buffer.from(buf.toString("utf8"), "base64").toString("utf8")
  };
}

function setupPhase8Env() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-phase8-"));
  const projectsDir = path.join(rootDir, "projects");
  const userDataDir = path.join(rootDir, "userData");
  const dbPath = path.join(rootDir, "shorts.db");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsDir,
    blenderBinaryPath: "blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "science",
    autoFitNarrationToStoryboard: true
  };
  const db = new ShortsDatabase(dbPath, settings);
  const logger = new AppLogger(path.join(rootDir, "logs"));
  logger.attachStore((level, source, message, details) =>
    db.recordAppLog(level, source, message, details)
  );
  const projectManager = new ProjectManager(
    db,
    logger,
    () => db.getSettings().projectsRootDir
  );
  const credentialStore = new YoutubeCredentialStore(
    userDataDir,
    createFakeSafeStorage(),
    logger
  );
  return { rootDir, projectsDir, userDataDir, db, logger, projectManager, credentialStore };
}

function seedReadyProject(env, name = "Piezo Spark Demo") {
  const project = env.projectManager.createProject({
    name,
    topic: "How piezoelectric crystals work",
    category: "science"
  });
  const mp4Path = path.join(project.workspacePath, "11_video", "final_short.mp4");
  const thumbPath = path.join(project.workspacePath, "12_thumbnail", "final", "thumbnail.png");
  fs.mkdirSync(path.dirname(mp4Path), { recursive: true });
  fs.mkdirSync(path.dirname(thumbPath), { recursive: true });

  // ~700 KB deterministic dummy payload for chunked resumable upload testing
  const videoBuf = Buffer.alloc(700 * 1024, 0x41);
  fs.writeFileSync(mp4Path, videoBuf);
  fs.writeFileSync(thumbPath, createTestPngBuffer(1080, 1920));

  const meta = {
    schemaVersion: "6.0.0",
    projectId: project.id,
    selectedTitle: `${name} — Verified Facts`,
    titleOptions: [{ id: "t1", title: `${name} — Verified Facts`, angle: "curiosity", estimatedCtrScore: 90 }],
    description: "Clear scientific explanation.",
    hashtags: ["#science", "#shorts"],
    tags: ["piezoelectric", "physics", "shorts"],
    pinnedComment: "What should we animate next?",
    promotionalDescription: "Short STEM breakdown",
    factCheckReport: { checkedSourcesCount: 2, warnings: [] },
    updatedAt: new Date().toISOString()
  };
  fs.mkdirSync(path.join(project.workspacePath, "09_metadata"), { recursive: true });
  fs.writeFileSync(
    path.join(project.workspacePath, "09_metadata", "metadata.json"),
    JSON.stringify(meta, null, 2)
  );
  return { project, mp4Path, thumbPath };
}

const VALID_DESKTOP_JSON = JSON.stringify({
  installed: {
    client_id: "1234567890-abc.apps.googleusercontent.com",
    project_id: "shorts-factory-test",
    auth_uri: "https://accounts.google.com/o/oauth2/v2/auth",
    token_uri: "https://oauth2.googleapis.com/token",
    client_secret: "GOCSPX-mock_secret_value_123456",
    redirect_uris: ["http://localhost"]
  }
});

test("OAuth client JSON validation, secure encryption storage, loopback PKCE flow, refresh, and disconnect", async () => {
  const env = setupPhase8Env();
  try {
    // Reject Web application OAuth JSON
    assert.throws(
      () =>
        parseDesktopOAuthClientJson(
          JSON.stringify({ web: { client_id: "web-id", client_secret: "GOCSPX-abc" } })
        ),
      /Desktop app/i
    );

    env.credentialStore.importOAuthClient(VALID_DESKTOP_JSON);
    const encFile = fs.readFileSync(
      path.join(env.userDataDir, "youtube-credentials.enc.json"),
      "utf8"
    );
    assert.ok(!encFile.includes("GOCSPX-mock_secret_value_123456"));
    assert.equal(env.credentialStore.getStatus().configured, true);

    let openedAuthUrl = null;
    const mockFetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes("oauth2.googleapis.com/token")) {
        const body = String(init?.body || "");
        if (body.includes("grant_type=authorization_code")) {
          assert.ok(body.includes("code_verifier="));
          return new Response(
            JSON.stringify({
              access_token: "ya29.mock_access_1",
              refresh_token: "1//0mock_refresh_token_xyz",
              expires_in: 3600,
              scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
              token_type: "Bearer"
            }),
            { status: 200 }
          );
        }
        if (body.includes("grant_type=refresh_token")) {
          return new Response(
            JSON.stringify({
              access_token: "ya29.mock_refreshed_2",
              expires_in: 3600,
              token_type: "Bearer"
            }),
            { status: 200 }
          );
        }
      }
      if (urlStr.includes("googleapis.com/youtube/v3/channels")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "UC_TEST_123",
                snippet: {
                  title: "Science 3D Lab",
                  customUrl: "@science3dlab",
                  thumbnails: { default: { url: "https://example.invalid/avatar.png" } }
                },
                statistics: { subscriberCount: "1200", videoCount: "42" }
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (urlStr.includes("oauth2.googleapis.com/revoke")) {
        return new Response("", { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    };

    const oauth = new YoutubeOAuthClient({
      db: env.db,
      credentialStore: env.credentialStore,
      logger: env.logger,
      fetchFn: mockFetch,
      openExternal: async (url) => {
        openedAuthUrl = url;
        const parsed = new URL(url);
        assert.equal(parsed.searchParams.get("code_challenge_method"), "S256");
        const redirectUri = parsed.searchParams.get("redirect_uri");
        const state = parsed.searchParams.get("state");
        const cbUrl = `${redirectUri}?code=auth_code_999&state=${encodeURIComponent(state)}`;
        await new Promise((resolve, reject) => {
          http.get(cbUrl, (res) => {
            res.resume();
            res.on("end", resolve);
          }).on("error", reject);
        });
      }
    });

    const connected = await oauth.connectInteractive();
    assert.ok(openedAuthUrl.startsWith("https://accounts.google.com/o/oauth2/v2/auth"));
    assert.equal(connected.channelId, "UC_TEST_123");
    assert.equal(connected.channelTitle, "Science 3D Lab");
    assert.equal(connected.authStatus, "connected");

    // Token refresh check (force expiry in past)
    const oldTokens = env.credentialStore.getTokens();
    env.credentialStore.saveTokens({
      ...oldTokens,
      expiresAt: new Date(Date.now() - 10_000).toISOString()
    });
    const refreshedToken = await oauth.ensureValidAccessToken();
    assert.equal(refreshedToken, "ya29.mock_refreshed_2");

    // Account row in SQLite never stores tokens or client_secret
    const accountRow = JSON.stringify(env.db.getActiveYoutubeAccount());
    assert.ok(!accountRow.includes("1//0mock_refresh_token_xyz"));
    assert.ok(!accountRow.includes("ya29."));

    // Disconnection cleans up tokens & DB row
    await oauth.disconnect();
    assert.equal(env.credentialStore.getTokens(), null);
    assert.equal(env.db.getActiveYoutubeAccount(), null);
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Revoked refresh token marks account revoked without crashing", async () => {
  const env = setupPhase8Env();
  try {
    env.credentialStore.importOAuthClient(VALID_DESKTOP_JSON);
    env.credentialStore.saveTokens({
      accessToken: "ya29.expired",
      refreshToken: "1//0revoked_token",
      expiresAt: new Date(Date.now() - 10_000).toISOString(),
      scope: "youtube.upload",
      tokenType: "Bearer"
    });
    env.db.upsertYoutubeAccount({
      id: "primary-youtube-account",
      channelId: "UC_REVOKED",
      channelTitle: "Revoked Channel",
      customUrl: null,
      thumbnailUrl: null,
      subscriberCount: null,
      videoCount: null,
      authStatus: "connected",
      lastError: null,
      connectedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    const oauth = new YoutubeOAuthClient({
      db: env.db,
      credentialStore: env.credentialStore,
      logger: env.logger,
      openExternal: async () => {},
      fetchFn: async () =>
        new Response(
          JSON.stringify({ error: "invalid_grant", error_description: "Token has been revoked." }),
          { status: 400 }
        )
    });

    await assert.rejects(() => oauth.ensureValidAccessToken(), /revoked/i);
    assert.equal(env.db.getActiveYoutubeAccount().authStatus, "revoked");
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Auto-upload defaults disabled; manual privacy & publishAt schedule validation enforced", async () => {
  const env = setupPhase8Env();
  try {
    const ytDefaults = env.db.getYoutubeAutomationConfig();
    assert.equal(ytDefaults.autoUploadCompletedVideos, false);
    assert.equal(ytDefaults.autoPublishImmediately, false);
    assert.equal(ytDefaults.autoScheduleUploads, false);
    assert.equal(ytDefaults.defaultPrivacyStatus, "private");

    // Scheduling validation rejects past time or public/unlisted privacy
    assert.throws(
      () =>
        validatePublishSchedule({
          privacyStatus: "private",
          publishAt: new Date(Date.now() - 60_000).toISOString()
        }),
      /future/i
    );
    assert.throws(
      () =>
        validatePublishSchedule({
          privacyStatus: "public",
          publishAt: new Date(Date.now() + 3600_000).toISOString()
        }),
      /requires privacyStatus to be 'private'/i
    );

    const futureIso = validatePublishSchedule({
      privacyStatus: "private",
      publishAt: new Date(Date.now() + 3600_000).toISOString()
    });
    assert.ok(futureIso);
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Resumable upload, exponential retry, processing poll, custom thumbnail, and local preservation work cleanly", async () => {
  const env = setupPhase8Env();
  try {
    env.credentialStore.importOAuthClient(VALID_DESKTOP_JSON);
    env.credentialStore.saveTokens({
      accessToken: "ya29.valid_token",
      refreshToken: "1//0valid_refresh",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      scope: "youtube.upload",
      tokenType: "Bearer"
    });
    env.db.upsertYoutubeAccount({
      id: "primary-youtube-account",
      channelId: "UC_1",
      channelTitle: "Science 3D Lab",
      customUrl: null,
      thumbnailUrl: null,
      subscriberCount: null,
      videoCount: null,
      authStatus: "connected",
      lastError: null,
      connectedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    const { project, mp4Path, thumbPath } = seedReadyProject(env);
    const callOrder = [];
    let uploadedChunks = 0;
    let simulated503 = false;
    let pollCount = 0;
    let insertedPrivacy = null;

    const mockFetch = async (url, init) => {
      const u = String(url);
      if (u.includes("/upload/youtube/v3/videos?uploadType=resumable")) {
        const meta = JSON.parse(String(init?.body || "{}"));
        insertedPrivacy = meta.status?.privacyStatus;
        callOrder.push("init_resumable");
        return new Response("", {
          status: 200,
          headers: { Location: "https://upload.example.invalid/session/abc" }
        });
      }
      if (u === "https://upload.example.invalid/session/abc") {
        uploadedChunks += 1;
        // Inject one transient 503 error to test exponential backoff retry
        if (uploadedChunks === 2 && !simulated503) {
          simulated503 = true;
          callOrder.push("chunk_503");
          return new Response(JSON.stringify({ error: { message: "Backend error" } }), { status: 503 });
        }
        const range = init?.headers?.["Content-Range"] || "";
        const m = String(range).match(/bytes (\d+)-(\d+)\/(\d+)/);
        if (m) {
          const end = Number(m[2]);
          const total = Number(m[3]);
          callOrder.push(`chunk_${end + 1}/${total}`);
          if (end + 1 < total) {
            return new Response("", {
              status: 308,
              headers: { Range: `bytes=0-${end}` }
            });
          }
          return new Response(JSON.stringify({ id: "YT_VID_001" }), { status: 200 });
        }
      }
      if (u.includes("/youtube/v3/videos?part=status,processingDetails")) {
        pollCount += 1;
        callOrder.push(`poll_${pollCount}`);
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "YT_VID_001",
                processingDetails: {
                  processingStatus: pollCount >= 2 ? "succeeded" : "processing"
                }
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (u.includes("/upload/youtube/v3/thumbnails/set")) {
        callOrder.push("thumbnails_set");
        assert.ok(u.includes("videoId=YT_VID_001"));
        assert.equal(init?.headers?.["Content-Type"], "image/png");
        return new Response(JSON.stringify({ items: [{ default: { url: "ok" } }] }), {
          status: 200
        });
      }
      throw new Error(`Unexpected fetch URL: ${u}`);
    };

    const oauth = new YoutubeOAuthClient({
      db: env.db,
      credentialStore: env.credentialStore,
      logger: env.logger,
      openExternal: async () => {},
      fetchFn: mockFetch
    });
    const apiClient = new YoutubeDataApiClient({
      fetchFn: mockFetch,
      chunkBytes: 256 * 1024,
      maxRetries: 3,
      retryBaseDelayMs: 5
    });
    const ytService = new YoutubePublisherService({
      db: env.db,
      projectManager: env.projectManager,
      credentialStore: env.credentialStore,
      oauthClient: oauth,
      apiClient,
      logger: env.logger,
      processingPollIntervalMs: 1,
      processingMaxPolls: 5
    });

    const job = await ytService.enqueueUpload({
      projectId: project.id,
      title: "How Piezoelectric Crystals Spark",
      description: "Educational Short",
      tags: ["science"],
      categoryId: "28",
      thumbnailRelativePath: path.join("12_thumbnail", "final", "thumbnail.png"),
      privacyStatus: "unlisted",
      publishAt: null
    });
    await ytService.waitForIdle();

    const completed = env.db.getYoutubeUploadJob(job.id);
    assert.equal(completed.status, "published");
    assert.equal(completed.privacyStatus, "unlisted");
    assert.equal(insertedPrivacy, "unlisted");
    assert.equal(completed.youtubeVideoId, "YT_VID_001");
    assert.equal(completed.youtubeUrl, "https://www.youtube.com/watch?v=YT_VID_001");
    assert.equal(completed.thumbnailUploadStatus, "uploaded");
    assert.equal(completed.progressPercent, 100);

    // Thumbnails.set ONLY ran after processingStatus === "succeeded" (poll_2)!
    assert.ok(callOrder.indexOf("thumbnails_set") > callOrder.indexOf("poll_2"));
    assert.ok(callOrder.includes("chunk_503"));

    // Local video and thumbnail remain intact
    assert.equal(fs.existsSync(mp4Path), true);
    assert.equal(fs.existsSync(thumbPath), true);

    // Duplicate upload guard blocks re-queuing same project unless allowReupload=true
    await assert.rejects(
      () =>
        ytService.enqueueUpload({
          projectId: project.id,
          title: "Duplicate Attempt",
          description: "Dup",
          tags: [],
          categoryId: "27",
          thumbnailRelativePath: null,
          privacyStatus: "private",
          publishAt: null
        }),
      /already has an active or completed YouTube upload/i
    );
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Interrupted upload resumes via Range offset without duplicating video, and failed retry succeeds cleanly", async () => {
  const env = setupPhase8Env();
  try {
    env.credentialStore.importOAuthClient(VALID_DESKTOP_JSON);
    env.credentialStore.saveTokens({
      accessToken: "ya29.valid_token",
      refreshToken: "1//0valid_refresh",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      scope: "youtube.upload",
      tokenType: "Bearer"
    });
    env.db.upsertYoutubeAccount({
      id: "primary-youtube-account",
      channelId: "UC_2",
      channelTitle: "Tech Explainers",
      customUrl: null,
      thumbnailUrl: null,
      subscriberCount: null,
      videoCount: null,
      authStatus: "connected",
      lastError: null,
      connectedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    const { project, mp4Path } = seedReadyProject(env, "Resume Test");
    const totalBytes = fs.statSync(mp4Path).size;
    let initCalls = 0;
    const sentRanges = [];

    const mockFetch = async (url, init) => {
      const u = String(url);
      if (u.includes("/upload/youtube/v3/videos?uploadType=resumable")) {
        initCalls += 1;
        return new Response("", {
          status: 200,
          headers: { Location: "https://upload.example.invalid/session/resumed" }
        });
      }
      if (u === "https://upload.example.invalid/session/resumed") {
        const range = String(init?.headers?.["Content-Range"] || "");
        if (range.startsWith("bytes */")) {
          // Report first 256 KiB already uploaded remotely!
          return new Response("", {
            status: 308,
            headers: { Range: `bytes=0-${256 * 1024 - 1}` }
          });
        }
        sentRanges.push(range);
        const m = range.match(/bytes (\d+)-(\d+)\/(\d+)/);
        const end = Number(m[2]);
        const tot = Number(m[3]);
        if (end + 1 < tot) {
          return new Response("", { status: 308, headers: { Range: `bytes=0-${end}` } });
        }
        return new Response(JSON.stringify({ id: "YT_RESUMED_99" }), { status: 200 });
      }
      if (u.includes("/youtube/v3/videos?part=status,processingDetails")) {
        return new Response(
          JSON.stringify({
            items: [{ id: "YT_RESUMED_99", processingDetails: { processingStatus: "succeeded" } }]
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch: ${u}`);
    };

    // Simulate job interrupted mid-upload in previous session
    env.db.upsertYoutubeUploadJob({
      id: "job-resume-1",
      projectId: project.id,
      projectName: project.name,
      title: "Resume Upload Check",
      description: "Test",
      tags: ["tech"],
      categoryId: "28",
      videoRelativePath: path.join("11_video", "final_short.mp4"),
      thumbnailRelativePath: null,
      privacyStatus: "private",
      publishAt: new Date(Date.now() + 7200_000).toISOString(),
      madeForKids: false,
      status: "uploading",
      thumbnailUploadStatus: "skipped",
      progressPercent: 36,
      uploadedBytes: 256 * 1024,
      totalBytes,
      resumableSessionUri: "https://upload.example.invalid/session/resumed",
      youtubeVideoId: null,
      youtubeUrl: null,
      processingStatus: null,
      errorMessage: null,
      authError: false,
      retryCount: 0,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      completedAt: null,
      updatedAt: new Date().toISOString()
    });

    const ytService = new YoutubePublisherService({
      db: env.db,
      projectManager: env.projectManager,
      credentialStore: env.credentialStore,
      oauthClient: new YoutubeOAuthClient({
        db: env.db,
        credentialStore: env.credentialStore,
        logger: env.logger,
        openExternal: async () => {},
        fetchFn: mockFetch
      }),
      apiClient: new YoutubeDataApiClient({
        fetchFn: mockFetch,
        chunkBytes: 256 * 1024,
        retryBaseDelayMs: 5
      }),
      logger: env.logger,
      processingPollIntervalMs: 1
    });

    ytService.recoverInterruptedUploadsOnStartup();
    assert.equal(env.db.getYoutubeUploadJob("job-resume-1").status, "failed");

    ytService.retryUploadJob("job-resume-1");
    await ytService.waitForIdle();

    const finalJob = env.db.getYoutubeUploadJob("job-resume-1");
    assert.equal(initCalls, 0); // NEVER created a second upload session!
    assert.equal(finalJob.status, "scheduled");
    assert.equal(finalJob.youtubeVideoId, "YT_RESUMED_99");
    assert.ok(sentRanges[0].startsWith(`bytes ${256 * 1024}-`));
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

test("Phase 7 completion skips YouTube when disabled or disconnected, and auto-enqueues only when explicitly enabled", async () => {
  const env = setupPhase8Env();
  try {
    const { project } = seedReadyProject(env, "Automation Hook Video");

    const ytService = new YoutubePublisherService({
      db: env.db,
      projectManager: env.projectManager,
      credentialStore: env.credentialStore,
      oauthClient: new YoutubeOAuthClient({
        db: env.db,
        credentialStore: env.credentialStore,
        logger: env.logger,
        openExternal: async () => {}
      }),
      apiClient: new YoutubeDataApiClient({ chunkBytes: 256 * 1024 }),
      logger: env.logger
    });

    // 1. Auto-upload disabled by default -> no upload job even if account existed
    const skippedWhenDisabled = await ytService.onAutomationVideoCompleted(project.id);
    assert.equal(skippedWhenDisabled, null);
    assert.equal(env.db.listYoutubeUploadJobs().length, 0);

    // 2. Enable auto-upload WITHOUT connected account -> still completes safely without failing local project
    ytService.saveAutomationConfig({
      ...env.db.getYoutubeAutomationConfig(),
      autoUploadCompletedVideos: true,
      autoScheduleUploads: true
    });
    const skippedNoAccount = await ytService.onAutomationVideoCompleted(project.id);
    assert.equal(skippedNoAccount, null);
    assert.equal(env.db.listYoutubeUploadJobs().length, 0);

    // 3. Connect account + explicit autoScheduleUploads -> queues upload cleanly as PRIVATE with future publishAt
    env.credentialStore.importOAuthClient(VALID_DESKTOP_JSON);
    env.credentialStore.saveTokens({
      accessToken: "ya29.valid",
      refreshToken: "1//0refresh",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      scope: "youtube.upload",
      tokenType: "Bearer"
    });
    env.db.upsertYoutubeAccount({
      id: "primary-youtube-account",
      channelId: "UC_AUTO",
      channelTitle: "Auto Channel",
      customUrl: null,
      thumbnailUrl: null,
      subscriberCount: null,
      videoCount: null,
      authStatus: "connected",
      lastError: null,
      connectedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    // Cancel worker before enqueueing or inspect queued record before processing fails network in offline test
    await ytService.cancelAll();
    const nextIso = computeNextScheduledPublishIso({
      preferredDays: [0, 1, 2, 3, 4, 5, 6],
      preferredTime: "15:30"
    });
    assert.ok(Date.parse(nextIso) > Date.now());

    // Simulate auto-upload with mocked fetch so it queues cleanly
    const ytMocked = new YoutubePublisherService({
      db: env.db,
      projectManager: env.projectManager,
      credentialStore: env.credentialStore,
      oauthClient: new YoutubeOAuthClient({
        db: env.db,
        credentialStore: env.credentialStore,
        logger: env.logger,
        openExternal: async () => {},
        fetchFn: async () => new Response(JSON.stringify({ id: "V_AUTO" }), { status: 200 })
      }),
      apiClient: new YoutubeDataApiClient({
        chunkBytes: 1024 * 1024,
        fetchFn: async (u) => {
          if (String(u).includes("uploadType=resumable")) {
            return new Response("", {
              status: 200,
              headers: { Location: "https://upload.example.invalid/session/auto" }
            });
          }
          if (String(u).includes("/session/auto")) {
            return new Response(JSON.stringify({ id: "V_AUTO_1" }), { status: 200 });
          }
          if (String(u).includes("processingDetails")) {
            return new Response(
              JSON.stringify({
                items: [{ id: "V_AUTO_1", processingDetails: { processingStatus: "succeeded" } }]
              }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
      }),
      logger: env.logger,
      processingPollIntervalMs: 1
    });

    const queued = await ytMocked.onAutomationVideoCompleted(project.id);
    assert.ok(queued);
    assert.equal(queued.privacyStatus, "private");
    assert.ok(queued.publishAt);
    await ytMocked.waitForIdle();
    const done = env.db.getYoutubeUploadJob(queued.id);
    assert.equal(done.status, "scheduled");
    assert.equal(done.youtubeVideoId, "V_AUTO_1");
  } finally {
    env.db.close();
    fs.rmSync(env.rootDir, { recursive: true, force: true });
  }
});

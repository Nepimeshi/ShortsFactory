import { app, BrowserWindow, net, protocol, safeStorage, shell } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AppSettings, EnvironmentStatus } from "../shared/domainTypes.js";
import { AntigravityAcpClient } from "./acp/client.js";
import { AssetLibraryService } from "./assets/assetLibraryService.js";
import { BlenderService } from "./blender/blenderService.js";
import { AiContentService } from "./content/aiContentService.js";
import { ShortsDatabase } from "./db/database.js";
import { EnvironmentDirectorService } from "./environment/environmentDirectorService.js";
import { AnimationInspectionService } from "./inspection/animationInspectionService.js";
import { registerIpcHandlers } from "./ipc.js";
import { AppLogger } from "./logging/logger.js";
import { ProjectManager } from "./projects/projectManager.js";
import { probeEnvironment } from "./system/environmentProbe.js";
import {
  isPathInsideRoot,
  resolveDefaultAgyPath,
  resolveDefaultBlenderPath,
  resolveDefaultFfmpegPath,
  resolveDefaultPythonPath,
  resolveWindowIconPath
} from "./system/platform.js";
import { ThumbnailMetadataService } from "./thumbnail/thumbnailService.js";
import { AutomationService } from "./automation/automationService.js";
import { TtsCredentialStore } from "./tts/credentialStore.js";
import { TtsService } from "./tts/ttsService.js";
import { VideoAssemblyService } from "./video/videoAssemblyService.js";
import { YoutubeCredentialStore } from "./youtube/credentialStore.js";
import { YoutubeOAuthClient } from "./youtube/oauthClient.js";
import { YoutubeDataApiClient } from "./youtube/youtubeApiClient.js";
import { YoutubePublisherService } from "./youtube/youtubeService.js";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "sf-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
]);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Compiled file lives at dist-electron/main/main/index.js
const WORKSPACE_ROOT = path.resolve(__dirname, "../../..");

let mainWindow: BrowserWindow | null = null;
let db: ShortsDatabase | null = null;
let acpClient: AntigravityAcpClient | null = null;
let blenderService: BlenderService | null = null;
let ttsService: TtsService | null = null;
let videoService: VideoAssemblyService | null = null;
let thumbnailService: ThumbnailMetadataService | null = null;
let automationService: AutomationService | null = null;
let youtubeService: YoutubePublisherService | null = null;
let assetLibraryService: AssetLibraryService | null = null;
let animationInspectionService: AnimationInspectionService | null = null;
let activeProjectManager: ProjectManager | null = null;
let activeProjectId: string | null = null;
let cachedEnvironment: EnvironmentStatus = {
  antigravityCli: { installed: false, path: resolveDefaultAgyPath(), version: null, error: "Not probed yet" },
  blender: { installed: false, path: resolveDefaultBlenderPath(), version: null, error: "Not probed yet" },
  ffmpeg: { installed: false, path: resolveDefaultFfmpegPath(), version: null, error: "Not probed yet" },
  pythonVenv: { installed: false, path: resolveDefaultPythonPath(WORKSPACE_ROOT), version: null, error: "Not probed yet" },
  ttsProvider: {
    status: "unconfigured",
    providerName: "No provider configured",
    detail: "Phase 4 will attach a hosted TTS provider."
  },
  nodeVersion: process.versions.node,
  platform: `${process.platform} (${process.arch})`,
  checkedAt: new Date().toISOString()
};

function createMainWindow(): BrowserWindow {
  const preloadPath = path.join(WORKSPACE_ROOT, "dist-electron/preload/preload/index.js");
  const iconCandidate = resolveWindowIconPath(WORKSPACE_ROOT);

  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    title: "SHORTS FACTORY",
    backgroundColor: "#0d0f12",
    icon: iconCandidate,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, targetUrl) => {
    const devOrigin = process.env.VITE_DEV_SERVER_URL;
    if (devOrigin && targetUrl.startsWith(devOrigin)) {
      return;
    }
    if (targetUrl.startsWith("file://")) {
      return;
    }
    event.preventDefault();
  });

  win.once("ready-to-show", () => {
    if (!process.argv.includes("--smoke-check")) {
      win.show();
    }
  });

  win.webContents.on("preload-error", (_event, preloadFile, error) => {
    console.error(`Preload error in ${preloadFile}:`, error);
    if (process.argv.includes("--smoke-check")) {
      process.exitCode = 1;
      app.quit();
    }
  });

  if (process.argv.includes("--smoke-check")) {
    win.webContents.once("did-finish-load", () => {
      setTimeout(() => {
        win.webContents
          .executeJavaScript(
            `(async () => {
              const hasBridge = typeof window.shortsFactory === "object" && typeof window.shortsFactory.getInitialState === "function";
              const hasNodeRequire = typeof window.require !== "undefined";
              const state = await window.shortsFactory.getInitialState();
              const titleText = document.body.innerText.slice(0, 200);
              return {
                hasBridge,
                hasNodeRequire,
                titleText,
                acpStatus: state.acp.status,
                blender: state.environment.blender,
                ffmpeg: state.environment.ffmpeg,
                agy: state.environment.antigravityCli,
                python: state.environment.pythonVenv,
                tts: state.environment.ttsProvider,
                projectsCount: state.projects.length
              };
            })()`
          )
          .then((result) => {
            console.log("ELECTRON_SMOKE_RESULT:", JSON.stringify(result, null, 2));
            if (!result.hasBridge || result.hasNodeRequire) {
              process.exitCode = 1;
            }
            app.quit();
          })
          .catch((err) => {
            console.error("ELECTRON_SMOKE_FAILED:", err);
            process.exitCode = 1;
            app.quit();
          });
      }, 400);
    });
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(WORKSPACE_ROOT, "dist-renderer/index.html"));
  }

  win.on("closed", () => {
    mainWindow = null;
  });

  return win;
}

function canWriteDirectory(dirPath: string): boolean {
  try {
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function bootstrap(): Promise<void> {
  const userDataDir = app.getPath("userData");
  const useRepoLocalStorage = !app.isPackaged && canWriteDirectory(WORKSPACE_ROOT);
  const dataDir = useRepoLocalStorage
    ? path.join(WORKSPACE_ROOT, "data")
    : path.join(userDataDir, "data");
  const dbPath = path.join(dataDir, "shortsfactory.sqlite");
  const defaultProjectsRoot = useRepoLocalStorage
    ? path.join(WORKSPACE_ROOT, "projects")
    : path.join(app.getPath("documents") || os.homedir(), "ShortsFactoryProjects");

  const defaultSettings: AppSettings = {
    agyBinaryPath: resolveDefaultAgyPath(),
    projectsRootDir: defaultProjectsRoot,
    blenderBinaryPath: resolveDefaultBlenderPath(),
    ffmpegBinaryPath: resolveDefaultFfmpegPath(),
    defaultCategory: "How Everyday Objects Work",
    autoFitNarrationToStoryboard: false,
    disableGpuHip: false,
    enableHipRt: false
  };

  const logger = new AppLogger(path.join(userDataDir, "logs"));
  db = new ShortsDatabase(dbPath, defaultSettings);
  logger.attachStore((level, source, message, details) =>
    db!.recordAppLog(level, source, message, details)
  );

  const projectManager = new ProjectManager(db, logger, () => db!.getSettings().projectsRootDir);
  activeProjectManager = projectManager;

  const getApprovedRoots = (): string[] => {
    const roots = [WORKSPACE_ROOT, db!.getSettings().projectsRootDir];
    if (activeProjectId) {
      const active = projectManager.getProject(activeProjectId);
      if (active) roots.unshift(active.workspacePath);
    }
    return Array.from(new Set(roots.map((r) => path.resolve(r))));
  };

  acpClient = new AntigravityAcpClient(
    db,
    logger,
    () => db!.getSettings().agyBinaryPath,
    getApprovedRoots
  );

  const environmentDirectorService = new EnvironmentDirectorService(
    db,
    projectManager,
    logger,
    acpClient,
    userDataDir
  );

  const contentService = new AiContentService(
    db,
    projectManager,
    acpClient,
    logger,
    () => db!.getSettings().projectsRootDir,
    (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("event:content-progress", progress);
      }
    }
  );

  blenderService = new BlenderService(
    db,
    projectManager,
    logger,
    WORKSPACE_ROOT,
    () => db!.getSettings().blenderBinaryPath,
    (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("event:blender-progress", state);
      }
    }
  );
  blenderService.recoverInterruptedGpuStateOnStartup();

  const credentialStore = new TtsCredentialStore(userDataDir, safeStorage, logger);
  ttsService = new TtsService(
    db,
    projectManager,
    credentialStore,
    logger,
    () => db!.getSettings().ffmpegBinaryPath,
    (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("event:tts-progress", progress);
      }
    }
  );

  videoService = new VideoAssemblyService(
    db,
    projectManager,
    logger,
    () => db!.getSettings().ffmpegBinaryPath,
    (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("event:video-progress", state);
      }
    }
  );

  thumbnailService = new ThumbnailMetadataService(
    db,
    projectManager,
    acpClient,
    logger,
    WORKSPACE_ROOT,
    userDataDir,
    () => db!.getSettings().blenderBinaryPath,
    () => db!.getSettings().ffmpegBinaryPath,
    (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("event:thumbnail-progress", progress);
      }
    }
  );

  const ytCredStore = new YoutubeCredentialStore(userDataDir, safeStorage, logger);
  const ytOAuthClient = new YoutubeOAuthClient({
    db,
    credentialStore: ytCredStore,
    logger,
    openExternal: (url) => shell.openExternal(url)
  });
  const ytApiClient = new YoutubeDataApiClient();
  youtubeService = new YoutubePublisherService({
    db,
    projectManager,
    credentialStore: ytCredStore,
    oauthClient: ytOAuthClient,
    apiClient: ytApiClient,
    logger,
    emitProgress: (evt) => {
      if (!shuttingDown && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("event:youtube-progress", evt);
      }
    }
  });
  youtubeService.recoverInterruptedUploadsOnStartup();

  assetLibraryService = new AssetLibraryService({
    db,
    projectManager,
    logger,
    workspaceRoot: WORKSPACE_ROOT,
    userDataDir,
    getBlenderBinaryPath: () => db!.getSettings().blenderBinaryPath,
    getProjectsRootDir: () => db!.getSettings().projectsRootDir,
    emitProgress: (evt) => {
      if (!shuttingDown && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("event:asset-progress", evt);
      }
    }
  });

  animationInspectionService = new AnimationInspectionService({
    db,
    projectManager,
    logger,
    workspaceRoot: WORKSPACE_ROOT,
    getBlenderBinaryPath: () => db!.getSettings().blenderBinaryPath,
    getFfmpegBinaryPath: () => db!.getSettings().ffmpegBinaryPath,
    acpClient,
    emitProgress: (state) => {
      if (!shuttingDown && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("event:inspection-progress", state);
      }
    }
  });

  automationService = new AutomationService({
    db,
    projectManager,
    logger,
    contentService,
    blenderService,
    ttsService,
    videoService,
    thumbnailService,
    animationInspectionService,
    assetLibraryService,
    environmentDirectorService,
    getFfmpegPath: () => db!.getSettings().ffmpegBinaryPath,
    getProjectsRootDir: () => db!.getSettings().projectsRootDir,
    onProjectCompleted: async (projectId) => {
      await youtubeService?.onAutomationVideoCompleted(projectId);
    },
    emitProgress: (evt) => {
      if (!shuttingDown && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("event:automation-progress", evt);
      }
    }
  });
  automationService.initializeOnStartup();

  cachedEnvironment = await probeEnvironment(db.getSettings(), WORKSPACE_ROOT);
  logger.info("app", "Shorts Factory initialized", {
    workspaceRoot: WORKSPACE_ROOT,
    blender: cachedEnvironment.blender.version,
    ffmpeg: cachedEnvironment.ffmpeg.version,
    agy: cachedEnvironment.antigravityCli.version
  });

  registerIpcHandlers({
    getWindow: () => mainWindow,
    db,
    dbPath,
    userDataDir,
    logger,
    projectManager,
    acpClient,
    contentService,
    blenderService,
    ttsService,
    videoService,
    thumbnailService,
    automationService,
    youtubeService,
    assetLibraryService,
    animationInspectionService,
    environmentDirectorService,
    probeEnv: () => probeEnvironment(db!.getSettings(), WORKSPACE_ROOT),
    getActiveProjectId: () => activeProjectId,
    setActiveProjectId: (id) => {
      activeProjectId = id;
    },
    getCachedEnvironment: () => cachedEnvironment,
    setCachedEnvironment: (env) => {
      cachedEnvironment = env;
    }
  });

  mainWindow = createMainWindow();
}

app.whenReady().then(() => {
  protocol.handle("sf-media", async (request) => {
    try {
      const parsed = new URL(request.url);
      const projectId = decodeURIComponent(parsed.hostname);
      const relPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, "")).replace(/\\/g, "/");
      const project = activeProjectManager?.getProject(projectId);
      if (!project || !relPath) {
        return new Response("Not Found", { status: 404 });
      }
      const videoRoot = path.resolve(project.workspacePath, "11_video");
      const audioRoot = path.resolve(project.workspacePath, "08_audio");
      const thumbRoot = path.resolve(project.workspacePath, "12_thumbnail");
      const rendersRoot = path.resolve(project.workspacePath, "10_renders");
      const resolved = path.resolve(project.workspacePath, relPath);
      const allowed =
        isPathInsideRoot(resolved, videoRoot) ||
        isPathInsideRoot(resolved, audioRoot) ||
        isPathInsideRoot(resolved, thumbRoot) ||
        isPathInsideRoot(resolved, rendersRoot);
      if (!allowed || !fs.existsSync(resolved)) {
        return new Response("Forbidden", { status: 403 });
      }
      return net.fetch(pathToFileURL(resolved).href, { headers: request.headers });
    } catch {
      return new Response("Invalid Media Request", { status: 400 });
    }
  });

  void bootstrap();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
});

let shuttingDown = false;
app.on("before-quit", (event) => {
  if (shuttingDown) return;
  shuttingDown = true;
  event.preventDefault();

  Promise.resolve()
    .then(async () => {
      if (youtubeService) {
        await youtubeService.cancelAll();
      }
      if (automationService) {
        await automationService.stopAutomation({ isShutdown: true });
      }
      if (thumbnailService) {
        await thumbnailService.cancelGeneration();
      }
      if (videoService) {
        await videoService.cancelAssembly();
      }
      if (ttsService) {
        ttsService.cancelGeneration();
      }
      if (blenderService) {
        await blenderService.cancelActiveJob();
      }
      if (animationInspectionService) {
        await animationInspectionService.cancelActiveJob();
      }
      if (acpClient) {
        await acpClient.disconnect();
      }
      if (db) {
        db.close();
      }
    })
    .finally(() => {
      app.exit(0);
    });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

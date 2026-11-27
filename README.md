# Shorts Factory

**Local-first, AI-assisted 3D educational YouTube Shorts production studio** built with Electron, React 19, TypeScript, Blender 5.3, FFmpeg, SQLite, and Google Antigravity ACP.

> **License Notice:** Shorts Factory is licensed under the **PolyForm Noncommercial License 1.0.0** ([LICENSE](LICENSE)). It does not grant unrestricted commercial redistribution rights.

---

## Purpose & Highlights

Shorts Factory turns educational topics into vertical 9:16 3D-animated YouTube Shorts using **two independent production modes**:

- **Manual Mode (Default):** Full creative control over every stage — Ideas, Research, Script, Storyboard, Animation Blueprint & Visual Style Bible, Free 3D Asset Library, 3D Scene Builder, Animation QC Inspection, Render Queue, Voice Studio, Video Assembly, Thumbnail & Metadata Studio, and optional YouTube Publishing.
- **Full Automation Mode (Opt-in):** A modular 13-stage dependency-aware production orchestrator (`ProductionOrchestrator` + `AutomationService`) with pause/resume/cancel, classified failure handling, crash recovery, quality control gates, and optional local scheduling.

No paid 3D generation APIs (such as Meshy or Tripo) are required, no YouTube upload is mandatory, and CPU rendering works out of the box without any GPU.

---

## Screenshots

> _Placeholder section — replace with actual application screenshots before tagging a public release:_
>
> - `docs/screenshots/dashboard.png` — Studio Dashboard & Antigravity ACP panel
> - `docs/screenshots/animation-director.png` — Animation Blueprint, Visual Style Bible & Asset Registry
> - `docs/screenshots/asset-library.png` — Free 3D Asset Library (Poly Haven, 3D Asset Server, Grab3D)
> - `docs/screenshots/animation-qc.png` — CPU Animation Inspection & Contact Sheets
> - `docs/screenshots/automation-studio.png` — 13-Stage Automation Studio

---

## Main Features

1. **Idea Generator, Grounded Research & Script/Storyboard Studio** — Generates educational concepts, collects grounded sources with explicit uncertainty tracking, writes timed scripts, and compiles versioned `production.json` (schema v2.0.0).
2. **AI Animation Director** — Creates frame-accurate shot blueprints, editable/saveable **Visual Style Bible** presets, a **Persistent Asset Registry** (`sf_asset_id`), and strict pre-Blender validation.
3. **100% Free 3D Asset Library & Automatic Downloader** — Searches documented public APIs (**3D Asset Server**, **Poly Haven**, **Grab3D**), enforces **CC0** by default (with optional **CC BY** + automatic `ATTRIBUTION.txt` generation), downloads atomically with HTTP Range resume & ZIP traversal protection, validates models on CPU in Blender, caches across projects, and falls back cleanly to procedural Blender geometry.
4. **Blender 5.3 Procedural + Imported 3D Engine** — Compiles procedural geometry and imported `.glb`/`.gltf`/`.fbx`/`.obj`/`.blend` models with Principled BSDF materials, 9:16 cameras, lighting, F-curve easing, and constraints.
5. **Animation Inspection & Automatic Quality Control (CPU-Only)** — Renders low-res 25% / 4-sample CPU contact sheets under `10_renders/inspection/`, checks scene structure, motion continuity, camera framing, and scientific-visualization-aware geometry interactions, runs honest multimodal Vision AI only when the connected ACP runtime advertises `promptCapabilities.image`, and applies reversible checkpointed repairs (default max 2 attempts/shot).
6. **Multi-GPU Cycles Architecture** — Supports **CPU** (default), **NVIDIA OptiX** (preferred for RTX), **NVIDIA CUDA**, and **AMD HIP** (opt-in) with independent per-backend health tracking, multi-GPU device selection, mixed-backend prevention, safe 64×64 preflight checks, and crash recovery.
7. **Voice Studio & Subtitles** — Provider-independent TTS (ElevenLabs, Google Cloud TTS, or manual audio import), duration fitting, and synchronized SRT/VTT subtitles.
8. **FFmpeg Video Assembly & Thumbnail/Metadata Studio** — Combines completed PNG frames, WAV narration, burned/soft subtitles, optional music/SFX, Blender/AI thumbnails, and validated YouTube metadata.
9. **Optional YouTube Publishing** — Independent OAuth 2.0 PKCE uploader with resumable uploads and local package preservation (disabled by default).

---

## Architecture Overview

```
src/
├── main/
│   ├── acp/          # Antigravity ACP client, WorkspaceGuard, multimodal capability check
│   ├── assets/       # Free 3D providers (shep3d, Poly Haven, Grab3D), licenseFilter, safeDownloader
│   ├── automation/   # AutomationService + modular 13-stage ProductionOrchestrator
│   ├── blender/      # BlenderService, gpuBackendManager (CPU/OptiX/CUDA/HIP)
│   ├── content/      # AiContentService, animationDirector, JSON schema validators
│   ├── db/           # SQLite (node:sqlite WAL) persistence & additive migrations
│   ├── inspection/   # AnimationInspectionService (CPU QC & reversible safe repairs)
│   ├── projects/     # ProjectManager & workspace directory scaffolding
│   ├── system/       # Environment probe & sanitized diagnostics
│   ├── thumbnail/    # Thumbnail & YouTube metadata service
│   ├── tts/          # ElevenLabs & Google Cloud TTS adapters + OS keychain credential store
│   ├── video/        # FFmpeg assembly & FFprobe validation
│   └── youtube/      # Optional YouTube Data API v3 OAuth & resumable uploader
├── preload/          # Sandboxed contextBridge (`window.shortsFactory`)
├── renderer/         # React 19 + TypeScript UI (Vite)
└── shared/           # Shared domain types & IPC channel contracts
blender_engine/       # Modular Python 3 / Blender 5.3 scene builder, animator, importer & CPU QC
```

---

## Technology Stack

- **Desktop & UI:** Electron 45, React 19, TypeScript 7, Vite 8
- **Database:** Node.js built-in `node:sqlite` (WAL mode)
- **3D & Video:** Blender 5.3 (Python API), FFmpeg / FFprobe
- **AI Protocol:** `@agentclientprotocol/sdk` (`agy acp`)

---

## System Requirements

### Required
- **OS:** Linux (Arch / CachyOS / Ubuntu / Debian / Fedora) **or** Windows 10 / Windows 11 (x64)
- **Node.js:** v22 or newer (includes built-in `node:sqlite`) and `npm`
- **Blender:** 5.x (headless 3D scene generation, CPU validation & rendering — installed separately, not bundled)
- **FFmpeg & FFprobe:** video assembly, contact sheets & media validation (installed separately, not bundled)
- **Python 3:** optional local `.venv` and safe ZIP archive verification

### Optional (Not required to run the app)
- **Google Antigravity CLI (`agy` / `agy.exe`):** for AI-powered idea, research, script, storyboard, and Animation Blueprint generation via ACP (no Gemini API key required)
- **NVIDIA Driver:** enables **NVIDIA OptiX** (RTX) or **NVIDIA CUDA** rendering (no separate CUDA Toolkit install required)
- **AMD ROCm / HIP:** opt-in AMD GPU rendering (CPU remains the safe default)
- **ElevenLabs / Google Cloud TTS:** hosted voice narration (manual audio import works without either)
- **YouTube OAuth Client:** optional direct uploading (local export works without it)

---

## Quick Start — Linux (One-Command Setup)

```bash
# 1. Make sure the installer is executable and run it
chmod +x install.sh
./install.sh

# 2. Launch Shorts Factory
npm start
```

> **Tip:** Run `./install.sh --check-only` first if you want to preview which dependencies are already installed without making any changes.

---

## Quick Start — Windows 10 / 11 (x64)

### 1. Install External Dependencies

Shorts Factory does not bundle Blender, FFmpeg, or the Antigravity CLI. Install them separately:

1. **Node.js 22+ (x64)** — Download from [nodejs.org](https://nodejs.org/) (needed only if running from source; not needed for packaged installers).
2. **Blender 5.x (Windows x64)** — Download from [blender.org/download](https://www.blender.org/download/) (default install path `C:\Program Files\Blender Foundation\Blender 5.x\blender.exe` is auto-detected).
3. **FFmpeg & FFprobe (Windows x64)** — Install via WinGet or download a Windows build:
   ```powershell
   winget install Gyan.FFmpeg
   ```
   Ensure `ffmpeg.exe` and `ffprobe.exe` are on your `PATH`, or select `ffmpeg.exe` in **Settings → Browse…**.
4. **Google Antigravity CLI (`agy.exe`)** — Install with the official PowerShell command:
   ```powershell
   irm https://antigravity.google/cli/install.ps1 | iex
   ```
   Verify installation and sign in once before launching Shorts Factory:
   ```powershell
   & "$env:LOCALAPPDATA\agy\bin\agy.exe" --version
   & "$env:LOCALAPPDATA\agy\bin\agy.exe" login
   ```
   Shorts Factory automatically detects `%LOCALAPPDATA%\agy\bin\agy.exe` and launches `agy.exe acp` over stdio using your authenticated CLI session (no Gemini API key needed).

### 2. Run from Source or Install Packaged Windows Build

**From source (PowerShell):**
```powershell
npm ci
npm run typecheck
npm run build
npm start
```

**Windows Installer / Portable Build:**
- Build locally on Windows with `npm run package:win` (outputs NSIS installer + portable `.exe` in `dist-release-win/`), **or**
- Download build artifacts from the **Windows Build & Verification** GitHub Actions workflow (`.github/workflows/windows-build.yml`).

### 3. First Launch & Windows Notes

- Open **Settings** to verify detected paths for `agy.exe`, `blender.exe`, `ffmpeg.exe`, and your **Projects Storage Root** (use the **Browse…** buttons to select custom locations — paths with spaces, Unicode characters, and non-`C:` drives are supported).
- **User Data & Projects:** Packaged Windows builds store SQLite data, logs, and encrypted credentials in `%APPDATA%\shortsfactory` (outside the installation folder) and default projects in `%USERPROFILE%\Documents\ShortsFactoryProjects`.
- **Credential Storage:** TTS API keys and YouTube OAuth tokens are encrypted using **Windows DPAPI** via Electron `safeStorage` (`windows-dpapi`) — never stored as plaintext.
- **GPU Backends:** **CPU** is the default. NVIDIA OptiX / CUDA and AMD HIP (opt-in) are probed directly through Blender Cycles; Shorts Factory never auto-installs GPU drivers or auto-enables HIP.
- **Known Windows Limitations:**
  - Builds produced by GitHub Actions are **unsigned** (no code-signing certificate), so Windows SmartScreen may show an "Unknown publisher" prompt on first run.
  - Windows packaging and full live runtime verification (Blender/FFmpeg/Antigravity CLI) must be executed on Windows 10/11 x64 or the `windows-latest` CI runner.

---

### Manual Installation (Linux Without `install.sh`)

```bash
# Install Node.js dependencies using the lockfile
npm ci

# Typecheck & build Electron + Renderer
npm run typecheck
npm run build

# Launch the desktop app
npm start
```

### First-Time Setup & Beginner's Guide

New to Shorts Factory? Read **[docs/FIRST_TIME_GUIDE.md](docs/FIRST_TIME_GUIDE.md)** for a friendly walkthrough of what to configure the very first time you open the app and how to create your first 3D YouTube Short step by step.

### Running Tests & Packaging

```bash
# Run automated tests (CPU-only / mocked external APIs)
npm test

# Build a Linux release package (on Linux)
npm run package:linux

# Build a Windows x64 NSIS installer + portable executable (on Windows)
npm run package:win
```

---

## Configuration Guides

- **Blender & Multi-GPU:** Configure the Blender binary path in **Settings**. **CPU** is the safe default. On NVIDIA systems, proprietary Linux drivers enable **OptiX** (RTX) or **CUDA** automatically without needing a separate CUDA Toolkit install. **AMD HIP** is opt-in and never enabled automatically.
- **FFmpeg:** Ensure `ffmpeg` and `ffprobe` are installed and reachable (or set the binary path in **Settings**).
- **Antigravity ACP:** Install `agy` and connect from the **Antigravity Studio** drawer. `GEMINI_API_KEY` is stripped from the subprocess environment so `agy acp` uses your authenticated CLI session.
- **TTS Providers:** Add ElevenLabs or Google Cloud TTS credentials in **Settings → TTS Provider Credentials** (stored encrypted via OS keychain / Electron `safeStorage`), or import narration audio manually.
- **Free 3D Asset Providers:** No API keys required. Defaults to **CC0** only; optionally enable **CC BY** in Settings to auto-generate `ATTRIBUTION.txt` records.
- **YouTube Integration (Optional):** See [docs/YOUTUBE_OAUTH_SETUP.md](docs/YOUTUBE_OAUTH_SETUP.md).

---

## Credential Security

- API keys and OAuth tokens are stored encrypted via Electron `safeStorage` (OS keychain) or session-only memory — **never** written to `production.json`, project directories, logs, or renderer bundles.
- Diagnostic exports and application logs automatically redact API keys, Bearer tokens, and OAuth secrets.
- See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

---

## Troubleshooting & Known Limitations

- **AMD RX 6900 XT / ROCm 10.1 HIP Stability:** On certain Linux kernel + ROCm combinations, full-resolution HIP Cycles renders can trigger `HSA_STATUS_ERROR_MEMORY_FAULT`. Keep **CPU** selected (default) or disable HIP in Settings; never force HIP without passing a fresh 64×64 preflight.
- **NVIDIA Hardware Testing:** NVIDIA OptiX and CUDA discovery, multi-GPU selection, and failure recovery are implemented and verified with unit/integration mocks; live NVIDIA kernel compilation requires testing on physical NVIDIA hardware.
- **Visual AI Inspection:** Only executes when the connected `agy acp` runtime explicitly advertises `capabilities.promptCapabilities.image === true`; otherwise the inspector runs deterministic Blender checks and presents CPU contact sheets for manual review.

---

## License

Licensed under the **PolyForm Noncommercial License 1.0.0** — see [LICENSE](LICENSE).
Third-party 3D assets downloaded via Poly Haven, 3D Asset Server, or Grab3D retain their individual licenses (CC0 or CC BY) and are excluded from this repository.

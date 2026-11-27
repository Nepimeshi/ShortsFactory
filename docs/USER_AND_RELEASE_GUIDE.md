# Shorts Factory — User, Packaging & Operations Guide (v1.0.0)

## 1. Installation (Linux / CachyOS)

### Packaged Release Bundle
1. Extract the release tarball:
   ```bash
   tar -xzf ShortsFactory-1.0.0-linux-x64.tar.gz
   cd ShortsFactory-linux-x64
   ```
2. Optional desktop launcher setup (adds `~/.local/bin/shorts-factory`, menu icon, and `.desktop` entry):
   ```bash
   ./install-desktop.sh
   ```
3. Launch Shorts Factory from your application menu or run `./shorts-factory`.

### Development Setup from Source
```bash
npm install
npm run build
npm start
```

### External System Dependencies
Ensure these tools are installed and discoverable in `PATH` or configured in **Settings**:
- **Google Antigravity CLI (`agy`)**: Authenticated locally for Antigravity ACP sessions.
- **Blender (`blender`)**: Tested on Blender 5.3.0 (CPU rendering is the default).
- **FFmpeg & FFprobe (`ffmpeg`, `ffprobe`)**: Required for MP4 assembly, probing, and Video Quality Validation.

---

## 2. First Launch

- Shorts Factory opens directly into **Manual Mode** by default. Automation and YouTube uploads never run automatically on startup.
- Verify dependency status under **Dashboard** or **Diagnostics -> Refresh Probes**.
- Review storage paths in **Diagnostics**:
  - **Packaged builds** persist SQLite metadata inside `~/.config/ShortsFactory/data/shortsfactory.sqlite`, logs inside `~/.config/ShortsFactory/logs/`, OS-encrypted credentials in `~/.config/ShortsFactory/`, and projects inside `~/ShortsFactoryProjects/`.
  - **Development builds** use `./data/` and `./projects/` in the repository root.

---

## 3. Manual Video Production Workflow

You can operate every stage manually and independently:
1. **Idea Generator**: Generate categorized YouTube Shorts ideas (`5–10` ideas per run) and click **Develop Idea**.
2. **Research & Scripts**: Run fact-checked AI research via Antigravity ACP, then generate and edit the narration script (`01_research/`, `03_script/`).
3. **Storyboard**: Generate/edit scene timing & camera instructions and export `production.json`.
4. **3D Scene Builder**: Generate procedural Blender scenes (`07_blender/generate_scene.py`, `scene.blend`) and per-scene CPU/opt-in previews (`10_renders/previews/`).
5. **Render Queue**: Render the image frame sequence (`10_renders/frames/`) using **CPU** by default.
6. **Voice Studio**: Configure ElevenLabs or Google Cloud TTS credentials (OS `safeStorage`), generate narration, auto-fit speed to storyboard duration, and generate/edit subtitles (`08_audio/subtitles.srt` / `.vtt`).
7. **Video Assembly**: Mux rendered frames, voiceover, background music, SFX, and burned-in subtitles into vertically formatted `11_video/final_short.mp4`, with FFprobe verification.
8. **Thumbnail Studio**: Generate JPEG/PNG thumbnails (`12_thumbnail/`) and research-grounded YouTube metadata/publishing packages (`09_metadata/`).
9. **Reopening Projects**: Select any saved project from **Dashboard** to restore its database records, generated assets, and timelines.

---

## 4. Full Automation (Optional)

Open **Automation Studio** to configure opt-in batch generation:
- **Manual Mode** (default): Disables unattended runs completely.
- **Assisted**: Pauses after idea selection and after storyboard/production package for approval.
- **Semi-Automatic**: Generates AI research/script/storyboard/`production.json`, then awaits approval before Blender 3D rendering and TTS.
- **Full Automation**: Runs all 14 stages through the FFprobe quality gate automatically.
- Includes duplicate-topic rejection, category rotation, local active-window scheduling, TTS daily/per-video character caps, disk/RAM headroom guards, cached audio reuse, and partial Blender frame crash recovery.

---

## 5. Blender & CPU Rendering Configuration

- **CPU rendering is the default** across **Render Queue** and **Automation Studio** for unattended stability across GPUs and drivers.
- Hardware acceleration (such as AMD HIP) is strictly manual opt-in; no HIP benchmarks or GPU requirements are imposed during startup or automated tests.
- To reduce RAM pressure on large scenes, Shorts Factory renders sequentially (1 active Blender process by default) and resumes only missing `[startFrame..endFrame]` ranges after interruptions.

---

## 6. Text-to-Speech Configuration

- Configure **ElevenLabs** or **Google Cloud TTS** API credentials under **Settings** (encrypted using OS `safeStorage` or session-only memory).
- Set daily and per-video character limits inside **Automation Studio -> Automation & Cost Settings** to protect TTS quotas.
- Automatic tests mock TTS adapters so test suites never consume live ElevenLabs or Google Cloud credits.

---

## 7. Project Management & Export Locations

Each project lives in its own isolated slug folder inside your **Projects Storage Root**:
- `01_research/research.json` — Verified facts & sources
- `02_idea/idea.json` — Original Shorts concept
- `03_script/script.json` — Narration script
- `04_storyboard/storyboard.json` & `production.json` — Scene/animation specs
- `07_blender/` — `generate_scene.py`, `scene.blend`, scene report
- `08_audio/` — Narration audio, alignment JSON, `subtitles.srt`, `subtitles.vtt`
- `09_metadata/` — `metadata.json`, version history, `publishing_package.json`
- `10_renders/` — Scene previews & PNG frame sequences (`frames/`)
- `11_video/` — `final_short.mp4` and `assembly_report.json`
- `12_thumbnail/` — Thumbnail previews and final `thumbnail.jpg` / `thumbnail.png`

---

## 8. YouTube Connection & Publishing

See [YOUTUBE_OAUTH_SETUP.md](file:///home/misagh/ShortsFactory/docs/YOUTUBE_OAUTH_SETUP.md) for detailed instructions on creating a Google Cloud Project, enabling **YouTube Data API v3**, importing a Desktop OAuth JSON, connecting your channel via system browser, uploading manually, configuring **Private** / **Unlisted** / **Public** visibility, scheduling `publishAt` releases, and optionally enabling YouTube Auto-Upload (disabled by default).

---

## 9. Diagnostics & Video Quality Validation

Open the **Diagnostics** tab at any time to:
- Probe live tool versions (**Blender**, **FFmpeg/FFprobe**, **Antigravity CLI**) and free disk/RAM headroom.
- Inspect recent errors across App logs, Automation logs, Failed Jobs, Failed YouTube uploads, and Crash Recovery items.
- Run **Video Quality Check** on the active project (checks container/codec, project-configured resolution/aspect ratio/FPS, duration, non-silent audio, valid monotonic SRT timestamps, thumbnail dimensions, and metadata completeness, plus a factual-accuracy reminder).
- Clean temporary scratch files (`tmp_*`, `.tmp-*`) safely without touching final MP4s, audio, thumbnails, or `.blend` files.
- Click **Export Diagnostic Report** to save a redacted JSON bundle guaranteed free of API keys and OAuth tokens.

---

## 10. Troubleshooting

- **Pre-flight tool error (`Blender` / `FFmpeg` / `agy` missing)**: Set exact binary paths in **Settings** and click **Save Settings** -> **Refresh Probes** in **Diagnostics**.
- **OAuth fails with `redirect_uri_mismatch` or `Web application` error**: Download a **Desktop app** OAuth client JSON from Google Cloud Console (not Web application).
- **YouTube `publishAt` rejected**: Scheduled publishing strictly requires **Privacy = Private** and a future date/time (`>= 1 min` ahead).
- **Large log growth**: Log files automatically rotate at 2 MiB (`.1`..`.3`), and SQLite log history can be trimmed using **Diagnostics -> Prune Old Logs**.

---

## 11. Backup, Recovery & Updating the Application

- **Backups**: Back up your persistent `Projects Storage Root` (`~/ShortsFactoryProjects`) and SQLite/config directory (`~/.config/ShortsFactory`). Note that OS keychain-encrypted secrets are bound to your local desktop user keyring; keep a safe copy of your original Google OAuth JSON / TTS API keys separately.
- **Upgrades**: Extract a newer `ShortsFactory-*-linux-x64.tar.gz` bundle into your install directory and re-run `./install-desktop.sh`. Because all databases, credentials, logs, and projects reside under `~/.config/ShortsFactory` and `~/ShortsFactoryProjects`, your existing projects and settings persist cleanly across updates.

---

## 12. Reproducible Test Commands

```bash
# Type check and production build
npm run typecheck
npm run build

# Automated unit, DB, security, TTS, FFmpeg, Thumbnail, Automation, YouTube, and Phase 9 QA tests
node --test --test-reporter=spec tests/database-and-projects.test.mjs tests/workspace-guard.test.mjs tests/phase2-validators.test.mjs tests/phase4-tts.test.mjs tests/phase5-ffmpeg.test.mjs tests/phase6-thumbnails.test.mjs tests/phase7-automation.test.mjs tests/phase8-youtube.test.mjs tests/phase9-release-qa.test.mjs

# Live Antigravity ACP integration check
node --test --test-reporter=spec tests/acp-integration.test.mjs

# Build Linux distributable archive and verify packaged binary startup
npm run package:linux
./dist-release/ShortsFactory-linux-x64/shorts-factory --smoke-check
```

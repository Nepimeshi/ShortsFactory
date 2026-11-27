# Shorts Factory — First-Time Setup & Beginner's Guide

Welcome to **Shorts Factory**! This guide walks you through everything you need to do the very first time you open the app, followed by a quick, beginner-friendly tour of how to create your first 3D educational YouTube Short.

---

## Part 1: First-Time Setup (5 Minutes)

When you launch Shorts Factory (`npm start`), it starts safely in **Manual Mode** with **CPU rendering** enabled by default. Nothing is uploaded, no paid APIs are called, and no background automation runs until you turn it on.

### Step 1 — Check Your Environment in **Settings**
1. Click **Settings** at the bottom of the left sidebar.
2. Verify that **Blender** and **FFmpeg** show as installed (green).
   - If you ran `./install.sh`, these should already be detected automatically.
   - If either path is missing, enter the binary path (for example `/usr/bin/blender` or `ffmpeg`) and click **Save Settings**.
3. Check the **Projects Root Directory** — this is where all your video projects, 3D scenes, previews, and final MP4 files will be saved locally.

### Step 2 — Connect AI Assistant (Optional, Recommended)
Shorts Factory uses the local **Antigravity CLI (`agy acp`)** for AI-assisted idea generation, research, scriptwriting, storyboarding, and Animation Blueprint direction.
1. Look at the **Antigravity Studio** drawer on the right side of the window (if hidden, click **Show AI Studio** in the top-right bar).
2. Click **Connect**.
3. Once connected, you can pick your preferred AI model and thinking level directly inside the drawer.
- _Note:_ Even without AI connected, you can still create projects, write/edit scripts & storyboards manually, browse/download free 3D assets, build Blender scenes, run CPU Animation QC, and assemble videos.

### Step 3 — Choose Your Compute Device (Safe Default: CPU)
- **CPU** is selected by default and works on every machine without GPU driver issues.
- **NVIDIA GPU users (RTX / GTX):** Go to **3D Scene Builder** and click **Detect GPU**. If your NVIDIA driver is installed, **NVIDIA OptiX** (RTX) or **NVIDIA CUDA** will appear. Click **Preflight** to run a quick 64×64 test frame before using GPU rendering.
- **AMD GPU users:** AMD HIP is opt-in and disabled/untested by default for stability. Keep **CPU** selected unless you specifically want to test HIP in Settings.

### Step 4 — Optional Integrations (Skip Until You Need Them)
- **Voice Narration (TTS):** In **Settings → TTS Provider Credentials**, you can optionally add an ElevenLabs or Google Cloud TTS key (stored encrypted in your OS keychain). You can also skip this and import your own `.wav`/`.mp3` narration in **Voice Studio**.
- **Free 3D Asset Library:** Works immediately with **zero accounts or API keys** (searches **Poly Haven**, **3D Asset Server**, and **Grab3D**). Defaults to **CC0** (no attribution needed). In **Settings**, you can optionally enable **CC BY** assets — Shorts Factory will automatically save `ATTRIBUTION.txt` files for you.
- **YouTube Publishing:** Completely optional and disabled by default. If you ever want direct uploads, see [YOUTUBE_OAUTH_SETUP.md](YOUTUBE_OAUTH_SETUP.md).

---

## Part 2: How to Create Your First Short (Manual Mode)

The left sidebar is arranged in the exact order you produce a video:

1. **Dashboard** — Create a new project or switch between existing projects.
2. **Idea Generator** — Pick a category (e.g., *Science*, *Engineering*, *Everyday Objects*) and generate 5–10 Shorts ideas. Click **Develop into Project** on your favorite idea.
3. **Research & Scripts** — Run factual research (with saved sources and uncertainty notes), then generate or edit your 30–60 second narration script.
4. **Storyboard** — Generate a scene-by-scene 3D storyboard and export `production.json`.
5. **Animation Director** — Turn your storyboard into a frame-accurate **Animation Blueprint**:
   - Choose or customize a **Visual Style Bible** preset (colors, lighting, camera language).
   - Inspect the **Persistent Asset Registry** so objects keep the same look across scenes.
   - Click **Validate Plan**, then **Approve Blueprint**.
6. **3D Asset Library** — Search free CC0 3D models across Poly Haven, 3D Asset Server, and Grab3D, or click **Auto-Discover for Active Project** to automatically download and CPU-validate matching models (anything not found falls back cleanly to Blender's built-in procedural 3D engine).
7. **3D Scene Builder** — Click **Generate 3D Scenes** to build `07_blender/scene.blend` automatically with your cameras, lighting, imported/procedural models, and keyframes.
8. **Animation QC** — Click **Run Inspection (CPU)** *before* doing a long final render.
   - Shorts Factory renders fast, low-res CPU contact sheets and checks for missing objects, broken materials, bad camera framing, hidden objects, or motion jumps.
   - If a defect is found, click **Apply Suggested Repair** (reversible with **Reject Repair / Rollback**) or **Mark Intentional**.
   - Once shots pass or are approved, click **Render Queue →**.
9. **Render Queue** — Render the full PNG frame sequence into `10_renders/frames/`.
10. **Voice Studio** — Generate narration (or import your own audio), fit it cleanly to your storyboard duration, and generate synchronized `.srt` subtitles.
11. **Video Assembly** — Combine your rendered frames, narration, subtitles, and optional background music/SFX into a vertical 9:16 `final_short.mp4` using FFmpeg.
12. **Thumbnail Studio** — Generate high-res thumbnails, titles, descriptions, hashtags, and concise YouTube tags, then save the publishing package.
13. **Publishing** — Export locally, or optionally upload to YouTube if you connected an account.

---

## Part 3: Switching to Full Automation Mode (Optional)

Once you are comfortable with Manual Mode and have your preferred settings configured:

1. Open **Automation Studio** in the left sidebar.
2. Go to the **Settings** sub-tab and switch from **Manual Mode** to **Assisted**, **Semi-Automatic**, or **Full Automation**.
3. Click **Save Config**, then return to the **Queue** tab and click **Generate 1 Video** (or queue a small batch).
4. Click **Start Automation**. You can **Pause**, **Resume**, **Cancel**, or **Retry** failed stages at any time.
5. **Built-in Safety:** Full Automation automatically runs **Animation QC (CPU)** before final rendering. If a critical visual/structural defect cannot be safely auto-repaired within 2 attempts, the job pauses cleanly so you can inspect and fix it rather than wasting hours rendering a broken video.

---

## Quick Troubleshooting

- **App opens but AI Studio says `disconnected`:** Click **Connect** in the right drawer, or confirm `agy` is installed and its path is set in **Settings**.
- **Blender or FFmpeg not found:** Re-run `./install.sh` from the project folder or set the exact paths in **Settings**.
- **Need to report a bug safely:** Go to **Diagnostics → Export Sanitized Report** — it automatically strips any API keys or tokens before saving.

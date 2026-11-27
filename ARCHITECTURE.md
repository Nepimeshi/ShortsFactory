# Shorts Factory — Phase 1 Architecture & Runtime Configuration

## Overview

Shorts Factory is an Electron + React + TypeScript desktop application for automated 3D educational YouTube Shorts production, using Google Antigravity via the official Agent Client Protocol (`agy acp` + `@agentclientprotocol/sdk`).

## Process & Security Boundaries

- **Electron Main Process (`src/main/`)**: Compiled to ESM (`dist-electron/main/`) so it natively loads `@agentclientprotocol/sdk` (`"type": "module"`) and Node.js built-in `node:sqlite` (`DatabaseSync`).
- **Preload Bridge (`src/preload/index.ts`)**: Compiled to CommonJS (`dist-electron/preload/`) for Electron's sandboxed preload environment. Exposes a strictly typed `window.shortsFactory` API via `contextBridge.exposeInMainWorld`.
- **Renderer (`src/renderer/`)**: React 19 + TypeScript built with Vite (`dist-renderer/`). Runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, and a strict CSP.

## Antigravity ACP Integration & Runtime Model Configuration

- The ACP client (`src/main/acp/client.ts`) spawns `/home/misagh/.local/bin/agy acp` over stdio using JSON-RPC (`ndJsonStream`).
- `GEMINI_API_KEY` is explicitly stripped from the subprocess environment so Antigravity reuses the authenticated local CLI installation.
- `--dangerously-skip-permissions` is **never** passed.
- `.gemini/.env` is excluded from git, never read by the app, and blocked by `src/main/acp/workspaceGuard.ts`.

### Runtime Model Behavior

Antigravity ACP runs as an independent subprocess (`agy acp`) and **does not inherit the GUI model selection from Antigravity Desktop automatically**. Instead, when `session/new` completes, `agy acp` reports:

- `models.currentModelId` and `models.availableModels` (e.g. `gemini-4-hydrogen-high`, `gemini-3.8-flash-high`, `claude-sonnet-4-6`, `claude-opus-4-6-thinking`, `gpt-oss-120b-medium`)
- `configOptions` with categories `model`, `thought_level`, and `mode`
- `modes` (`default`, `accept-edits`, `auto`, `plan`)
- `_meta.antigravity.tier`

Shorts Factory surfaces these live selectors in the Antigravity Studio panel and calls `session/set_config_option` / `session/set_mode` to update the active ACP session.

## Interactive Permissions & Workspace Guard

- All `session/request_permission` requests and client-side `fs/write_text_file` / `terminal/create` capability requests are routed through the interactive Permission Modal (`src/renderer/components/PermissionModal.tsx`) and logged in SQLite (`permission_logs`).
- `src/main/acp/workspaceGuard.ts` validates paths against approved project directories, blocks `.gemini/.env`, and flags potentially destructive commands (`rm`, `chmod`, `dd`, `sudo`, etc.) before user approval.

## Future Phases & Production Architecture

Modular TypeScript service boundaries (originally sketched in `src/main/future/contracts.ts`) are now implemented across Phases 2–8: AI content generation, Blender 3D procedural generation & rendering, provider-independent TTS, FFmpeg video assembly, AI/Blender thumbnails & metadata, autonomous batch automation, and optional YouTube Data API v3 OAuth/publishing (`src/main/youtube/`, documented in `docs/YOUTUBE_OAUTH_SETUP.md`).

# Changelog

All notable changes to **Shorts Factory** are documented in this file.

## [1.0.0] — Release Preparation

### Added
- **AI Animation Director:** Frame-accurate shot-by-shot Animation Blueprints, editable/reusable Visual Style Bible presets, Persistent Asset Registry (`sf_asset_id`), and strict pre-Blender validation.
- **Free 3D Asset Library & Automatic Downloader:** Public REST API integrations for 3D Asset Server (`3d.shep.bot`), Poly Haven (`api.polyhaven.com`), and Grab3D (`grab3d.com/api/v1/models.json`); CC0-default license filter with optional CC BY auto-attribution; resumable safe downloader & ZIP path-traversal guard; CPU-only Blender GLB/glTF/FBX/OBJ/BLEND validator & importer.
- **Animation Inspection & Automatic QC (CPU-Only):** Isolated low-res preview & contact sheet renderer under `10_renders/inspection/`, deterministic structure/motion/camera/scientific-interaction checks, honest ACP vision capability detection, and reversible checkpointed safe repairs.
- **Multi-GPU Cycles Architecture:** Independent support for CPU (default), NVIDIA OptiX, NVIDIA CUDA, and AMD HIP with per-backend health tracking, multi-GPU selection, mixed-backend prevention, and crash recovery.
- **Modular 13-Stage Production Orchestrator:** Dependency-aware DAG workflow (`ProductionOrchestrator`, `StageRegistry`, `PreflightService`, `FailureClassifier`) integrated with existing Phases 1–9 services while preserving Manual Mode as the default.
- **GitHub Release Hygiene:** Hardened `.gitignore`, `.env.example`, `LICENSE` (PolyForm Noncommercial 1.0.0), `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, issue templates, and GitHub Actions CI workflow.

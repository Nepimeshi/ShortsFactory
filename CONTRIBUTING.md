# Contributing to Shorts Factory

Thank you for your interest in contributing to Shorts Factory!

## Development Workflow

1. Fork the repository and create a feature branch from `main`.
2. Install dependencies with `npm ci`.
3. Make focused changes following existing TypeScript, React, and Python conventions.
4. Run validation before opening a Pull Request:
   ```bash
   npm run typecheck
   npm run build
   node --test tests/animation-director.test.mjs tests/asset-library.test.mjs tests/animation-inspection.test.mjs tests/multi-gpu.test.mjs tests/phase2-validators.test.mjs tests/workspace-guard.test.mjs
   ```

## Guidelines

- **Never commit secrets**, API keys, OAuth client secrets, `.env` files, SQLite databases, rendered videos, or downloaded 3D asset libraries.
- **Keep Manual Mode working** independently of Full Automation.
- **Keep paid APIs optional** — do not introduce paid generation APIs as required dependencies.
- **Use CPU rendering for all automated tests** — never add GPU/HIP benchmarks or full-length renders to tests or CI.
- All contributions are licensed under the project's [LICENSE](LICENSE) (PolyForm Noncommercial License 1.0.0).

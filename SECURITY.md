# Security Policy

## Credential & Secret Handling

- Shorts Factory stores optional TTS API keys and YouTube OAuth tokens encrypted via Electron `safeStorage` (OS keychain) or session-only memory.
- Credentials are never written to `production.json`, project folders, renderer bundles, or exported diagnostics.
- `.gemini/.env` is blocked by `WorkspaceGuard` and excluded via `.gitignore`.
- Downloaded ZIP archives from free 3D asset libraries are scanned prior to extraction to block path traversal (`..`, absolute paths), symlinks, and zip bombs.

## Reporting a Vulnerability

If you discover a security issue (such as credential leakage, path traversal, command injection, or unsafe IPC exposure):

1. **Do not** open a public issue containing exploit details or credentials.
2. Contact the repository maintainer privately via GitHub Security Advisories ("Report a vulnerability" in the Security tab).
3. Include reproduction steps, affected files, and suggested remediation if available.

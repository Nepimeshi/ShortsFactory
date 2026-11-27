#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Shorts Factory — Dependency Installer & Setup Script (Linux)
# ==============================================================================
# Usage:
#   ./install.sh              Interactive install of missing system & npm deps
#   ./install.sh --yes        Install missing packages without prompting
#   ./install.sh --check-only Only check what is installed (makes no changes)
# ==============================================================================

AUTO_YES=0
CHECK_ONLY=0

for arg in "$@"; do
  case "$arg" in
    -y|--yes)
      AUTO_YES=1
      ;;
    --check-only|--check)
      CHECK_ONLY=1
      ;;
    -h|--help)
      echo "Usage: ./install.sh [--yes] [--check-only]"
      echo "  --yes         Install missing system dependencies without prompting"
      echo "  --check-only  Inspect installed tools only without modifying anything"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (use --help for usage)"
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m'

ok()   { echo -e "${GREEN}[OK]${NC}   $*"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()  { echo -e "${RED}[ERR]${NC}  $*"; }
info() { echo -e "${CYAN}[INFO]${NC} $*"; }

echo "============================================================"
echo "  SHORTS FACTORY — Dependency Checker & Installer"
echo "============================================================"
echo ""

# 1. Detect Linux package manager
PKG_MGR="unknown"
if command -v pacman >/dev/null 2>&1; then
  PKG_MGR="pacman"
elif command -v apt-get >/dev/null 2>&1; then
  PKG_MGR="apt"
elif command -v dnf >/dev/null 2>&1; then
  PKG_MGR="dnf"
fi
info "Detected package manager: $PKG_MGR"

# 2. Check required tools
MISSING_SYSTEM=()

check_node() {
  if command -v node >/dev/null 2>&1; then
    local ver major
    ver="$(node -v | sed 's/^v//')"
    major="${ver%%.*}"
    if [[ "$major" -ge 22 ]]; then
      ok "Node.js v$ver (>= 22 required)"
    else
      warn "Node.js v$ver found, but v22+ is required (for built-in node:sqlite)"
      MISSING_SYSTEM+=("nodejs")
    fi
  else
    warn "Node.js is not installed (v22+ required)"
    MISSING_SYSTEM+=("nodejs")
  fi
}

check_cmd() {
  local cmd="$1"
  local label="$2"
  local pkg_key="$3"
  if command -v "$cmd" >/dev/null 2>&1; then
    ok "$label ($(command -v "$cmd"))"
  else
    warn "$label is not installed"
    MISSING_SYSTEM+=("$pkg_key")
  fi
}

check_node
check_cmd npm "npm" "npm"
check_cmd blender "Blender" "blender"
check_cmd ffmpeg "FFmpeg" "ffmpeg"
check_cmd ffprobe "FFprobe" "ffmpeg"
check_cmd python3 "Python 3" "python3"
check_cmd git "Git" "git"

# Optional tools (never block installation)
echo ""
info "Optional integrations:"
if command -v agy >/dev/null 2>&1 || [[ -x "$HOME/.local/bin/agy" ]]; then
  ok "Antigravity CLI (agy) detected"
else
  warn "Antigravity CLI (agy) not found — optional for AI generation (install separately if desired)"
fi

if command -v nvidia-smi >/dev/null 2>&1; then
  ok "NVIDIA driver detected (OptiX/CUDA can be tested inside Settings / 3D Scene Builder)"
else
  info "No NVIDIA driver detected — CPU rendering will be used safely by default"
fi

# Deduplicate MISSING_SYSTEM
UNIQUE_MISSING=()
for item in "${MISSING_SYSTEM[@]}"; do
  skip=0
  for existing in "${UNIQUE_MISSING[@]:-}"; do
    [[ "$existing" == "$item" ]] && skip=1 && break
  done
  [[ "$skip" -eq 0 ]] && UNIQUE_MISSING+=("$item")
done

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  echo ""
  if [[ "${#UNIQUE_MISSING[@]}" -eq 0 ]]; then
    ok "All required system tools are present."
  else
    warn "Missing required tools: ${UNIQUE_MISSING[*]}"
  fi
  exit 0
fi

# 3. Install missing system packages if any
if [[ "${#UNIQUE_MISSING[@]}" -gt 0 ]]; then
  echo ""
  info "Missing required system packages: ${UNIQUE_MISSING[*]}"
  PACKAGES=()
  for m in "${UNIQUE_MISSING[@]}"; do
    case "$PKG_MGR:$m" in
      pacman:nodejs)  PACKAGES+=("nodejs") ;;
      pacman:npm)     PACKAGES+=("npm") ;;
      pacman:blender) PACKAGES+=("blender") ;;
      pacman:ffmpeg)  PACKAGES+=("ffmpeg") ;;
      pacman:python3) PACKAGES+=("python") ;;
      pacman:git)     PACKAGES+=("git") ;;

      apt:nodejs)     PACKAGES+=("nodejs") ;;
      apt:npm)        PACKAGES+=("npm") ;;
      apt:blender)    PACKAGES+=("blender") ;;
      apt:ffmpeg)     PACKAGES+=("ffmpeg") ;;
      apt:python3)    PACKAGES+=("python3" "python3-venv") ;;
      apt:git)        PACKAGES+=("git") ;;

      dnf:nodejs)     PACKAGES+=("nodejs") ;;
      dnf:npm)        PACKAGES+=("npm") ;;
      dnf:blender)    PACKAGES+=("blender") ;;
      dnf:ffmpeg)     PACKAGES+=("ffmpeg") ;;
      dnf:python3)    PACKAGES+=("python3") ;;
      dnf:git)        PACKAGES+=("git") ;;
    esac
  done

  if [[ "$PKG_MGR" == "unknown" ]]; then
    err "Unsupported package manager. Please install manually: ${UNIQUE_MISSING[*]}"
    exit 1
  fi

  PROCEED=0
  if [[ "$AUTO_YES" -eq 1 ]]; then
    PROCEED=1
  else
    read -r -p "Install system packages (${PACKAGES[*]}) using $PKG_MGR? [Y/n] " reply
    if [[ -z "$reply" || "$reply" =~ ^[Yy]$ ]]; then
      PROCEED=1
    fi
  fi

  if [[ "$PROCEED" -eq 1 ]]; then
    case "$PKG_MGR" in
      pacman)
        sudo pacman -Sy --needed --noconfirm "${PACKAGES[@]}"
        ;;
      apt)
        sudo apt-get update
        sudo apt-get install -y "${PACKAGES[@]}"
        ;;
      dnf)
        sudo dnf install -y "${PACKAGES[@]}"
        ;;
    esac
  else
    warn "Skipped system package installation. Make sure required tools are installed before running the app."
  fi
fi

# 4. Create local Python virtual environment (if missing)
echo ""
if [[ -x "$SCRIPT_DIR/.venv/bin/python" ]]; then
  ok "Python virtual environment (.venv) already exists"
else
  info "Creating local Python virtual environment (.venv)..."
  python3 -m venv "$SCRIPT_DIR/.venv"
  ok "Created .venv"
fi

# 5. Install Node.js dependencies
echo ""
if [[ -f "$SCRIPT_DIR/package-lock.json" ]]; then
  info "Installing Node.js dependencies from package-lock.json (npm ci)..."
  npm ci
else
  info "Installing Node.js dependencies (npm install)..."
  npm install
fi
ok "Node.js dependencies installed"

# 6. Build the Electron main process, preload bridge, and React UI
echo ""
info "Building Shorts Factory (TypeScript + Vite)..."
npm run build
ok "Build completed successfully"

echo ""
echo "============================================================"
ok "Shorts Factory is installed and ready!"
echo "============================================================"
echo ""
echo "Next steps:"
echo "  1. Launch the app:        npm start"
echo "  2. Read the beginner guide: docs/FIRST_TIME_GUIDE.md"
echo ""
echo "Note: CPU rendering is enabled by default for maximum stability."
echo "      This script never modifies GPU drivers or installs paid services."

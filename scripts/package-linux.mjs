import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(import.meta.dirname, "..");
const RELEASE_DIR = path.join(ROOT, "dist-release");
const APP_OUT_NAME = "ShortsFactory-linux-x64";
const TARGET_DIR = path.join(RELEASE_DIR, APP_OUT_NAME);
const APP_RESOURCES_DIR = path.join(TARGET_DIR, "resources", "app");
const ARCHIVE_PATH = path.join(RELEASE_DIR, "ShortsFactory-1.0.0-linux-x64.tar.gz");

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function generate256AppIconPng(outPath) {
  const w = 256;
  const h = 256;
  const raw = Buffer.alloc((w * 4 + 1) * h);

  for (let y = 0; y < h; y++) {
    const rowOff = y * (w * 4 + 1);
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < w; x++) {
      const px = rowOff + 1 + x * 4;
      // Rounded outer card margin (12..244)
      const dx = Math.max(0, Math.abs(x - 127.5) - 90);
      const dy = Math.max(0, Math.abs(y - 127.5) - 90);
      const outsideCorner = dx * dx + dy * dy > 26 * 26;
      if (outsideCorner) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Base slate gradient (#111827 -> #1e293b)
      let r = Math.round(17 + (x + y) / 512 * 13);
      let g = Math.round(24 + (x + y) / 512 * 17);
      let b = Math.round(39 + (x + y) / 512 * 20);

      // Accent border ring (#f43f5e -> #fb923c) on vertical frame (78..178, 42..214)
      const inFrame = x >= 78 && x <= 178 && y >= 42 && y <= 214;
      const onBorder =
        inFrame && (x < 84 || x > 172 || y < 48 || y > 208);

      // Center play triangle
      const inPlay =
        x >= 114 &&
        x <= 162 &&
        Math.abs(y - 128) <= ((162 - x) * 30) / 48;

      if (onBorder || inPlay) {
        r = 244;
        g = Math.round(63 + ((x - 78) / 100) * 80);
        b = Math.round(94 - ((x - 78) / 100) * 34);
      } else if (inFrame) {
        r = 15;
        g = 23;
        b = 42;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const compressed = zlib.deflateSync(raw);

  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0))
  ]);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, png);
}

function copyFilteredDir(src, dst, excludeNames = new Set()) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (excludeNames.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isSymbolicLink()) {
      const linkTarget = fs.readlinkSync(s);
      fs.symlinkSync(linkTarget, d);
    } else if (entry.isDirectory()) {
      copyFilteredDir(s, d, excludeNames);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const electronDist = path.join(ROOT, "node_modules", "electron", "dist");
  if (!fs.existsSync(electronDist)) {
    throw new Error("node_modules/electron/dist not found. Run npm install first.");
  }

  const iconPngPath = path.join(ROOT, "resources", "icon.png");
  generate256AppIconPng(iconPngPath);

  try {
    execFileSync("desktop-file-validate", [path.join(ROOT, "resources", "shorts-factory.desktop")], {
      stdio: "inherit"
    });
  } catch {
    console.warn("Note: desktop-file-validate unavailable or returned warnings.");
  }

  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  // Copy official Electron Linux runtime cleanly preserving symlinks and permissions
  execFileSync("cp", ["-a", electronDist, TARGET_DIR], { stdio: "inherit" });

  // Remove Electron's placeholder default_app.asar so our unpacked resources/app boots directly
  const defaultAsar = path.join(TARGET_DIR, "resources", "default_app.asar");
  if (fs.existsSync(defaultAsar)) {
    fs.rmSync(defaultAsar, { force: true });
  }

  // Copy compiled application payloads & resources
  fs.mkdirSync(APP_RESOURCES_DIR, { recursive: true });
  const runtimePkg = {
    name: pkg.name,
    productName: "Shorts Factory",
    version: pkg.version,
    description: pkg.description,
    main: pkg.main,
    type: pkg.type,
    dependencies: {
      "@agentclientprotocol/sdk": pkg.dependencies["@agentclientprotocol/sdk"]
    }
  };
  fs.writeFileSync(
    path.join(APP_RESOURCES_DIR, "package.json"),
    JSON.stringify(runtimePkg, null, 2)
  );

  copyFilteredDir(path.join(ROOT, "dist-electron"), path.join(APP_RESOURCES_DIR, "dist-electron"));
  copyFilteredDir(path.join(ROOT, "dist-renderer"), path.join(APP_RESOURCES_DIR, "dist-renderer"));
  copyFilteredDir(
    path.join(ROOT, "blender_engine"),
    path.join(APP_RESOURCES_DIR, "blender_engine"),
    new Set(["__pycache__"])
  );
  copyFilteredDir(path.join(ROOT, "docs"), path.join(APP_RESOURCES_DIR, "docs"));
  copyFilteredDir(path.join(ROOT, "resources"), path.join(APP_RESOURCES_DIR, "resources"));

  // Copy required runtime node_modules for main process (@agentclientprotocol/sdk + optional zod)
  const appNodeModules = path.join(APP_RESOURCES_DIR, "node_modules");
  fs.mkdirSync(path.join(appNodeModules, "@agentclientprotocol"), { recursive: true });
  execFileSync(
    "cp",
    [
      "-a",
      path.join(ROOT, "node_modules", "@agentclientprotocol", "sdk"),
      path.join(appNodeModules, "@agentclientprotocol", "sdk")
    ],
    { stdio: "inherit" }
  );
  const zodPath = path.join(ROOT, "node_modules", "zod");
  if (fs.existsSync(zodPath)) {
    execFileSync("cp", ["-a", zodPath, path.join(appNodeModules, "zod")], {
      stdio: "inherit"
    });
  }

  // Executable Linux launcher script
  const launcherPath = path.join(TARGET_DIR, "shorts-factory");
  fs.writeFileSync(
    launcherPath,
    `#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "\${BASH_SOURCE[0]}")" && pwd)"
exec "$SCRIPT_DIR/electron" --class=ShortsFactory "$@"
`,
    { mode: 0o755 }
  );

  // Clean CachyOS / XDG desktop installer preserving user data (~/.config/ShortsFactory & ~/ShortsFactoryProjects)
  const installScript = `#!/usr/bin/env bash
set -euo pipefail
BUNDLE_DIR="$(cd -- "$(dirname -- "\${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="\${HOME}/.local/bin"
APP_DIR="\${HOME}/.local/share/applications"
ICON_DIR="\${HOME}/.local/share/icons/hicolor/256x256/apps"
mkdir -p "$BIN_DIR" "$APP_DIR" "$ICON_DIR"
ln -sf "$BUNDLE_DIR/shorts-factory" "$BIN_DIR/shorts-factory"
cp "$BUNDLE_DIR/resources/app/resources/icon.png" "$ICON_DIR/shorts-factory.png"
sed "s|^Exec=.*|Exec=$BIN_DIR/shorts-factory %U|" "$BUNDLE_DIR/resources/app/resources/shorts-factory.desktop" > "$APP_DIR/shorts-factory.desktop"
command -v update-desktop-database >/dev/null && update-desktop-database "$APP_DIR" || true
echo "Installed Shorts Factory desktop entry and CLI wrapper ($BIN_DIR/shorts-factory)."
echo "User data persists safely in ~/.config/ShortsFactory across upgrades."
`;
  fs.writeFileSync(path.join(TARGET_DIR, "install-desktop.sh"), installScript, { mode: 0o755 });

  // Create reproducible tarball archive
  if (fs.existsSync(ARCHIVE_PATH)) {
    fs.rmSync(ARCHIVE_PATH, { force: true });
  }
  execFileSync("tar", ["-czf", ARCHIVE_PATH, "-C", RELEASE_DIR, APP_OUT_NAME], {
    stdio: "inherit"
  });

  const sizeMb = (fs.statSync(ARCHIVE_PATH).size / (1024 * 1024)).toFixed(1);
  console.log(`\nLinux release package ready:`);
  console.log(`  Directory: ${TARGET_DIR}`);
  console.log(`  Archive:   ${ARCHIVE_PATH} (${sizeMb} MB)`);
}

main();

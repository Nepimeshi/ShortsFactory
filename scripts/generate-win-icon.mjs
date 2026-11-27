import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const ICON_PNG = path.join(ROOT, "resources", "icon.png");
const ICON_ICO = path.join(ROOT, "resources", "icon.ico");

/**
 * Wraps the 256x256 RGBA PNG icon in a standard Windows ICO container
 * (PNG-in-ICO format supported natively by Windows Vista/10/11, Electron, and NSIS).
 */
export function buildIcoFromPng(pngBuffer) {
  if (pngBuffer.length < 24 || pngBuffer.readUInt32BE(0) !== 0x89504e47) {
    throw new Error("Input file is not a valid PNG.");
  }
  const width = pngBuffer.readUInt32BE(16);
  const height = pngBuffer.readUInt32BE(20);

  // ICONDIR (6 bytes)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = 1 (ICO)
  header.writeUInt16LE(1, 4); // count = 1 image

  // ICONDIRENTRY (16 bytes)
  const entry = Buffer.alloc(16);
  entry[0] = width >= 256 ? 0 : width; // 0 represents 256px
  entry[1] = height >= 256 ? 0 : height;
  entry[2] = 0; // color palette count
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(pngBuffer.length, 8); // image data size
  entry.writeUInt32LE(6 + 16, 12); // offset to PNG data

  return Buffer.concat([header, entry, pngBuffer]);
}

function main() {
  if (!fs.existsSync(ICON_PNG)) {
    throw new Error(`Missing source icon: ${ICON_PNG}`);
  }
  const pngBuffer = fs.readFileSync(ICON_PNG);
  const icoBuffer = buildIcoFromPng(pngBuffer);
  fs.writeFileSync(ICON_ICO, icoBuffer);
  console.log(`Generated Windows icon: ${ICON_ICO} (${icoBuffer.length} bytes)`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("generate-win-icon.mjs")) {
  main();
}

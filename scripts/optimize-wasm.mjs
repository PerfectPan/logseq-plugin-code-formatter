import fs from "node:fs/promises";
import path from "node:path";

const WASM_MAGIC = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

function readLeb128(bytes, offset) {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length) {
    const byte = bytes[pos++];
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result >>> 0, nextOffset: pos };
    }
    shift += 7;
    if (shift > 35) {
      throw new Error(`Invalid LEB128 integer at offset ${offset}`);
    }
  }
  throw new Error(`Unexpected EOF while reading LEB128 at offset ${offset}`);
}

/**
 * Losslessly strips WebAssembly custom sections (id === 0, e.g. name, producers,
 * debug metadata) using the standard binary module layout.
 */
function stripCustomSections(input) {
  const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (bytes.length < 8) {
    throw new Error("File is too short to be a valid WebAssembly module");
  }
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== WASM_MAGIC[i]) {
      throw new Error("Invalid WebAssembly magic header or version");
    }
  }

  const kept = [bytes.subarray(0, 8)];
  let pos = 8;
  let strippedSections = 0;

  while (pos < bytes.length) {
    const sectionStart = pos;
    const sectionId = bytes[pos++];
    const { value: sectionSize, nextOffset } = readLeb128(bytes, pos);
    const sectionEnd = nextOffset + sectionSize;
    if (sectionEnd > bytes.length) {
      throw new Error(`Section ${sectionId} overflows module bounds at ${sectionStart}`);
    }

    if (sectionId === 0) {
      strippedSections += 1;
    } else {
      kept.push(bytes.subarray(sectionStart, sectionEnd));
    }
    pos = sectionEnd;
  }

  if (strippedSections === 0) {
    return bytes;
  }

  const totalLength = kept.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(totalLength);
  let writePos = 0;
  for (const chunk of kept) {
    output.set(chunk, writePos);
    writePos += chunk.length;
  }
  return output;
}

async function collectWasmFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectWasmFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith(".wasm")) {
      files.push(full);
    }
  }
  return files;
}

async function main() {
  const distDir = path.resolve(process.cwd(), "dist");
  const wasmFiles = await collectWasmFiles(distDir);
  if (wasmFiles.length === 0) {
    throw new Error(`No .wasm files found in ${distDir}`);
  }

  let totalBefore = 0;
  let totalAfter = 0;

  for (const file of wasmFiles.sort()) {
    const raw = await fs.readFile(file);
    const stripped = stripCustomSections(raw);
    if (!WebAssembly.validate(stripped)) {
      throw new Error(`Stripped WASM failed validation: ${file}`);
    }
    totalBefore += raw.length;
    totalAfter += stripped.length;
    if (stripped.length < raw.length) {
      await fs.writeFile(file, stripped);
    }
    const rel = path.relative(process.cwd(), file);
    const savedKb = ((raw.length - stripped.length) / 1024).toFixed(1);
    console.log(
      `[optimize-wasm] ${rel}: ${(raw.length / 1024).toFixed(1)}KB -> ${(stripped.length / 1024).toFixed(1)}KB (-${savedKb}KB)`
    );
  }

  const savedTotal = ((totalBefore - totalAfter) / 1024).toFixed(1);
  console.log(
    `[optimize-wasm] total: ${(totalBefore / 1024 / 1024).toFixed(2)}MB -> ${(totalAfter / 1024 / 1024).toFixed(2)}MB (-${savedTotal}KB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

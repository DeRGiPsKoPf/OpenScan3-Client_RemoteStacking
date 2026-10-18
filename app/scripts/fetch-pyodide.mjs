// Puts Pyodide (Python in WebAssembly) plus the two packages the Stacking
// tab's browser compute path needs — numpy and OpenCV — into public/, so the
// Pi serves them with the rest of the client and stacking works without
// internet access in the browser. Runs on `npm install` (postinstall).
//
// Pyodide's core files come from the pinned `pyodide` npm package (checked by
// npm's lockfile). numpy and OpenCV aren't on npm: they're downloaded once
// from Pyodide's CDN for exactly that version and checked against the SHA-256
// in Pyodide's own package list before they're kept.
//
// The browser only loads these files when a stacking run starts, never with
// the rest of the client.

// Node globals missing from eslint.config.mjs's hand-maintained allowlist.
/* global fetch, Buffer */

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pyodideDir = path.join(appRoot, 'node_modules', 'pyodide');
const { version } = JSON.parse(readFileSync(path.join(pyodideDir, 'package.json'), 'utf8'));
const outDir = path.join(appRoot, 'public', 'pyodide', `v${version}`);
const cdn = `https://cdn.jsdelivr.net/pyodide/v${version}/full/`;

/** What the browser compute path imports; their dependencies are added from the lockfile. */
const PACKAGES = ['numpy', 'opencv-python'];
const CORE_FILES = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

mkdirSync(outDir, { recursive: true });
for (const file of CORE_FILES) {
  copyFileSync(path.join(pyodideDir, file), path.join(outDir, file));
}

const lock = JSON.parse(readFileSync(path.join(outDir, 'pyodide-lock.json'), 'utf8'));
const wanted = new Set();
const add = (name) => {
  const entry = lock.packages[name];
  if (!entry) throw new Error(`Package "${name}" is not in Pyodide ${version}'s lockfile`);
  if (wanted.has(name)) return;
  wanted.add(name);
  entry.depends.forEach(add);
};
PACKAGES.forEach(add);

const keep = new Set(CORE_FILES);
for (const name of wanted) {
  const { file_name: fileName, sha256: expected } = lock.packages[name];
  keep.add(fileName);
  const target = path.join(outDir, fileName);
  if (existsSync(target) && sha256(target) === expected) continue;
  const response = await fetch(cdn + fileName);
  if (!response.ok) throw new Error(`Download of ${cdn + fileName} failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) throw new Error(`${fileName}: SHA-256 ${actual} doesn't match Pyodide's lockfile (${expected})`);
  writeFileSync(target, bytes);
  console.log(`fetch-pyodide: ${fileName} (${(bytes.length / 1e6).toFixed(1)} MB)`);
}

// Drop leftovers from other versions or packages no longer needed.
for (const file of readdirSync(outDir)) {
  if (!keep.has(file)) rmSync(path.join(outDir, file));
}
for (const dir of readdirSync(path.dirname(outDir))) {
  if (dir !== `v${version}`) rmSync(path.join(path.dirname(outDir), dir), { recursive: true, force: true });
}
console.log(`fetch-pyodide: Pyodide ${version} with ${[...wanted].join(', ')} in public/pyodide/v${version}`);

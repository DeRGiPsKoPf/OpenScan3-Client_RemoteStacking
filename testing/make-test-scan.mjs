// Builds a folder that looks like an OpenScan3 scan, for trying the Stacking
// tab without a scanner. See TESTING.md.
//
// The tab only recognises OS3's photo names (scanXX_NNN_fsSS.jpg). This copies
// one focus bracket, sorted by file name, into <output>/scan01/ under those
// names, repeated for as many positions as asked, so a single bracket can
// stand in for a short scan (several positions are needed to try abort,
// continue and resume).
//
// The bracket comes either from a folder on this computer or, with --example,
// is downloaded from the public examples of github.com/PetteriAimonen/focus-stack
// (MIT licence).
//
//   node testing/make-test-scan.mjs --example pcb test-scans/pcb --positions 5
//   node testing/make-test-scan.mjs --from C:\Photos\my-bracket test-scans/mine
//
// Node 18+ only, no npm packages needed.

/* global fetch, process, console, Buffer */

import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const EXAMPLES_URL = 'https://raw.githubusercontent.com/PetteriAimonen/focus-stack/master/examples/';
const EXAMPLES = {
  pcb: ['pcb_001.jpg', 'pcb_002.jpg', 'pcb_003.jpg', 'pcb_004.jpg', 'pcb_005.jpg', 'pcb_006.jpg', 'pcb_007.jpg'],
  depthmap: Array.from({ length: 10 }, (_, i) => `pcb_00${i}.JPG`),
};
/** Files in example folders that aren't part of the bracket (e.g. a reference result). */
const SKIP = new Set(['expected.jpg']);

function usage(message) {
  if (message) console.error(`error: ${message}\n`);
  console.error(
    'usage: node testing/make-test-scan.mjs (--example pcb|depthmap | --from <bracket folder>) <output folder> [--positions N]',
  );
  process.exit(1);
}

const args = process.argv.slice(2);
let example;
let from;
let output;
let positions = 1;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--example') example = args[++i];
  else if (arg === '--from') from = args[++i];
  else if (arg === '--positions') positions = Number(args[++i]);
  else if (arg.startsWith('--')) usage(`unknown option ${arg}`);
  else output = arg;
}
if (!output) usage('no output folder given');
if (!example === !from) usage('give exactly one of --example or --from');
if (example && !EXAMPLES[example]) usage(`unknown example "${example}" (pcb or depthmap)`);
if (!Number.isInteger(positions) || positions < 1 || positions > 999) usage('--positions must be 1 to 999');

const scanDir = path.join(output, 'scan01');
mkdirSync(scanDir, { recursive: true });
const target = (position, step) =>
  path.join(scanDir, `scan01_${String(position).padStart(3, '0')}_fs${String(step).padStart(2, '0')}.jpg`);

let steps;
if (example) {
  steps = EXAMPLES[example].length;
  for (const [step, name] of EXAMPLES[example].entries()) {
    const url = `${EXAMPLES_URL}${example}/${name}`;
    const response = await fetch(url);
    if (!response.ok) usage(`download of ${url} failed: HTTP ${response.status}`);
    writeFileSync(target(0, step), Buffer.from(await response.arrayBuffer()));
    console.log(`downloaded ${name}`);
  }
} else {
  if (!existsSync(from) || !statSync(from).isDirectory()) usage(`folder not found: ${from}`);
  const photos = readdirSync(from)
    .filter((name) => /\.jpe?g$/i.test(name) && !SKIP.has(name.toLowerCase()))
    .sort();
  if (photos.length < 2) usage(`need at least 2 JPEG photos in ${from}, found ${photos.length}`);
  steps = photos.length;
  photos.forEach((name, step) => copyFileSync(path.join(from, name), target(0, step)));
}
// Further positions are copies of the first one.
for (let position = 1; position < positions; position++) {
  for (let step = 0; step < steps; step++) copyFileSync(target(0, step), target(position, step));
}
console.log(`${path.resolve(scanDir)}: ${positions} position(s) x ${steps} focus steps`);

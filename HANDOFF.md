# Handoff – current state of work

**Updated:** 2026-12-13 · branch `feature/stacking-tab` of the public fork
`DeRGiPsKoPf/OpenScan3-Client_RemoteStacking` · base: upstream `develop` `4c3f923` (release 0.9.0)

Project-level state (steps, decisions, open issues): `../os3-focus-stacking/HANDOFF.md` and that repository's GitHub
issues. Development is not actively ongoing; anyone may continue.

## Current goal

**Step 4 – real stacking in the browser (Pyodide):** built, tested with local photos; the scanner tests are next.
Step 3a is done except trying two-stage deletion on the scanner.

## Last state

- 2026-12-13: **rebased onto upstream 0.9.0** (`4c3f923`, was 0.8.0 `d4da05e`). One conflict: upstream added a
  "Scan Wizard" nav entry right where ours was; "Stacking" now follows it. Checked after the rebase: `npm run build`
  OK, ESLint clean on our files, no `tsc`/`vue-tsc` errors in our files. Upstream 0.9.0 brings 3 ESLint errors of its
  own (`src/services/updateChangeNotes.ts`, `src/utils/versionDisplay.ts`), so a plain `npm run lint` fails – not ours,
  don't fix them here. Not yet run in a browser on 0.9.0.
  Published as a public fork (was a private backup repo) with a fork-only `README.md` (what the tab does, how to try
  it, the step table from os3-focus-stacking with links to its issues #1–#10, thanks to the OpenScan team, licence:
  upstream has no licence file, our additions are GPL-3.0) and a CI workflow (`.github/workflows/stacking.yml`:
  ESLint on our paths + `npm run build`). **CI green** on `9822a7e` and `1e782ff`; it is also the first proof since
  the rebase that `npm ci` still fetches Pyodide, numpy and OpenCV (SHA-256 checked).
- `feat(stacking)`: **Pyodide backend** – `compute/pyodide/`: `backend.ts` (page side; copies jobs into plain
  objects, abort = terminate the worker), `worker.ts` (browser `createImageBitmap` decode → `bridge.py` → os3stack →
  RGBA → `OffscreenCanvas.convertToBlob` encode), `protocol.ts`, `bridge.py`, `os3stack/` (synced copy). Delivery
  (write/re-read/compare) moved from `mock.ts` to `compute/deliver.ts`. Store: `backendKind` (`pyodide` default,
  demo data always mock, "Simulate (dev)" switch in dev builds), status `preparing` while Python loads,
  `DELETION_ENABLED = false` (deletion locked until tried on the scanner).
  Bundling: `pyodide@314.0.7` (exact), `scripts/fetch-pyodide.mjs` on `postinstall` → `public/pyodide/v314.0.7/`
  (git-ignored), `eslint.config.mjs` ignores `public/pyodide/**`.
  Tested in the dev server and the production build with three real brackets as local Source and the origin
  private file system as Target: matches the Python reference (numbers in the project HANDOFF), abort within 8 ms,
  build OK (client 28 MB, worker 36 KB).
- **Calibration pre-scan deferred** (why: `../os3-focus-stacking/ROADMAP.md`, "Open decisions"). The tab keeps
  `leading` calibration only. The `calibration-scan` policy stays in `compute/types.ts` as a reserved value. If it
  comes back, the preferred form is a touch point in upstream's Scan page as its own PR/issue.
- `feat(stacking)`: **two-stage deletion** – `deleteVerifiedOriginals()` in `store.ts` runs after every stacking pass
  and deletes a position's originals (`deleteScanPhotos` in `os3Scan.ts`) only if its result is verified with a hash
  matching the run file, the calibration record was written and read back (`writeJsonVerified`), and a fresh
  `fetchScan` shows no OS3 stacking task pending. Failures go to `deletionNotice`, the run continues. Run file entries
  get `originalsDeletedAt`; resume reports such results as lost when their file is gone (`lostPositions`). Never
  offered for the demo data. **Not tested** against a real scanner.
- `feat(stacking)`: **local folder as Source** (`chooseSourceFolder`: folder dialog read-only, remembered in
  IndexedDB; plain `webkitdirectory` input as fallback), stack size inferred from the files; per-scan run notes in
  localStorage (`storage.ts`, `os3-stacking.runNotes`) → one-click continue banner after a closed tab and a
  "last run …" notice; delete toggle behind a red confirmation dialog, hidden for a local Source.
- `feat(stacking)`: run file `stacking_run_scanXX.json` + calibration record in the Target folder (`runFile.ts`),
  resume on Start, Target folder remembered in IndexedDB; Continue / Start over after abort; download toggle and
  Brave hint when no folder API.
- Real scan selection, live loop (scan task matched by `scan.task_id`, 15 s fallback poll), `beforeunload` for the
  whole run. Tested against a real scanner (API v0.9, scans of 10 and 100 positions) and in Chromium with the origin
  private file system standing in for Source/Target folders; folder Target, resume and abort/continue tested by hand
  in Brave.

- 2026-12-13: **guides for Windows beginners** – `TESTING.md` (Node 22, ZIP download, `npm install`/`npm run dev`,
  sample photos, local Source → folder Target, resume/abort, scanner settings, optional Python comparison,
  troubleshooting) with `testing/make-test-scan.mjs` (downloads the public sample brackets or takes any folder and
  names copies `scan01_NNN_fsSS.jpg`, optionally as several positions), and `PI-INSTALL.md` (CI artifact → `scp` →
  `sudo dpkg -i` on the Pi, MIME check with `curl -I`, undo with `apt install --reinstall openscan3-client` or the
  backup). CI now also builds the `.deb` (artifact `openscan3-client-with-stacking-tab`) and fails if it lacks the
  Pyodide engine. Checked here: the script (both samples + a local folder; `os3stack stack` on the result), the
  `.deb` build (contents under `/usr/share/openscan3-client/`), and a **dev-server smoke test on 0.9.0** in headless
  Chromium (nav entry, local Source "3 complete positions · 7 focus steps", a full run with "Simulate (dev)"; console
  errors only from the missing scanner). Not checked: the guides on Windows itself, the real Pyodide backend in the
  browser (no network access to jsdelivr in the cloud session), and the Pi install path on a Pi (assumes the standard
  client is the APT package `openscan3-client` and nginx serves `/usr/share/openscan3-client`). The maintainer
  reports having run the tab on a Raspberry Pi 3 with OS3 earlier; how it was installed and whether the Pyodide backend
  was used there isn't recorded.
  **`PI-INSTALL.md` is on hold:** removed again the same day at the maintainer's request, until the install path has
  been tried on a Pi. It's in commit `532eac8`; restore with `git checkout 532eac8 -- PI-INSTALL.md` and link it from
  `README.md` ("Try it") again. The CI `.deb` artifact keeps being built.

## Open work (in order)

Next without a scanner (details in the project HANDOFF; issues in os3-focus-stacking): a browser run on the rebased
0.9.0 base (#1), memory/speed test with synthetic 16 MP × 12 brackets (#3), the `.mjs` MIME fallback (#2), PR
preparation (#10), then Step 5 (WebGPU, #8).

1. **Needs a scanner** (#2, #3): Pyodide served by the Pi – MIME types of `.mjs`/`.wasm` from its nginx, a live run, memory at
   16 MP × 12 steps.
2. **Needs a scanner** (#5): try deletion: set `DELETION_ENABLED = true` locally (commit only once tested), throwaway scan
   only; check live and finished scans, the "on hold" notice with OS3's auto-stacking scheduled, and that `scan.photos`
   stays consistent when deleting while OS3 still captures.
3. Not tested yet with real folders: local Source via the folder dialog, and the "click once more" path when both
   Source and Target need permission after a reload.
4. Before an upstream PR (#10): a branch without the fork-only files (`CLAUDE.md`, `HANDOFF.md`, `README.md`,
   `TESTING.md`, `testing/`, `.github/workflows/stacking.yml`); decide whether to keep the dev-only demo data.

## How to run against a scanner

`npm run dev` in `app/`, open `http://localhost:9000/stacking`, Settings → host of the scanner (default
`openscan.local`), developer mode off. Quasar also opens the network URL (`http://<LAN IP>:9000`) – not a secure
context, so no folder dialog there. Brave needs `brave://flags/#file-system-access-api` enabled.

## Known problems

- Clones from before 2026-12-13 have the pre-rebase branch: clone the fork again, or point `origin` at it and reset
  `feature/stacking-tab` to `origin/feature/stacking-tab`.
- The step table in `README.md` repeats the one in os3-focus-stacking's README; update both when a step changes.

- Which folder counts as "the same" for continuing is decided by folder name only; the run file check (length +
  SHA-256) still protects against mixing results.
- Two tabs on the same scan would both write run notes; not handled.
- "Start over" after originals were deleted: their results stay in the folder but drop out of the new run file
  (nothing left to re-stack them from). Same when the run file is from another backend. Not handled yet.
- Non-live scans delete all originals in one sweep at the end of the pass, not per position.
- Aborting while Python is still loading (status `preparing`) only takes effect once loading is done (a few seconds).

## Decisions pending

| Question | Options | Status |
|---|---|---|
| Upstream PR target branch | `develop` (our base) · `main` | confirm with the OpenScan maintainers |
| Fork-only files in an upstream PR | separate PR branch without them · remove them right before the PR | decide before the PR |
| Licence of our contribution | upstream has no licence file; our additions are GPL-3.0 | clarify with the OpenScan maintainers before the PR |

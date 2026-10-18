# Handoff – current state of work

**Updated:** 2026-10-19 (end of session) · branch `feature/stacking-tab`, in sync with `origin` · base: upstream
`develop` `d4da05e` (release 0.8.0), upstream unchanged (checked 2026-10-18)

Project-level state (steps, decisions): `../os3-focus-stacking/HANDOFF.md`.

## Current goal

**Step 4 – real stacking in the browser (Pyodide):** built, tested with local photos; the scanner tests are next.
Step 3a is done except trying two-stage deletion on the scanner.

## Last state

- `4891dd8` `feat(stacking)`: **Pyodide backend** – `compute/pyodide/`: `backend.ts` (page side; copies jobs into plain
  objects, abort = terminate the worker), `worker.ts` (browser `createImageBitmap` decode → `bridge.py` → os3stack →
  RGBA → `OffscreenCanvas.convertToBlob` encode), `protocol.ts`, `bridge.py`, `os3stack/` (synced copy). Delivery
  (write/re-read/compare) moved from `mock.ts` to `compute/deliver.ts`. Store: `backendKind` (`pyodide` default,
  demo data always mock, "Simulate (dev)" switch in dev builds), status `preparing` while Python loads,
  `REAL_COMPUTE_AVAILABLE` replaced by `DELETION_ENABLED = false` (deletion still locked until tried on the scanner).
  Bundling: `pyodide@314.0.7` (exact), `scripts/fetch-pyodide.mjs` on `postinstall` → `public/pyodide/v314.0.7/`
  (git-ignored), `eslint.config.mjs` ignores `public/pyodide/**` (only change there, decided 2026-10-19).
  Tested 2026-10-19 in the dev server and the production build with three real brackets as local Source and the origin
  private file system as Target: matches the Python reference (numbers in the project HANDOFF), abort within 8 ms,
  `eslint .` clean, build OK (client 28 MB, worker 36 KB).

- 2026-10-19: **calibration pre-scan deferred** (why: `../os3-focus-stacking/ROADMAP.md`, "Open decisions"). The tab
  keeps `leading` calibration only; no code change. The `calibration-scan` policy stays in `compute/types.ts` as a
  reserved value. If it comes back, the preferred form is a touch point in upstream's Scan page as its own PR/issue,
  not part of the Stacking-tab PR.
- `56a00d8` `feat(stacking)`: **two-stage deletion** – `deleteVerifiedOriginals()` in `store.ts` runs after every
  stacking pass and deletes a position's originals (`deleteScanPhotos` in `os3Scan.ts`) only if its result is verified
  with a hash matching the run file, the calibration record was written and read back (`writeJsonVerified`), and a
  fresh `fetchScan` shows no OS3 stacking task pending. Failures go to `deletionNotice`, the run continues. Run file
  entries get `originalsDeletedAt`; resume reports such results as lost when their file is gone (`lostPositions`).
  Mock's `verified` is now a real byte compare with SHA-256. Deletion stays locked (now `DELETION_ENABLED`), and is
  never offered for the demo data. Tested 2026-10-18 in the dev server with demo data and the origin private file
  system as Target (hashes, verified calibration, resume with lost/changed/deleted entries); ESLint clean, build OK.
  **Not tested:** a real delete against the scanner (not reachable from the laptop).
- `aee6bfc` `feat(stacking)`: **local folder as Source** (`chooseSourceFolder`: folder dialog read-only, remembered in
  IndexedDB; plain `webkitdirectory` input as fallback), stack size inferred from the files; cards renamed "Source" /
  "Target"; per-scan run notes in localStorage (`storage.ts`, `os3-stacking.runNotes`) → one-click continue banner
  after a closed tab and a "last run …" notice when a scan is selected again; delete toggle behind a red confirmation
  dialog, hidden for a local Source, locked (then `REAL_COMPUTE_AVAILABLE`, now `DELETION_ENABLED` in `store.ts`).
- `e2f8aac` `feat(stacking)`: run file `stacking_run_scanXX.json` + calibration record in the Target folder
  (`runFile.ts`), resume on Start, Target folder remembered in IndexedDB; Continue / Start over after abort; download
  toggle and Brave hint when no folder API.
- `c2e6750`, `a437214`: real scan selection, live loop (scan task matched by `scan.task_id`, 15 s fallback poll),
  `beforeunload` for the whole run.
- Tested 2026-10-15 against `http://openscan.local` (`testscan2`, `testscan3` 100 pos.) and in Chromium with the origin
  private file system standing in for Source/Target folders (resume, corrupted file re-stacked, banner, local Source,
  confirmation dialog). The maintainer tested the folder Target, resume from it and abort/continue in Brave.
  ESLint clean, `npm run build` OK, no `tsc` errors in our files (upstream has 22 of its own).

## Open work (in order)

Next without a scanner (details and order in the project HANDOFF): memory/speed test with synthetic 16 MP × 12
brackets, the `.mjs` MIME fallback, PR preparation (demo data, branch without `CLAUDE.md`/`HANDOFF.md`, rebase,
PR text), then Step 5 (WebGPU).

1. **Needs the scanner:** Pyodide on the Pi – MIME types of `.mjs`/`.wasm` from its nginx, a live run, memory at
   16 MP × 12 steps (details in the project HANDOFF).
2. **Needs the scanner:** try deletion: set `DELETION_ENABLED = true` locally (commit only once tested), throwaway scan
   only; check live and finished scans, the "on hold" notice with OS3's auto-stacking scheduled, and that `scan.photos`
   stays consistent when deleting while OS3 still captures.
3. Not tested yet with real folders: local Source via the folder dialog in Brave, and the "click once more" path when
   both Source and Target need permission after a reload.
4. Before the upstream PR: remove or keep the dev-only demo data; keep `CLAUDE.md`/`HANDOFF.md` out of the PR.

## How to run against the scanner

`npm run dev` in `app/` (or the `client-dev` entry in `%USERPROFILE%\Projects\.claude\launch.json`), open
`http://localhost:9000/stacking`, Settings → host `openscan.local`, developer mode off. Quasar also opens the network
URL (`http://192.168.x.x:9000`) – not a secure context, so no folder dialog there. Brave needs
`brave://flags/#file-system-access-api` enabled.

## Known problems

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
| Upstream PR target branch | `develop` (our base) · `main` | confirm with maintainers |
| Keep `CLAUDE.md`/`HANDOFF.md` out of the PR | separate PR branch without them · remove them right before the PR | decide before the PR |

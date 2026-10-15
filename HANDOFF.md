# Handoff – current state of work

**Updated:** 2026-10-15 (end of session) · branch `feature/stacking-tab`, in sync with `origin` · base: upstream
`develop` `d4da05e` (release 0.8.0), upstream unchanged (checked 2026-10-15)

Project-level state (steps, decisions): `../os3-focus-stacking/HANDOFF.md`.

## Current goal

**Step 3a – live stacking hookup:** done except two-stage deletion (spec §5.3) and the calibration pre-scan. Compute
is still the mock backend (placeholder images) until Step 4.

## Last state

- `aee6bfc` `feat(stacking)`: **local folder as Source** (`chooseSourceFolder`: folder dialog read-only, remembered in
  IndexedDB; plain `webkitdirectory` input as fallback), stack size inferred from the files; cards renamed "Source" /
  "Target"; per-scan run notes in localStorage (`storage.ts`, `os3-stacking.runNotes`) → one-click continue banner
  after a closed tab and a "last run …" notice when a scan is selected again; delete toggle behind a red confirmation
  dialog, hidden for a local Source, locked while `REAL_COMPUTE_AVAILABLE` (`store.ts`) is false.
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

1. Two-stage deletion (§5.3): delete a position's originals only after its result is verified, the calibration record
   is written, and no OS3 stacking task is pending; only via `willDeleteOriginals`.
2. Calibration pre-scan start (decision pending).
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

## Decisions pending

| Question | Options | Status |
|---|---|---|
| How the calibration pre-scan is started | own form in the Stacking tab · touch point in the Scan page | decide in Step 3a |
| Upstream PR target branch | `develop` (our base) · `main` | confirm with maintainers |
| Keep `CLAUDE.md`/`HANDOFF.md` out of the PR | separate PR branch without them · remove them right before the PR | decide before the PR |

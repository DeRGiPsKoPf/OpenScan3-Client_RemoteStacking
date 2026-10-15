# Handoff – current state of work

**Updated:** 2026-10-15 · branch `feature/stacking-tab`, in sync with `origin` · base: upstream `develop` `d4da05e`
(release 0.8.0), upstream unchanged (checked 2026-10-15)

Project-level state (steps, decisions): `../os3-focus-stacking/HANDOFF.md`.

## Current goal

**Step 3a – live stacking hookup.** Done: real scan selection, live stacking, `beforeunload` warning. Open: run file +
resume, two-stage deletion.

## Last state

- `c2e6750` `fix(stacking)`: scan task matched by `scan.task_id` (tasks arriving over `/ws/tasks` have no `run_args`,
  so live runs had fallen back to the 15 s poll); storage hint now says when a secure connection is missing instead of
  blaming the browser.
- `a437214` `feat(stacking)`: project/scan selection from OS3 (`useProjectsStore`), batch discovery from `scan.photos`
  (`src/stacking/batchDiscovery.ts`), OS3 access in `src/stacking/os3Scan.ts`, live loop in `src/stacking/store.ts`
  (waits for the scan task's progress, re-reads the scan, stacks new complete positions; 15 s fallback poll),
  calibration `leading` (live) / `spread` (finished scans, OS3-equivalent indices), `beforeunload` for the whole run.
  Demo data stays selectable in dev builds. Delete toggle stays disabled while compute is the mock.
- Tested 2026-10-15 against `http://openscan.local`: `testscan2` (10 pos.) and `testscan3` (100 pos., 4 focus steps):
  every position picked up ≤ 0.3 s after OS3's event, run done 1 s after the scan. Batch discovery and spread indices
  checked with a scratch script against numpy (not in the repo: no test runner). ESLint clean, `npm run build` OK, no
  `tsc` errors in our files (upstream has 22 of its own).

## Open work (in order)

1. Run file `stacking_run_scanXX.json` + resume (spec §5.4).
2. Two-stage deletion (§5.3), disabled while the mock backend is active.
3. Manual folder-dialog test in Chrome/Edge at `http://localhost:9000/stacking` (set host `openscan.local` in Settings
   first; settings are per origin).
4. Calibration pre-scan start (decision pending).
5. Remove the dev-only demo data before the upstream PR? (decide then)

## How to run against the scanner

`npm run dev` in `app/` (or the `client-dev` entry in `%USERPROFILE%\Projects\.claude\launch.json`), open
`http://localhost:9000`, Settings → host `openscan.local`, developer mode off. Quasar also opens the network URL
(`http://192.168.x.x:9000`) – that one is not a secure context, so no folder dialog there.

## Known problems

- Folder dialog never tested by hand yet.

## Decisions pending

| Question | Options | Status |
|---|---|---|
| How the calibration pre-scan is started | own form in the Stacking tab · touch point in the Scan page | decide in Step 3a |
| Upstream PR target branch | `develop` (our base) · `main` | confirm with maintainers |
| Keep `CLAUDE.md`/`HANDOFF.md` out of the PR | separate PR branch without them · remove them right before the PR | decide before the PR |

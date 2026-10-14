# Handoff – current state of work

**Updated:** 2026-10-14 · branch `feature/stacking-tab` (code commit `e81ec19`), in sync with `origin` · base: upstream
`develop` `d4da05e` (release 0.8.0), upstream hasn't moved since (checked 2026-10-14)

Project-level state (steps, decisions): `../os3-focus-stacking/HANDOFF.md`.

## Current goal

**Step 3a – live stacking hookup:** replace the mock batches with a real project/scan from OS3, listen to the WebSocket
progress, stack positions while the scan runs, two-stage deletion, `beforeunload` warning, resume from the run file.
Not started.

## Last state

- `e81ec19` `feat(stacking)`: Stacking tab against a mock compute backend (`app/src/stacking/*`, `StackingPage.vue`,
  `StackingResultCard.vue`, one route, one nav entry). Tested in the browser against the dev server: full run, progress,
  results with download, abort. ESLint clean, build OK (at the time of Step 3, on the laptop).
- 2026-10-14: became its own repo next to `os3-focus-stacking` (before: `client/` inside it); `CLAUDE.md` and
  `HANDOFF.md` added. Remotes renamed to the usual convention: `origin` = private repo, `upstream` = OpenScan3-Client
  (push disabled), so a plain clone on another PC matches.

## Open work (in order)

1. On this PC: `cd app && npm install`, then `npm run build` to confirm the fresh clone builds (needs Node 22).
2. On the laptop: a session started in `Projects` clones this repo automatically; add the `upstream` remote (see
   `CLAUDE.md`), then delete the old `os3-focus-stacking\client\` after checking it has nothing unpushed.
3. Manual folder-dialog test in Chrome/Edge (left over from Step 3).
4. Step 3a (see `../os3-focus-stacking/ROADMAP.md`).

## Known problems

- `npm install`/`build` not run since the move – unknown whether the fresh clone builds as-is.
- Folder dialog never tested by hand.

## Decisions pending

| Question | Options | Status |
|---|---|---|
| How the calibration pre-scan is started | own form in the Stacking tab · touch point in the Scan page | decide in Step 3a |
| Upstream PR target branch | `develop` (our base) · `main` | confirm with maintainers |
| Keep `CLAUDE.md`/`HANDOFF.md` out of the PR | separate PR branch without them · remove them right before the PR | decide before the PR |

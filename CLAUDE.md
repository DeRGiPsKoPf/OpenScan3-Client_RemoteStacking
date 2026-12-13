# os3-stacking-client – project context

Quick reference for this repository. Current state of work: `HANDOFF.md`. The overall project (plan, compute
interface, Python reference, every decision and why) lives in the sibling repo **`../os3-focus-stacking`**:
read its `CLAUDE.md`, `HANDOFF.md` and `ROADMAP.md` first.

> **Before the upstream PR:** `CLAUDE.md`, `HANDOFF.md`, `README.md`, `TESTING.md`, `testing/` and
> `.github/workflows/stacking.yml` belong to this fork, not to OpenScan3-Client. Open the PR from a branch without them
> (`README.md` back to upstream's).

## Project overview

A clone of the upstream web UI `OpenScan-org/OpenScan3-Client` (Vue SPA for the OpenScan3 scanner) with one addition on
branch `feature/stacking-tab`: a "Stacking" tab that stacks focus brackets in the browser, live during the scan.
Aimed at an upstream PR; until then it lives in the public fork `DeRGiPsKoPf/OpenScan3-Client_RemoteStacking`
(default branch `feature/stacking-tab`). Development is not actively ongoing; anyone may continue.

## Tech stack

- Vue 3 + Quasar 2 (`@quasar/app-vite`), Pinia, vue-router, TypeScript, axios (upstream's stack, version 0.9.0).
- **Pyodide 314.0.7** (exact pin) with numpy and OpenCV 4.11, bundled into `public/pyodide/v<version>/` by
  `scripts/fetch-pyodide.mjs` on `npm install` (~26 MB, not in git).
- API clients generated with `@hey-api/openapi-ts` from the `openapi_*.json` files in the root (`npm run api:gen`).
- ESLint 9 + Prettier. **Node 22** (`engines`: `^22 || ^20`, not the current LTS 24), npm ≥ 10.
- No test runner (`npm test` is a placeholder). CI (`.github/workflows/stacking.yml`): ESLint on our paths + build +
  the Debian package for the Pi (`npm run deb:spa`, checked to contain the Pyodide engine, uploaded as an artifact
  `openscan3-client-with-stacking-tab`; a user guide for installing it on the Pi is on hold, see `HANDOFF.md`).

## Architecture

Upstream app in `app/` (Quasar layout: `src/pages`, `src/components`, `src/layouts`, `src/router`, `src/stores`).
Our code:

```
app/src/stacking/store.ts           orchestrator (Pinia): scan/local Source, live loop, calibrate → stackBatch per
                                     position, run file + resume, two-stage deletion (locked), backend choice
app/src/stacking/os3Scan.ts         all OS3 API access (scan, photo URLs, task matching, deleting originals)
app/src/stacking/batchDiscovery.ts  batches from OS3 photo names (spec §4.1)
app/src/stacking/storage.ts         folder access, hashing, remembered handles, per-scan run notes
app/src/stacking/runFile.ts         stacking_run_scanXX.json + calibration record (spec §5.4)
app/src/stacking/mockBatches.ts     demo data (dev builds), always stacked by the mock
app/src/stacking/compute/types.ts   compute interface v1 – canonical TS copy; prose: ../os3-focus-stacking/docs/spec/
app/src/stacking/compute/deliver.ts write + re-read + compare / download / memory, shared by all backends
app/src/stacking/compute/mock.ts    placeholder images (demo data, "Simulate (dev)")
app/src/stacking/compute/pyodide/   backend.ts (page side) · worker.ts (Web Worker: browser JPEG codec + Pyodide)
                                     · protocol.ts · bridge.py (pixels in, results out) · os3stack/ (SYNCED COPY)
app/scripts/fetch-pyodide.mjs       puts Pyodide + numpy + OpenCV into public/pyodide/ (postinstall)
app/src/pages/StackingPage.vue, app/src/components/stacking/StackingResultCard.vue
app/src/router/routes.ts            + one route (/stacking)         ← touch points in upstream code
app/src/layouts/MainLayout.vue      + one nav entry
app/package.json, .gitignore, app/eslint.config.mjs   pyodide dependency + postinstall; ignore public/pyodide/
```

## Conventions

- **English** everywhere. Plain English UI strings (upstream doesn't use vue-i18n in real pages).
- Upstream code style (ESLint + Prettier config of the repo). Our code only in the paths above; touch points in
  upstream code stay at one route and one nav entry.
- Browser globals missing from upstream's hand-maintained ESLint allowlist: declare per file with `/* global … */`,
  never add them to `eslint.config.mjs` (its only change of ours: ignoring `public/pyodide/**`).
- **Commits:** upstream's conventional style, `feat(stacking): …` / `fix(stacking): …` / `docs: …`, body explaining why.
  Author only `DeRGiPsKoPf <91803747+DeRGiPsKoPf@users.noreply.github.com>`. Commits made by Claude end with
  `Co-Authored-By`.
- **Branch:** work only on `feature/stacking-tab`, rebased onto `upstream/develop`; push to `origin`.
- At the end of every session update only `HANDOFF.md`; change this file only when architecture, conventions or stack change.

## Key commands

```bash
cd app
npm install
npm run dev        # dev server on localhost (a secure context: folder dialog works)
npm run build      # production build (does NOT run ESLint: it passes with lint errors)
npm run lint
git fetch upstream && git rebase upstream/develop  # follow upstream
git push origin feature/stacking-tab               # the fork (after a rebase: --force-with-lease)
```

Remotes: `origin` = `https://github.com/DeRGiPsKoPf/OpenScan3-Client_RemoteStacking.git` (public fork, what a plain
clone gives; clone it into a folder named `os3-stacking-client` next to `os3-focus-stacking`),
`upstream` = `https://github.com/OpenScan-org/OpenScan3-Client.git` (never push). On a fresh clone add it once:

```bash
git remote add upstream https://github.com/OpenScan-org/OpenScan3-Client.git
git remote set-url --push upstream no-push-to-upstream
```

## Known pitfalls and decisions

| Decision | Why | Rejected |
|---|---|---|
| Separate repo next to `os3-focus-stacking` | the client is its own git history (upstream clone) | nested `client/` folder inside os3-focus-stacking (until 2026-10-14) |
| Public fork, default branch `feature/stacking-tab` | others can try and continue it (was a private backup repo until 2026-12-13) | private repo until the PR |
| Mock compute backend first | build/test UI, progress and storage paths before real compute exists | waiting for Step 4/5 |
| Worker decodes/encodes JPEG with the browser, Python only computes | Chromium = libjpeg-turbo pixel for pixel; Pyodide's OpenCV isn't | `cv2.imread` in Pyodide |
| Python pulls each photo when it needs it (`os3bridge.pixels`, sync) | only one batch decoded at a time | handing Python a whole batch |
| Abort terminates the worker | Python can't be interrupted without cross-origin isolation | interrupt buffer (needs COOP/COEP) |
| Pyodide bundled, served by the Pi | works offline | CDN |

- Upstream already has `tsc` errors of its own and doesn't type-check `.vue` files in its build – check only that
  none come from our files. Since 0.9.0 it also has 3 ESLint errors of its own (`updateChangeNotes.ts`,
  `versionDisplay.ts`), so `npm run lint` fails; lint our paths instead (as CI does) and leave upstream's alone.
- The folder dialog (`showDirectoryPicker`) needs a secure context (HTTPS or localhost) and Chromium; it can't be
  driven by automation – test by hand.
- Outside developer mode the client builds its API URL without the port (`app/src/stores/apiConfig.ts`) – relevant
  for the planned helper (Step 6).
- Jobs from the store are Vue proxies, which can't be posted to a worker: `pyodide/backend.ts` copies everything into
  plain objects first.
- `public/pyodide/` missing (fresh clone, `npm install --ignore-scripts`)? Run `node scripts/fetch-pyodide.mjs`.
- Not yet checked on the Pi: whether its nginx serves `.mjs` as JavaScript and `.wasm` as `application/wasm`.

## Do not touch / handle with care

- **Upstream code** beyond the one route and one nav entry; the generated API clients. `eslint.config.mjs`: only the
  one `public/pyodide/**` ignore entry (missing globals still go into `/* global */` comments).
- **`app/src/stacking/compute/pyodide/os3stack/`** is a verbatim copy of `../os3-focus-stacking/python/src/os3stack`:
  never edit it here; change the reference and run its `tools/sync_client_python.py`.
- **Pyodide version** (`package.json`) only together with the reference's OpenCV pin in `../os3-focus-stacking`.
- **`app/src/stacking/compute/types.ts`** must stay in sync with `../os3-focus-stacking/docs/spec/compute-interface.md`.
- **Never push to `upstream`** (its push URL is disabled on purpose).
- **Licence:** upstream OpenScan3-Client has no licence file; only our additions are GPL-3.0 (see `README.md`). Don't
  add a top-level `LICENSE` that would seem to relicense upstream's code.

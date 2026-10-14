# os3-stacking-client – project context

Quick reference for this repository. Current state of work: `HANDOFF.md`. The overall project (plan, compute
interface, Python reference, every decision and why) lives in the sibling repo **`../os3-focus-stacking`**:
read its `CLAUDE.md`, `HANDOFF.md` and `ROADMAP.md` first.

> **Before the upstream PR:** `CLAUDE.md` and `HANDOFF.md` belong to our workflow, not to OpenScan3-Client.
> Open the PR from a branch without these two files.

## Project overview

A clone of the upstream web UI `OpenScan-org/OpenScan3-Client` (Vue SPA for the OpenScan3 scanner) with one addition on
branch `feature/stacking-tab`: a "Stacking" tab that stacks focus brackets in the browser, live during the scan.
Aimed at an upstream PR; until then this private repo `DeRGiPsKoPf/os3-stacking-client` is the backup.

## Tech stack

- Vue 3 + Quasar 2 (`@quasar/app-vite`), Pinia, vue-router, TypeScript, axios (upstream's stack, version 0.8.0).
- API clients generated with `@hey-api/openapi-ts` from the `openapi_*.json` files in the root (`npm run api:gen`).
- ESLint 9 + Prettier. **Node 22** (`engines`: `^22 || ^20`, not the current LTS 24), npm ≥ 10.
- No test runner (`npm test` is a placeholder).

## Architecture

Upstream app in `app/` (Quasar layout: `src/pages`, `src/components`, `src/layouts`, `src/router`, `src/stores`).
Our code (commit `e81ec19`, 8 files, +1008 lines):

```
app/src/stacking/compute/types.ts   compute interface v1 (calibrate, stackBatch, StorageTarget, results) –
                                     canonical TS copy; normative prose: ../os3-focus-stacking/docs/spec/
app/src/stacking/compute/mock.ts    MockComputeBackend: identity transforms, placeholder images, writes to the
                                     chosen storage target (memory / folder handle / download)
app/src/stacking/mockBatches.ts     fixed mock positions (real scan discovery comes in Step 3a)
app/src/stacking/store.ts           Pinia store: calibrate() then stackBatch() per position, progress, abort
app/src/pages/StackingPage.vue      storage target, delete toggle (disabled), start/abort, progress, result grid
app/src/components/stacking/StackingResultCard.vue
app/src/router/routes.ts            + one route (/stacking)         ← only touch points in upstream code
app/src/layouts/MainLayout.vue      + one nav entry
```

## Conventions

- **English** everywhere. Plain English UI strings (upstream doesn't use vue-i18n in real pages).
- Upstream code style (ESLint + Prettier config of the repo). Our code only in the paths above; touch points in
  upstream code stay at one route and one nav entry.
- Browser globals missing from upstream's hand-maintained ESLint allowlist: declare per file with `/* global … */`,
  never edit `eslint.config.mjs`.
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
npm run build      # production build; runs ESLint as a gate
npm run lint
git fetch upstream && git rebase upstream/develop  # follow upstream
git push origin feature/stacking-tab               # private repo (after a rebase: --force-with-lease)
```

Remotes: `origin` = `https://github.com/DeRGiPsKoPf/os3-stacking-client.git` (private, what a plain clone gives),
`upstream` = `https://github.com/OpenScan-org/OpenScan3-Client.git` (never push). On a fresh clone add it once:

```bash
git remote add upstream https://github.com/OpenScan-org/OpenScan3-Client.git
git remote set-url --push upstream no-push-to-upstream
```

## Known pitfalls and decisions

| Decision | Why | Rejected |
|---|---|---|
| Separate repo next to `os3-focus-stacking` | the client is its own git history (upstream clone) | nested `client/` folder inside os3-focus-stacking (until 2026-10-14) |
| Private backup repo, public fork only for the PR | keep work-in-progress private | public fork from the start |
| Mock compute backend first | build/test UI, progress and storage paths before real compute exists | waiting for Step 4/5 |

- Upstream already has `tsc` errors of its own and doesn't type-check `.vue` files in its build – check only that
  none come from our files.
- The folder dialog (`showDirectoryPicker`) needs a secure context (HTTPS or localhost) and Chromium; it can't be
  driven by automation – test by hand.
- Outside developer mode the client builds its API URL without the port (`app/src/stores/apiConfig.ts`) – relevant
  for the planned helper (Step 6).

## Do not touch / handle with care

- **Upstream code** beyond the one route and one nav entry; `eslint.config.mjs`; the generated API clients.
- **`app/src/stacking/compute/types.ts`** must stay in sync with `../os3-focus-stacking/docs/spec/compute-interface.md`.
- **Never push to `upstream`** (its push URL is disabled on purpose). The repo stays private until the PR.

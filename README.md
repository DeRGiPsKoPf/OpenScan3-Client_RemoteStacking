# OpenScan3-Client – Remote Stacking

A fork of [OpenScan3-Client](https://github.com/OpenScan-org/OpenScan3-Client), the web UI of the
[OpenScan3](https://github.com/OpenScan-org/OpenScan3) scanner, with one addition: a **"Stacking" tab** that
focus-stacks each turntable position in your browser while the scan is still running, instead of on the Raspberry Pi
after the whole scan is done.

*Work in progress, not ready for everyday use* – see [Status](#status).

Everything else in this repository is the original client by the OpenScan team. Many thanks to
[esto-openscan](https://github.com/esto-openscan) and all
[contributors](https://github.com/OpenScan-org/OpenScan3-Client/graphs/contributors) of OpenScan3-Client and
OpenScan3: the tab builds entirely on their work, their API and their stacking algorithm.

## Related repository

The plan, the compute interface, the Python reference implementation and every design decision live in
**[DeRGiPsKoPf/os3-focus-stacking](https://github.com/DeRGiPsKoPf/os3-focus-stacking)** – start there
(`README.md`, `ROADMAP.md`). The browser runs a verbatim copy of that repository's Python code (`os3stack`) through
Pyodide, so both repositories are checked out side by side:

```
<some folder>/
  os3-focus-stacking/     git clone https://github.com/DeRGiPsKoPf/os3-focus-stacking.git
  os3-stacking-client/    git clone https://github.com/DeRGiPsKoPf/OpenScan3-Client_RemoteStacking.git os3-stacking-client
```

## What the tab does

- Picks a scan on the scanner (or a local folder of photos downloaded from it), discovers its focus brackets from
  OS3's photo names and stacks each position as soon as it is captured.
- Same algorithm as OpenScan3's own `stacking.py` (ECC alignment, Laplacian² sharpness, per-pixel maximum), run as
  Python in a Web Worker via [Pyodide](https://pyodide.org) – near bit-exact with the Python reference.
- Writes results to a folder of your choice (File System Access API) or downloads them; a run file allows resuming
  after an abort or a closed tab.
- Optional two-stage deletion of the originals on the Pi after each result was verified – **locked in the code**
  (`DELETION_ENABLED = false` in `app/src/stacking/store.ts`) until it has been tried on a scanner.

Code: `app/src/stacking/`, `app/src/pages/StackingPage.vue`, `app/src/components/stacking/`; touch points in the
original code are one route, one nav entry and the Pyodide bundling (`app/package.json`, `.gitignore`, one ignore entry
in `app/eslint.config.mjs`).

## Try it

> ### ⚠️ Use entirely at your own risk
> **This is unfinished, experimental software. I give no guarantee or warranty of any kind and accept no liability for
> any damage or loss – including loss of photos, scans or other data, and problems with your scanner, PC or browser.
> Keep backups of everything you care about before trying it.**

Step-by-step guides for Windows, written for people who have never set up a programming project:

- **[TESTING.md](TESTING.md)** – run the app on your PC and stack sample photos (no scanner needed), or a scanner's
  scans.

For developers: needs Node 22 and a Chromium-based browser (Chrome, Edge; Brave with `brave://flags/#file-system-access-api`).

```bash
cd app
npm install        # also puts Pyodide + numpy + OpenCV (~26 MB) into public/pyodide/
npm run dev        # http://localhost:9000/stacking
```

Under Settings, set the scanner's host (e.g. `openscan.local`). Use the `localhost` URL, not the network URL: the
folder dialog only works in a secure context. Without a scanner, choose a local folder of OS3 photos
(`scanXX_NNN_fsSS.jpg`) as Source; `node testing/make-test-scan.mjs --example pcb <folder>` makes one from public
sample photos.

## Roadmap

The full plan with the reasoning behind every step is
[ROADMAP.md in os3-focus-stacking](https://github.com/DeRGiPsKoPf/os3-focus-stacking/blob/main/ROADMAP.md).

| Step | State | Open issues |
|---|---|---|
| 0–2: compute interface, Python reference, tiling + compare tool | done | |
| 3, 3a: Stacking tab, live stacking during a scan, resume, local folder as source, two-stage deletion (locked) | done; deletion not tried on a scanner | [#5](https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues/5), [#6](https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues/6) |
| 4: real stacking in the browser (Pyodide) | built, tested on real photos (1–3 MP) from a local folder; not yet on a Pi | [#1](https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues/1)–[#4](https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues/4) |
| 4a: HTTPS on the Pi (needed for folder saving from the Pi-served page) | planned | [#7](https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues/7) |
| 5: WebGPU | planned | [#8](https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues/8) |
| 6, 6a: local helper | planned | [#9](https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues/9) |
| Upstream PR to OpenScan3-Client | not started | [#10](https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues/10) |

## Status

Built and tested against the Python reference on real photos (1–3 MP) from a local folder, and the live loop against a
real scanner with the mock backend. **Not yet done:** running the Pyodide backend from the Pi itself, memory and speed at
full resolution (16 MP × 12 focus steps), a comparison with OpenScan3's own stacked output, HTTPS on the Pi (without it,
the Pi-served tab can only download results), and a faster WebGPU backend. Details in [`HANDOFF.md`](HANDOFF.md) and in
the issues of [os3-focus-stacking](https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues).

Development is not actively ongoing. Anyone who wants to continue is welcome to – fork it, open issues or pull
requests. `CLAUDE.md` and `HANDOFF.md` are the working notes for that (written for humans and coding agents alike).

## License

The original OpenScan3-Client ships without a license file (as of 0.9.0); its code remains under the OpenScan team's
terms. The Stacking additions (the paths listed above, including the copy of `os3stack`, a port of OpenScan3's
GPL-3.0 `stacking.py`) are licensed GPL-3.0, like [os3-focus-stacking](https://github.com/DeRGiPsKoPf/os3-focus-stacking)
and [OpenScan3](https://github.com/OpenScan-org/OpenScan3).

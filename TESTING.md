# Trying the Stacking tab on Windows – step by step

> ### ⚠️ Use entirely at your own risk
> **This is unfinished, experimental software. I give no guarantee or warranty of any kind and accept no liability for
> any damage or loss – including loss of photos, scans or other data, and problems with your scanner, PC or browser.
> Keep backups of everything you care about before trying it.**

This guide is for people who have never set up a programming project. It takes about 20 minutes, most of it waiting
for downloads. You don't need a scanner: the guide downloads a few sample photos to test with.

> **State of the project:** work in progress. The tab really stacks photos in your browser, but it has not been run on
> a scanner's own web page yet, and large photos (16 megapixels and more) may be slow or run out of memory. See
> [README.md](README.md#roadmap) for what is done and what isn't.

**What you need**

- Windows 10 or 11 and an internet connection (only for the setup).
- **Google Chrome or Microsoft Edge** (Edge comes with Windows). Firefox can't save results to a folder.
- About 1 GB of free disk space.
- Optional: an OpenScan3 scanner on your home network.

Nothing here changes anything on your scanner: deleting photos from the scanner is switched off in this version.

---

## 1. Install Node.js 22

Node.js runs the tools that build and start the web page on your PC.

1. Open <https://nodejs.org/dist/latest-v22.x/> in your browser.
2. Click the file that ends in **`-x64.msi`** (for example `node-v22.…-x64.msi`) to download it. (On a PC with an ARM
   processor take `-arm64.msi`; if you're unsure, it's `x64`.)
3. Open the downloaded file and click through the installer with the defaults (**Next**, accept the licence,
   **Next**, …, **Install**). On the page "Tools for Native Modules" leave the box **unchecked** – it isn't needed.
4. Check it worked: press the **Windows key**, type **`cmd`** and press **Enter**. A black window opens (the
   *Command Prompt*). Type the following and press Enter:

   ```
   node -v
   ```

   It should print something like `v22.…`. If it says `'node' is not recognized`, close the window, open a new one
   and try again; if it still fails, restart the PC.

> **Why version 22?** The project is built and tested with Node.js 22. The newest version (24) will probably work too,
> but if something fails, 22 is the one to use.

**Use the Command Prompt (`cmd`) for every command in this guide**, not PowerShell: PowerShell often refuses to run
`npm` with the message "running scripts is disabled on this system".

## 2. Download the project

1. Create a folder **`C:\os3-test`** (in Explorer: open drive `C:`, right-click → **New** → **Folder**).

   > **Important:** don't use the Desktop, Documents or any OneDrive, Google Drive or Dropbox folder. Their sync makes
   > the installation fail with errors like `EPERM` or `EBADF`.

2. Open <https://github.com/DeRGiPsKoPf/OpenScan3-Client_RemoteStacking>, click the green **Code** button →
   **Download ZIP**.
3. Right-click the downloaded ZIP → **Extract All…** → choose `C:\os3-test` → **Extract**.
4. In `C:\os3-test` you now have a folder `OpenScan3-Client_RemoteStacking-feature-stacking-tab`. Rename it to
   **`os3-stacking-client`** (right-click → **Rename**) – shorter to type.

(If you use Git: `git clone https://github.com/DeRGiPsKoPf/OpenScan3-Client_RemoteStacking.git os3-stacking-client`
inside `C:\os3-test` does the same.)

## 3. Install

In the Command Prompt, type these two commands, one after the other (Enter after each):

```
cd C:\os3-test\os3-stacking-client\app
npm install
```

This takes a few minutes and downloads about 350 MB. Many yellow `warn` lines and a note about "vulnerabilities" are
normal – ignore them. It worked if one of the last lines reads:

```
fetch-pyodide: Pyodide 314.0.7 with numpy, … in public/pyodide/v314.0.7
```

That is the "stacking engine": Python with OpenCV, which runs inside your browser.

If it ends with red `ERR!` lines instead, see [Troubleshooting](#troubleshooting).

## 4. Start the app

In the same window:

```
npm run dev
```

After 10–30 seconds your browser opens <http://localhost:9000/>. **Leave the black window open** – it is the little
web server the page comes from. To stop it later, click into the window and press **Ctrl+C** (answer `J`/`Y` if asked).

- If the page opened in Firefox, copy the address into Chrome or Edge.
- Always use **`http://localhost:9000`** – not the second address with numbers (`http://192.168…:9000`) that the
  window also shows: saving to a folder only works on `localhost`.
- A red message **"No connection to your OpenScan device"** is expected when no scanner is connected. Ignore it.

Click **Stacking** in the menu on the left (or open <http://localhost:9000/stacking>).

## 5. Test without a scanner

### 5.1 Make test photos

The tab only recognises photos named the way OpenScan3 names them (`scan01_000_fs00.jpg`, …). A small script
downloads a public sample "focus bracket" (7 photos of a circuit board, each focused at a different depth) and names
the copies that way.

Open a **second** Command Prompt (Windows key → `cmd` → Enter; the first one is busy running the app) and type:

```
cd C:\os3-test\os3-stacking-client
node testing\make-test-scan.mjs --example pcb C:\os3-test\test-scans\pcb --positions 3
```

It prints `downloaded pcb_001.jpg` … and finally `…\pcb\scan01: 3 position(s) x 7 focus steps`. The 3 "positions"
are copies of the same bracket – enough to try everything a real scan does. A second sample with 10 photos:
`--example depthmap C:\os3-test\test-scans\depthmap`.

### 5.2 Stack them

On the Stacking page:

1. **Source → Project:** choose **"Local folder on this computer…"**.
2. Click **"Choose source folder…"** and select `C:\os3-test\test-scans\pcb`. The browser asks whether the page may
   view the files – allow it (nothing is uploaded anywhere; the page runs on your PC). Below the button it now says
   **"Source: pcb · 3 complete positions · 7 focus steps"**.
3. **Target:** click **"Choose folder…"**, create and select a new folder `C:\os3-test\results`, and allow the page to
   save changes there.
4. Click **Start**.
   - First you see **"Loading the stacking engine (Python in the browser) — a few seconds…"**, then
     "Calibrating…" and "Stacking position 0…".
   - Each position's card shows the result when it's done; at the end the status says **Done**.
5. Open `C:\os3-test\results\pcb\scan01` in Explorer. You'll find:
   - `stacked_scan01_000.jpg` … `_002.jpg` – the results: the whole circuit board should be sharp, unlike any single
     input photo;
   - `calibration_scan01.json` – how the photos were aligned;
   - `stacking_run_scan01.json` – the run file used to continue an interrupted run.

### 5.3 Things worth trying

- **Abort and continue:** run again with more positions (`--positions 10` into a new folder), click **Abort** halfway,
  then **Continue**.
- **Closed tab:** close the browser tab during a run, open <http://localhost:9000/stacking> again – an orange banner
  offers to continue.
- **Damaged result:** delete one `stacked_scan01_…jpg` from the results folder and start again with the same Source
  and Target – only that position is stacked again.
- **Your own photos:** any series of photos of the same subject from a tripod, where only the focus changes. Put them
  in a folder (sorted by name in the order they were taken) and run
  `node testing\make-test-scan.mjs --from C:\path\to\your\photos C:\os3-test\test-scans\mine`.

(**"Demo data"** in the Project list and the **"Simulate (dev)"** switch only produce placeholder pictures; they exist
for testing the page itself, not the stacking.)

## 6. Test with a scanner

Your PC and the scanner must be on the same network, and the app must be running (step 4).

1. In the app, open **Settings** (menu on the left) → section **Frontend Settings**:
   - **Host/IP:** `openscan.local` (or your scanner's IP address, e.g. `192.168.1.50`),
   - **Developer mode** off,
   - click **Save**. The red "No connection" message should disappear.
2. Open **Stacking**, choose your **Project** and the **Scan**. Below it you see how many positions are complete.
3. Choose a **Target** folder and click **Start**. Finished scans are stacked position by position.
4. **Live:** start a scan as usual (on the **Scan** page, e.g. in a second browser tab of the same app) and start
   stacking it in the Stacking tab. A green **live** badge appears, and each position is stacked as soon as the scanner
   has captured it. Keep the tab open until the scan is done.

Alternatively, download a project from the scanner's **Projects** page as a ZIP, extract it, and use it as a local
folder (step 5.2) – the scanner isn't needed for the stacking then.

> With 16-megapixel photos and many focus steps, one position may take much longer than with the sample photos, and the
> browser may run out of memory. That's one of the open points – please report what you see.

## 7. Optional: compare with the Python reference

To check the browser's result against the project's reference implementation. Needs Python.

1. Install Python 3.13 from <https://www.python.org/downloads/windows/> – in the installer, tick
   **"Add python.exe to PATH"** before clicking **Install Now**.
2. Download <https://github.com/DeRGiPsKoPf/os3-focus-stacking> as a ZIP (green **Code** → **Download ZIP**), extract
   it to `C:\os3-test` and rename the folder to `os3-focus-stacking`.
3. In a Command Prompt:

   ```
   cd C:\os3-test\os3-focus-stacking\python
   py -m venv .venv
   .venv\Scripts\activate
   pip install -e .
   os3stack stack C:\os3-test\test-scans\pcb\scan01
   os3stack compare C:\os3-test\test-scans\pcb\scan01\stacked\stacked_scan01_000.jpg C:\os3-test\results\pcb\scan01\stacked_scan01_000.jpg
   ```

   (Next time, only `cd …` and `.venv\Scripts\activate` are needed before `os3stack`.)

`compare` prints how many pixels differ. The goal is **below 0.5 %** differing pixels; it ends with `PASS` or `FAIL`.

## Troubleshooting

| What you see | What to do |
|---|---|
| `'node' is not recognized …` / `'npm' is not recognized …` | Open a new Command Prompt; if that doesn't help, restart the PC; otherwise install Node.js again (step 1). |
| `running scripts is disabled on this system` | You're in PowerShell. Use the Command Prompt (`cmd`) instead. |
| `npm install` fails with `EPERM`, `EBADF` or "operation not permitted" | The folder is synced by OneDrive/Google Drive/Dropbox or opened by another program. Use `C:\os3-test` as in step 2 and try again. |
| `npm install` ends with "Download of https://cdn.jsdelivr.net/… failed" | The stacking engine couldn't be downloaded (internet, firewall, proxy). Try again later with `node scripts\fetch-pyodide.mjs` in the `app` folder. |
| `EBADENGINE Unsupported engine` | You have another Node.js version than 22. Usually harmless; if something else fails, install 22. |
| No **"Choose folder…"** button, or "Saving to a folder needs a secure connection" | Use Chrome or Edge and the address `http://localhost:9000`. Brave: enable `brave://flags/#file-system-access-api`. |
| Stuck at "Loading the stacking engine …" or an error right after **Start** | Check that `C:\os3-test\os3-stacking-client\app\public\pyodide\v314.0.7` contains several files (about 26 MB). If not, run `node scripts\fetch-pyodide.mjs` in the `app` folder, then restart the app. |
| "Source: … 0 complete positions" / "No scanner photos found" | The photos aren't named `scanXX_NNN_fsSS.jpg`. Use the script from step 5.1. |
| The browser tab crashes or "Aw, Snap! Out of memory" with large photos | Known open point. Please report it with the photo size and number of focus steps. |
| `Port 9000 is already in use` or the page doesn't load | Close other Command Prompts running `npm run dev`, or use the address the window shows. |

## Reporting what you found

Open an issue at <https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues> with: Windows version, browser, what you
did, what happened, and – if something failed – a screenshot. Errors in the page show up when you press **F12** and
open the **Console** tab; a screenshot of that helps a lot.

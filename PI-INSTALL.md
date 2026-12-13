# Installing the Stacking tab on your OpenScan3 scanner – step by step

This puts the web interface with the Stacking tab onto the scanner's Raspberry Pi, in place of the standard one. After
that you open the scanner's page as usual and there is one more menu entry, **Stacking**. Nothing else changes, and it
can be undone with one command (step 6).

The stacking itself runs in the browser on your PC, not on the Pi, so a Raspberry Pi 3 is enough. The Pi only serves
the page and, once per browser, the ~26 MB stacking engine.

Written for Windows and for people who haven't used a command line before. It takes about 15 minutes.

> **State of the project:** work in progress, see [README.md](README.md#roadmap). Two limits apply to the page the
> Pi serves today:
> - **No saving to a folder.** The scanner's page uses `http://`, and browsers only allow saving to a folder on
>   `https://` pages or on `localhost`. Results are downloaded one by one into your Downloads folder instead, and an
>   interrupted run can't be continued from a folder. If you need that now, run the app on your PC instead
>   ([TESTING.md](TESTING.md), step 6) – it can use the same scanner.
> - **Deleting photos from the scanner** is switched off in this version.

**What you need**

- An OpenScan3 scanner running **firmware 0.9** (the **Dashboard** shows the firmware version at the bottom). This
  package contains the 0.9.0 web interface; don't install it on an older or newer firmware.
- A Windows 10 or 11 PC on the same network, with Chrome or Edge.
- The **user name and password of the scanner's Raspberry Pi** (the ones set when its SD card was prepared), and
  **SSH** enabled on it.
- A free GitHub account (needed to download the package).

---

## 1. Download the package

1. Log in at <https://github.com>.
2. Open <https://github.com/DeRGiPsKoPf/OpenScan3-Client_RemoteStacking/actions/workflows/stacking.yml>.
3. Click the topmost run with a **green tick** ✓ for the branch `feature/stacking-tab`.
4. Scroll down to **Artifacts** and click **openscan3-client-with-stacking-tab**. A ZIP file is downloaded.
   (Artifacts are kept for 90 days; if there is none, ask for a new run in the issues.)
5. In your **Downloads** folder, right-click the ZIP → **Extract All…** → **Extract**. Inside is a file named like
   **`openscan3-client_0.9.0_all.deb`** – that's the package.

## 2. Connect to the Pi

1. Press the **Windows key**, type **`cmd`** and press **Enter**. A black window opens (the *Command Prompt*).
2. Type the following, with your Pi's user name instead of `USER`, and press Enter:

   ```
   ssh USER@openscan.local
   ```

   - If `openscan.local` isn't found, use the scanner's IP address instead (e.g. `ssh USER@192.168.1.50`; your router
     shows it, or the scanner's **Settings** page).
   - The first time it asks `Are you sure you want to continue connecting (yes/no)?` – type **`yes`** and Enter.
   - Then it asks for the **password**. Nothing appears while you type it – that's normal. Press Enter.

   When the line starts with something like `USER@openscan:~ $`, you are on the Pi. Type **`exit`** and Enter to leave
   again – first we copy the package over.

## 3. Copy the package to the Pi

In the Command Prompt (on your PC, not on the Pi), go to the extracted folder and copy the file. Replace `USER` again;
the folder name is the name of the extracted ZIP folder (check it in Explorer):

```
cd %USERPROFILE%\Downloads\openscan3-client-with-stacking-tab
scp openscan3-client_0.9.0_all.deb USER@openscan.local:
```

(Mind the **colon** at the end.) It asks for the password once more and shows a progress line.

## 4. Install it on the Pi

Connect again with `ssh USER@openscan.local` (step 2) and type these commands one by one, each followed by Enter.
`sudo` may ask for the password again.

1. Check that the standard web interface is installed as a package (it should print a line starting with `ii`):

   ```
   dpkg -l openscan3-client
   ```

   If it says `no packages found matching openscan3-client`, **stop here** – your scanner is set up differently than
   this guide assumes. Please open an issue (see the end).

2. Keep a copy of the current web interface, just in case:

   ```
   sudo cp -a /usr/share/openscan3-client ~/openscan3-client-backup
   ```

3. Install the package:

   ```
   sudo dpkg -i openscan3-client_0.9.0_all.deb
   ```

   It ends with `Setting up openscan3-client (0.9.0) ...`.

4. Check that the Pi delivers the stacking engine correctly. Type both lines:

   ```
   curl -sI http://localhost/pyodide/v314.0.7/pyodide.mjs | grep -i content-type
   curl -sI http://localhost/pyodide/v314.0.7/pyodide.asm.wasm | grep -i content-type
   ```

   The first should print `application/javascript` or `text/javascript`, the second `application/wasm`. **Please note
   what they print** – if it is something else (e.g. `text/html` or `application/octet-stream`), the Stacking tab can't
   load its engine from the Pi; report it (see the end, and issue #2).

5. Type `exit` to leave the Pi.

## 5. Use it

1. Open the scanner's page as usual, e.g. <http://openscan.local>, in Chrome or Edge.
2. Press **Ctrl+F5** once, so the browser loads the new version instead of the old one from its cache.
3. In the menu on the left there is now **Stacking**.
4. **Source → Project** and **Scan**: choose a scan. The orange note under **Target** ("Saving to a folder needs a
   secure connection …") is expected on the Pi's page.
5. Switch on **"Download every result as soon as it's done"** – otherwise results only stay in the browser tab.
6. Click **Start**. The first start loads the stacking engine (a few seconds; ~26 MB from the Pi). Results land in your
   **Downloads** folder as `stacked_scan01_000.jpg`, …
7. **Live:** start the scan as usual on the **Scan** page, then start stacking it in the Stacking tab (e.g. in a
   second browser tab). A green **live** badge shows that each position is stacked as soon as it is captured. Keep the
   tab open until the scan is done.

## 6. Undo or update

**Back to the standard web interface** – connect with `ssh` (step 2) and type:

```
sudo apt update
sudo apt install --reinstall openscan3-client
```

This needs the scanner to be online. Without internet, restore the copy from step 4.2 instead:

```
sudo rm -rf /usr/share/openscan3-client
sudo cp -a ~/openscan3-client-backup /usr/share/openscan3-client
```

Then press **Ctrl+F5** in the browser.

**Updating the scanner:** an OpenScan3 update (on the **Update** page or with `apt upgrade`) installs the standard web
interface again, and the Stacking tab disappears. Repeat steps 1–4 with a package built for the new version, if there
is one – don't install this 0.9.0 package on newer firmware.

**A newer Stacking tab:** repeat steps 1–4 (step 4.2 only once – the backup should stay the original).

## Troubleshooting

| What you see | What to do |
|---|---|
| `ssh: Could not resolve hostname openscan.local` | Use the scanner's IP address instead of `openscan.local`, in every command. |
| `Connection refused` or `Connection timed out` | SSH isn't enabled on the Pi, or the PC isn't on the same network. |
| `Permission denied` after the password | Wrong user name or password – mind upper/lower case. |
| `scp: … No such file or directory` | You're not in the folder with the `.deb` file. Check the folder name in Explorer and repeat the `cd` line. |
| No **Stacking** in the menu | Press **Ctrl+F5**. Check step 4.3 ended with `Setting up openscan3-client`. |
| Stuck at "Loading the stacking engine …" or an error right after **Start** | Check what step 4.4 printed and report it. |
| The browser tab crashes with large photos | Known open point (issue #3): please report photo size and number of focus steps. |

## Reporting what you found

Open an issue at <https://github.com/DeRGiPsKoPf/os3-focus-stacking/issues> with your Raspberry Pi model, firmware
version, browser, the two lines from step 4.4, what you did and what happened. Errors in the page show up when you
press **F12** and open the **Console** tab; a screenshot of that helps a lot.

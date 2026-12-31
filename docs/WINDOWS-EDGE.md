# Catch-up on Windows and Edge

Plain steps. You do not need to know how to code.

## Install without any commands

1. Open the [latest release](https://github.com/Mohib314159/lecture-catchup/releases/latest) and, under Assets, download the file called `catch-up-` and a version number, such as `catch-up-0.18.3.zip`. Not "Source code". You need no GitHub account.
2. Right-click it, choose Extract All, and pick a folder you will keep, for example `C:\Catch-up`. Do not move or delete it later: Catch-up runs from there.
3. In Edge open `edge://extensions` and turn on Developer mode (left side or bottom).
4. Click Load unpacked and choose the folder that has `manifest.json` in it.
5. Catch-up opens by itself. Click the puzzle-piece icon and pin it: its icon has an Open Catch-up button for next time.

This copy is updated by hand (see "Update by hand" below).

## Install with updates that go in by themselves

This way you type a few commands once.

1. Install Node 22 LTS from nodejs.org (accept the defaults) and Git for Windows from git-scm.com.
2. Open PowerShell and pick a folder you will keep, for example `C:\catch-up`. Do not move or rename it later (see "Update by hand" below).
3. Run:

```powershell
cd C:\
git clone https://github.com/Mohib314159/lecture-catchup.git catch-up
cd catch-up
npm run install:all
npm run build
```

4. In Edge open `edge://extensions`.
5. Turn on Developer mode (left side or bottom).
6. Click Load unpacked and choose `C:\catch-up\extension\dist`.
7. Catch-up opens by itself. Click the puzzle-piece icon and pin it: its icon has an Open Catch-up button for next time.

## Automatic updates

Set up once: in the Catch-up folder, open `windows` and double-click `Set up updates`. It finds `extension\dist` by itself (or asks for the folder you loaded), updates straight away, and then:

- checks GitHub every hour. A new version is only published after it passed every test on Linux and Windows, and the download is checked against its SHA-256 before it is used;
- puts it in by itself, with the browser open and every window and tab left alone. Untick that in the updater's window if you would rather press `Update Catch-up` on the desktop each time;
- Catch-up goes on running the version it has until it restarts. It does that by itself when you open it. If it is open already, press `Restart Catch-up` at the top. Only Catch-up restarts, on the page you were on. Refresh any lecture you had open;
- if the top of Settings still says the old version after that, turn Catch-up off and on again in `edge://extensions`;
- changes the files inside the same folder, so the extension stays the same one and your data stays;
- if anything fails, it puts the old version back, shows a Windows message and says so in Catch-up. That version is not tried again by itself;
- a version that asks for new browser access waits for your yes.

The top of Settings shows your version and whether it is the newest. `Update Catch-up` on the desktop checks straight away. `Turn off updates` in the `windows` folder removes the hourly check and the shortcuts, not Catch-up. The log is in `%LOCALAPPDATA%\Catch-up updater\updates.log`.

## Update by hand without losing your data

Your data lives inside the extension. An unpacked extension gets its ID from the folder it was loaded from, so the same folder means the same ID and the same data.

1. Open the dashboard, go to Settings, then Data, and export a backup. Keep that file somewhere safe.
2. In PowerShell:

```powershell
cd C:\catch-up
git pull
npm run install:all
npm run build
```

3. Open `edge://extensions` and click Reload on the Catch-up card.
4. Open the dashboard and check your data is still there.

If you installed from the zip: download the new one, extract it, and copy everything inside it into your Catch-up folder, replacing what is there. Then click Reload.

Warning: if you load the extension from a different folder, Edge creates a new, separate extension with empty data. Nothing is deleted from the old one. To bring your data across, open the new one, go to Settings then Data and import your backup. Then remove the old copy.

## If something goes wrong

- Page looks old or a feature is missing: click Reload on `edge://extensions`, then refresh the page.
- Build error: make sure `node --version` says v22 and re-run `npm run install:all`.
- Errors button: on the Catch-up card on `edge://extensions`, click Errors (it shows when there are any) to see what failed.
- Reading the code in DevTools: the normal build is minified. Run `$env:LC_READABLE=1; npm run build` for a readable one, then Reload.
- Service worker console: on the card click "service worker" (under Inspect views). A DevTools window opens; look at the Console tab. Keep it open while you reproduce the problem.
- Dashboard or Echo360 page problems: press F12 on that page and look at Console.
- Settings has "Download diagnostics"; send that file when reporting a problem.
- The extension stops working after Windows or Edge updates: Reload it; if it is missing, load `extension\dist` again from the same folder.

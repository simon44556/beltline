# Beltline

Control a Bluetooth walking pad or treadmill from a Mac, in Chrome. It shows live speed, time, distance, steps and energy,
keeps a history of your walks, and sends them to Apple Health through a small iPhone Shortcut.

**Open it: https://simon44556.github.io/beltline/** in Chrome or Edge. Nothing to install.
[Try the demo](https://simon44556.github.io/beltline/?demo) (a simulated treadmill).

## Run locally instead

```sh
./start.sh
```

This opens `http://localhost:8765` in Chrome. Stop with Ctrl+C.
Use **Chrome or Edge**: Safari and Firefox have no Web Bluetooth.

To try it without a treadmill, open `http://localhost:8765/?demo` (a simulated treadmill; `?demo=fast` runs 10× faster).

Walk history is stored per address: the website and `localhost` each keep their own. Use **Export** and **Import** to move it.

## Works with

| Protocol | Treadmills | Status |
|---|---|---|
| **PitPat** (BLE service `FBA0`) | Walking pads that use the PitPat app: PitPat T01 (a rebadged Superun BA06), DeerRun models with PitPat. **Tested: a pad advertising as "Mindtree-HID"** (speed, distance, time, kcal and real step count) | Protocol from [KeiranY/PitPat-WebBT](https://github.com/KeiranY/PitPat-WebBT); extended for 66-byte status packets |
| **FTMS** (Bluetooth Fitness Machine Service `1826`) | Treadmills that work with Zwift or Kinomap out of the box, for example UREVO SpaceWalk 3S | Written from the Bluetooth spec; **not yet tested on hardware** |

Quick check: if your treadmill pairs with Zwift or Kinomap directly, it probably speaks FTMS. If it uses the PitPat app,
it is PitPat. Not supported yet (open-source code exists): KingSmith WalkingPad ([ph4-walkingpad](https://github.com/ph4r05/ph4-walkingpad)),
Superun pads on service `FFFF` ([hdxsfbr/walkingpad](https://github.com/hdxsfbr/walkingpad)).
[qdomyos-zwift](https://github.com/cagnulein/qdomyos-zwift) covers many more.

## First connection

1. Turn the treadmill on. Close its phone app, because most treadmills accept only one connection.
2. Click **Connect**, pick the treadmill, click **Pair**. Allow Bluetooth for Chrome if macOS asks.
3. The first time, Settings opens: enter your **height** (for step estimates) and **weight** (for energy).
4. **Start**, then set the speed with **− / +**, the presets, or by clicking or dragging on the belt. **Pause** and **Stop** work as you'd expect.

### Auto-connect

After the first pairing, Beltline reconnects by itself when the connection drops, as long as the page is open.

To also connect on page load **without clicking**, Chrome needs one setting:
`chrome://flags` → **Experimental Web Platform features** → Enabled → Relaunch.
Beltline then finds your treadmill whenever the page is open and the treadmill is on.
Settings → Treadmill shows which mode is active.

## Walks

Every walk is saved from its first second and updated live, so a refresh or a closed tab never loses it.
Click a walk to see its **speed chart** and **time at each speed** (time, distance and steps per speed;
speeds held under 30 s, such as the belt ramping up, are grouped as *Changing speed*). The timeline is a
sample every 10 s plus one at every speed change.

## Keep it recording

Beltline records while its page is open, also in a background tab or a minimized window. Closing the page
ends the Bluetooth connection.

- **Install it as an app**: in Chrome, click the install icon in the address bar (or ⋮ → *Cast, save and share* →
  *Install page as app*). Beltline then has its own window and Dock icon, apart from your browser tabs.
  To open it when you log in: `chrome://apps` → right-click Beltline → *Start app when you sign in*.
- **Stop Chrome from putting it to sleep**: Chrome Settings → Performance → *Always keep these sites active* → add
  `simon44556.github.io`.
- **Refresh or closed by accident?** The walk is kept. If the treadmill reports *stopped* without you pressing Stop
  in Beltline (it does that when it loses the app), the walk stays open for 3 minutes: reconnect and start
  again to continue it. If you open Beltline while the belt is already running, it takes the treadmill's
  own totals for the walk so far.
- **Reconnect after a refresh** is one click (*Reconnect to …*), or none with the Chrome flag under Auto-connect.

## Steps

Most PitPat pads count steps themselves, and Beltline uses that count. Beltline reads it from either known
packet layout. When a treadmill reports no steps (some models; FTMS has no step field), Beltline estimates
them second by second from the distance walked and your stride at that speed. Estimated values are marked **≈**.

- **Stride model**: 0.415 × height at a normal pace (5 km/h), shorter when walking slower (scales with speed^0.6,
  in line with gait studies and a real measurement: 195 cm at 2.4 km/h ≈ 0.52 m per step).
- **Learned stride**: while the treadmill counts steps, Beltline records your real stride per 0.5 km/h speed band.
  After about 200 steps in a band, estimates at that speed use your own stride. Settings shows what it has learned.

Settings → *Steps from* can force either source.

## Apple Health

Choose an iCloud Drive folder in Settings. Each finished walk is written there, and an iPhone Shortcut logs steps,
distance and active energy into Health. Setup: [docs/apple-health.md](docs/apple-health.md).

## When something looks wrong

Settings → **Debug** shows the last packets from the treadmill, with a Copy button. Paste them into an issue with what
the treadmill's own display showed. That is enough to fix field offsets for a new model.

## Files

| Path | What |
|---|---|
| `index.html`, `css/`, `fonts/` | UI (no framework; fonts vendored, see `fonts/README.md`) |
| `js/app.js` | UI wiring, history, settings |
| `js/ble.js` | Bluetooth: pick, connect, auto-reconnect, command queue |
| `js/drivers/` | One file per protocol (`pitpat.js`, `ftms.js`); `parse()` turns packets into one common shape |
| `js/session.js` | Walk tracking, step and energy estimates (pure, tested) |
| `js/health.js` | Health export files, iCloud folder access |
| `js/demo.js` | Simulated treadmill for `?demo` |
| `manifest.webmanifest`, `sw.js`, `icons/` | Installable app; network-first cache so a reload always gets the latest version |
| `test/` | `node --test` (Node 20+) |

Adding a protocol: write `js/drivers/<name>.js` with the same fields as `pitpat.js` (service, characteristics,
`parse`, `start`, `pause`, `stop`, `setSpeed`), add it to `js/drivers/index.js`, and add tests.

## Privacy and security

- Everything stays in your browser (localStorage) and in the folder you choose. The page makes no network requests:
  a Content-Security-Policy blocks them, and all fonts and code are local.
- Imported history is treated as plain text. The original project inserted it as HTML, which let a crafted file
  run script; that is fixed here.

### Review of the upstream code (2026-12-03, PitPat-WebBT commit `17f94a6`)

Cloned with `--no-checkout` and read before running anything:

- 4 files across all history; no other branches, tags or submodules.
- No git hooks, `package.json`, install scripts, `.vscode` tasks or CI config.
- No `eval`, encoded strings or network calls in the code.
- Two findings, both fixed: unpinned CDN scripts, and the history-import XSS.

The upstream remote is kept for reference (`git fetch upstream`; pushing to it is disabled).

## Credits

PitPat protocol reverse-engineered by [Keiran Young](https://github.com/KeiranY/PitPat-WebBT), released into the public domain.
Beltline is public domain too (Unlicense).

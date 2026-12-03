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

| Treadmill | Protocol | Status |
|---|---|---|
| **DeerRun walking pad** ([amazon.de B0H715D22G](https://www.amazon.de/dp/B0H715D22G)), shows up as **Mindtree-HID** | PitPat (`FBA0`) | **Tested**: connect, start/pause/stop, speed, distance, time, kcal |
| Other DeerRun pads that use the PitPat app | PitPat (`FBA0`) | Should work (same protocol; [qdomyos-zwift](https://github.com/cagnulein/qdomyos-zwift) supports DeerRun via PitPat) |
| PitPat T01 (a rebadged Superun BA06) | PitPat (`FBA0`) | Works with the original [PitPat-WebBT](https://github.com/KeiranY/PitPat-WebBT) this is based on |
| Treadmills that pair with Zwift or Kinomap directly, e.g. UREVO SpaceWalk 3S | FTMS (`1826`) | Written from the Bluetooth spec, **not yet tested** |

Rule of thumb: if the treadmill uses the **PitPat app**, it speaks PitPat. If it works with Zwift or Kinomap
out of the box, it probably speaks FTMS. Tried another model? Open an issue with the name and the packets from
Settings → Debug.

Not supported yet (open-source code exists): KingSmith WalkingPad ([ph4-walkingpad](https://github.com/ph4r05/ph4-walkingpad)),
Superun pads on service `FFFF` ([hdxsfbr/walkingpad](https://github.com/hdxsfbr/walkingpad)).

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

Steps are **estimated from the distance walked and your speed**. The belt motor measures distance and speed
reliably, while many walking pads have no step sensor: their "step count" is a guess of their own. Estimated
values are marked **≈**.

- **Stride model**: 0.415 × height at a normal pace (5 km/h), shorter when walking slower (scales with speed^0.6,
  in line with gait studies). For 195 cm: 0.47 m at 2 km/h, 0.52 m at 2.4 km/h, 0.81 m at 5 km/h.
- **Calibrate** (Settings): walk one minute, count your steps, enter the number. Beltline scales your stride to match.
- Settings → *Steps from* can use the treadmill's own number instead.

## Programs

Pick a program in *This walk* and Beltline changes the speed for you, around your current target speed (±1 km/h,
never above your speed limit). Each has a warm-up and cool-down; choose 20, 30, 45 or 60 minutes.

- **Outdoor walk**: random changes like a real walk (brisk stretches, easy bits, a short stop at a crossing).
- **Intervals**: 2 min brisk, 2 min easy.
- **Pyramid**: up in 0.5 km/h steps every few minutes to your top speed, then back down.

The plan is drawn dashed on the live chart, with a marker for where you are and a countdown to the next change.
Changing speed yourself is fine: the program takes over again at its next step.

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
| `js/session.js` | Walk tracking, step and energy estimates, speed timeline (pure, tested) |
| `js/programs.js` | Walking programs: outdoor walk, intervals, pyramid (pure, tested) |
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

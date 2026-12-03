# PitPat treadmill controller (Mac)

Control and monitor a PitPat treadmill / walking pad from a Mac over Bluetooth, in Chrome.
Based on [KeiranY/PitPat-WebBT](https://github.com/KeiranY/PitPat-WebBT) (public domain), who reverse-engineered the BLE protocol.

## Start

```sh
./start.sh
```

This serves the folder on `http://localhost:8765` and opens it in Chrome. Stop with Ctrl+C.
Needs only `python3` (ships with macOS / Xcode CLT). No npm install, no build.

**Use Chrome or Edge.** Web Bluetooth does not work in Safari or Firefox, and only works on `https://` or `localhost`.

## First connection

1. Turn the treadmill on. Close the PitPat phone app (or turn off the phone's Bluetooth): the treadmill accepts only one connection.
2. Mac: System Settings → Bluetooth on. The first time, Chrome asks for Bluetooth permission: allow it.
3. `./start.sh`, then click **Connect**, pick the treadmill in the Chrome dialog, click **Pair**.
4. The status chip shows **Stopped**. Speed, distance and steps should update every second or so.
5. **Start** → treadmill counts down and starts at the slider speed. Try **Speed Up / Down** (±0.1 km/h) and the slider (1–6 km/h).
6. **Stop** stops the belt. Sessions appear in the **History** tab (stored in this browser's localStorage; Export/Import as JSON).

Troubleshooting: if the device is missing from the list, the phone app is probably still connected. Chrome DevTools console logs every packet (hex), which helps if your model differs.

## Files

| File | What |
|---|---|
| `index.html` | UI (Material Design Lite, vendored) |
| `treadmill.js` | Bluetooth connection, UI, session history |
| `protocol.js` | Pure protocol code: packet parsing and command building |
| `test/` | `node --test` unit tests for the protocol |
| `vendor/` | Local copies of third-party CSS/JS with SHA-256 hashes |

## Tests

```sh
node --test
```

Covers status packet parsing (all states, units, unsigned values), command framing, checksum, speed clamping, and a byte-for-byte match with upstream's packet builder.

## Changes from upstream

- **No runtime third-party code.** Upstream loaded MDL, Google Fonts and date-fns from CDNs without integrity checks. MDL is now vendored (`vendor/README.md` has hashes); the other two were removed. A Content-Security-Policy limits scripts to this folder.
- **History import XSS fixed.** Imported JSON was inserted with `innerHTML`, so a crafted file could run script. Cells now use `textContent`.
- **Speed Down** stepped by 1.0 km/h while Speed Up stepped by 0.1; both are 0.1 now, and the slider follows the actual target speed.
- Protocol code moved to `protocol.js` and tested; u32 fields are read unsigned.

## Security review of upstream (2026-12-03, commit `17f94a6`)

Cloned with `--no-checkout` and read before running anything.

- 4 files in all history (`LICENSE`, `README.md`, `index.html`, `treadmill.js`); no other branches, tags or submodules.
- No git hooks (samples only), no `package.json` / install scripts, no `.vscode/` tasks, no CI config.
- No `eval`, `Function`, `atob`, encoded strings, `fetch`/XHR/WebSocket or dynamic imports. All data stays in the browser.
- Findings: unpinned CDN scripts and the `innerHTML` XSS above, both fixed.

## Pull upstream changes

```sh
git fetch upstream
git log --oneline main..upstream/main   # review before merging
```

Pushing to `upstream` is disabled.

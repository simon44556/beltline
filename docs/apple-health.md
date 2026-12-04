# Apple Health sync

The Mac cannot write to Apple Health. So Beltline writes each finished walk as a small file into an
iCloud Drive folder, and an iPhone Shortcut logs those files into Health every evening.
Your phone does not need to be on you while walking; it only needs to sync with iCloud later.

```
walk ends → Beltline writes walk-20261203-090507.json → iCloud Drive/walking-pad
                                    ↓ (21:00 every day)
         iPhone Shortcut: steps, distance, active energy → Health → move file to walking-pad/Imported
```

Setup takes about 15 minutes, once. You need Chrome or Edge on the Mac, iCloud Drive on both devices, and the
Shortcuts and Health apps on the iPhone.

**Contents:** [1. Folder](#1-mac-make-the-folder) · [2. Shortcut](#2-iphone-build-the-shortcut) ·
[3. First run](#3-iphone-first-run) · [4. Health priority](#4-health-let-the-walks-count) ·
[5. Every evening](#5-iphone-run-it-every-evening) · [Troubleshooting](#troubleshooting)

## 1. Mac: make the folder

1. In Finder, open **iCloud Drive** and make a folder for the walks. Any name works; this guide uses
   **walking-pad**. Inside it, make a folder **Imported**.
2. In Beltline: **Settings** (top right) → **Apple Health** → **Choose iCloud folder** → pick **walking-pad**.
   Pick the folder itself, not iCloud Drive (Chrome refuses the top level). Allow Chrome to edit files.
3. Walks that were waiting are written right away. In the walks list the **Health** column changes from
   *Waiting* to *Synced*.

> *Synced* means the file is in the folder, ready for the iPhone. The walk reaches Health when the Shortcut runs.
> After a Chrome restart, Chrome may ask again before writing: click **Sync to Health** above the walks list.

A few minutes later the files show on the iPhone in **Files → iCloud Drive → walking-pad**:

<img src="img/health/files.webp" width="360" alt="Files app: walking-pad folder with an empty Imported folder and walk-….json files">

## 2. iPhone: build the Shortcut

Open **Shortcuts** → **+** (top right) → tap the name at the top → **Rename** → **Beltline Health Sync**.

Two things to know before you start:

- **Adding an action:** type its name in the **Search** bar at the bottom and tap it. It is added at the very end.
  Actions that belong *inside the loop* (between **Repeat** and **End Repeat**) have to be dragged there: press and
  hold the action, drag it above **End Repeat**. Inside the loop, actions are shown indented.
- **Choosing a value:** tap a blue field → **Select Variable** → tap the blue result of the action you mean.
  Shortcuts often fills a field with the previous action's result by itself. Compare every field with the
  screenshots.

### 2a. Read the folder

| # | Search for | Set it to |
|---|---|---|
| 1 | **Get Contents of Folder** | Tap *Folder* → pick **walking-pad** |
| 2 | **Filter Files** | *Folder Contents* where **File Extension** **is** `json` (Add Filter) |
| 3 | **Repeat with Each** | Item in **Files**. *End Repeat* is added with it |

<img src="img/health/1-folder-filter.webp" width="360" alt="Get contents of walking-pad, Filter Folder Contents where File Extension is json, Repeat with each item in Files, End Repeat">

### 2b. Read one walk (inside the loop)

| # | Search for | Set it to |
|---|---|---|
| 4 | **Get Dictionary from Input** | **Repeat Item** |
| 5 | **Get Dictionary Value** | Get *Value* for `start` in **Dictionary** |
| 6 | **Get Dates from Input** | **Dictionary Value** |

<img src="img/health/2-loop-start.webp" width="360" alt="Inside the loop: Get dictionary from Repeat Item, Get Value for start in Dictionary, Get dates from Dictionary Value">

### 2c. Log it (inside the loop)

| # | Search for | Set it to |
|---|---|---|
| 7 | **Get Dictionary Value** | `steps` in **Dictionary** |
| 8 | **Log Health Sample** | Type **Steps**, Value **Dictionary Value** (from 7), Date **Dates** |
| 9 | **Get Dictionary Value** | `distance_km` in **Dictionary** |
| 10 | **Log Health Sample** | Type **Walking + Running Distance**, Value **Dictionary Value** (from 9), unit **km**, Date **Dates** |
| 11 | **Get Dictionary Value** | `active_kcal` in **Dictionary** |
| 12 | **Log Health Sample** | Type **Active Energy**, Value **Dictionary Value** (from 11), unit **kcal**, Date **Dates** |
| 13 | **Move File** | Move **Repeat Item** to **Imported** (tap ⌄: **Replace Existing Files** off) |

Every **Get Value** must say **in Dictionary**, not *in Dictionary Value*. Action 7 (`steps`) looks like action 9
below, with `steps` as the key.

<img src="img/health/3-steps-distance.webp" width="360" alt="Log Health Sample Steps, Get Value for distance_km in Dictionary, Log Health Sample Walking + Running Distance in km">
<img src="img/health/4-kcal-move.webp" width="360" alt="Get Value for active_kcal in Dictionary, Log Health Sample Active Energy in kcal, Move Repeat Item to Imported with Replace off, End Repeat">

The last action before **End Repeat** is **Move Repeat Item**, still indented.

## 3. iPhone: first run

Tap **▶** (bottom right). iOS asks to let Shortcuts write **Steps**, **Walking + Running Distance** and
**Active Energy** to Health: allow all three.

Check the result:

- **Files:** the walk files are now in **walking-pad › Imported**.
- **Health → Steps → Show All Data:** each walk is listed with the Shortcuts icon, at its start time.

## 4. Health: let the walks count

Health does not add steps from different sources together. Where two sources overlap in time it counts only the
one ranked highest, and the iPhone ranks first. Without this step the walks are stored, but the day's total
ignores them.

**Health → Steps** → scroll to the bottom → **Data Sources & Access** → **Edit** → drag **Shortcuts** above
**iPhone** (and above Apple Watch, if you have one) → **Done**.

Do the same under **Walking + Running Distance** and **Active Energy**.

## 5. iPhone: run it every evening

**Shortcuts** → **Automation** (bottom) → **+** → **Time of Day**.

1. Set **At 21:00**, **Repeat: Every Day**.
2. Keep **Automation** on and **Notify** off, so it runs without asking.
3. In the **Search** bar at the bottom, search **Run Shortcut** and tap it. (Searching for *Beltline* does not find
   your own shortcut.)
4. Tap the blue **Shortcut** field → **Beltline Health Sync**. Leave **Input** empty.

<img src="img/health/5-automation.webp" width="360" alt="Automation: At 21:00, Time of Day, Every Day, Automation on, Notify off, Run Beltline Health Sync">

Done. After a walk, the file is in **Imported** after 21:00, and the walk counts in Health.

## Troubleshooting

**A "Get Value" says *in Dictionary Value*.** Shortcuts chained it to the previous result. Tap **Dictionary Value**
→ **Clear** → **Select Variable** → tap **Dictionary** (the result of *Get dictionary from*).

<img src="img/health/wrong-dictionary-value.webp" width="360" alt="Wrong: Get Value for steps in Dictionary Value">

**"Choose an Item" pops up, listing your walks.** **Move** is after **End Repeat**, so it gets all files at once.
Drag it above End Repeat and set it to **Repeat Item**. Then see the next point: the walks were probably logged
already.

<img src="img/health/wrong-move-after-loop.webp" width="360" alt="Wrong: Move Files to Imported, after End Repeat">

**The Shortcut stopped halfway, or the files did not move.** Check **Health → Steps → Show All Data** for those
walks with the Shortcuts icon. If they are there, move the files to **Imported** by hand (Files → **•••** →
**Select** → **Move**) before running it again, or they are logged twice.

**The walks are in Show All Data, but the day total doesn't go up.** Do [step 4](#4-health-let-the-walks-count).

**No files appear on the iPhone.** On the Mac, check that the walks list shows *Synced* (otherwise click
**Sync to Health**) and that Beltline's folder is the same one the Shortcut reads. iCloud can take a few minutes.

**To log a walk again:** delete its entries in Health (Show All Data → Edit), move its file from **Imported** back
to **walking-pad**, and run the Shortcut.

## Notes

- Each walk is logged at its start time, as one entry. **Log Health Sample** may offer no end date for steps, so
  Health shows the whole walk at that minute.
- Steps marked ≈ in Beltline are estimated from distance and your height, because these treadmills count no real
  steps. Set your height in Settings, or calibrate there, for a better estimate.
- If your phone was in your pocket during a walk, both counted those steps. With Shortcuts ranked first, Health
  uses the walk where they overlap.
- A walk file:

  ```json
  { "app": "Beltline", "version": 1,
    "start": "2026-12-03T09:05:07+01:00", "end": "2026-12-03T09:35:07+01:00",
    "duration_min": 30, "steps": 2400, "distance_km": 1.834, "active_kcal": 61, "steps_estimated": true }
  ```

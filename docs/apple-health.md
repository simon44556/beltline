# Apple Health sync

The Mac cannot write to Apple Health. So Beltline writes each finished walk as a small file into an
iCloud Drive folder, and an iPhone Shortcut logs those files into Health every evening.
Your phone does not need to be on you while walking; it only needs to sync with iCloud later.

```
walk ends → Beltline writes walk-20261203-090507.json → iCloud Drive/Beltline
                                    ↓ (21:00 every day)
                iPhone Shortcut: steps, distance, active energy → Health → move file to Beltline/imported
```

Setup takes about 10 minutes, once. Tested on an iPhone with a DeerRun pad.

## 1. Mac: choose the folder

1. In Finder, create a folder in iCloud Drive, for example **iCloud Drive › Beltline** (any name works), and inside
   it a folder **imported**.
2. Beltline → **Settings → Apple Health → Choose iCloud folder** → pick that folder (not iCloud Drive itself:
   Chrome refuses the top level). Allow Chrome to edit files when it asks.
3. Walks that were waiting are written right away.

The **Health** column in the walks list shows **Synced** once a walk's file is in the folder. That means *written
for the iPhone*, not yet *in Health*: the walk reaches Health when the Shortcut runs. After a Chrome restart, Chrome
may ask again before writing: click **Sync to Health** above the walks list.

Each file looks like:

```json
{ "app": "Beltline", "version": 1,
  "start": "2026-12-03T09:05:07+01:00", "end": "2026-12-03T09:35:07+01:00",
  "duration_min": 30, "steps": 2400, "distance_km": 1.834, "active_kcal": 61, "steps_estimated": true }
```

## 2. iPhone: build the Shortcut

Shortcuts app → **+** → name it **Beltline Health Sync**. Search for each action at the bottom and tap it to add it.

**Actions inside a loop:** a new action is always added at the very end. Actions in step 3 below belong *between*
**Repeat** and **End Repeat**: hold the new action and drag it up there (it shows indented).

**Picking a value:** tap a blue field → **Select Variable** → tap the bubble of the action you mean. Shortcuts
often fills in the previous action's result on its own; check every field against the list below.

1. **Get Contents of Folder** → tap the folder field and choose your Beltline folder.
2. **Filter Files**: Filter *Folder Contents* where *File Extension* **is** `json`.
3. **Repeat with Each** item in *Files*. Inside the loop, in this order:
   1. **Get Dictionary from** *Repeat Item*.
   2. **Get Dictionary Value**: Get *Value* for `start` in **Dictionary**.
   3. **Get Dates from** *Dictionary Value*.
   4. **Get Dictionary Value**: `steps` in **Dictionary**.
   5. **Log Health Sample**: Type **Steps**, Value = *Dictionary Value* (from 4), Date = **Dates**.
   6. **Get Dictionary Value**: `distance_km` in **Dictionary**.
   7. **Log Health Sample**: Type **Walking + Running Distance**, Value = *Dictionary Value* (from 6), unit **km**,
      Date = **Dates**.
   8. **Get Dictionary Value**: `active_kcal` in **Dictionary**.
   9. **Log Health Sample**: Type **Active Energy**, Value = *Dictionary Value* (from 8), unit **kcal**,
      Date = **Dates**.
   10. **Move** *Repeat Item* to your folder's **imported** subfolder. Tap **>** and keep **Replace** off.
4. **End Repeat** (added with the Repeat).

Common mistakes:

| Symptom | Cause | Fix |
|---|---|---|
| A "Get Value" says *in Dictionary Value* | Shortcuts chained it to the previous result | Tap it → Clear → Select Variable → **Dictionary** (from "Get dictionary from") |
| "Choose an Item" pops up listing your walks | **Move** gets all files at once (*Files* or *Repeat Results*) | Move belongs inside the loop and moves **Repeat Item** |
| Shortcut fails on days without walks | Move is after End Repeat | Put it inside the loop: with no files the loop simply does nothing |

Run it once with ▶: iOS asks to write Steps, Distance and Active Energy to Health. Allow all three.
Afterwards the files are in **imported** and Health → Steps → **Show All Data** lists the walks with the
Shortcuts icon.

## 3. Health: let the walks count

Health does not add up steps from different sources; where they overlap in time it counts the source ranked
highest. The iPhone ranks first by default, so the walks are stored but the day total ignores them.

Health → **Steps** → scroll down → **Data Sources & Access** → **Edit** → drag **Shortcuts** above **iPhone**
(and above Apple Watch, if you have one) → **Done**. Do the same for **Walking + Running Distance** and
**Active Energy**.

## 4. iPhone: run it automatically

Shortcuts → **Automation** → **+** → **Time of Day** → 21:00, Repeat **Every Day**. Keep **Automation** on and
**Notify** off, so it runs without asking. Then add an action below the trigger: search **Run Shortcut** (searching
for your shortcut's name does not find it), add it, tap its **Shortcut** field and choose **Beltline Health Sync**.
Leave **Input** empty.

## Notes

- Files move to `imported` after logging, so a walk is never logged twice. To redo one, move its file back.
  Don't run the Shortcut a second time while files that are already logged are still in the folder.
- Each walk is logged at its start time, as one sample. **Log Health Sample** may have no end date for steps,
  so Health shows the whole walk at that minute.
- Steps marked ≈ in Beltline are estimated from distance and your height (Settings), because these treadmills
  count no real steps. Set your height, or calibrate in Settings, for a better estimate.
- If your phone was in your pocket during a walk, both sources counted those steps. With Shortcuts ranked first,
  Health uses the walk where they overlap.

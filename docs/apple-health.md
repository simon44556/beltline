# Apple Health sync

The Mac cannot write to Apple Health. So Beltline writes each finished walk as a small file into an
iCloud Drive folder, and an iPhone Shortcut logs those files into Health every evening.
Your phone does not need to be on you while walking; it only needs to sync with iCloud later.

```
walk ends → Beltline writes walk-20261203-090507.json → iCloud Drive/Beltline
                                    ↓ (21:00 every day)
                iPhone Shortcut: steps, distance, active energy → Health → move file to Beltline/imported
```

## 1. Mac: choose the folder (once)

1. In Finder, create **iCloud Drive › Beltline**, and inside it a folder **imported**.
2. Beltline → **Settings → Apple Health → Choose iCloud folder** → pick **Beltline** (not iCloud Drive itself:
   Chrome refuses the top level). Allow Chrome to edit files when it asks.
3. Walks that were waiting are written right away; their Health column changes to **Synced**.

After a Chrome restart, Chrome may ask again before writing: click **Sync to Health** above the walks list.
Each file looks like:

```json
{ "app": "Beltline", "version": 1,
  "start": "2026-12-03T09:05:07+01:00", "end": "2026-12-03T09:35:07+01:00",
  "duration_min": 30, "steps": 2400, "distance_km": 1.834, "active_kcal": 61, "steps_estimated": true }
```

## 2. iPhone: build the Shortcut (once, ~5 minutes)

Shortcuts app → **+** → name it **Beltline to Health**. Add these actions in order:

1. **Folder**: choose iCloud Drive › Beltline.
2. **Get Contents of Folder** (input: Folder).
3. **Filter Files**: where *File Extension* is `json`.
4. **Repeat with Each** item in Files:
   1. **Get Dictionary from Input** (input: Repeat Item).
   2. **Get Dictionary Value**: key `start` → **Get Dates from Input** (call the result *Start*).
   3. **Get Dictionary Value**: key `steps` → **Log Health Sample**: Type *Steps*, Value = Dictionary Value, Date = *Start*.
   4. **Get Dictionary Value**: key `distance_km` → **Log Health Sample**: Type *Walking + Running Distance*, Unit *km*, Date = *Start*.
   5. **Get Dictionary Value**: key `active_kcal` → **Log Health Sample**: Type *Active Energy*, Unit *kcal*, Date = *Start*.
   6. **Move File**: Repeat Item to iCloud Drive › Beltline › imported (turn off *Replace*).
5. End Repeat.

Run it once by hand: iOS asks for permission to write Steps, Distance and Active Energy to Health. Allow all three.
If your version of **Log Health Sample** shows an **End Date** field (tap *Show More*), set it from key `end` the
same way: Health then spreads the steps over the walk instead of putting them at its start time.

## 3. iPhone: run it automatically

Shortcuts → **Automation** → **+** → **Time of Day** → 21:00, Daily → **Run Immediately** →
action **Run Shortcut: Beltline to Health**.

## Notes

- Files move to `imported` after logging, so a walk is never logged twice. To redo one, move its file back.
- Steps marked ≈ in Beltline are estimated from distance and your height (Settings), because some
  treadmills report no steps. Set your height for a better estimate.
- If you walk with your iPhone or Watch on you, they count steps too. Health does not simply add the two
  sources together, but logging a walk on top of that can still overcount. On those days, delete that walk's file
  before the Shortcut runs, or skip the automation.
- Not tested end to end yet: the Shortcut steps above follow Apple's Shortcuts actions, but have not been run on a phone.

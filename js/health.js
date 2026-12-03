// Apple Health export. The Mac cannot write to Health, so each finished walk is written as a
// small JSON file into a folder in iCloud Drive. An iPhone Shortcut (docs/apple-health.md) reads
// new files every evening and logs steps, distance and active energy into Health.

const DB = 'beltline', STORE = 'kv', KEY = 'healthDir';

export const supported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

/** The file written for one session. Dates are local ISO-8601 with offset (Shortcuts parses these). */
export function healthRecord(s) {
    return {
        app: 'Beltline',
        version: 1,
        start: localIso(s.start),
        end: localIso(s.end),
        duration_min: +(s.durationS / 60).toFixed(1),
        steps: s.steps,
        distance_km: +(s.distanceM / 1000).toFixed(3),
        active_kcal: s.kcal,
        steps_estimated: !!s.stepsEstimated,
    };
}

export function fileName(s) {
    const d = new Date(s.start), p = (n) => String(n).padStart(2, '0');
    return `walk-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.json`;
}

export function localIso(ms) {
    const d = new Date(ms), p = (n) => String(n).padStart(2, '0');
    const off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', a = Math.abs(off);
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

// --- folder handle, kept in IndexedDB so it survives reloads ---

function idb(mode, fn) {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open(DB, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(STORE);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const tx = open.result.transaction(STORE, mode);
            const req = fn(tx.objectStore(STORE));
            tx.oncomplete = () => resolve(req?.result);
            tx.onerror = () => reject(tx.error);
        };
    });
}

export async function getFolder() {
    try { return (await idb('readonly', (s) => s.get(KEY))) || null; } catch { return null; }
}

/** Ask the user for the sync folder (click handler only). */
export async function chooseFolder() {
    const dir = await window.showDirectoryPicker({ id: 'beltline-health', mode: 'readwrite' });
    await idb('readwrite', (s) => s.put(dir, KEY));
    return dir;
}

export async function clearFolder() {
    await idb('readwrite', (s) => s.delete(KEY));
}

/** 'granted' | 'prompt' | 'none'. With `ask`, prompts (needs a click). */
export async function folderAccess(dir, ask = false) {
    if (!dir) return 'none';
    const opts = { mode: 'readwrite' };
    let p = await dir.queryPermission(opts);
    if (p !== 'granted' && ask) p = await dir.requestPermission(opts);
    return p === 'granted' ? 'granted' : 'prompt';
}

/** Write every unsynced session. Returns the number written; marks them synced via `markSynced`. */
export async function syncSessions(sessions, { ask = false, markSynced } = {}) {
    const dir = await getFolder();
    if ((await folderAccess(dir, ask)) !== 'granted') return { written: 0, needsPermission: !!dir, noFolder: !dir };
    let written = 0;
    for (const s of sessions.filter((x) => !x.synced)) {
        const fh = await dir.getFileHandle(fileName(s), { create: true });
        const w = await fh.createWritable();
        await w.write(JSON.stringify(healthRecord(s), null, 2));
        await w.close();
        markSynced(s.id);
        written++;
    }
    return { written };
}

/** Fallback when the folder API is missing: download the file instead. */
export function downloadRecord(s) {
    const blob = new Blob([JSON.stringify(healthRecord(s), null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: fileName(s) });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

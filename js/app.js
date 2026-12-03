// Beltline UI: wires Bluetooth, session tracking, history and Apple Health export to the page.
import { drivers } from './drivers/index.js';
import { Treadmill, hex } from './ble.js';
import { SessionTracker, strideM, strideFor, calibrationFactor, timeAtSpeed, repairSteps, STOP_GRACE_S, PAUSE_TIMEOUT_S } from './session.js';
import * as health from './health.js';
import { PROGRAMS, buildPlan, planAt } from './programs.js';

const $ = (id) => document.getElementById(id);
const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) {
        try { localStorage.setItem(k, JSON.stringify(v)); return true; }
        catch { if (!store.warned) { store.warned = true; setTimeout(() => notice('Browser storage is full: new data is not being saved. Export your walks and delete old ones.'), 0); } return false; }
    },
};

// ---------- state ----------
let profile = { heightCm: 175, weightKg: 80, stepSource: 'estimate', maxKph: 6, strideFactor: 1, ...store.get('beltline.profile', {}) };
// v2: steps come from Beltline's estimate by default (walking pads without a step sensor only guess).
if (!profile.v2) { if (profile.stepSource === 'auto') profile.stepSource = 'estimate'; profile.v2 = true; if (store.get('beltline.profile', null)) store.set('beltline.profile', profile); }
try { localStorage.removeItem('beltline.stride'); } catch {} // learned-from-treadmill stride is no longer used
let sessions = store.get('beltline.sessions', null) ?? migrateUpstreamHistory();
let reading = null;
let target = store.get('beltline.target', 2.0);
let lastUserSpeedAt = 0;
let startPending = null; // { kph, at, sentAt }: speed to reach after Start
let knownDevice = store.get('beltline.deviceName', null);
let renderedSig = '';      // which rows the walks table currently shows
let dropTimer = null;
const packets = [];
let openWalk = null; // id of the walk whose detail is shown
let program = store.get('beltline.program', null); // running program: { id, minutes, seed, base, startS, plan, lastIndex }
let pendingProgramName = program ? `${PROGRAMS[program.id]?.name} ${program.minutes} min` : null;

const tm = new Treadmill(drivers, { profile: () => profile });
const tracker = new SessionTracker();
tracker.profile = profile;
tracker.restore(store.get('beltline.live', null));

// ---------- speed range ----------
const range = () => {
    const d = tm.driver || drivers[0];
    return { min: d.minKph, max: Math.min(d.maxKph, profile.maxKph || d.maxKph), step: d.stepKph || 0.1 };
};
const clamp = (v) => { const r = range(); return Math.round(Math.min(r.max, Math.max(r.min, v)) * 10) / 10; };

function setTarget(kph, send = true) {
    target = clamp(kph);
    store.set('beltline.target', target);
    lastUserSpeedAt = Date.now();
    if (startPending) startPending.kph = target;
    if (send && reading?.state === 'running') tm.command('setSpeed', target);
    render();
}

// ---------- Bluetooth events ----------
tm.addEventListener('state', (e) => {
    if (e.detail.state === 'connected') { knownDevice = tm.name; store.set('beltline.deviceName', tm.name); }
    render(); renderSettings(); if (!program) renderProgramBar();
});
tm.addEventListener('reading', (e) => {
    clearTimeout(dropTimer);
    const prevState = reading?.state;
    reading = e.detail;
    // The belt just started, from Beltline, the treadmill's remote or after a power cycle. Pads start at
    // their own default speed (often 1.0-1.5): bring the belt to the remembered speed. Only a known
    // non-running state counts, so reconnecting to a belt that is already running changes nothing.
    if (reading.state === 'running' && prevState && prevState !== 'running' && !startPending) {
        startPending = { kph: target, at: Date.now(), sentAt: 0 };
    }
    if (startPending && reading.state === 'running') {
        const now = Date.now(), kph = reading.kph ?? 0;
        startPending.startKph ??= kph;
        const lo = Math.min(startPending.startKph, startPending.kph) - 0.05, hi = Math.max(startPending.startKph, startPending.kph) + 0.05;
        if (Math.abs(kph - startPending.kph) <= 0.05 || now - startPending.at > 20000) startPending = null;          // there, or give up
        else if (kph < lo || kph > hi) { startPending = null; lastUserSpeedAt = 0; }                                // changed on the remote: follow it
        else if (now - startPending.sentAt > 2500) { startPending.sentAt = now; tm.command('setSpeed', startPending.kph); } // still at start speed or ramping
    }
    // Follow speed changes made on the treadmill's own remote, and remember them.
    if (!startPending && reading.state === 'running' && reading.kph > 0 && Date.now() - lastUserSpeedAt > 4000 && Math.abs(reading.kph - target) > 0.05) {
        target = clamp(reading.kph);
        store.set('beltline.target', target);
    }
    walkStep(() => tracker.update(reading, profile, tm.name));
});
tm.addEventListener('drop', () => {
    reading = null;
    // Give auto-reconnect a few minutes before closing the walk.
    clearTimeout(dropTimer);
    dropTimer = setTimeout(() => walkStep(() => tracker.finish(profile)), STOP_GRACE_S * 1000);
    render();
});
tm.addEventListener('raw', (e) => logPacket('←', e.detail.bytes));
tm.addEventListener('error', (e) => notice(e.detail.message));
tm.addEventListener('sent', (e) => { if (e.detail.bytes.length > 5) logPacket('→', e.detail.bytes); }); // skip heartbeats

function logPacket(dir, bytes) {
    packets.push(`${new Date().toLocaleTimeString()} ${dir} ${hex(bytes)}`);
    if (packets.length > 40) packets.shift();
    if ($('settings').open) $('packets').textContent = packets.join('\n');
}

// ---------- controls ----------
$('connectBig').addEventListener('click', () => $('connectBtn').click());
$('connectBtn').addEventListener('click', async () => {
    if (tm.state === 'connected' || tm.state === 'searching' || tm.state === 'connecting') return tm.disconnect();
    try { await tm.pick(); } catch (err) { if (err.name !== 'NotFoundError') notice(`Could not connect: ${err.message}`); }
});
$('startBtn').addEventListener('click', () => {
    if (reading?.state === 'running') { startPending = null; tm.command('pause'); }
    else startBelt(target);
});

/** Start (or resume) the belt and make sure it ends up at `kph`. */
function startBelt(kph) {
    startPending = { kph, at: Date.now(), sentAt: Date.now() };
    lastUserSpeedAt = Date.now();
    tm.command('start', kph);
}
$('stopBtn').addEventListener('click', () => {
    startPending = null;
    tm.command('stop');
    walkStep(() => tracker.requestEnd()); // a Stop pressed here really ends the walk
});
$('upBtn').addEventListener('click', () => setTarget(target + range().step));
$('downBtn').addEventListener('click', () => setTarget(target - range().step));

const belt = $('belt');
const beltKph = (x) => { const r = range(), b = belt.getBoundingClientRect(); return r.min + ((x - b.left) / b.width) * (r.max - r.min); };
belt.addEventListener('pointerdown', (e) => {
    if (belt.getAttribute('aria-disabled') === 'true') return;
    belt.setPointerCapture(e.pointerId);
    setTarget(beltKph(e.clientX), false);
});
belt.addEventListener('pointermove', (e) => { if (belt.hasPointerCapture(e.pointerId)) setTarget(beltKph(e.clientX), false); });
belt.addEventListener('pointerup', () => setTarget(target)); // send once, on release
belt.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (d) { e.preventDefault(); setTarget(target + d * range().step); }
});

// ---------- history & Health ----------
// Every walk is a record in `sessions` from its first second (inProgress: true), updated on every
// reading, so a refresh, crash or closed tab never loses it. Finishing a walk just replaces the record.
function walkStep(fn) {
    const before = tracker.live(profile)?.id;
    const done = fn();
    if (done) closeRecord(done.id, done);
    else if (before && !tracker.active) closeRecord(before, null); // ended but too short to keep
    else saveLive();
    store.set('beltline.live', tracker.toJSON()); // small: the live walk only
    if (done || (before && !tracker.active)) endProgram(null);
    else runProgram();
    // Rebuild the walks table only when its rows change; otherwise update the live row in place
    // (rebuilding twice a second would swallow clicks on its buttons).
    if (historySig() !== renderedSig) renderHistory(); else updateLiveRow();
    return done;
}

// The full history is written at most every 30 s while walking; the live walk itself is saved on every
// reading under 'beltline.live' and rebuilt into the list on load, so nothing is lost in between.
let sessionsWrittenAt = 0;
function saveLive() {
    const live = tracker.live(profile);
    if (!live) return;
    const rec = { ...live, inProgress: true };
    const i = sessions.findIndex((x) => x.id === rec.id);
    if (i >= 0) sessions[i] = rec; else sessions.unshift(rec);
    if (i < 0 || Date.now() - sessionsWrittenAt > 30000) { sessionsWrittenAt = Date.now(); store.set('beltline.sessions', sessions); }
}

function closeRecord(id, done) {
    sessions = sessions.filter((x) => x.id !== id);
    if (done) sessions = [{ ...done, inProgress: false }, ...sessions].sort((a, b) => b.start - a.start);
    store.set('beltline.sessions', sessions);
    if (done) syncHealth(false);
}
function persistSessions() { store.set('beltline.sessions', sessions); renderHistory(); }

let syncing = Promise.resolve();
function syncHealth(ask) { syncing = syncing.then(() => syncHealthNow(ask)); return syncing; } // one sync at a time
async function syncHealthNow(ask) {
    if (!health.supported) return;
    try {
        const r = await health.syncSessions(sessions.filter((x) => !x.inProgress), { ask, markSynced: (id) => { const s = sessions.find((x) => x.id === id); if (s) s.synced = true; } });
        if (r.written) { persistSessions(); if (ask) notice(`${r.written} walk${r.written > 1 ? 's' : ''} written to the Health folder.`); }
    } catch (err) { notice(`Health sync failed: ${err.message}`); }
    renderHistory();
    renderSettings();
}
$('syncBtn').addEventListener('click', async () => {
    if (!health.supported) return sessions.filter((s) => !s.synced && !s.inProgress).forEach(health.downloadRecord);
    if (!(await health.getFolder())) return openSettings();
    syncHealth(true);
});
$('healthPick').addEventListener('click', async () => {
    try { await health.chooseFolder(); await syncHealth(true); } catch (err) { if (err.name !== 'AbortError') notice(err.message); }
});
$('healthClear').addEventListener('click', async () => { try { await health.clearFolder(); } catch {} renderSettings(); renderHistory(); });

$('exportBtn').addEventListener('click', () => {
    const a = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(new Blob([JSON.stringify(sessions, null, 2)], { type: 'application/json' })),
        download: 'beltline-walks.json',
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('importBtn').addEventListener('click', () => { $('importInput').value = ''; $('importInput').click(); });
$('importInput').addEventListener('change', async () => {
    const f = $('importInput').files?.[0];
    if (!f) return;
    try {
        const data = JSON.parse(await f.text());
        if (!Array.isArray(data)) throw new Error('expected a list of walks');
        const clean = data.map(sanitizeSession).filter(Boolean);
        const ids = new Set(sessions.map((s) => s.id));
        sessions = [...sessions, ...clean.filter((s) => !ids.has(s.id))].sort((a, b) => b.start - a.start);
        persistSessions();
        notice(`Imported ${clean.length} walks.`);
    } catch (err) { notice(`Import failed: ${err.message}`); }
});

function sanitizeSession(x) {
    const n = (v) => (Number.isFinite(+v) ? +v : 0);
    const start = typeof x?.start === 'number' ? x.start : Date.parse(x?.start ?? x?.date);
    if (!Number.isFinite(start)) return null;
    return {
        id: new Date(start).toISOString(), start, end: n(x.end) || start + n(x.durationS ?? x.duration) * 1000,
        durationS: n(x.durationS ?? x.duration), distanceM: n(x.distanceM), steps: n(x.steps),
        stepsEstimated: !!x.stepsEstimated, kcal: n(x.kcal ?? parseFloat(x.calories)), kcalEstimated: !!x.kcalEstimated,
        avgKph: n(x.avgKph ?? x.avgSpeed), device: String(x.device ?? ''), synced: !!x.synced,
        samples: Array.isArray(x.samples) ? x.samples.filter((p) => Array.isArray(p) && p.length === 5).map((p) => p.map(n)) : [],
    };
}

/** One-time import of sessions saved by the original PitPat-WebBT page on this origin. */
function migrateUpstreamHistory() {
    const old = store.get('treadmill_sessions', []);
    return Array.isArray(old) ? old.map(sanitizeSession).filter(Boolean).map((s) => ({ ...s, synced: true })) : [];
}

// ---------- settings ----------
function openSettings() {
    $('sHeight').value = profile.heightCm;
    $('sWeight').value = profile.weightKg;
    $('sSteps').value = profile.stepSource;
    $('sMax').value = profile.maxKph;
    $('packets').textContent = packets.join('\n') || 'Nothing received yet.';
    $('storageStatus').textContent = storageStatus();
    renderStride();
    renderSettings();
    $('settings').showModal();
}
$('settingsBtn').addEventListener('click', openSettings);
$('heightBtn').addEventListener('click', () => { openSettings(); $('sHeight').select(); });
$('settings').addEventListener('close', () => {
    profile = {
        heightCm: +$('sHeight').value || 175,
        weightKg: +$('sWeight').value || 80,
        stepSource: $('sSteps').value,
        maxKph: +$('sMax').value || 6,
        strideFactor: profile.strideFactor || 1,
        v2: true,
    };
    tracker.profile = profile;
    store.set('beltline.profile', profile);
    target = clamp(target);
    render();
});
$('forgetBtn').addEventListener('click', async () => { await tm.disconnect({ forget: true }); renderSettings(); });
$('copyPackets').addEventListener('click', () => navigator.clipboard.writeText(packets.join('\n')).catch(() => notice('Could not copy: select the text and copy it by hand.')));

async function renderSettings() {
    $('autoHint').textContent = !Treadmill.available ? 'This browser has no Web Bluetooth. Use Chrome or Edge.'
        : Treadmill.canRemember ? `Auto-connect is on: Beltline reconnects to ${tm.device?.name || 'your treadmill'} whenever this page is open and the treadmill is on.`
        : 'Auto-connect after a page reload needs a Chrome setting: open chrome://flags, enable "Experimental Web Platform features", relaunch. Until then: one click on Connect per page load; drop-outs still reconnect on their own.';
    if (!health.supported) { $('healthStatus').textContent = 'This browser cannot write to folders; Sync downloads files instead.'; return; }
    const dir = await health.getFolder();
    const access = await health.folderAccess(dir).catch(() => 'prompt');
    $('healthStatus').textContent = !dir ? 'No folder chosen.'
        : access === 'granted' ? `Writing walks to “${dir.name}”.`
        : `Folder “${dir.name}” chosen. Chrome needs a click to allow writing after a restart: use Sync to Health.`;
    $('healthClear').hidden = !dir;
}

// ---------- rendering ----------
const fmtTime = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`; };
const fmtPace = (secPerKm) => (Number.isFinite(secPerKm) && secPerKm > 0 && secPerKm < 3600 ? fmtTime(secPerKm) : '--:--');
const nf = new Intl.NumberFormat();

function render() {
    const run = reading?.state || (tm.state === 'connected' ? 'stopped' : 'off');
    document.body.dataset.run = run;
    const connected = tm.state === 'connected';

    const conn = $('conn');
    conn.dataset.state = tm.state;
    $('connText').textContent = {
        connected: tm.name, connecting: `Connecting to ${tm.name}…`, searching: `Looking for ${tm.name}… turn it on`, disconnected: 'Not connected',
    }[tm.state];
    $('connectBtn').textContent = tm.state === 'disconnected' ? 'Connect' : 'Disconnect';
    $('connectBtn').hidden = !Treadmill.available;
    $('connectBtn').classList.toggle('primary', tm.state === 'disconnected');
    // Disconnected: one big Connect button instead of controls that cannot do anything yet.
    $('connectPanel').hidden = tm.state !== 'disconnected' || !Treadmill.available;
    $('runControls').hidden = tm.state === 'disconnected';
    $('speedNow').classList.toggle('dim', !connected);

    $('speedNow').textContent = connected && reading?.kph != null ? reading.kph.toFixed(1) : '0.0';
    $('runState').textContent = { running: 'Running', paused: 'Paused', stopped: 'Stopped', starting: 'Starting…', idle: 'Ready', off: 'Idle' }[run] || run;
    if (tracker.active && run !== 'running') $('runState').textContent += ' · walk kept open, start again to continue';
    const known = knownDevice;
    $('connectBig').textContent = known ? `Reconnect to ${known}` : 'Connect treadmill';
    $('targetText').textContent = target.toFixed(1);

    for (const id of ['startBtn', 'stopBtn', 'upBtn', 'downBtn']) $(id).disabled = !connected;
    $('startBtn').textContent = run === 'running' ? 'Pause' : run === 'paused' ? 'Resume' : 'Start';

    // belt ruler
    const r = range(), pct = (v) => ((v - r.min) / (r.max - r.min)) * 100;
    $('beltMarker').style.left = `${pct(target)}%`;
    $('beltFill').style.width = `${connected && reading?.kph ? Math.max(0, pct(reading.kph)) : 0}%`;
    belt.setAttribute('aria-valuemin', r.min); belt.setAttribute('aria-valuemax', r.max); belt.setAttribute('aria-valuenow', target);
    const key = `${r.min}-${r.max}`;
    if (belt.dataset.key !== key) {
        belt.dataset.key = key;
        const ticks = $('beltTicks'); ticks.replaceChildren();
        for (let v = Math.ceil(r.min * 2) / 2; v <= r.max + 1e-9; v += 0.5) {
            const i = document.createElement('i'); i.style.left = `${pct(v)}%`;
            if (Number.isInteger(v)) { i.className = 'major'; const b = document.createElement('b'); b.style.left = `${pct(v)}%`; b.textContent = v; ticks.append(b); }
            ticks.append(i);
        }
        const p = $('presets'); p.replaceChildren();
        for (let v = Math.max(2, Math.ceil(r.min)); v <= Math.min(r.max, 6); v++) {
            const b = Object.assign(document.createElement('button'), { className: 'btn', textContent: v.toFixed(1) });
            b.dataset.v = v; b.addEventListener('click', () => setTarget(v)); p.append(b);
        }
    }
    for (const b of $('presets').children) b.classList.toggle('on', Math.abs(+b.dataset.v - target) < 0.05);

    // this walk
    const live = tracker.live(profile);
    $('mTime').textContent = fmtTime(live?.durationS);
    $('mDist').textContent = ((live?.distanceM || 0) / 1000).toFixed(2);
    $('mSteps').replaceChildren(...(live?.stepsEstimated && live.steps ? [est(), nf.format(live.steps)] : [nf.format(live?.steps || 0)]));
    $('heightBtn').textContent = live && !live.stepsEstimated && live.steps > 0
        ? 'Steps reported by the treadmill · Settings'
        : `Estimated from distance and speed, ${profile.heightCm} cm${profile.strideFactor !== 1 ? ', calibrated' : ''} · Adjust`;
    $('mKcal').textContent = nf.format(live?.kcal || 0);
    $('mPace').textContent = live?.distanceM > 20 ? fmtPace(live.durationS / (live.distanceM / 1000)) : '--:--';

    // today
    const day = new Date().toDateString();
    const todays = sessions.filter((s) => new Date(s.start).toDateString() === day); // includes the walk in progress
    const steps = todays.reduce((a, s) => a + (s.steps || 0), 0), km = todays.reduce((a, s) => a + (s.distanceM || 0), 0) / 1000;
    $('today').textContent = todays.length ? `Today: ${nf.format(steps)} steps · ${km.toFixed(2)} km · ${todays.length} walk${todays.length > 1 ? 's' : ''}` : '';
}

/**
 * Speed chart. pts: walk timeline [[t, kph, ...]]; plan: optional program [[t, kph]] drawn dashed;
 * the chart spans the longer of the two. Speed holds until the next point (step line).
 */
function speedChart(pts, { plan = null, height = 90 } = {}) {
    const W = 600, H = height, NS = 'http://www.w3.org/2000/svg';
    const tNow = pts.length ? pts[pts.length - 1][0] : 0;
    const tMax = Math.max(60, tNow, plan?.length ? plan[plan.length - 1][0] : 0);
    const vMax = Math.max(range().max, ...pts.map((p) => p[1]), ...(plan || []).map((p) => p[1]));
    const x = (t) => (t / tMax) * W, y = (v) => H - (v / vMax) * (H - 6) - 3;
    const stepPath = (list) => {
        if (!list.length) return '';
        let d = `M${x(list[0][0]).toFixed(1)} ${y(list[0][1]).toFixed(1)}`;
        for (let i = 1; i < list.length; i++) d += ` H${x(list[i][0]).toFixed(1)} V${y(list[i][1]).toFixed(1)}`;
        return d;
    };
    const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'speedchart', role: 'img', 'aria-label': 'Speed over the walk' });
    svg.style.height = `${H}px`;
    for (const v of [2, 4, 6].filter((v) => v <= vMax)) svg.append(el('line', { x1: 0, x2: W, y1: y(v), y2: y(v), class: 'grid' }));
    if (plan?.length) svg.append(el('path', { d: stepPath(plan), class: 'plan' }));
    if (pts.length) svg.append(el('path', { d: stepPath(pts.length === 1 ? [pts[0], [tNow + 1, pts[0][1]]] : pts), class: 'line' }));
    if (plan?.length && tNow < tMax) svg.append(el('line', { x1: x(tNow), x2: x(tNow), y1: 0, y2: H, class: 'now' }));

    const axis = document.createElement('div');
    axis.className = 'axis';
    const span = (t) => Object.assign(document.createElement('span'), { textContent: t });
    axis.append(span('0:00'), span(`${vMax.toFixed(0)} km/h max`), span(fmtTime(tMax)));
    const wrap = document.createElement('div');
    wrap.append(svg, axis);
    return wrap;
}

// Live chart of the walk in progress (and the program plan, if one runs).
function renderLiveChart() {
    const live = tracker.live(profile);
    const box = $('liveChart');
    const plan = program ? program.plan.map(([t, v]) => [t + program.startS, v]) : null;
    if (!live && !plan) { box.replaceChildren(Object.assign(document.createElement('p'), { className: 'hint', textContent: 'Your speed over this walk shows here once the belt starts.' })); return; }
    box.replaceChildren(speedChart(live?.samples || [], { plan, height: 110 }));
}

// ---------- programs ----------
function startProgram(id, minutes) {
    if (tm.state !== 'connected') return notice('Connect the treadmill first.');
    const r = range();
    const seed = Math.floor(Math.random() * 1e9);
    const plan = buildPlan(id, { baseKph: target, minKph: r.min, maxKph: r.max, minutes, seed });
    const live = tracker.live(profile);
    program = { id, minutes, seed, base: target, startS: live?.durationS || 0, plan, lastIndex: -1 };
    if (tracker.s) tracker.s.program = `${PROGRAMS[id].name} ${minutes} min`;
    pendingProgramName = `${PROGRAMS[id].name} ${minutes} min`;
    store.set('beltline.program', program);
    if (reading?.state !== 'running') startBelt(plan[0][1]);
    runProgram();
    renderProgramBar();
    renderLiveChart();
}


function runProgram() {
    if (!program) return renderProgramBar();
    const live = tracker.live(profile);
    if (tracker.s && !tracker.s.program && pendingProgramName) tracker.s.program = pendingProgramName; // walk began after Start program
    const t = (live?.durationS || 0) - program.startS;
    const pos = planAt(program.plan, Math.max(0, t));
    if (pos.done) { notice(`${PROGRAMS[program.id].name} done. Keep walking, or press Stop.`); return endProgram(); }
    if (pos.index !== program.lastIndex && reading?.state === 'running') {
        program.lastIndex = pos.index;
        store.set('beltline.program', program);
        setTarget(pos.kph); // sends to the treadmill
    }
    renderProgramBar(pos, t);
}

function endProgram() {
    program = null;
    pendingProgramName = null;
    store.set('beltline.program', null);
    renderProgramBar();
}

// Built once per mode (picker / running program) and then updated in place: rebuilding every second
// would close an open dropdown.
function renderProgramBar(pos = null, t = 0) {
    const bar = $('programBar');
    const mode = program ? 'running' : 'picker';
    if (bar.dataset.mode !== mode) {
        bar.dataset.mode = mode;
        bar.replaceChildren();
        if (program) {
            const status = Object.assign(document.createElement('span'), { className: 'program-status', id: 'programStatus' });
            const stop = Object.assign(document.createElement('button'), { className: 'btn small ghost', textContent: 'End program', type: 'button' });
            stop.addEventListener('click', () => { endProgram(); renderLiveChart(); });
            bar.append(status, stop);
        } else {
            const sel = Object.assign(document.createElement('select'), { id: 'programPick' });
            sel.setAttribute('aria-label', 'Program');
            for (const [id, p] of Object.entries(PROGRAMS)) sel.append(Object.assign(document.createElement('option'), { value: id, textContent: p.name, title: p.about }));
            const mins = Object.assign(document.createElement('select'), { id: 'programMins' });
            mins.setAttribute('aria-label', 'Length');
            for (const m of [20, 30, 45, 60]) mins.append(Object.assign(document.createElement('option'), { value: m, textContent: `${m} min`, selected: m === 30 }));
            const go = Object.assign(document.createElement('button'), { className: 'btn small', textContent: 'Start program', type: 'button', id: 'programGo' });
            go.addEventListener('click', () => startProgram(sel.value, +mins.value));
            bar.append(sel, mins, go);
        }
    }
    if (program) {
        const p = pos || planAt(program.plan, 0);
        const left = p.nextAt != null ? fmtTime(Math.max(0, p.nextAt - t)) : '';
        $('programStatus').replaceChildren(Object.assign(document.createElement('b'), { textContent: PROGRAMS[program.id].name }),
            ` · ${p.label} ${p.kph.toFixed(1)} km/h` + (p.nextAt != null ? ` · next ${p.nextLabel.toLowerCase()} ${p.nextKph.toFixed(1)} in ${left}` : ''));
    } else {
        const go = $('programGo');
        go.disabled = tm.state !== 'connected';
        go.title = `Speeds around your current target (${target.toFixed(1)} km/h), ±1 km/h`;
    }
}

// Detail row: speed over time and time spent at each speed.
function walkDetail(s) {
    const tr = document.createElement('tr');
    tr.className = 'detail';
    const td = document.createElement('td');
    td.colSpan = 7;
    tr.append(td);
    const pts = s.samples || [];
    if (pts.length < 2) { td.textContent = 'No speed timeline for this walk (recorded from version 2026-12-03 on).'; return tr; }

    const chart = speedChart(pts);

    const list = document.createElement('div');
    list.className = 'speeds';
    // Speeds held under 30 s (the belt ramping up or down) are folded into one line.
    const all = timeAtSpeed(s), held = all.filter((r) => r.seconds >= 30), brief = all.filter((r) => r.seconds < 30);
    const rows = held.map((r) => [`${r.kph.toFixed(1)} km/h`, r]);
    if (brief.length) rows.push(['Changing speed', brief.reduce((a, r) => ({ seconds: a.seconds + r.seconds, distanceM: a.distanceM + r.distanceM, steps: a.steps + r.steps }), { seconds: 0, distanceM: 0, steps: 0 })]);
    for (const [label, r] of rows) {
        const row = document.createElement('div');
        row.append(Object.assign(document.createElement('b'), { textContent: label }),
            ` ${fmtTime(r.seconds)} · ${(r.distanceM / 1000).toFixed(2)} km · ${s.stepsEstimated ? '≈' : ''}${nf.format(Math.round(r.steps))} steps`);
        list.append(row);
    }
    if (s.program) td.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: `Program: ${s.program}` }));
    td.append(chart, list);
    return tr;
}

function est() { const s = document.createElement('span'); s.className = 'est'; s.title = 'Estimated from distance and your height'; s.textContent = '≈'; return s; }


function historySig() {
    return sessions.map((x) => `${x.id}${x.inProgress ? 'p' : ''}${x.synced ? 's' : ''}`).join('|') + `#${openWalk}`;
}

/** Update the in-progress row's numbers (and its open detail) without rebuilding the table. */
function updateLiveRow() {
    const tr = document.querySelector('#historyBody tr.live');
    const s = sessions.find((x) => x.inProgress);
    if (!tr || !s) return renderHistory();
    const c = tr.children;
    c[1].textContent = fmtTime(s.durationS);
    c[2].textContent = `${(s.distanceM / 1000).toFixed(2)} km`;
    c[3].replaceChildren(...(s.stepsEstimated ? [est(), nf.format(s.steps)] : [nf.format(s.steps)]));
    c[4].textContent = nf.format(s.kcal);
    const save = tr.querySelector('.save-now');
    if (save) save.hidden = reading?.state === 'running';
    if (openWalk === s.id && tr.nextElementSibling?.classList.contains('detail')) tr.nextElementSibling.replaceWith(walkDetail(s));
    renderLiveChart();
    render();
}

function renderHistory() {
    renderedSig = historySig();
    const body = $('historyBody');
    body.replaceChildren();
    const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    $('historyEmpty').hidden = sessions.length > 0;
    sessions.forEach((s) => {
        const tr = document.createElement('tr');
        const cell = (content, cls) => { const td = document.createElement('td'); if (cls) td.className = cls; td.append(...[].concat(content)); tr.append(td); return td; };
        cell(dateFmt.format(new Date(s.start)));
        cell(fmtTime(s.durationS));
        cell(`${(s.distanceM / 1000).toFixed(2)} km`);
        cell(s.stepsEstimated ? [est(), nf.format(s.steps)] : nf.format(s.steps));
        cell(nf.format(s.kcal));
        if (s.inProgress) {
            cell('In progress', 'waiting');
            const save = Object.assign(document.createElement('button'), { textContent: 'Save now', title: 'End this walk and save it', className: 'save-now' });
            save.hidden = reading?.state === 'running'; // while walking, Stop ends the walk
            save.addEventListener('click', () => {
                if (!tracker.active || tracker.live(profile)?.id !== s.id) { closeRecord(s.id, { ...s, inProgress: false }); return renderHistory(); }
                if (!walkStep(() => tracker.finish(profile))) notice('Walk too short to keep (under 15 s).');
            });
            cell(save, 'del');
            tr.className = 'live';
            addRow(tr, s);
            return;
        }
        cell(s.synced ? 'Synced' : 'Waiting', s.synced ? 'synced' : 'waiting');
        const del = Object.assign(document.createElement('button'), { textContent: '✕', title: 'Delete this walk' });
        del.addEventListener('click', () => { if (confirm('Delete this walk?')) { sessions = sessions.filter((x) => x !== s); persistSessions(); } });
        cell(del, 'del');
        addRow(tr, s);
    });

    function addRow(tr, s) {
        tr.classList.add('walk');
        tr.title = 'Show speeds for this walk';
        tr.addEventListener('click', (e) => { if (e.target.closest('button')) return; openWalk = openWalk === s.id ? null : s.id; renderHistory(); });
        body.append(tr);
        if (openWalk === s.id) body.append(walkDetail(s));
    }
    $('syncBtn').hidden = !sessions.some((s) => !s.synced && !s.inProgress);
    renderLiveChart();
    render();
}

function renderStride() {
    const p = { heightCm: +$('sHeight').value || profile.heightCm, strideFactor: profile.strideFactor };
    const list = [2, 3, 4, 5].map((v) => `${v} km/h ${strideFor(v, p).toFixed(2)} m`).join(' · ');
    $('strideInfo').textContent = `Your stride: ${list}.` + (profile.strideFactor !== 1 ? ` Calibrated (×${profile.strideFactor.toFixed(2)}).` : '');
    $('calKph').placeholder = (reading?.kph || target).toFixed(1);
}
$('sHeight').addEventListener('input', renderStride);
$('calBtn').addEventListener('click', () => {
    const kph = +$('calKph').value || reading?.kph || target;
    const h = +$('sHeight').value || profile.heightCm;
    const f = calibrationFactor(kph, +$('calSteps').value, h);
    if (!f) { $('calResult').textContent = 'That does not look right: walk a full minute and count every step (both feet).'; return; }
    profile = { ...profile, strideFactor: f };
    store.set('beltline.profile', profile); tracker.profile = profile;
    $('calResult').textContent = `Saved. Your stride at ${kph.toFixed(1)} km/h: ${strideFor(kph, profile).toFixed(2)} m.`;
    renderStride();
});
$('calReset').addEventListener('click', () => {
    profile = { ...profile, strideFactor: 1 };
    store.set('beltline.profile', profile); tracker.profile = profile;
    $('calResult').textContent = 'Calibration removed.';
    renderStride();
});

function storageStatus() {
    let ok = false;
    try { localStorage.setItem('beltline.test', '1'); ok = localStorage.getItem('beltline.test') === '1'; localStorage.removeItem('beltline.test'); } catch {}
    const n = (store.get('beltline.sessions', []) || []).length;
    return ok
        ? `Storage works: ${n} saved walk${n === 1 ? '' : 's'}${tracker.active ? ', 1 in progress' : ''}.`
        : 'This browser is not saving data for this site (private window, or site data blocked). Walks are lost on refresh.';
}

function notice(msg) {
    const n = $('notice');
    n.textContent = msg; n.hidden = false;
    clearTimeout(notice.t); notice.t = setTimeout(() => { n.hidden = true; }, 8000);
}

// ---------- start ----------
// One-time repair of walks recorded by older versions (inflated or missing steps). Runs once, and never
// touches walks already sent to Health.
if (!store.get('beltline.repairedV1', false)) {
    let fixed = 0;
    if (tracker.s && repairSteps(tracker.s, profile)) fixed++;
    for (const x of sessions) if (!x.inProgress && !x.synced && repairSteps(x, profile)) fixed++;
    if (fixed) {
        store.set('beltline.live', tracker.toJSON());
        if (tracker.active) saveLive();
        store.set('beltline.sessions', sessions);
        setTimeout(() => notice(`Recalculated the steps of ${fixed} walk${fixed > 1 ? 's' : ''} from distance and speed (recorded by an older version).`), 500);
    }
    store.set('beltline.repairedV1', true);
}
// A walk left open by a closed/reloaded page and too old to continue: save it now (after setup, so render works).
if (tracker.active) {
    const paused = tracker.s.pausedAt != null && tracker.s.stoppedAt == null;
    const limit = (paused ? PAUSE_TIMEOUT_S : STOP_GRACE_S) * 1000;
    if (Date.now() - tracker.s.lastAt > limit) walkStep(() => tracker.finish(profile));
    else saveLive(); // bring the in-progress record up to date from the saved live state
}
// A record left "in progress" that the tracker no longer knows (lost state): keep it as a finished walk.
const liveId = tracker.live(profile)?.id;
for (const x of sessions) if (x.inProgress && x.id !== liveId) x.inProgress = false;
store.set('beltline.sessions', sessions);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

setInterval(() => { if (tracker.active) walkStep(() => tracker.tick()); else render(); }, 5000);
renderHistory();
renderProgramBar();
// Step estimates depend on height: ask once instead of silently using the default.
if (!store.get('beltline.profile', null)) setTimeout(() => { openSettings(); $('sHeight').select(); }, 300);

const demo = new URLSearchParams(location.search).get('demo');
if (demo !== null) import('./demo.js').then((m) => { m.attach(tm, { speedup: demo === 'fast' ? 10 : 1 }); notice('Demo mode: simulated treadmill. Remove ?demo from the address to use the real one.'); });
else if (!Treadmill.available) notice('This browser has no Web Bluetooth. Open Beltline in Chrome or Edge.');
else tm.autoConnect().then((ok) => { if (!ok && !Treadmill.canRemember) renderSettings(); }).catch(() => {});
syncHealth(false);
if (storageStatus().startsWith('This browser')) notice(storageStatus());

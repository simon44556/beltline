// Session tracking and estimates. Pure: no DOM, no Bluetooth, so it is unit-tested.
//
// A session starts when the belt runs and ends when the treadmill reports stopped, the
// connection drops, or it stays paused too long. Treadmill counters can reset at any time
// (on stop, on reconnect), so totals are built from positive deltas, never from raw values.

export const PAUSE_TIMEOUT_S = 20 * 60;
// The treadmill reports "stopped" also when it lost the app (page refresh, Bluetooth drop-out).
// Unless the user pressed Stop in Beltline, keep the walk open this long so a restart continues it.
export const STOP_GRACE_S = 3 * 60;
export const MIN_WALK_S = 15;
export const SAMPLE_EVERY_S = 10;   // speed timeline: one sample per 10 s of walking, plus one at each speed change

/**
 * Step length (m) at a walking speed. The 0.415 × height rule holds for a normal pace (~5 km/h);
 * slower walking uses clearly shorter steps. Step length grows roughly with speed^0.6
 * (gait studies put the exponent around 0.4-0.6); 0.6 matches a real walking-pad
 * measurement (195 cm, 2.4 km/h: 0.52 m per step).
 */
export const REF_KPH = 5;
export const SPEED_EXPONENT = 0.6;

export function strideM(heightCm, kph = REF_KPH) {
    const atRef = (heightCm || 175) * 0.415 / 100;
    const v = Math.min(Math.max(kph || REF_KPH, 0.5), 8);
    return Math.min(Math.max(atRef * Math.pow(v / REF_KPH, SPEED_EXPONENT), 0.2), 1.1);
}

export function estimateSteps(distanceM, heightCm, kph = REF_KPH) {
    return Math.round(distanceM / strideM(heightCm, kph));
}

/**
 * Stride to use for estimates: the model for this height and speed, times the user's calibration
 * factor (from counting their own steps for a minute, see calibrationFactor).
 */
export function strideFor(kph, profile = {}) {
    return strideM(profile.heightCm, kph) * (profile.strideFactor || 1);
}

/**
 * Calibration from a real count: the user walked `kph` for `seconds` and counted `steps`.
 * Returns the factor between their real stride and the model (clamped to 0.6-1.6), or null.
 */
export function calibrationFactor(kph, steps, heightCm, seconds = 60) {
    if (!(kph > 0) || !(steps > 10)) return null;
    const real = (kph / 3.6) * seconds / steps;
    const f = real / strideM(heightCm, kph);
    return f >= 0.6 && f <= 1.6 ? +f.toFixed(3) : null;
}

/**
 * Active (net) kcal for walking, ACSM walking equation, flat belt:
 * VO2 = 0.1 × speed(m/min) ml/kg/min above rest; kcal/min = VO2 × kg / 200.
 */
export function estimateKcal(kph, seconds, weightKg) {
    const mPerMin = (kph * 1000) / 60;
    return (0.1 * mPerMin * (weightKg || 80) / 200) * (seconds / 60);
}

export class SessionTracker {
    constructor({ now = () => Date.now() } = {}) {
        this.now = now;
        this.s = null;     // active session accumulator
        this.prev = null;  // previous reading
        this.endRequested = false; // user pressed Stop: end on the next non-running reading
    }

    get active() { return !!this.s; }

    /**
     * Feed one parsed reading. Returns a finished session when this reading ended one, else null.
     * reading: { state, kph, distanceM, steps, kcal, elapsedS }
     */
    update(reading, profile = this.profile || {}, deviceName = '') {
        const t = this.now();
        if (!this.s) {
            if (reading.state !== 'running') { this.prev = reading; this.endRequested = false; return null; }
            // Joining a walk already in progress (page opened or reloaded mid-walk): the treadmill's
            // own counters belong to this walk, so count from zero instead of from this reading.
            const rejoin = this.prev == null && (reading.elapsedS ?? 0) > 5;
            this.s = {
                startedAt: rejoin ? t - reading.elapsedS * 1000 : t, lastAt: t, device: deviceName,
                distanceM: 0, devSteps: 0, estSteps: 0, devKcal: 0, estKcal: 0, movingS: 0, pausedAt: null, stoppedAt: null,
                samples: [], // speed timeline: [movingS, kph, distanceM, devSteps, estSteps]
            };
            this.prev = rejoin ? { distanceM: 0, steps: 0, kcal: 0, elapsedS: 0 } : reading;
            sample(this.s, reading.kph); // timeline starts at 0:00
            if (!rejoin) return null;
        }

        const s = this.s, p = this.prev || reading;
        const dt = Math.max(0, (t - s.lastAt) / 1000);
        // Treadmill counters are noisy: a value can dip or glitch for one packet, or the counter really
        // restarts (treadmill stopped, reconnect). A clear drop is never trusted on its own: it is held as a
        // candidate and decided by the next packet. If that packet continues from the low value (allowing for
        // the distance the current speed covers in between), it was a restart and counting goes on from zero;
        // if it continues from the old value, it was a glitch and is ignored. Small dips are ignored.
        // Rises faster than physically possible are ignored unless the new level holds for 3 readings.
        const dElapsedDev = reading.elapsedS != null && p.elapsedS != null && reading.elapsedS >= p.elapsedS ? reading.elapsedS - p.elapsedS : 0;
        const span = Math.max(dt, Math.min(dElapsedDev, dt + 3600)) + 2;   // seconds the change may cover
        const MAX_RATE = { distanceM: 20 / 3.6, steps: 4, kcal: 1, elapsedS: 1.5 };
        const mps = (reading.kph ?? p.kph ?? 0) / 3.6;
        const RATE = { distanceM: mps, steps: mps * 2, kcal: 0.02, elapsedS: reading.state === 'running' ? 1 : 0 };
        const next = { ...reading };
        this.glitch ??= {};
        this.pend ??= {};
        const delta = (k) => {
            const a = p[k], b = reading[k];
            if (b == null) { next[k] = a; return 0; }
            if (a == null) return b;
            const cand = this.pend[k];
            if (cand) {
                delete this.pend[k];
                const grow = RATE[k] * Math.max(0, (t - cand.at) / 1000);
                if (Math.abs(b - (cand.c + grow)) < Math.abs(b - (a + grow))) return b;   // restart confirmed
            }
            if (b < a * 0.8 && a - b > 2) { this.pend[k] = { c: b, at: t }; next[k] = a; return 0; } // drop: wait
            if (b <= a) { next[k] = a; return 0; }                                                  // dip or same
            const d = b - a;
            if (d > MAX_RATE[k] * span + (k === 'elapsedS' ? 5 : 2)) {
                this.glitch[k] = (this.glitch[k] || 0) + 1;
                if (this.glitch[k] < 3) { next[k] = a; return 0; }                                  // implausible jump
                this.glitch[k] = 0; return 0;                                                       // new level holds: rebase
            }
            this.glitch[k] = 0;
            return d;
        };
        const dElapsed = delta('elapsedS');
        const dM = delta('distanceM'), dSteps = delta('steps');
        s.distanceM += dM;
        s.devSteps += dSteps;
        s.devKcal += delta('kcal');
        // Estimated steps at the speed actually walked (stride depends on speed).
        const kph = reading.kph || p.kph || 0;
        if (dM > 0) {
            s.estSteps = (s.estSteps || 0) + dM / strideFor(kph, profile);
            s.estM = (s.estM || 0) + dM; // distance the estimate covers
        }
        if (reading.state === 'running') {
            s.movingS += reading.elapsedS != null && p.elapsedS != null ? dElapsed : dt;
            s.estKcal += estimateKcal(reading.kph, dt, profile.weightKg);
            s.pausedAt = null;
            s.stoppedAt = null;
            sample(s, reading.kph);
        } else if (reading.state !== 'starting' && s.pausedAt == null) {
            s.pausedAt = t;                    // paused or stopped: the clock stops here
        }
        s.lastAt = t;
        this.prev = next;

        const stopped = reading.state === 'stopped' || reading.state === 'idle';
        if (stopped && this.endRequested) return this.finish(profile);
        if (stopped && s.stoppedAt == null) s.stoppedAt = t;
        return null;
    }

    /** The user pressed Stop: end the walk as soon as the belt is no longer running. */
    requestEnd() {
        this.endRequested = true;
        if (this.s && this.prev && this.prev.state !== 'running') return this.finish();
        return null;
    }

    /** Call every few seconds: ends a walk stopped for STOP_GRACE_S or paused for PAUSE_TIMEOUT_S. */
    tick() {
        const s = this.s, t = this.now();
        if (!s) return null;
        if (s.stoppedAt != null && (t - s.stoppedAt) / 1000 > STOP_GRACE_S) return this.finish();
        if (s.pausedAt != null && (t - s.pausedAt) / 1000 > PAUSE_TIMEOUT_S) return this.finish();
        return null;
    }

    /** The session so far, in the stored shape (null when idle). */
    live(profile = {}) {
        return this.s ? summarize(this.s, this.s.lastAt, profile) : null;
    }

    finish(profile = this.profile || {}) {
        if (!this.s) return null;
        const out = summarize(this.s, this.s.pausedAt ?? this.s.lastAt, profile);
        this.s = null;
        this.endRequested = false;
        this.pend = {};
        // keep prev: a 'running' reading right after this is a new walk, not a rejoin
        return out.durationS >= MIN_WALK_S || out.distanceM >= 20 ? out : null; // ignore accidental starts
    }

    toJSON() { return { s: this.s, prev: this.prev, endRequested: this.endRequested, savedAt: this.now() }; }
    restore(data) {
        if (data?.s) { this.s = data.s; this.prev = data.prev; this.endRequested = !!data.endRequested; return; }
        // No open walk: still keep the last reading if recent, so resuming on the same treadmill counters
        // is not mistaken for joining a walk in progress (which would count those totals again).
        if (data?.prev && data.savedAt && this.now() - data.savedAt < 3600 * 1000) this.prev = data.prev;
    }
}

/** Add a timeline point when the speed changed or SAMPLE_EVERY_S of walking passed. */
function sample(s, kph) {
    const samples = (s.samples ??= []);
    const v = Math.round((kph || 0) * 10) / 10;
    const last = samples[samples.length - 1];
    if (last && Math.abs(last[1] - v) < 0.05 && s.movingS - last[0] < SAMPLE_EVERY_S) return;
    samples.push([Math.round(s.movingS), v, Math.round(s.distanceM), s.devSteps, Math.round(s.estSteps || 0)]);
}

/**
 * Time, distance and steps per speed, from a walk's timeline. Each sample's speed holds until the next sample.
 * Returns [{ kph, seconds, distanceM, steps }] sorted by speed.
 */
export function timeAtSpeed(walk) {
    const pts = walk?.samples || [];
    if (pts.length < 2) return [];
    const useDevice = !walk.stepsEstimated;
    const by = new Map();
    for (let i = 0; i < pts.length - 1; i++) {
        const [t0, kph, d0, sd0, se0] = pts[i], [t1, , d1, sd1, se1] = pts[i + 1];
        if (!(kph > 0) || t1 <= t0) continue;
        const k = kph.toFixed(1);
        const row = by.get(k) || { kph, seconds: 0, distanceM: 0, steps: 0 };
        row.seconds += t1 - t0;
        row.distanceM += Math.max(0, d1 - d0);
        row.steps += Math.max(0, useDevice ? sd1 - sd0 : se1 - se0);
        by.set(k, row);
    }
    return [...by.values()].sort((a, b) => a.kph - b.kph);
}

export const MAX_STEPS_PER_S = 3.5;

/**
 * Undo step counts inflated by the old counter bug: more than 3.5 steps per second of walking is not
 * possible, so steps are rebuilt from distance and speed. Works on a saved walk or on a live accumulator.
 * Returns true when something was repaired.
 */
export function repairSteps(x, profile = {}) {
    if (x.devSteps != null) { // live accumulator
        const secs = Math.max(1, x.movingS || 0);
        if (x.devSteps <= MAX_STEPS_PER_S * secs + 20) return false;
        const avg = x.distanceM / secs * 3.6;
        x.devSteps = estimateSteps(x.distanceM, profile.heightCm, avg || REF_KPH);
        x.stepsRepaired = true;
        return true;
    }
    const secs = Math.max(1, x.durationS || 0);
    const model = Math.round(x.distanceM / strideFor(x.avgKph || REF_KPH, profile));
    // Too many: the old counter bug. Too few for an estimate (stride over 1.3× the model): part of the
    // walk was recorded by a version that did not estimate it.
    const tooMany = x.steps > MAX_STEPS_PER_S * secs + 20;
    const tooFew = x.stepsEstimated && x.distanceM > 100 && x.steps < model / 1.3;
    if (!tooMany && !tooFew) return false;
    x.steps = model;
    x.stepsEstimated = true;
    return true;
}

function summarize(s, endAt, profile) {
    // Default: estimate. Many walking pads have no step sensor; their "count" is a guess of their own.
    const mode = profile.stepSource || 'estimate';
    // Distance not yet covered by the per-second estimate (walks started in an older version) is
    // estimated at the walk's average speed.
    const durS = Math.max(1, s.movingS || 0);
    const avgKph = s.distanceM / durS * 3.6 || REF_KPH;
    // estM is newer than estSteps: when missing, infer the distance those steps covered.
    const coveredM = s.estM ?? (s.estSteps ? s.estSteps * strideFor(avgKph, profile) : 0);
    const uncovered = Math.max(0, s.distanceM - coveredM);
    const est = Math.round((s.estSteps || 0) + (uncovered > 1 ? uncovered / strideFor(avgKph, profile) : 0));
    const useDevice = mode === 'device' || (mode === 'auto' && s.devSteps > 0);
    const durationS = Math.round(s.movingS);
    return {
        id: new Date(s.startedAt).toISOString(),
        start: s.startedAt,
        end: endAt,
        durationS,
        distanceM: Math.round(s.distanceM),
        steps: useDevice ? s.devSteps : est,
        stepsEstimated: !useDevice || !!s.stepsRepaired,
        kcal: Math.round(s.devKcal > 0 ? s.devKcal : s.estKcal),
        kcalEstimated: !(s.devKcal > 0),
        avgKph: durationS > 0 ? +(s.distanceM / durationS * 3.6).toFixed(2) : 0,
        device: s.device,
        program: s.program || null,
        // timeline plus a closing point with the final totals, so the last speed segment counts
        samples: (s.samples || []).concat(s.samples?.length
            ? [[durationS, s.samples[s.samples.length - 1][1], Math.round(s.distanceM), s.devSteps, Math.round(s.estSteps || 0)]]
            : []),
        synced: false,
    };
}

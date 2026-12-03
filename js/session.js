// Session tracking and estimates. Pure: no DOM, no Bluetooth, so it is unit-tested.
//
// A session starts when the belt runs and ends when the treadmill reports stopped, the
// connection drops, or it stays paused too long. Treadmill counters can reset at any time
// (on stop, on reconnect), so totals are built from positive deltas, never from raw values.

export const PAUSE_TIMEOUT_S = 20 * 60;

/** Walking stride from height (common pedometer rule of thumb: 0.415 × height). */
export function strideM(heightCm) {
    return (heightCm || 175) * 0.415 / 100;
}

export function estimateSteps(distanceM, heightCm) {
    return Math.round(distanceM / strideM(heightCm));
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
    }

    get active() { return !!this.s; }

    /**
     * Feed one parsed reading. Returns a finished session when this reading ended one, else null.
     * reading: { state, kph, distanceM, steps, kcal, elapsedS }
     */
    update(reading, profile = {}, deviceName = '') {
        const t = this.now();
        if (!this.s) {
            if (reading.state !== 'running') { this.prev = reading; return null; }
            this.s = {
                startedAt: t, lastAt: t, device: deviceName,
                distanceM: 0, devSteps: 0, devKcal: 0, estKcal: 0, movingS: 0, pausedAt: null,
            };
            this.prev = reading; // counters before the start are not ours
            return null;
        }

        const s = this.s, p = this.prev || reading;
        const dt = Math.max(0, (t - s.lastAt) / 1000);
        const delta = (k) => {
            const a = p[k], b = reading[k];
            if (b == null) return 0;
            if (a == null || b < a - 1) return b;  // counter reset: count from zero
            return Math.max(0, b - a);             // ignore rounding jitter
        };
        s.distanceM += delta('distanceM');
        s.devSteps += delta('steps');
        s.devKcal += delta('kcal');
        if (reading.state === 'running') {
            s.movingS += reading.elapsedS != null && p.elapsedS != null ? delta('elapsedS') : dt;
            s.estKcal += estimateKcal(reading.kph, dt, profile.weightKg);
            s.pausedAt = null;
        } else if (reading.state === 'paused' && s.pausedAt == null) {
            s.pausedAt = t;
        }
        s.lastAt = t;
        this.prev = reading;

        if (reading.state === 'stopped' || reading.state === 'idle') return this.finish();
        return null;
    }

    /** Call every few seconds: ends a session paused for too long. */
    tick() {
        if (this.s?.pausedAt != null && (this.now() - this.s.pausedAt) / 1000 > PAUSE_TIMEOUT_S) return this.finish();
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
        this.prev = null;
        return out.durationS >= 30 || out.distanceM >= 20 ? out : null; // ignore accidental starts
    }

    toJSON() { return { s: this.s, prev: this.prev }; }
    restore(data) { if (data?.s) { this.s = data.s; this.prev = data.prev; } }
}

function summarize(s, endAt, profile) {
    const mode = profile.stepSource || 'auto';
    const est = estimateSteps(s.distanceM, profile.heightCm);
    const useDevice = mode === 'device' || (mode === 'auto' && s.devSteps > 0);
    const durationS = Math.round(s.movingS);
    return {
        id: new Date(s.startedAt).toISOString(),
        start: s.startedAt,
        end: endAt,
        durationS,
        distanceM: Math.round(s.distanceM),
        steps: useDevice ? s.devSteps : est,
        stepsEstimated: !useDevice,
        kcal: Math.round(s.devKcal > 0 ? s.devKcal : s.estKcal),
        kcalEstimated: !(s.devKcal > 0),
        avgKph: durationS > 0 ? +(s.distanceM / durationS * 3.6).toFixed(2) : 0,
        device: s.device,
        synced: false,
    };
}

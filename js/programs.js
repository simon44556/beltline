// Walking programs: a plan of speed changes over time. Pure, so plans are tested and can be previewed.
// A plan is [[secondsFromStart, kph, label]], each speed holding until the next point; the last point
// marks the end. Built around the user's comfortable speed (base) within [min, max].

export const PROGRAMS = {
    outdoor: { name: 'Outdoor walk', about: 'Random speed changes like a real walk: brisk stretches, slower bits, a stop at a crossing.' },
    intervals: { name: 'Intervals', about: '2 min brisk, 2 min easy, repeated.' },
    pyramid: { name: 'Pyramid', about: 'Speed steps up every 2 min to your top speed, then back down.' },
};

const r1 = (v) => Math.round(v * 10) / 10;

/** Small seeded random generator (mulberry32), so a plan can be rebuilt after a refresh. */
export function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * @param {string} id      outdoor | intervals | pyramid
 * @param {object} o       { baseKph, minKph, maxKph, minutes, seed }
 * @returns {Array<[number, number, string]>}
 */
export function buildPlan(id, { baseKph, minKph, maxKph, minutes = 30, seed = 1 }) {
    const total = Math.round(minutes * 60);
    const lo = Math.max(minKph, r1(baseKph - 1));
    const hi = Math.min(maxKph, r1(baseKph + 1));
    const base = Math.min(hi, Math.max(lo, r1(baseKph)));
    const warm = Math.min(180, Math.round(total * 0.1));
    const cool = warm;
    const plan = [[0, Math.max(lo, r1(base - 0.5)), 'Warm-up']];
    const end = total - cool;
    let t = warm;

    if (id === 'intervals') {
        let brisk = true;
        while (t < end) { plan.push([t, brisk ? hi : Math.max(lo, r1(base - 0.3)), brisk ? 'Brisk' : 'Easy']); t += 120; brisk = !brisk; }
    } else if (id === 'pyramid') {
        const steps = [];
        for (let v = lo; v <= hi + 1e-9; v = r1(v + 0.5)) steps.push(r1(v));
        const up = steps, down = steps.slice(0, -1).reverse();
        const seq = up.concat(down);
        const each = Math.max(60, Math.floor((end - warm) / seq.length / 30) * 30);
        for (const v of seq) { if (t >= end) break; plan.push([t, v, v === hi ? 'Top' : 'Step']); t += each; }
    } else { // outdoor
        const rand = rng(seed);
        let v = base;
        while (t < end) {
            const roll = rand();
            let label, dur;
            if (roll < 0.12) { v = lo; label = 'Crossing'; dur = 20 + Math.round(rand() * 25); }
            else if (roll < 0.35) { v = r1(Math.min(hi, base + 0.4 + rand() * (hi - base))); label = 'Brisk'; dur = 60 + Math.round(rand() * 120); }
            else if (roll < 0.55) { v = r1(Math.max(lo, base - 0.2 - rand() * 0.6)); label = 'Easy'; dur = 45 + Math.round(rand() * 90); }
            else { v = r1(Math.min(hi, Math.max(lo, base + (rand() - 0.5) * 0.6))); label = 'Cruise'; dur = 90 + Math.round(rand() * 90); }
            plan.push([t, v, label]);
            t += dur;
        }
    }
    plan.push([end, Math.max(lo, r1(base - 0.5)), 'Cool-down']);
    plan.push([total, plan[plan.length - 1][1], 'Done']);
    return plan;
}

/** Where we are in a plan at `t` seconds: { kph, label, index, nextAt, nextKph, done }. */
export function planAt(plan, t) {
    let i = 0;
    while (i + 1 < plan.length && plan[i + 1][0] <= t) i++;
    const done = i >= plan.length - 1;
    const cur = plan[Math.min(i, plan.length - 1)];
    const nxt = plan[i + 1];
    return { kph: cur[1], label: done ? 'Done' : cur[2], index: i, nextAt: nxt ? nxt[0] : null, nextKph: nxt ? nxt[1] : null, nextLabel: nxt ? nxt[2] : null, done };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionTracker, estimateSteps, estimateKcal, strideM, strideFor, calibrationFactor, timeAtSpeed, repairSteps, PAUSE_TIMEOUT_S, STOP_GRACE_S } from '../js/session.js';

const DEVICE = { stepSource: 'auto' }; // tests of the treadmill's own step counter

function clock() { let t = 1_700_000_000_000; const now = () => t; now.add = (s) => { t += s * 1000; }; return now; }
const R = (state, kph, distanceM, steps, kcal, elapsedS) => ({ state, kph, distanceM, steps, kcal, elapsedS });

test('estimates: ~1377 steps per km at 175 cm; kcal scales with speed and weight', () => {
    assert.equal(estimateSteps(1000, 175), 1377);
    assert.ok(Math.abs(estimateKcal(4, 3600, 80) - 160) < 0.1);
});

test('walk with device steps: start, run, stop → one session', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('stopped', 0, 0, 0, 0, 0));
    t.update(R('running', 3, 0, 0, 0, 0));
    for (let i = 1; i <= 60; i++) { now.add(10); t.update(R('running', 3, i * 8.3, i * 11, Math.floor(i / 4), i * 10)); }
    now.add(1);
    assert.equal(t.requestEnd(), null);            // belt still running: wait for it to stop
    const s = t.update(R('stopped', 0, 498, 660, 15, 600), DEVICE, 'PitPat-T01');
    assert.equal(s.durationS, 600);
    assert.equal(s.distanceM, 498);
    assert.equal(s.steps, 660);
    assert.equal(s.stepsEstimated, false);
    assert.equal(s.kcal, 15);
    assert.equal(t.active, false);
});

test('treadmill reporting 0 steps → estimate from distance and height', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.profile = { heightCm: 180 };
    t.update(R('running', 4, 0, 0, 0, 0));
    now.add(900); t.update(R('running', 4, 1000, 0, 0, 900));
    t.requestEnd();
    const s = t.update(R('stopped', 0, 1000, 0, 0, 900));
    assert.equal(s.stepsEstimated, true);
    assert.equal(s.steps, estimateSteps(1000, 180, 4));   // stride at the speed walked (4 km/h)
    assert.equal(s.kcalEstimated, true);
    assert.ok(s.kcal > 0);
});

test('counter reset mid-walk (reconnect) keeps totals', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 3, 0, 0, 0, 0));
    now.add(300); t.update(R('running', 3, 250, 300, 0, 300));
    now.add(10); t.update(R('running', 3, 10, 12, 0, 10)); // counters restarted
    now.add(290); t.update(R('running', 3, 250, 300, 0, 300));
    const s = t.finish(DEVICE);
    assert.equal(s.distanceM, 500);
    assert.equal(s.steps, 600);
    assert.equal(s.durationS, 600);
});

test('pause keeps the session; long pause ends it', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 3, 0, 0, 0, 0));
    now.add(120); t.update(R('running', 3, 100, 130, 0, 120));
    now.add(5); assert.equal(t.update(R('paused', 0, 100, 130, 0, 120)), null);
    assert.equal(t.active, true);
    now.add(PAUSE_TIMEOUT_S + 1);
    const s = t.tick();
    assert.equal(s.durationS, 120);
    assert.equal(t.active, false);
});

test('accidental start (a few seconds) is discarded', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 1, 0, 0, 0, 0));
    now.add(5);
    t.requestEnd();
    assert.equal(t.update(R('stopped', 0, 2, 3, 0, 5)), null);
    assert.equal(t.active, false);
});

test('treadmill stops by itself (page refresh): walk stays open, restart continues it', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 3, 0, 0, 0, 0));
    now.add(60); t.update(R('running', 3, 50, 70, 1, 60));
    now.add(2); assert.equal(t.update(R('stopped', 0, 0, 0, 0, 0)), null);   // counters reset too
    assert.equal(t.active, true);
    now.add(30); t.update(R('running', 3, 0, 0, 0, 0));
    now.add(60); t.update(R('running', 3, 50, 70, 1, 60));
    t.requestEnd();
    const s = t.update(R('stopped', 0, 50, 70, 1, 60), DEVICE);
    assert.equal(s.distanceM, 100);
    assert.equal(s.steps, 140);
    assert.equal(s.durationS, 120);
});

test('stopped longer than the grace period ends the walk', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 3, 0, 0, 0, 0));
    now.add(60); t.update(R('running', 3, 50, 70, 1, 60));
    now.add(1); t.update(R('stopped', 0, 50, 70, 1, 60));
    now.add(STOP_GRACE_S - 10); assert.equal(t.tick(), null);
    now.add(20);
    const s = t.tick();
    assert.equal(s.durationS, 60);
});

test('page reload: restored walk continues from saved state', () => {
    const now = clock(), a = new SessionTracker({ now });
    a.update(R('running', 3, 0, 0, 0, 0));
    now.add(60); a.update(R('running', 3, 50, 70, 1, 60));
    const saved = JSON.parse(JSON.stringify(a.toJSON()));
    const b = new SessionTracker({ now }); b.restore(saved);
    now.add(20); b.update(R('running', 3, 67, 93, 1, 80));
    assert.equal(b.live({}).distanceM, 67);
    assert.equal(b.live({}).durationS, 80);
});

test('opening the page mid-walk takes the treadmill totals', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 3, 400, 520, 12, 480));
    const live = t.live(DEVICE);
    assert.equal(live.distanceM, 400);
    assert.equal(live.steps, 520);
    assert.equal(live.durationS, 480);
    assert.equal(live.start, now() - 480 * 1000);
});

test('stride model: shorter steps when walking slowly', () => {
    assert.ok(Math.abs(strideM(175) - 0.726) < 0.001);              // normal pace: 0.415 × height
    assert.ok(Math.abs(strideM(195, 2.4) - 0.52) < 0.01);           // measured on a walking pad
    assert.ok(strideM(195, 2) < strideM(195, 3) && strideM(195, 3) < strideM(195, 5));
});



test('speed changes are recorded: time, distance and steps per speed', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.profile = DEVICE;
    let d = 0, st = 0, el = 0;
    const walk = (kph, seconds, stepsPerS) => {
        for (let i = 0; i < seconds; i++) { now.add(1); el += 1; d += kph / 3.6; st += stepsPerS; t.update(R('running', kph, d, Math.round(st), 0, el)); }
    };
    t.update(R('running', 2, 0, 0, 0, 0));
    walk(2, 300, 1.2);   // 5 min at 2.0
    walk(3, 120, 1.5);   // 2 min at 3.0
    walk(2, 60, 1.2);    // 1 min back at 2.0
    t.requestEnd();
    const s = t.update(R('stopped', 0, d, Math.round(st), 0, el));
    const rows = timeAtSpeed(s);
    assert.deepEqual(rows.map((r) => [r.kph, r.seconds]), [[2, 360], [3, 120]]);
    assert.ok(Math.abs(rows[1].distanceM - 100) <= 2);           // 3 km/h × 2 min
    assert.ok(Math.abs(rows[1].steps - 180) <= 2);
    assert.ok(Math.abs(rows[0].steps + rows[1].steps - s.steps) <= 2);
    assert.ok(s.samples.length < 60, `compact timeline (${s.samples.length} samples)`);
});

test('noisy step counter: dips and a spike do not inflate steps (Mindtree-HID bug)', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 2.4, 900, 2000, 140, 1800)); // page opened mid-walk at treadmill totals
    let steps = 2000, d = 900, el = 1800;
    for (let i = 1; i <= 600; i++) {
        now.add(1); el += 1; d += 0.667; steps += 1.3;
        let reported = Math.round(steps);
        if (i % 25 === 0) reported -= 3;          // one-packet dip
        if (i === 300) reported += 40000;         // one-packet garbage spike
        t.update(R('running', 2.4, Math.round(d), reported, 140, el));
    }
    const s = t.live(DEVICE);
    assert.ok(Math.abs(s.steps - Math.round(2000 + 600 * 1.3)) <= 5, `steps ${s.steps}`);
    assert.equal(s.durationS, 2400);
});

test('a new counter level that holds is accepted without adding the jump', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 3, 0, 0, 0, 0));
    for (let i = 1; i <= 10; i++) { now.add(1); t.update(R('running', 3, i, i * 1.4, 0, i)); }
    for (let i = 11; i <= 20; i++) { now.add(1); t.update(R('running', 3, i, 50000 + i * 1.4, 0, i)); } // counter jumped and stays
    const s = t.live(DEVICE);
    assert.ok(s.steps < 40, `steps ${s.steps}`);
});

test('repairs walks inflated by the old counter bug', () => {
    const saved = { durationS: 1182, distanceM: 750, steps: 46605, avgKph: 2.28, stepsEstimated: false };
    assert.equal(repairSteps(saved, { heightCm: 195 }), true);
    assert.ok(saved.steps > 1300 && saved.steps < 1600, `steps ${saved.steps}`);
    assert.equal(saved.stepsEstimated, true);
    const ok = { durationS: 1182, distanceM: 750, steps: 1500, avgKph: 2.28 };
    assert.equal(repairSteps(ok, { heightCm: 195 }), false);
    const live = { movingS: 1182, distanceM: 750, devSteps: 46605 };
    assert.equal(repairSteps(live, { heightCm: 195 }), true);
    assert.ok(live.devSteps < 1600 && live.stepsRepaired);
});

test('steps default to the estimate, even when the treadmill reports a number', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.profile = { heightCm: 195 };
    t.update(R('running', 2.4, 0, 0, 0, 0));
    now.add(600); t.update(R('running', 2.4, 400, 999, 0, 600));
    const s = t.finish({ heightCm: 195 });
    assert.equal(s.stepsEstimated, true);
    assert.equal(s.steps, Math.round(400 / strideM(195, 2.4)));
});

test('calibration from a counted minute scales the stride', () => {
    // 195 cm at 2.4 km/h: model 0.52 m. Counting 90 steps in a minute means 40 m / 90 = 0.444 m.
    const f = calibrationFactor(2.4, 90, 195);
    assert.ok(Math.abs(strideFor(2.4, { heightCm: 195, strideFactor: f }) - 0.444) < 0.005);
    assert.equal(calibrationFactor(2.4, 5, 195), null);      // not a real count
    assert.equal(calibrationFactor(2.4, 400, 195), null);    // impossible stride
});

test('walk restored from an older version: distance before the estimator still gets steps', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.profile = { heightCm: 195 };
    // saved by an older version: 500 m walked, no estSteps / estM
    t.restore({ s: { startedAt: now(), lastAt: now(), device: '', distanceM: 500, devSteps: 0, devKcal: 0, estKcal: 0, movingS: 667, pausedAt: null, stoppedAt: null },
        prev: { state: 'running', kph: 2.7, distanceM: 500, steps: 0, kcal: 0, elapsedS: 667 } });
    now.add(667); t.update(R('running', 2.7, 1000, 0, 0, 1334));
    const s = t.live({ heightCm: 195 });
    assert.ok(Math.abs(s.steps - Math.round(1000 / strideM(195, 2.7))) <= 3, `steps ${s.steps}`);
});

test('walk with estSteps but no estM (version in between) is not double counted', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.restore({ s: { startedAt: now(), lastAt: now(), device: '', distanceM: 1010, devSteps: 0, estSteps: 900, devKcal: 0, estKcal: 0, movingS: 1538, pausedAt: null, stoppedAt: null }, prev: null });
    const s = t.live({ heightCm: 195 });
    const expected = Math.round(1010 / strideM(195, 1010 / 1538 * 3.6));
    assert.ok(Math.abs(s.steps - expected) <= 3, `steps ${s.steps} vs ${expected}`);
});

test('repairs an estimated walk that missed part of its distance', () => {
    const w = { durationS: 1620, distanceM: 1070, steps: 1132, avgKph: 2.38, stepsEstimated: true };
    assert.equal(repairSteps(w, { heightCm: 195 }), true);
    assert.ok(Math.abs(w.steps - Math.round(1070 / strideM(195, 2.38))) <= 1, `steps ${w.steps}`);
    const fine = { durationS: 1620, distanceM: 1070, steps: 2050, avgKph: 2.38, stepsEstimated: true };
    assert.equal(repairSteps(fine, { heightCm: 195 }), false);
});

// --- review findings ---
function walkFor(t, now, { from = 0, seconds, kph = 2.4, el0 = 0, d0 = 0 }) {
    let el = el0, d = d0;
    for (let i = 0; i < seconds; i++) { now.add(1); el += 1; d += kph / 3.6; t.update(R('running', kph, Math.round(d), 0, 0, el)); }
    return { el, d };
}

test('one zero packet (distance and time) does not double the walk', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 2.4, 0, 0, 0, 0));
    const { el, d } = walkFor(t, now, { seconds: 600 });
    now.add(1); t.update(R('running', 2.4, 0, 0, 0, 0));               // glitch
    walkFor(t, now, { seconds: 60, el0: el + 1, d0: d + 0.67 });
    const s = t.live(DEVICE);
    assert.ok(Math.abs(s.distanceM - 440) <= 3, `distance ${s.distanceM}`);
    assert.ok(Math.abs(s.durationS - 661) <= 2, `time ${s.durationS}`);
});

test('distance glitching to 45% for one packet is ignored', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 2.4, 0, 0, 0, 0));
    const { el, d } = walkFor(t, now, { seconds: 600 });
    now.add(1); t.update(R('running', 2.4, Math.round(d * 0.45), 0, 0, el + 1));
    walkFor(t, now, { seconds: 30, el0: el + 1, d0: d + 0.67 });
    assert.ok(Math.abs(t.live(DEVICE).distanceM - 420) <= 3, `distance ${t.live(DEVICE).distanceM}`);
});

test('a real restart above half the old value is still counted', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 3, 0, 0, 0, 0));
    for (let i = 1; i <= 100; i++) { now.add(1); t.update(R('running', 3, i * 10, 0, 0, i)); }   // 1000 m
    // treadmill restarts its counters and has already counted 600 m when Beltline sees it again
    now.add(1); t.update(R('running', 3, 600, 0, 0, 720));
    now.add(1); t.update(R('running', 3, 601, 0, 0, 721));
    now.add(1); t.update(R('running', 3, 602, 0, 0, 722));
    assert.ok(Math.abs(t.live(DEVICE).distanceM - 1602) <= 2, `distance ${t.live(DEVICE).distanceM}`);
});

test('after a reload with no open walk, resuming on the same counters is not counted twice', () => {
    const now = clock(), a = new SessionTracker({ now });
    a.update(R('running', 3, 0, 0, 0, 0));
    now.add(600); a.update(R('running', 3, 500, 0, 0, 600));
    a.update(R('paused', 0, 500, 0, 0, 600));
    now.add(PAUSE_TIMEOUT_S + 5); assert.ok(a.tick());                  // walk closed by the pause timeout
    const b = new SessionTracker({ now }); b.restore(JSON.parse(JSON.stringify(a.toJSON())));
    now.add(5); b.update(R('running', 3, 500, 0, 0, 600));               // resume on the same counters
    now.add(60); b.update(R('running', 3, 550, 0, 0, 660));
    assert.equal(b.live(DEVICE).distanceM, 50);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionTracker, estimateSteps, estimateKcal, PAUSE_TIMEOUT_S } from '../js/session.js';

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
    const s = t.update(R('stopped', 0, 498, 660, 15, 600), {}, 'PitPat-T01');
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
    const s = t.update(R('stopped', 0, 1000, 0, 0, 900));
    assert.equal(s.stepsEstimated, true);
    assert.equal(s.steps, estimateSteps(1000, 180));
    assert.equal(s.kcalEstimated, true);
    assert.ok(s.kcal > 0);
});

test('counter reset mid-walk (reconnect) keeps totals', () => {
    const now = clock(), t = new SessionTracker({ now });
    t.update(R('running', 3, 0, 0, 0, 0));
    now.add(300); t.update(R('running', 3, 250, 300, 0, 300));
    now.add(10); t.update(R('running', 3, 10, 12, 0, 10)); // counters restarted
    now.add(290); t.update(R('running', 3, 250, 300, 0, 300));
    const s = t.finish({});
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
    assert.equal(t.update(R('stopped', 0, 2, 3, 0, 5)), null);
});

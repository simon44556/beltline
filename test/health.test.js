import test from 'node:test';
import assert from 'node:assert/strict';
import { healthRecord, fileName, localIso } from '../js/health.js';

test('health record has the fields the Shortcut reads', () => {
    const start = new Date(2026, 11, 3, 9, 5, 7).getTime();
    const r = healthRecord({ start, end: start + 1800e3, durationS: 1800, steps: 2400, distanceM: 1834, kcal: 61, stepsEstimated: true });
    assert.equal(r.start, localIso(start));
    assert.match(r.start, /^2026-12-03T09:05:07[+-]\d\d:\d\d$/);
    assert.equal(r.steps, 2400);
    assert.equal(r.distance_km, 1.834);
    assert.equal(r.active_kcal, 61);
    assert.equal(r.duration_min, 30);
    assert.equal(fileName({ start }), 'walk-20261203-090507.json');
});

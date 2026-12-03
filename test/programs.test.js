import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, planAt, PROGRAMS } from '../js/programs.js';

const opts = { baseKph: 2.5, minKph: 1, maxKph: 6, minutes: 30, seed: 42 };

for (const id of Object.keys(PROGRAMS)) {
    test(`${id}: stays in range, starts at 0, ends at the chosen length`, () => {
        const p = buildPlan(id, opts);
        assert.equal(p[0][0], 0);
        assert.equal(p[p.length - 1][0], 30 * 60);
        for (let i = 1; i < p.length; i++) assert.ok(p[i][0] >= p[i - 1][0], 'time increases');
        for (const [, v] of p) assert.ok(v >= 1.5 && v <= 3.5, `speed ${v} within base ±1`);
        assert.equal(p[0][2], 'Warm-up');
        assert.equal(p[p.length - 2][2], 'Cool-down');
    });
}

test('outdoor walk is random but repeatable from its seed', () => {
    assert.deepEqual(buildPlan('outdoor', opts), buildPlan('outdoor', opts));
    assert.notDeepEqual(buildPlan('outdoor', opts), buildPlan('outdoor', { ...opts, seed: 7 }));
    assert.ok(buildPlan('outdoor', opts).length > 12, 'changes speed often');
});

test('respects the speed limit', () => {
    const p = buildPlan('intervals', { ...opts, baseKph: 5.8, maxKph: 6 });
    assert.ok(p.every(([, v]) => v <= 6));
});

test('planAt finds the current step and the next change', () => {
    const p = [[0, 2, 'Warm-up'], [60, 3, 'Brisk'], [120, 2, 'Cool-down'], [180, 2, 'Done']];
    assert.deepEqual([planAt(p, 30).kph, planAt(p, 30).nextAt, planAt(p, 30).nextKph], [2, 60, 3]);
    assert.equal(planAt(p, 90).label, 'Brisk');
    assert.equal(planAt(p, 200).done, true);
});

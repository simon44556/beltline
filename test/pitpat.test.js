import test from 'node:test';
import assert from 'node:assert/strict';
import { pitpat, packet } from '../js/drivers/pitpat.js';

const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');

function status({ speed = 0, distance = 0, steps = 0, calories = 0, durationMs = 0, flags = 0 } = {}) {
    const b = new Uint8Array(31);
    const put = (o, v, n) => { for (let i = 0; i < n; i++) b[o + i] = (v >>> (8 * (n - 1 - i))) & 0xff; };
    put(3, speed, 2); put(7, distance, 4); put(14, steps, 4); put(18, calories, 2); put(20, durationMs, 4);
    b[26] = flags;
    return b;
}

test('rejects short packets', () => assert.equal(pitpat.parse(new Uint8Array(30)), null));

test('parses a running metric status packet', () => {
    const r = pitpat.parse(status({ speed: 3500, distance: 1234, steps: 1520, calories: 87, durationMs: 905000, flags: 0x08 }));
    assert.deepEqual(r, { state: 'running', kph: 3.5, distanceM: 1234, steps: 1520, kcal: 87, elapsedS: 905, heartRate: null });
});

test('decodes states; imperial converted to km', () => {
    assert.equal(pitpat.parse(status({ flags: 0x18 })).state, 'starting');
    assert.equal(pitpat.parse(status({ flags: 0x10 })).state, 'paused');
    assert.equal(pitpat.parse(status({ flags: 0x00 })).state, 'stopped');
    const r = pitpat.parse(status({ speed: 2000, distance: 1000, flags: 0x88 }));
    assert.ok(Math.abs(r.kph - 3.218688) < 1e-6);
    assert.ok(Math.abs(r.distanceM - 1609.344) < 1e-6);
});

test('u32 counters are unsigned', () => assert.equal(pitpat.parse(status({ steps: 0x80000001 })).steps, 0x80000001));

test('start packet matches upstream byte for byte (commit 17f94a6)', () => {
    assert.equal(hex(pitpat.start(1.0)), '6a 17 00 00 00 00 03 e8 01 00 50 00 04 00 00 00 0d ba 9d 76 ef 1a 43');
});

test('command bytes, checksum, clamping, profile weight', () => {
    const p = pitpat.setSpeed(3.5, { weightKg: 72 });
    assert.equal((p[6] << 8) | p[7], 3500);
    assert.equal(p[8], 5);
    assert.equal(p[10], 72);
    let x = 0; for (let i = 1; i <= 20; i++) x ^= p[i];
    assert.equal(p[21], x);
    assert.equal(pitpat.pause()[12], 2);
    assert.equal(pitpat.stop()[12], 0);
    const fast = packet('set_speed', 99);
    assert.equal((fast[6] << 8) | fast[7], 6000);
});

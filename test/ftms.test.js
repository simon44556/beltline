import test from 'node:test';
import assert from 'node:assert/strict';
import { ftms, parseTreadmillData } from '../js/drivers/ftms.js';

// flags: speed (bit0=0) + distance (bit2) + energy (bit7) + elapsed (bit10)
function packet() {
    const flags = (1 << 2) | (1 << 7) | (1 << 10);
    return Uint8Array.of(
        flags & 0xff, flags >> 8,
        0x5e, 0x01,             // 3.50 km/h
        0xd2, 0x04, 0x00,       // 1234 m
        0x57, 0x00, 0xff, 0xff, 0xff, // 87 kcal, per hour, per minute
        0x89, 0x03,             // 905 s
    );
}

test('parses speed, distance, energy, elapsed', () => {
    const r = parseTreadmillData(packet());
    assert.equal(r.kph, 3.5);
    assert.equal(r.distanceM, 1234);
    assert.equal(r.kcal, 87);
    assert.equal(r.elapsedS, 905);
    assert.equal(r.steps, null);
    assert.equal(r.state, 'running');
});

test('skips optional fields it does not use', () => {
    // avg speed (bit1) + incline (bit3) + heart rate (bit8)
    const flags = (1 << 1) | (1 << 3) | (1 << 8);
    const r = parseTreadmillData(Uint8Array.of(flags & 0xff, flags >> 8, 0x2c, 0x01, 0, 0, 0x14, 0x00, 0, 0, 120));
    assert.equal(r.kph, 3);
    assert.equal(r.inclinePct, 2);
    assert.equal(r.heartRate, 120);
});

test('zero speed: paused if time is running, else stopped; machine status wins', () => {
    const z = (elapsed) => Uint8Array.of(0x00, 0x04, 0, 0, elapsed, 0);
    assert.equal(parseTreadmillData(z(10)).state, 'paused');
    assert.equal(parseTreadmillData(z(0)).state, 'stopped');
    assert.equal(parseTreadmillData(packet(), 'paused').state, 'paused');
});

test('control point commands', () => {
    assert.deepEqual([...ftms.setSpeed(3.0)], [0x02, 0x2c, 0x01]);
    assert.deepEqual([...ftms.pause()], [0x08, 0x02]);
    assert.deepEqual([...ftms.stop()], [0x08, 0x01]);
    assert.deepEqual(ftms.start(3.0).map((b) => [...b]), [[0x07], [0x02, 0x2c, 0x01]]);
});

test('continuation packet (More Data, no speed) keeps the last state', () => {
    const flags = 1 | (1 << 2);                     // more data, distance only
    const r = parseTreadmillData(Uint8Array.of(flags & 0xff, flags >> 8, 0x10, 0x00, 0x00));
    assert.equal(r.state, null);
    assert.equal(r.distanceM, 16);
});

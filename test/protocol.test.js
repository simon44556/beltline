// Run: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseNotification, makePacket, clampSpeed, toHex, PITPAT } = require('../protocol.js');

// Build a 31-byte status packet with the field offsets the treadmill uses.
function statusPacket({ speed = 0, distance = 0, steps = 0, calories = 0, durationMs = 0, flags = 0 } = {}) {
    const b = new Uint8Array(31);
    const put = (o, v, n) => { for (let i = 0; i < n; i++) b[o + i] = (v >>> (8 * (n - 1 - i))) & 0xff; };
    put(3, speed, 2); put(7, distance, 4); put(14, steps, 4); put(18, calories, 2); put(20, durationMs, 4);
    b[26] = flags;
    return b;
}

test('short packets are rejected', () => {
    assert.equal(parseNotification(new Uint8Array(30)), null);
});

test('parses a running, metric status packet', () => {
    const p = parseNotification(statusPacket({ speed: 3500, distance: 1234, steps: 1520, calories: 87, durationMs: 905000, flags: 0x08 }));
    assert.deepEqual(
        { speed: p.speed, distance: p.distance, steps: p.steps, calories: p.calories, durationMs: p.durationMs, status: p.status, speedUnit: p.speedUnit },
        { speed: 3500, distance: 1234, steps: 1520, calories: 87, durationMs: 905000, status: 'Running', speedUnit: 'kph' });
});

test('decodes all running states and imperial flag', () => {
    assert.equal(parseNotification(statusPacket({ flags: 0x18 })).status, 'Starting');
    assert.equal(parseNotification(statusPacket({ flags: 0x10 })).status, 'Paused');
    assert.equal(parseNotification(statusPacket({ flags: 0x00 })).status, 'Stopped');
    assert.equal(parseNotification(statusPacket({ flags: 0x88 })).speedUnit, 'mph');
});

test('large u32 values stay unsigned', () => {
    assert.equal(parseNotification(statusPacket({ steps: 0x80000001 })).steps, 0x80000001);
});

test('command packets: framing, speed bytes, command byte, XOR checksum', () => {
    const p = makePacket('set_speed', 3500);
    assert.equal(p.length, 23);
    assert.equal(p[0], 0x6a); assert.equal(p[1], 0x17); assert.equal(p[22], 0x43);
    assert.equal((p[6] << 8) | p[7], 3500);
    assert.equal(p[8], 5);
    assert.equal(p[12], 4);
    let x = 0; for (let i = 1; i <= 20; i++) x ^= p[i];
    assert.equal(p[21], x);
    assert.equal(makePacket('pause')[12], 2);
    assert.equal(makePacket('stop')[12], 0);
    assert.equal(makePacket('start', 2000)[8], 1);
});

test('known-good packet bytes match upstream implementation', () => {
    // Generated with upstream treadmill.js makePacket("start", 1000) at commit 17f94a6.
    assert.equal(toHex(makePacket('start', 1000)),
        '6a 17 00 00 00 00 03 e8 01 00 50 00 04 00 00 00 0d ba 9d 76 ef 1a 43');
});

test('speed is clamped to the treadmill range', () => {
    assert.equal(clampSpeed(500), PITPAT.MIN_SPEED);
    assert.equal(clampSpeed(9000), PITPAT.MAX_SPEED);
    assert.equal((p => (p[6] << 8) | p[7])(makePacket('set_speed', 99999)), 6000);
});

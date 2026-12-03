import test from 'node:test';
import assert from 'node:assert/strict';
import { Treadmill } from '../js/ble.js';
import { pitpat } from '../js/drivers/pitpat.js';

function connected() {
    const tm = new Treadmill([pitpat]);
    tm.driver = pitpat;
    tm.state = 'connected';
    return tm;
}

test('PitPat queue: a speed retry never replaces a queued stop or pause', () => {
    const tm = connected();
    tm.command('stop');
    tm.command('setSpeed', 3);
    assert.equal(tm.pendingKind, 'stop');
    assert.equal(tm.pending[0][12], 0);          // stop command byte
    const tm2 = connected();
    tm2.command('pause');
    tm2.command('setSpeed', 3);
    assert.equal(tm2.pending[0][12], 2);         // pause command byte
});

test('PitPat queue: latest command wins otherwise', () => {
    const tm = connected();
    tm.command('setSpeed', 2);
    tm.command('setSpeed', 3);
    assert.equal((tm.pending[0][6] << 8) | tm.pending[0][7], 3000);
    tm.command('stop');
    assert.equal(tm.pendingKind, 'stop');
});

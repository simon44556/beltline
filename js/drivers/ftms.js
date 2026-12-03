// Bluetooth FTMS (Fitness Machine Service 0x1826): the standard protocol used by treadmills that
// work with Zwift / Kinomap. Layout from the Bluetooth SIG Treadmill Data XML (0x2ACD) and the
// FTMS 1.0 control point. Not yet tested on hardware: raw packets are logged in Settings → Debug.

const uuid = (n) => `0000${n}-0000-1000-8000-00805f9b34fb`;
const CP = uuid('2ad9');        // Fitness Machine Control Point (write + indicate)
const STATUS = uuid('2ada');    // Fitness Machine Status (notify)
const SPEED_RANGE = uuid('2ad4');

export const ftms = {
    id: 'ftms',
    label: 'FTMS treadmill',
    service: uuid('1826'),
    notifyChar: uuid('2acd'),   // Treadmill Data
    writeChar: CP,
    queued: false,
    minKph: 0.5,
    maxKph: 12,
    stepKph: 0.1,
    machineState: null,         // from the status characteristic when the treadmill sends it

    async setup(service, write) {
        this.machineState = null;
        try {
            const range = await (await service.getCharacteristic(SPEED_RANGE)).readValue();
            this.minKph = Math.max(0.5, range.getUint16(0, true) / 100);
            this.maxKph = range.getUint16(2, true) / 100;
            this.stepKph = Math.max(0.1, range.getUint16(4, true) / 100);
        } catch {}
        try {
            const cp = await service.getCharacteristic(CP);
            await cp.startNotifications(); // indications: the machine answers every command here
        } catch {}
        try {
            const st = await service.getCharacteristic(STATUS);
            st.addEventListener('characteristicvaluechanged', (e) => this.onStatus(e.target.value));
            await st.startNotifications();
        } catch {}
        await write(Uint8Array.of(0x00)); // Request Control
    },

    onStatus(view) {
        const op = view.getUint8(0);
        if (op === 0x04) this.machineState = 'running';                // started / resumed by user
        else if (op === 0x02) this.machineState = view.byteLength > 1 && view.getUint8(1) === 0x02 ? 'paused' : 'stopped';
        else if (op === 0x01) this.machineState = 'stopped';           // reset
    },

    parse(bytes) { return parseTreadmillData(bytes, this.machineState); },

    start(kph) { return [Uint8Array.of(0x07), speedPacket(kph, this)]; },
    pause() { return Uint8Array.of(0x08, 0x02); },
    stop() { return Uint8Array.of(0x08, 0x01); },
    setSpeed(kph) { return speedPacket(kph, this); },
};

function speedPacket(kph, d) {
    const v = Math.round(Math.min(d.maxKph, Math.max(d.minKph, kph)) * 100);
    return Uint8Array.of(0x02, v & 0xff, v >> 8);
}

/** Parse Treadmill Data (0x2ACD). Fields are little-endian, present per flag bit. */
export function parseTreadmillData(bytes, machineState = null) {
    if (!bytes || bytes.length < 2) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const flags = dv.getUint16(0, true);
    let o = 2;
    const has = (bit) => (flags & (1 << bit)) !== 0;
    const need = (n) => o + n <= bytes.length;
    const r = { kph: null, distanceM: null, steps: null, kcal: null, elapsedS: null, heartRate: null, inclinePct: null };

    if (!has(0) && need(2)) { r.kph = dv.getUint16(o, true) / 100; o += 2; }      // bit 0 inverted: 0 = speed present
    if (has(1)) o += 2;                                                            // average speed
    if (has(2) && need(3)) { r.distanceM = dv.getUint16(o, true) | (dv.getUint8(o + 2) << 16); o += 3; }
    if (has(3) && need(4)) { r.inclinePct = dv.getInt16(o, true) / 10; o += 4; }  // inclination + ramp angle
    if (has(4)) o += 4;                                                            // elevation gain +/-
    if (has(5)) o += 1;                                                            // instantaneous pace
    if (has(6)) o += 1;                                                            // average pace
    if (has(7) && need(5)) { r.kcal = dv.getUint16(o, true); o += 5; }            // total, per hour, per minute
    if (has(8) && need(1)) { r.heartRate = dv.getUint8(o) || null; o += 1; }
    if (has(9)) o += 1;                                                            // METs
    if (has(10) && need(2)) { r.elapsedS = dv.getUint16(o, true); o += 2; }
    // bits 11 (remaining time) and 12 (force / power) not needed

    // A packet with "More Data" set and no speed is a continuation: keep the last known state.
    const kph = r.kph ?? 0;
    r.state = machineState === 'paused' || machineState === 'stopped' ? machineState
        : r.kph === null ? null            // continuation packet: keep the last known state (merged in ble.js)
        : kph > 0 ? 'running'
        : (r.elapsedS ?? 0) > 0 ? 'paused' : 'stopped';
    if (r.kph === null) delete r.kph;
    return r;
}

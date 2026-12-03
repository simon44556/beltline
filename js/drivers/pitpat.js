// PitPat protocol (walking pads that use the PitPat app). BLE service 0xFBA0.
// Reverse-engineered by KeiranY/PitPat-WebBT (public domain).
//
// The treadmill sends status notifications about twice a second. The app must answer every
// notification with either a queued command or a heartbeat, so commands are queued (`queued: true`).

const svc = (n) => `0000${n}-0000-1000-8000-00805f9b34fb`;

export const pitpat = {
    id: 'pitpat',
    label: 'PitPat',
    service: svc('fba0'),
    notifyChar: svc('fba2'),
    writeChar: svc('fba1'),
    queued: true,
    minKph: 1.0,
    maxKph: 6.0,
    stepKph: 0.1,
    heartbeat: Uint8Array.of(0x6a, 0x05, 0xfd, 0xf8, 0x43),

    /** Parse a status packet into the common shape, or null if it is not one. */
    parse(bytes) {
        if (!bytes || bytes.length < 31) return null;
        const u16 = (o) => (bytes[o] << 8) | bytes[o + 1];
        const u32 = (o) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
        const flags = bytes[26];
        const bits = flags & 0x18;
        const state = bits === 0x18 ? 'starting' : bits === 0x08 ? 'running' : bits === 0x10 ? 'paused' : 'stopped';
        const imperial = (flags & 0x80) === 0x80;
        const toKm = imperial ? 1.609344 : 1;
        return {
            state,
            kph: (u16(3) / 1000) * toKm,
            distanceM: u32(7) * toKm,   // treadmill reports 1/1000 of the display unit
            // Steps: upstream's 31-byte packets carry them at 14. The 66-byte packets (e.g. "Mindtree-HID")
            // leave 14 at zero and count steps at 43-44 instead. If neither has any, the app estimates.
            // (only in status packets starting 0x67; 0x66 packets carry a device ID string there)
            steps: u32(14) || (bytes.length >= 46 && bytes[0] === 0x67 ? u16(43) : 0),
            targetKph: bytes.length >= 7 ? (u16(5) / 1000) * toKm : null,
            kcal: u16(18),
            elapsedS: Math.round(u32(20) / 1000),
            heartRate: null,
        };
    },

    start(kph, profile) { return packet('start', kph, profile); },
    pause(profile) { return packet('pause', this.minKph, profile); },
    stop(profile) { return packet('stop', this.minKph, profile); },
    setSpeed(kph, profile) { return packet('set_speed', kph, profile); },
};

/** 23-byte command packet. Speed in kph; weight (kg) comes from the user's profile. */
export function packet(type, kph, profile = {}) {
    const speed = Math.round(Math.min(pitpat.maxKph, Math.max(pitpat.minKph, kph)) * 1000);
    const weight = Math.min(250, Math.max(20, Math.round(profile.weightKg ?? 80)));
    const arr = new Uint8Array(23);
    arr[0] = 0x6a;                          // start byte
    arr[1] = 0x17;                          // length (23)
    arr[6] = (speed >> 8) & 0xff;
    arr[7] = speed & 0xff;
    arr[8] = type === 'set_speed' ? 5 : 1;  // mode
    arr[9] = 0;                             // incline
    arr[10] = weight;                       // used by the treadmill's own kcal count
    const cmd = type === 'pause' ? 2 : type === 'stop' ? 0 : 4;
    arr[12] = cmd & 0xf7;                   // bit 3 = 0: kph
    const userId = 58965456623n;            // fixed id from upstream
    for (let i = 0; i < 8; ++i) arr[13 + i] = Number((userId >> BigInt(56 - i * 8)) & 0xffn);
    let x = 0;
    for (let i = 1; i <= 20; ++i) x ^= arr[i];
    arr[21] = x;
    arr[22] = 0x43;                         // end byte
    return arr;
}

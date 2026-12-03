// protocol.js - PitPat BLE protocol (pure functions, no DOM).
// Works in the browser (globals) and in Node (module.exports) for tests.
// Reverse-engineered by KeiranY/PitPat-WebBT; extracted here unchanged in behaviour.

const PITPAT = {
    SERVICE_UUID: "0000fba0-0000-1000-8000-00805f9b34fb",
    NOTIFY_CHAR_UUID: "0000fba2-0000-1000-8000-00805f9b34fb",
    WRITE_CHAR_UUID: "0000fba1-0000-1000-8000-00805f9b34fb",
    MIN_SPEED: 1000, // 1.0 kph in treadmill units
    MAX_SPEED: 6000, // 6.0 kph
    HEARTBEAT: [0x6a, 0x05, 0xfd, 0xf8, 0x43],
    STATES: ["Starting", "Running", "Paused", "Stopped"],
};

/**
 * Parse a status notification. `bytes` is a Uint8Array (or array of bytes).
 * Returns null if the packet is too short.
 * runningState: 0 Starting, 1 Running, 2 Paused, 3 Stopped.
 */
function parseNotification(bytes) {
    if (!bytes || bytes.length < 31) return null;
    const u16 = (o) => (bytes[o] << 8) | bytes[o + 1];
    const u32 = (o) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
    const flags = bytes[26];
    const imperial = (flags & 0x80) === 0x80;
    const stateBits = flags & 0x18;
    const runningState = stateBits === 0x18 ? 0 : stateBits === 0x08 ? 1 : stateBits === 0x10 ? 2 : 3;
    return {
        speed: u16(3),         // 1000 = 1.00 kph (or mph if imperial)
        distance: u32(7),      // metres (or 1/1000 mi)
        steps: u32(14),
        calories: u16(18),     // kcal
        durationMs: u32(20),
        runningState,
        status: PITPAT.STATES[runningState],
        speedUnit: imperial ? "mph" : "kph",
        distanceUnit: imperial ? "mi" : "km",
    };
}

/**
 * Build a 23-byte command packet.
 * type: "start" | "pause" | "stop" | "set_speed"; speed in treadmill units (clamped 1000..6000).
 */
function makePacket(type, speed = PITPAT.MIN_SPEED) {
    speed = clampSpeed(speed);
    const arr = new Uint8Array(23);
    arr[0] = 0x6a;                         // start byte
    arr[1] = 0x17;                         // length (23)
    arr[6] = (speed >> 8) & 0xff;
    arr[7] = speed & 0xff;
    arr[8] = type === "set_speed" ? 5 : 1; // mode byte
    arr[9] = 0;                            // incline
    arr[10] = 80;                          // weight (kg)
    const cmd = type === "pause" ? 2 : type === "stop" ? 0 : 4;
    arr[12] = cmd & 0xf7;                  // kph mode (bit 3 = 0)
    const userId = 58965456623n;           // fixed user id from upstream
    for (let i = 0; i < 8; ++i) arr[13 + i] = Number((userId >> BigInt(56 - i * 8)) & 0xffn);
    let checksum = 0;
    for (let i = 1; i <= 20; ++i) checksum ^= arr[i];
    arr[21] = checksum;
    arr[22] = 0x43;                        // end byte
    return arr;
}

function clampSpeed(speed) {
    return Math.min(PITPAT.MAX_SPEED, Math.max(PITPAT.MIN_SPEED, Math.round(speed)));
}

function toHex(bytes) {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");
}

if (typeof module !== "undefined") module.exports = { PITPAT, parseNotification, makePacket, clampSpeed, toHex };

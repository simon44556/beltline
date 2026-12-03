// Demo mode (open with ?demo): a simulated treadmill, to try the UI without hardware.
// Reports 0 steps like some PitPat models, so the step estimate is visible. ?demo=fast runs 10× faster.
import { pitpat } from './drivers/pitpat.js';

export function attach(tm, { speedup = 1 } = {}) {
    const sim = { state: 'stopped', kph: 0, target: 2, distanceM: 0, elapsedS: 0, kcal: 0 };
    tm.driver = pitpat;
    tm.device = { name: 'Demo treadmill', gatt: { connected: true, disconnect() {} } };
    tm.pick = tm.autoConnect = async () => true;
    tm.disconnect = async () => {};
    tm.command = (name, kph) => {
        if (name === 'start') { sim.state = 'running'; sim.target = pitpat.minKph; } // like many pads: start speed is ignored
        if (name === 'pause') sim.state = 'paused';
        if (name === 'stop') Object.assign(sim, { state: 'stopped', kph: 0, distanceM: 0, elapsedS: 0, kcal: 0 });
        if (name === 'setSpeed') sim.target = kph;
    };
    tm.setState('connected');
    // Simulated treadmill remote, for testing from the console: beltlineRemote('start') / ('speed', 3.5)
    window.beltlineRemote = (what, kph) => {
        if (what === 'start') { sim.state = 'running'; sim.target = 1.5; }
        if (what === 'speed') sim.target = kph;
    };
    setInterval(() => {
        const dt = speedup;
        if (sim.state === 'running') {
            sim.kph += Math.sign(sim.target - sim.kph) * Math.min(0.5, Math.abs(sim.target - sim.kph));
            sim.distanceM += (sim.kph / 3.6) * dt;
            sim.elapsedS += dt;
            sim.kcal = Math.floor(sim.distanceM / 20);
        } else sim.kph = 0;
        tm.emit('reading', { state: sim.state, kph: sim.kph, distanceM: sim.distanceM, steps: 0, kcal: sim.kcal, elapsedS: sim.elapsedS, heartRate: null });
    }, 1000);
}

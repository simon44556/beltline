// Bluetooth connection manager: pick, connect, auto-reconnect, send commands.
//
// Chrome needs one click (a user gesture) the very first time to pick the treadmill.
// After that, navigator.bluetooth.getDevices() returns it on every page load and we connect
// without asking. If getDevices() is unavailable (older Chrome or the flag below off), the
// app still reconnects automatically after drop-outs while the tab stays open.
//   chrome://flags/#enable-web-bluetooth-new-permissions-backend

const DEVICE_KEY = 'beltline.deviceId';
const CONNECT_TIMEOUT_MS = 12000;

export class Treadmill extends EventTarget {
    constructor(drivers, { profile = () => ({}) } = {}) {
        super();
        this.drivers = drivers;
        this.profile = profile;
        this.device = null;
        this.driver = null;
        this.notifyChar = null;
        this.writeChar = null;
        this.pending = [];
        this.state = 'disconnected';
        this.userClosed = false;
        this.retryTimer = null;
        this.retryDelay = 3000;
    }

    static get available() { return !!navigator.bluetooth; }
    static get canRemember() { return typeof navigator.bluetooth?.getDevices === 'function'; }

    get name() { return this.device?.name || this.driver?.label || 'Treadmill'; }

    /** First-time pairing. Must be called from a click handler. */
    async pick() {
        const services = this.drivers.map((d) => d.service);
        const device = await navigator.bluetooth.requestDevice({
            filters: services.map((s) => ({ services: [s] })),
            optionalServices: services.concat(this.drivers.flatMap((d) => d.extraServices || [])),
        });
        try { localStorage.setItem(DEVICE_KEY, device.id); } catch {}
        this.userClosed = false;
        await this.connect(device);
    }

    /** On page load: reconnect to the treadmill picked before, without a dialog. */
    async autoConnect() {
        if (!Treadmill.canRemember) return false;
        let saved = null;
        try { saved = localStorage.getItem(DEVICE_KEY); } catch {}
        const devices = await navigator.bluetooth.getDevices();
        const device = devices.find((d) => d.id === saved) || devices[0];
        if (!device) return false;
        this.userClosed = false;
        this.watchFor(device);
        return true;
    }

    /** Wait for the treadmill to show up (powered on, in range), then connect. */
    watchFor(device) {
        this.adopt(device);
        this.setState('searching');
        if (typeof device.watchAdvertisements === 'function') {
            const onAd = () => {
                device.removeEventListener('advertisementreceived', onAd);
                device.unwatchAdvertisements?.();
                this.connect(device).catch(() => this.scheduleRetry());
            };
            device.addEventListener('advertisementreceived', onAd);
            device.watchAdvertisements().catch(() => this.scheduleRetry(0));
        } else {
            this.scheduleRetry(0);
        }
    }

    scheduleRetry(delay = this.retryDelay) {
        clearTimeout(this.retryTimer);
        if (this.userClosed || !this.device) return;
        this.setState('searching');
        this.retryTimer = setTimeout(() => {
            this.connect(this.device).catch(() => {
                this.retryDelay = Math.min(this.retryDelay * 1.5, 30000);
                this.scheduleRetry();
            });
        }, delay);
    }

    adopt(device) {
        if (this.device === device) return;
        this.device = device;
        device.addEventListener('gattserverdisconnected', () => this.onDrop());
    }

    async connect(device) {
        this.adopt(device);
        this.setState('connecting');
        const server = await withTimeout(device.gatt.connect(), CONNECT_TIMEOUT_MS);
        let service = null;
        for (const d of this.drivers) {
            try { service = await server.getPrimaryService(d.service); this.driver = d; break; } catch {}
        }
        if (!service) { device.gatt.disconnect(); throw new Error('No supported treadmill service found on this device'); }

        this.writeChar = await service.getCharacteristic(this.driver.writeChar);
        this.notifyChar = await service.getCharacteristic(this.driver.notifyChar);
        this.notifyChar.addEventListener('characteristicvaluechanged', (e) => this.onNotify(e.target.value));
        await this.notifyChar.startNotifications();
        if (this.driver.setup) await this.driver.setup(service, (b) => this.write(b), (e) => this.emit('machine', e));
        this.pending = [];
        this.last = null;
        this.retryDelay = 3000;
        this.setState('connected');
    }

    /** User pressed Disconnect / Forget: stop reconnecting. */
    async disconnect({ forget = false } = {}) {
        this.userClosed = true;
        clearTimeout(this.retryTimer);
        const d = this.device;
        if (d?.gatt.connected) d.gatt.disconnect();
        if (forget && d) {
            try { localStorage.removeItem(DEVICE_KEY); } catch {}
            await d.forget?.().catch(() => {});
            this.device = null;
        }
        this.setState('disconnected');
    }

    onDrop() {
        this.notifyChar = this.writeChar = null;
        this.emit('drop');
        if (this.userClosed) this.setState('disconnected');
        else this.scheduleRetry(1000);
    }

    onNotify(view) {
        const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        this.emit('raw', { bytes: Uint8Array.from(bytes) });
        const parsed = this.driver.parse(bytes);
        const reading = parsed && { ...this.last, ...stripNulls(parsed) };
        if (reading) { this.last = reading; this.emit('reading', reading); }
        // Queued protocols (PitPat) expect an answer to every status packet.
        if (this.driver.queued && reading) {
            this.write(this.pending.shift() || this.driver.heartbeat).catch(() => {});
        }
    }

    /** Send a command: start(kph) | pause() | stop() | setSpeed(kph). */
    command(name, ...args) {
        if (this.state !== 'connected') return;
        const bytes = this.driver[name](...args, this.profile());
        if (!bytes) return;
        const list = Array.isArray(bytes) ? bytes : [bytes];
        if (this.driver.queued) { this.pending = list; return; } // latest command wins
        return list.reduce((p, b) => p.then(() => this.write(b)), Promise.resolve());
    }

    async write(bytes) {
        if (!this.writeChar) return;
        const c = this.writeChar;
        this.emit('sent', { bytes });
        return c.writeValueWithResponse ? c.writeValueWithResponse(bytes) : c.writeValue(bytes);
    }

    setState(s) { this.state = s; this.emit('state', { state: s, name: this.name }); }
    emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}

function stripNulls(o) {
    return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
}

function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('Connection timed out')), ms))]);
}

export function hex(bytes) {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

// Supported treadmill protocols. Order matters only when a device exposes more than one.
import { pitpat } from './pitpat.js';
import { ftms } from './ftms.js';

export const drivers = [pitpat, ftms];

// What the carried-over modules of exact/ need from the platform. The web has all of it. Hermes, the engine of the
// phones, has TextEncoder and TextDecoder, but no crypto.getRandomValues: expo-crypto gives it.
import { getRandomValues } from 'expo-crypto';

const g = globalThis as { crypto?: { getRandomValues?: unknown; randomUUID?: unknown } };
g.crypto ??= {};
if (typeof g.crypto.getRandomValues !== 'function') g.crypto.getRandomValues = getRandomValues;
if (typeof g.crypto.randomUUID !== 'function') {
  g.crypto.randomUUID = () => {
    const b = getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
}

import exact from '../modules/exact-secrets';
import { keep } from './store';

// The name under which the Exact app kept the pairing (exact/app.ts, SAVED).
const EXACT_PAIRING = 'coconut-pairing';

// A phone that had the Exact app keeps its pairing (issue #793): the pairing of the Exact app is read once, kept
// under the name of this app, and removed where it was, so an unpairing here is not undone at the next start.
export const carryExactPairing = async (saved: string): Promise<string | null> => {
  if (!exact) return null;
  let value: string | null = null;
  try {
    value = exact.read(EXACT_PAIRING);
  } catch {
    return null;
  }
  if (!value) return null;
  try {
    const pairing = JSON.parse(value) as Record<string, unknown>;
    if (!['route', 'macKey', 'token', 'client', 'privateKey', 'publicKey'].every((key) => typeof pairing[key] === 'string')) return null;
  } catch {
    return null;
  }
  await keep(saved, value);
  try {
    exact.forget(EXACT_PAIRING);
  } catch {
    // Kept here already; the old item is read again only while nothing is kept here.
  }
  return value;
};

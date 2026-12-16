// The proof of the build that the relay checks before it gives a notification route (relay/src/attest.js and fcm.js).
// iPhone: App Attest, one key for each `account`, attested once and then asserting. Android: a Standard Play Integrity
// request. Both sign the SHA-256 of `clientData`, the exact bytes that the relay reads.
import { requireOptionalNativeModule } from 'expo-modules-core';

export type Proof = { format: 'apple-appattest' | 'apple-appattest-assertion' | 'play-integrity'; token: string; keyId?: string | null };

type Native = {
  attest(clientData: string, account: string, cloudProjectNumber: string | null): Promise<Proof>;
  reset(account: string): Promise<void>;
};

const native = requireOptionalNativeModule<Native>('CoconutAttest');

export const attest = (options: { clientData: string; account: string; android?: { cloudProjectNumber: string; request: 'standard' } }): Promise<Proof> => {
  if (!native) return Promise.reject(Object.assign(new Error('This build has no App Attest or Play Integrity.'), { name: 'NoModule' }));
  return native.attest(options.clientData, options.account, options.android?.cloudProjectNumber ?? null);
};

export const resetAttestation = async (options: { account: string }): Promise<void> => {
  await native?.reset(options.account);
};

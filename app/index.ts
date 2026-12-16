import * as ExpoCrypto from 'expo-crypto';
import { registerRootComponent } from 'expo';

const g = globalThis as { crypto?: Crypto };
if (!g.crypto?.getRandomValues || !g.crypto.randomUUID) {
  g.crypto = { ...g.crypto, getRandomValues: ExpoCrypto.getRandomValues, randomUUID: ExpoCrypto.randomUUID } as Crypto;
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
registerRootComponent(require('./App').default);

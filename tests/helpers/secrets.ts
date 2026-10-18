import type { SecretStore } from '../../src/main/ai/secretStore';

/** Plain, reversible stand-in for Electron `safeStorage` in tests. */
export function makeTestSecrets(available = true): SecretStore {
  return {
    available: () => available,
    encrypt: (plain) => `enc:${Buffer.from(plain, 'utf8').toString('base64')}`,
    decrypt: (cipher) => {
      if (!cipher.startsWith('enc:')) throw new Error('BAD_CIPHER');
      return Buffer.from(cipher.slice(4), 'base64').toString('utf8');
    }
  };
}

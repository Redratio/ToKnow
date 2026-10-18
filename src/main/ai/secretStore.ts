import { createRequire } from 'node:module';

/**
 * Abstraction over OS-backed encryption. Tests inject a plain/fake
 * implementation; the Electron main process injects `safeStorage`.
 */
export interface SecretStore {
  available(): boolean;
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}

/** The subset of Electron's `safeStorage` that we use. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

const requireFromCwd = createRequire(`${process.cwd()}/noop.js`);

let cachedSafeStorage: SafeStorageLike | null | undefined;

/**
 * Electron is loaded lazily on purpose: `tests/` and every module they import
 * must not require an Electron runtime at module load time.
 */
function loadSafeStorage(): SafeStorageLike | null {
  if (cachedSafeStorage !== undefined) return cachedSafeStorage;
  try {
    const electron = requireFromCwd('electron') as unknown;
    cachedSafeStorage =
      typeof electron === 'object' &&
      electron !== null &&
      'safeStorage' in electron
        ? ((electron as { safeStorage?: SafeStorageLike }).safeStorage ?? null)
        : null;
  } catch {
    cachedSafeStorage = null;
  }
  return cachedSafeStorage;
}

/**
 * Builds a secret store. Any method provided in `impl` wins; missing methods
 * fall back to an OS-backed Electron implementation loaded on first use.
 */
export function createSecretStore(impl?: Partial<SecretStore>): SecretStore {
  const available =
    impl?.available ??
    (() => {
      const storage = loadSafeStorage();
      try {
        return storage?.isEncryptionAvailable() ?? false;
      } catch {
        return false;
      }
    });

  const encrypt =
    impl?.encrypt ??
    ((plain: string): string => {
      const storage = loadSafeStorage();
      if (!storage?.isEncryptionAvailable()) {
        throw new Error('SECRETS_UNAVAILABLE');
      }
      try {
        return storage.encryptString(plain).toString('base64');
      } catch {
        throw new Error('SECRETS_UNAVAILABLE');
      }
    });

  const decrypt =
    impl?.decrypt ??
    ((cipher: string): string => {
      const storage = loadSafeStorage();
      if (!storage) throw new Error('SECRETS_UNAVAILABLE');
      try {
        return storage.decryptString(Buffer.from(cipher, 'base64'));
      } catch {
        throw new Error('AI_KEY_UNAVAILABLE');
      }
    });

  return { available, encrypt, decrypt };
}

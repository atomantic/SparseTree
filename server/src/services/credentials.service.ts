import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { BuiltInProvider, ProviderCredentials, CredentialsStatus, AutoLoginMethod } from '@fsf/shared';
import { DATA_DIR } from '../utils/paths.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;

interface StoredCredentials {
  [provider: string]: {
    email?: string;
    username?: string;
    encryptedPassword?: string;
    autoLoginMethod?: AutoLoginMethod;
    lastUpdated?: string;
  };
}

type CredentialInput = ProviderCredentials & { autoLoginMethod?: AutoLoginMethod };

function writePrivate(file: string, contents: string): void {
  fs.writeFileSync(file, contents, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

/**
 * Credentials service bound to one data directory.
 * Tests pass a temporary directory so the real data/ tree is never touched.
 */
export function createCredentialsService(dataDir = DATA_DIR) {
  const credentialsFile = path.join(dataDir, 'credentials.json');
  const keyFile = path.join(dataDir, '.credentials-key');

  function getEncryptionKey(): Buffer {
    if (fs.existsSync(keyFile)) {
      return Buffer.from(fs.readFileSync(keyFile, 'utf-8'), 'hex');
    }

    const key = crypto.randomBytes(32);
    writePrivate(keyFile, key.toString('hex'));
    return key;
  }

  function encrypt(text: string): string {
    const key = getEncryptionKey();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    const authTag = cipher.getAuthTag();

    // Return iv:authTag:encrypted
    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
  }

  function decrypt(encryptedData: string): string {
    const key = getEncryptionKey();
    const parts = encryptedData.split(':');

    if (parts.length !== 3) {
      throw new Error('Invalid encrypted data format');
    }

    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const encrypted = parts[2];

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');

    return decrypted;
  }

  function loadCredentials(): StoredCredentials {
    if (!fs.existsSync(credentialsFile)) {
      return {};
    }

    return JSON.parse(fs.readFileSync(credentialsFile, 'utf-8'));
  }

  function saveToDisk(credentials: StoredCredentials): void {
    writePrivate(credentialsFile, JSON.stringify(credentials, null, 2));
  }

  return {
    /**
     * Save credentials for a provider.
     * Existing stored fields (including autoLoginMethod) are kept unless the
     * incoming credentials set them explicitly.
     */
    saveCredentials(provider: BuiltInProvider, credentials: CredentialInput): void {
      const stored = loadCredentials();
      const existing = stored[provider] ?? {};

      stored[provider] = {
        ...existing,
        email: credentials.email,
        username: credentials.username,
        encryptedPassword: credentials.password ? encrypt(credentials.password) : undefined,
        lastUpdated: new Date().toISOString(),
        ...(credentials.autoLoginMethod ? { autoLoginMethod: credentials.autoLoginMethod } : {})
      };

      saveToDisk(stored);
    },

    /**
     * Get full credentials for a provider (including password - for internal use only)
     */
    getCredentials(provider: BuiltInProvider): ProviderCredentials | null {
      const stored = loadCredentials();
      const cred = stored[provider];

      if (!cred) return null;

      let password: string | undefined;
      if (cred.encryptedPassword) {
        password = decrypt(cred.encryptedPassword);
      }

      return {
        email: cred.email,
        username: cred.username,
        password,
        lastUpdated: cred.lastUpdated
      };
    },

    /**
     * Get credentials status (no password - safe for API)
     */
    getCredentialsStatus(provider: BuiltInProvider, autoLoginEnabled: boolean, autoLoginMethod?: AutoLoginMethod): CredentialsStatus {
      const stored = loadCredentials();
      const cred = stored[provider];

      return {
        hasCredentials: !!cred?.encryptedPassword,
        email: cred?.email,
        username: cred?.username,
        autoLoginEnabled,
        autoLoginMethod: autoLoginMethod || cred?.autoLoginMethod,
        lastUpdated: cred?.lastUpdated
      };
    },

    /**
     * Set auto-login method for a provider
     */
    setAutoLoginMethod(provider: BuiltInProvider, method: AutoLoginMethod): void {
      const stored = loadCredentials();
      if (!stored[provider]) {
        stored[provider] = {};
      }
      stored[provider].autoLoginMethod = method;
      stored[provider].lastUpdated = new Date().toISOString();
      saveToDisk(stored);
    },

    /**
     * Get auto-login method for a provider
     */
    getAutoLoginMethod(provider: BuiltInProvider): AutoLoginMethod | undefined {
      const stored = loadCredentials();
      return stored[provider]?.autoLoginMethod;
    },

    /**
     * Check if credentials exist for a provider
     */
    hasCredentials(provider: BuiltInProvider): boolean {
      const stored = loadCredentials();
      return !!stored[provider]?.encryptedPassword;
    },

    /**
     * Delete credentials for a provider
     */
    deleteCredentials(provider: BuiltInProvider): void {
      const stored = loadCredentials();
      delete stored[provider];
      saveToDisk(stored);
    },

    /**
     * List all providers with credentials
     */
    listProvidersWithCredentials(): BuiltInProvider[] {
      const stored = loadCredentials();
      return Object.keys(stored).filter(
        p => stored[p]?.encryptedPassword
      ) as BuiltInProvider[];
    }
  };
}

export const credentialsService = createCredentialsService();

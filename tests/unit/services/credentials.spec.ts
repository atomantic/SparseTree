import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCredentialsService, credentialsService } from '../../../server/src/services/credentials.service.ts';

const SECRET = 'correct-horse-battery-staple';
const provider = 'familysearch' as const;

describe('credentialsService', () => {
  let directory: string;
  let service: ReturnType<typeof createCredentialsService>;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sparsetree-credentials-'));
    service = createCredentialsService(directory);
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const credentialsFile = () => path.join(directory, 'credentials.json');
  const keyFile = () => path.join(directory, '.credentials-key');
  const mode = (file: string) => fs.statSync(file).mode & 0o777;

  const readStored = () => JSON.parse(fs.readFileSync(credentialsFile(), 'utf8')) as {
    familysearch?: { encryptedPassword?: string; autoLoginMethod?: string; note?: string };
  };

  const writeStored = (value: unknown) => {
    fs.writeFileSync(credentialsFile(), JSON.stringify(value, null, 2));
  };

  it('keeps the default service export', () => {
    expect(typeof credentialsService.saveCredentials).toBe('function');
    expect(typeof credentialsService.getCredentialsStatus).toBe('function');
    expect(directory.startsWith(os.tmpdir())).toBe(true);
  });

  it('keeps autoLoginMethod when a password is re-saved', () => {
    service.saveCredentials(provider, { email: 'ada@example.com', username: 'ada', password: SECRET });
    service.setAutoLoginMethod(provider, 'google');
    const stored = readStored();
    stored.familysearch = { ...stored.familysearch, note: 'keep-me' };
    writeStored(stored);

    service.saveCredentials(provider, { email: 'ada@example.com', username: 'ada', password: 'updated-secret-value' });

    expect(service.getAutoLoginMethod(provider)).toBe('google');
    expect(readStored().familysearch?.note).toBe('keep-me');
    expect(service.getCredentials(provider)?.password).toBe('updated-secret-value');
  });

  it('lets an explicit autoLoginMethod replace the stored one', () => {
    service.saveCredentials(provider, { email: 'ada@example.com', password: SECRET });
    service.setAutoLoginMethod(provider, 'google');

    service.saveCredentials(provider, {
      email: 'ada@example.com',
      password: SECRET,
      autoLoginMethod: 'credentials',
    });

    expect(service.getAutoLoginMethod(provider)).toBe('credentials');
  });

  it('round-trips a password without writing the plain text', () => {
    service.saveCredentials(provider, { email: 'ada@example.com', username: 'ada', password: SECRET });

    expect(service.getCredentials(provider)).toMatchObject({
      email: 'ada@example.com',
      username: 'ada',
      password: SECRET,
    });
    const credentials = fs.readFileSync(credentialsFile(), 'utf8');
    const key = fs.readFileSync(keyFile(), 'utf8');
    expect(credentials).not.toContain(SECRET);
    expect(key).not.toContain(SECRET);
  });

  it('encrypts the same password to different ciphertext each time', () => {
    service.saveCredentials(provider, { password: SECRET });
    const first = readStored().familysearch?.encryptedPassword;
    service.saveCredentials(provider, { password: SECRET });
    const second = readStored().familysearch?.encryptedPassword;

    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).not.toBe(second);
    expect(service.getCredentials(provider)?.password).toBe(SECRET);
  });

  it('rejects tampered ciphertext, a tampered auth tag, and a malformed value', () => {
    service.saveCredentials(provider, { password: SECRET });
    const original = readStored().familysearch?.encryptedPassword ?? '';
    const [iv, authTag, ciphertext] = original.split(':');
    // OpenSSL 4 reports a failed GCM tag check as "bad decrypt"
    const authFailure = /unable to authenticate data|bad decrypt/;
    const flip = (value: string) => `${value.slice(0, -1)}${value.endsWith('a') ? 'b' : 'a'}`;

    writeStored({ familysearch: { encryptedPassword: `${iv}:${authTag}:${flip(ciphertext)}` } });
    expect(() => service.getCredentials(provider)).toThrow(Error);
    expect(() => service.getCredentials(provider)).toThrow(authFailure);

    writeStored({ familysearch: { encryptedPassword: `${iv}:${flip(authTag)}:${ciphertext}` } });
    expect(() => service.getCredentials(provider)).toThrow(Error);
    expect(() => service.getCredentials(provider)).toThrow(authFailure);

    writeStored({ familysearch: { encryptedPassword: 'not-encrypted' } });
    expect(() => service.getCredentials(provider)).toThrow(Error);
    expect(() => service.getCredentials(provider)).toThrow('Invalid encrypted data format');
  });

  it('creates the credentials and key files as mode 0600', () => {
    service.saveCredentials(provider, { password: SECRET });

    expect(fs.readdirSync(directory).sort()).toEqual(['.credentials-key', 'credentials.json']);
    expect(mode(credentialsFile())).toBe(0o600);
    expect(mode(keyFile())).toBe(0o600);
  });

  it('omits the password from credentials status', () => {
    service.saveCredentials(provider, { email: 'ada@example.com', username: 'ada', password: SECRET });
    service.setAutoLoginMethod(provider, 'google');

    const status = service.getCredentialsStatus(provider, true);
    expect(status).toEqual({
      hasCredentials: true,
      email: 'ada@example.com',
      username: 'ada',
      autoLoginEnabled: true,
      autoLoginMethod: 'google',
      lastUpdated: expect.any(String),
    });
    expect(status).not.toHaveProperty('password');
    expect(JSON.stringify(status)).not.toContain(SECRET);
    expect(JSON.stringify(status)).not.toContain('encryptedPassword');
  });
});

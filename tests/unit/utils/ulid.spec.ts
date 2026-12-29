import { describe, expect, it } from 'vitest';
import { ulid } from '../../../server/src/utils/ulid.ts';

describe('ULID generation', () => {
  it('keeps the 26 character Crockford format and encodes the current timestamp', () => {
    const before = Date.now();
    const id = ulid();
    const after = Date.now();
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const timestamp = [...id.slice(0, 10)].reduce((value, char) => value * 32 + alphabet.indexOf(char), 0);
    expect(timestamp).toBeGreaterThanOrEqual(before);
    expect(timestamp).toBeLessThanOrEqual(after);
  });

  it('uses fresh random bits for IDs created in the same millisecond', () => {
    const ids = new Set(Array.from({ length: 1000 }, ulid));
    expect(ids.size).toBe(1000);
  });
});

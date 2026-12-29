import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RANDOM_MASK = (1n << 80n) - 1n;

function encode(value: bigint, length: number): string {
  let result = '';
  for (let index = 0; index < length; index++) {
    result = ALPHABET[Number(value & 31n)] + result;
    value >>= 5n;
  }
  return result;
}

/** 26-character ULID: 48-bit millisecond timestamp followed by 80 random bits. */
export function ulid(): string {
  const timestamp = BigInt(Date.now()) & ((1n << 48n) - 1n);
  const random = BigInt(`0x${randomBytes(10).toString('hex')}`) & RANDOM_MASK;
  return encode(timestamp, 10) + encode(random, 16);
}

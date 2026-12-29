import { describe, expect, it } from 'vitest';
import { getBirthYear } from '../../../server/src/services/ai-discovery.service.js';
import type { Person } from '../../../shared/src/index.js';

describe('AI discovery birth year extraction', () => {
  it.each([
    ['29 April 1896', 1896],
    ['1896', 1896],
    ['44 BC', -44],
    ['300', 300],
  ])('uses the year from birth date %j', (date, expectedYear) => {
    const person = { birth: { date } } as Person;
    const birthYear = getBirthYear(person);

    expect(birthYear).toBe(expectedYear);
    expect(birthYear === null || birthYear >= 500).toBe(expectedYear === 1896);
  });
});

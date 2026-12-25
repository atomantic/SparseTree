import { describe, expect, it } from 'vitest';
import { parseYear } from '../../../server/src/utils/parseYear.js';

describe('parseYear', () => {
  it.each([
    ['1979', 1979],
    ['31 JUL 1979', 1979],
    ['31 July 1979', 1979],
    ['4 July 1776', 1776],
    ['7/4/1776', 1776],
    ['1979-07-31', 1979],
    ['+1523-04-02', 1523],
    ['-0500', -500],
    ['100 BC', -100],
    ['44 B.C.', -44],
    ['about 850', 850],
    ['3 May 850', 850],
    ['79', 79],
    ['3 May', null],
    ['?', null],
    ['', null],
  ] as const)('parses %j as %j', (input, expected) => {
    expect(parseYear(input)).toBe(expected);
  });
});

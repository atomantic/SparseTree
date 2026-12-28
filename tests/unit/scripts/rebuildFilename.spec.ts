import { describe, expect, it } from 'vitest';
import { parseDatabaseFilename } from '../../../scripts/rebuild-filename.js';

describe('parseDatabaseFilename', () => {
  it.each([
    ['db-ROOT-001.json', 'ROOT-001', Infinity],
    ['db-ROOT-001-10.json', 'ROOT-001', 10],
    ['db-ROOT-AAA.json', 'ROOT-AAA', Infinity],
    ['db-ROOT-AAA-10.json', 'ROOT-AAA', 10],
    ['db-ROOT-001-0.json', 'ROOT-001', 0],
  ] as const)('reads %s', (filename, rootId, maxGenerations) => {
    expect(parseDatabaseFilename(filename)).toEqual({ rootId, maxGenerations });
  });
});

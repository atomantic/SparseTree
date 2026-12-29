import { describe, expect, it } from 'vitest';
import { parseDatabaseFilename } from '../../../scripts/rebuild-filename.ts';

describe('parseDatabaseFilename', () => {
  it.each([
    ['db-ROOT-001.json', 'ROOT-001', 'ROOT-001', Infinity],
    ['db-ROOT-001-10.json', 'ROOT-001', 'ROOT-001', 10],
    ['db-ROOT-AAA.json', 'ROOT-AAA', 'ROOT-AAA', Infinity],
    ['db-ROOT-AAA-10.json', 'ROOT-AAA', 'ROOT-AAA', 10],
    ['db-ROOT-001-0.json', 'ROOT-001', 'ROOT-001', 0],
    ['db-01ARZ3NDEKTSV4RRFFQ69G5FAV-5.json', '01ARZ3NDEKTSV4RRFFQ69G5FAV', '01ARZ3NDEKTSV4RRFFQ69G5FAV', 5],
    ['db-smith-family-1850.json', 'I1', 'smith-family-1850', Infinity],
  ] as const)('reads %s', (filename, personId, rootId, maxGenerations) => {
    expect(parseDatabaseFilename(filename, () => ({ [personId]: {} }))).toEqual({ rootId, maxGenerations });
  });
});

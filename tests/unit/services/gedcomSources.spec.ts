import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database, Person, SourceCitation } from '@fsf/shared';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { gedcomService } from '../../../server/src/services/gedcom.service.ts';

const file = (...lines: string[]) => ['0 HEAD', '1 SOUR Example', '1 CHAR UTF-8', ...lines, '0 TRLR', ''].join('\n');

const importPeople = (content: string): Person[] =>
  Object.values(gedcomService.parseGedcom(content).individuals).map(p => gedcomService.gedcomToPerson(p));

/** Sources of the one person in a file, with any extra records after them. */
const importSources = (personLines: string[], ...records: string[]) =>
  importPeople(file('0 @I1@ INDI', '1 NAME Ada /Example/', ...personLines, ...records))[0].sources;

const person = (fields: Partial<Person>): Person => ({
  name: 'Ada Example', living: false, parents: [], children: [], lifespan: '', death: { date: '1900' }, ...fields,
});

const exportTree = async (tree: Database, includeLiving = false) => {
  vi.spyOn(databaseService, 'getDatabase').mockResolvedValue(tree);
  return gedcomService.exportToGedcom('test', { includeLiving });
};

const record = (gedcom: string, xref: string) =>
  gedcom.split(/\n(?=0 )/).find(block => block.startsWith(`0 @${xref}@`))?.split('\n').slice(1);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GEDCOM source import', () => {
  it('reads citations on the person and on birth, death and burial', () => {
    expect(importSources(
      [
        '1 SOUR @S1@', '2 PAGE Entry 4',
        '1 BIRT', '2 DATE 1800', '2 SOUR @S2@', '3 PAGE 12', '3 QUAY 3', '2 PLAC Oldtown',
        '1 DEAT', '2 SOUR @S1@',
        '1 BURI', '2 SOUR @S1@', '3 DATA', '4 TEXT Quoted', '3 PAGE Plot 7',
      ],
      '0 @S1@ SOUR', '1 TITL Family Bible', '1 AUTH Ben Example', '1 PUBL Oldtown Press, 1850', '1 REPO @R1@', '2 CALN 9',
      '0 @S2@ SOUR', '1 TITL Parish Register',
      '0 @R1@ REPO', '1 NAME County Archive', '1 ADDR 1 High Street',
    )).toEqual([
      { title: 'Family Bible', author: 'Ben Example', publisher: 'Oldtown Press, 1850', repository: 'County Archive', page: 'Entry 4' },
      { fact: 'birth', title: 'Parish Register', page: '12' },
      { fact: 'death', title: 'Family Bible', author: 'Ben Example', publisher: 'Oldtown Press, 1850', repository: 'County Archive' },
      { fact: 'burial', title: 'Family Bible', author: 'Ben Example', publisher: 'Oldtown Press, 1850', repository: 'County Archive', page: 'Plot 7' },
    ]);
  });

  it('uses the text of a citation without a source record as the title', () => {
    expect(importSources(['1 BIRT', '2 SOUR Letter from ', '3 CONC Aunt May', '3 CONT dated 1900', '3 PAGE 2'])).toEqual([
      { fact: 'birth', title: 'Letter from Aunt May\ndated 1900', page: '2' },
    ]);
  });

  it('joins continued lines in source records and accepts a repository name without a record', () => {
    expect(importSources(
      ['1 SOUR @S1@', '2 PAGE Row ', '3 CONC 4'],
      '0 @S1@ SOUR', '1 TITL A long ', '2 CONC title', '2 CONT in two lines', '1 REPO Town Library',
    )).toEqual([{ title: 'A long title\nin two lines', repository: 'Town Library', page: 'Row 4' }]);
  });

  it('lists identical citations once and keeps different pages', () => {
    expect(importSources(
      ['1 SOUR @S1@', '2 PAGE 1', '1 SOUR @S1@', '2 PAGE 1', '1 SOUR @S1@', '2 PAGE 2'],
      '0 @S1@ SOUR', '1 TITL Census',
    )).toEqual([{ title: 'Census', page: '1' }, { title: 'Census', page: '2' }]);
  });

  it('keeps the page of a citation whose source record is missing, and skips citations with no text', () => {
    expect(importSources(
      ['1 SOUR @S9@', '2 PAGE 5', '1 SOUR @S9@', '1 SOUR', '1 SOUR @S1@'], '0 @S1@ SOUR', '1 REPO @R9@',
    )).toEqual([{ page: '5' }]);
    expect(importSources(['1 SOUR @S9@'])).toBeUndefined();
  });

  it('leaves out citations that belong to a note, a later birth or another fact', () => {
    expect(importSources([
      '1 NOTE Story', '2 SOUR Note source', '3 PAGE 1',
      '1 BIRT', '2 DATE 1800', '3 SOUR Date source',
      '1 BIRT', '2 DATE 1801', '2 SOUR Later birth source',
      '1 OCCU Teacher', '2 SOUR Job source',
      '1 PAGE 3',
    ])).toBeUndefined();
  });

  it('does not add citation text to the biography', () => {
    const [ada] = importPeople(file('0 @I1@ INDI', '1 NOTE Story', '1 SOUR Bible', '2 CONT line two', '2 NOTE Citation note'));

    expect(ada.bio).toBe('Story');
    expect(ada.sources).toEqual([{ title: 'Bible\nline two' }]);
  });
});

describe('GEDCOM source export', () => {
  it('writes each source and repository once and points citations to them', async () => {
    const bible = { title: 'Family Bible', author: 'Ben Example', publisher: 'Oldtown Press', repository: 'County Archive' };

    const gedcom = await exportTree({
      P1: person({
        birth: { date: '1800' },
        sources: [{ ...bible, page: '4' }, { fact: 'birth', title: 'Register', repository: 'County Archive', page: '12' }],
      }),
      P2: person({ sources: [{ fact: 'death', ...bible }] }),
    });

    expect(record(gedcom, 'IP1')).toEqual([
      '1 NAME Ada /Example/', '2 GIVN Ada', '2 SURN Example',
      '1 BIRT', '2 DATE 1800', '2 SOUR @S1@', '3 PAGE 12',
      '1 DEAT', '2 DATE 1900',
      '1 SOUR @S2@', '2 PAGE 4',
    ]);
    expect(record(gedcom, 'IP2')?.slice(-3)).toEqual(['1 DEAT', '2 DATE 1900', '2 SOUR @S2@']);
    expect(record(gedcom, 'S1')).toEqual(['1 TITL Register', '1 REPO @R1@']);
    expect(record(gedcom, 'S2')).toEqual([
      '1 TITL Family Bible', '1 AUTH Ben Example', '1 PUBL Oldtown Press', '1 REPO @R1@',
    ]);
    expect(record(gedcom, 'R1')).toEqual(['1 NAME County Archive']);
    expect(gedcom.match(/^0 @[SR]\d+@/gm)).toHaveLength(3);
    expect(gedcom.endsWith('\n0 TRLR')).toBe(true);
  });

  it('returns the same sources when imported again', async () => {
    const sources: SourceCitation[] = [
      { fact: 'birth', title: 'Letter from Aunt May\ndated 1900', page: 'Year: 1900; Roll: 12; '.repeat(20).trim() },
      { fact: 'birth', title: 'The complete register of the parish '.repeat(12).trim(), author: '\u{1F600}'.repeat(300) },
      { fact: 'burial', page: 'Plot 7' },
      { title: '@S1@', publisher: 'One\n\nTwo', repository: 'County Archive' },
    ];

    const gedcom = await exportTree({ P1: person({ birth: {}, burial: {}, sources }) });

    for (const line of gedcom.split('\n')) {
      expect(line).toMatch(/^\d+ \S/);
      expect(line.length).toBeLessThan(255);
    }
    expect(gedcom).not.toMatch(/\p{Surrogate}/u);
    expect(importPeople(gedcom)[0].sources).toEqual(sources);
  });

  it('writes no sources for possibly living people unless they are included', async () => {
    const tree = {
      P1: person({
        living: true, birth: { date: '1990' },
        sources: [
          { fact: 'birth', title: 'Secret certificate', repository: 'Secret archive', page: 'Secret page' },
          { title: 'Secret diary' },
        ],
      }),
      P2: person({ sources: [{ title: 'Public register' }] }),
    };

    const redacted = await exportTree(tree);
    expect(redacted).not.toContain('Secret');
    expect(record(redacted, 'IP1')).toEqual(['1 NAME Living //']);
    expect(redacted.match(/^0 @[SR]\d+@.*$/gm)).toEqual(['0 @S1@ SOUR']);

    const full = await exportTree(tree, true);
    for (const value of ['certificate', 'archive', 'page', 'diary']) expect(full).toContain(`Secret ${value}`);
  });
});

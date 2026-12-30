import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database, Person } from '@fsf/shared';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { gedcomService } from '../../../server/src/services/gedcom.service.ts';

const file = (...lines: string[]) => ['0 HEAD', '1 CHAR UTF-8', ...lines, '0 TRLR', ''].join('\n');

const importPeople = (content: string): Person[] =>
  Object.values(gedcomService.parseGedcom(content).individuals).map(p => gedcomService.gedcomToPerson(p));

const importOne = (...lines: string[]): Person => importPeople(file('0 @I1@ INDI', ...lines))[0];

const person = (fields: Partial<Person>): Person => ({
  name: 'Ada Example', living: false, parents: [], children: [], lifespan: '', ...fields,
});

const exportTree = async (tree: Database, includeLiving = false) => {
  vi.spyOn(databaseService, 'getDatabase').mockResolvedValue(tree);
  return gedcomService.exportToGedcom('test', { includeLiving });
};

/** Lines of the one individual record, without its `0` line. */
const exportLines = async (fields: Partial<Person>) => {
  const gedcom = await exportTree({ P1: person({ death: { date: '1900' }, ...fields }) });
  return gedcom.split(/\n(?=0 )/)[1].split('\n').slice(1);
};

const roundTrip = async (fields: Partial<Person>): Promise<Person> => {
  const gedcom = await exportTree({ P1: person({ death: { date: '1900' }, ...fields }) });
  expect(gedcom.split(/\r\n|[\r\n\u2028\u2029]/).filter(line => !/^\d+ \S/.test(line))).toEqual([]);
  return importPeople(gedcom)[0];
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GEDCOM name import', () => {
  it.each([
    ['Ada /Example/', 'Ada Example'],
    ['Ada/Example/', 'Ada Example'],
    ['  Ada   Mae  /van  Example/ ', 'Ada Mae van Example'],
    ['Ada /Example/ Jr.', 'Ada Example Jr.'],
    ['/Example/', 'Example'],
    ['//', 'Unknown'],
  ])('reads %j as %j', (raw, name) => {
    expect(importOne(`1 NAME ${raw}`).name).toBe(name);
  });

  it('keeps the first NAME and lists later names once as aliases', () => {
    const content = file(
      '0 @I1@ INDI',
      '1 NAME Ada /Example/',
      '2 GIVN Ada',
      '2 SURN Example',
      '1 NAME Ada /Married/',
      '2 GIVN Adeline',
      '2 SURN Married',
      '1 NAME Ada /Example/',
      '1 NAME Ada  /Married/',
      '1 NAME //',
    );

    const [parsed] = Object.values(gedcomService.parseGedcom(content).individuals);

    expect(parsed).toMatchObject({ name: 'Ada Example', givenName: 'Ada', surname: 'Example' });
    expect(importPeople(content)[0]).toMatchObject({ name: 'Ada Example', aliases: ['Ada Married'] });
  });

  it('does not take GIVN or SURN from a later NAME', () => {
    const [parsed] = Object.values(gedcomService.parseGedcom(file(
      '0 @I1@ INDI', '1 NAME Ada', '1 NAME Ada /Married/', '2 GIVN Adeline', '2 SURN Married',
    )).individuals);

    expect(parsed.givenName).toBeUndefined();
    expect(parsed.surname).toBeUndefined();
  });
});

describe('GEDCOM event and occupation import', () => {
  it('keeps the first BIRT, DEAT and BURI without filling gaps from later ones', () => {
    const imported = importOne(
      '1 BIRT', '2 DATE 1800',
      '1 BIRT', '2 DATE 1801', '2 PLAC Laterbirth',
      '1 DEAT', '2 PLAC Firstdeath',
      '1 DEAT', '2 DATE 1870', '2 PLAC Laterdeath',
      '1 BURI', '2 DATE 1871',
      '1 BURI', '2 PLAC Laterburial',
    );

    expect(imported.birth).toEqual({ date: '1800', place: undefined });
    expect(imported.death).toEqual({ date: undefined, place: 'Firstdeath' });
    expect(imported.burial).toEqual({ date: '1871', place: undefined });
  });

  it('reads every OCCU and uses the first as the occupation', () => {
    expect(importOne('1 OCCU Teacher ', '1 OCCU Farmer', '1 OCCU Teacher', '1 OCCU')).toMatchObject({
      occupation: 'Teacher', occupations: ['Teacher', 'Farmer'],
    });
  });
});

describe('GEDCOM note import', () => {
  it('joins CONT and CONC with their spaces kept', () => {
    expect(importOne(
      '1 NOTE  Born at the ',
      '2 CONC farm and  ',
      '2 CONC  raised there.',
      '2 CONT   Indented line',
      '2 CONT',
      '2 CONT Last\u2028line',
    ).bio).toBe(' Born at the farm and   raised there.\n  Indented line\n\nLast\u2028line');
  });

  it('separates several notes with a blank line and skips blank ones', () => {
    expect(importOne('1 NOTE First', '1 NOTE', '1 NOTE   ', '1 NOTE Second').bio).toBe('First\n\nSecond');
  });

  it('reads the empty NOTE line of older SparseTree exports without a leading newline', () => {
    expect(importOne('1 NOTE', '2 CONT first line', '2 CONC  and more').bio).toBe('first line and more');
  });

  it('keeps notes under events out of the person note', () => {
    expect(importOne(
      '1 NOTE Person note',
      '1 BIRT',
      '2 NOTE Birth note',
      '3 CONT birth continuation',
      '3 CONC more',
      '2 CONT stray',
    ).bio).toBe('Person note');
  });

  it('resolves pointers to note records later in the file', () => {
    const [ada, ben] = importPeople(file(
      '0 @I1@ INDI',
      '1 NOTE @N1@',
      '1 NOTE Inline',
      '1 NOTE @MISSING@',
      '0 @I2@ INDI',
      '1 NOTE @N1@',
      '2 CONT not part of the record',
      '0 @N1@ NOTE Shared ',
      '1 CONC story',
      '1 CONT second line',
      '1 SOUR @S1@',
      '2 CONT citation text',
    ));

    expect(ada.bio).toBe('Shared story\nsecond line\n\nInline');
    expect(ben.bio).toBe('Shared story\nsecond line');
  });

  it('adds nothing for a pointer to a missing record', () => {
    expect(importOne('1 NOTE @N9@').bio).toBeUndefined();
  });
});

describe('GEDCOM export', () => {
  it('starts the biography on the NOTE line and writes CONT per line break', async () => {
    expect(await exportLines({ bio: 'One\r\nTwo\rThree\n\nFive\u2028Six\u2029Seven' })).toEqual([
      '1 NAME Ada /Example/', '2 GIVN Ada', '2 SURN Example',
      '1 DEAT', '2 DATE 1900',
      '1 NOTE One', '2 CONT Two', '2 CONT Three', '2 CONT', '2 CONT Five', '2 CONT Six', '2 CONT Seven',
    ]);
  });

  it('splits long lines inside a word', async () => {
    const bio = `${'x'.repeat(66)} the whole story`;

    const lines = await exportLines({ bio });

    expect(lines.slice(-2)).toEqual([`1 NOTE ${'x'.repeat(66)} th`, '2 CONC e whole story']);
  });

  it.each<[string, string]>([
    ['only single letters', 'a '.repeat(120)],
    ['only spaces', `a${' '.repeat(200)}b`],
    ['surrogate pairs', `a${'\u{1F600}'.repeat(100)}`],
    ['spaced surrogate pairs', '\u{1F600} '.repeat(80)],
    ['one long word', 'y'.repeat(300)],
    ['leading and trailing spaces', `  ${'word '.repeat(50)}`],
  ])('round-trips a long line with %s', async (_name, bio) => {
    const gedcom = await exportTree({ P1: person({ death: {}, bio }) });

    expect(gedcom).not.toMatch(/\p{Surrogate}/u);
    for (const line of gedcom.split('\n')) expect(line.length).toBeLessThanOrEqual(77);
    expect(importPeople(gedcom)[0].bio).toBe(bio);
  });

  it('collapses line breaks in single-line values', async () => {
    const event = { date: '1\nJAN 1800', place: 'Old\r\nTown\u2028Shire' };

    expect(await exportLines({
      name: 'Ada\nExample', birth: event, death: event, burial: event, occupation: 'Mill\rhand',
    })).toEqual([
      '1 NAME Ada /Example/', '2 GIVN Ada', '2 SURN Example',
      '1 BIRT', '2 DATE 1 JAN 1800', '2 PLAC Old Town Shire',
      '1 DEAT', '2 DATE 1 JAN 1800', '2 PLAC Old Town Shire',
      '1 BURI', '2 DATE 1 JAN 1800', '2 PLAC Old Town Shire',
      '1 OCCU Mill hand',
    ]);
  });

  it('writes a stored name with slashes as a single surname pair', async () => {
    expect((await exportLines({ name: 'Ada /Example/' }))[0]).toBe('1 NAME Ada /Example/');
  });

  it('returns the same name, aliases, occupations and biography when imported again', async () => {
    const fields = {
      name: 'Ada Mae Example',
      aliases: ['Ada Married', 'Addie'],
      occupations: ['Teacher', 'Farmer'],
      occupation: 'Teacher',
      bio: `${'She kept the whole ledger for the valley school. '.repeat(6)}\n\n${'Then she farmed. '.repeat(10)}`,
    };

    const imported = await roundTrip(fields);

    expect(imported).toMatchObject(fields);
  });

  it('writes no aliases, occupations or biography for possibly living people', async () => {
    const tree = {
      P1: person({ living: true, aliases: ['Addie'], occupations: ['Teacher', 'Farmer'], bio: 'Secret' }),
    };

    const gedcom = await exportTree(tree);

    expect(gedcom.split(/\n(?=0 )/)[1]).toBe('0 @IP1@ INDI\n1 NAME Living //');
  });
});

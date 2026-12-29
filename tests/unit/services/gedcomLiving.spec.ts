import { createServerApp } from '../../../server/src/lib/http.ts';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database, Person } from '@fsf/shared';
import { gedcomRouter } from '../../../server/src/routes/gedcom.routes.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { gedcomService } from '../../../server/src/services/gedcom.service.ts';
import { isPossiblyLiving } from '../../../server/src/utils/isPossiblyLiving.ts';

const year = new Date().getFullYear();

const person = (fields: Partial<Person>): Person => ({
  name: 'Test Person', living: false, parents: [], children: [], lifespan: '', ...fields,
});

const details = (tag: string): Partial<Person> => ({
  name: `${tag}given ${tag}surname`,
  birth: { date: `3 May ${year - 30}`, place: `${tag}birthplace` },
  occupation: `${tag}job`,
  bio: `${tag}note`,
});

const tree: Database = {
  CHILD: person({ ...details('Flagged'), living: true, gender: 'female', parents: ['FATHER', 'MOTHER'] }),
  // As a GEDCOM import stores it: no living flag
  FATHER: person({ ...details('Recent'), gender: 'male', children: ['CHILD'] }),
  MOTHER: person({
    ...details('Dead'), gender: 'female', children: ['CHILD'],
    death: { date: `${year - 1}`, place: 'Deadrestplace' },
  }),
};

describe('isPossiblyLiving', () => {
  it.each<[string, Partial<Person>, boolean]>([
    ['living flag despite a death record', { living: true, death: {} }, true],
    ['recent birth', { birth: { date: 'about 1990' } }, true],
    ['recent formal date', { birth: { dateFormal: '+1990-02-01' } }, true],
    ['recent lifespan only', { lifespan: '1990-' }, true],
    ['"Living" as the death date', { birth: { date: '1990' }, death: { date: 'Living' } }, true],
    ['death without a date', { birth: { date: '1990' }, death: {} }, false],
    ['burial only', { birth: { date: '1990' }, burial: { place: 'Somewhere' } }, false],
    ['born 110 years ago', { birth: { date: `${year - 110}` } }, false],
    ['born 109 years ago', { birth: { date: `${year - 109}` } }, true],
    ['BC birth', { birth: { date: '1990 BC' }, lifespan: '-1990-' }, false],
    ['unknown birth', {}, false],
  ])('%s', (_name, fields, expected) => {
    expect(isPossiblyLiving(person(fields))).toBe(expected);
  });
});

describe('GEDCOM export of living people', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const exportTree = async (query = '') => {
    vi.spyOn(databaseService, 'getDatabase').mockResolvedValue(tree);
    const app = createServerApp().use('/gedcom', gedcomRouter);
    const response = await request(app).get(`/gedcom/export/test${query}`).expect(200);
    return response.text;
  };

  const record = (gedcom: string, id: string) =>
    gedcom.split(/\n(?=0 )/).find(block => block.startsWith(`0 @${id}@`));

  it('writes only name "Living", sex and family links by default', async () => {
    const gedcom = await exportTree();

    expect(record(gedcom, 'ICHILD')).toBe('0 @ICHILD@ INDI\n1 NAME Living //\n1 SEX F\n1 FAMC @F1@');
    expect(record(gedcom, 'IFATHER')).toBe('0 @IFATHER@ INDI\n1 NAME Living //\n1 SEX M\n1 FAMS @F1@');
    expect(record(gedcom, 'F1')).toBe('0 @F1@ FAM\n1 HUSB @IFATHER@\n1 WIFE @IMOTHER@\n1 CHIL @ICHILD@');
    expect(gedcom).not.toMatch(/Flagged|Recent/);
    expect(gedcomService.validateGedcom(gedcom)).toEqual({ valid: true, errors: [] });
  });

  it('writes deceased people in full', async () => {
    const mother = record(await exportTree(), 'IMOTHER');

    for (const value of ['Deadgiven /Deadsurname/', 'Deadbirthplace', 'Deadrestplace', 'Deadjob', 'Deadnote']) {
      expect(mother).toContain(value);
    }
  });

  it('writes everyone in full with includeLiving=true', async () => {
    const gedcom = await exportTree('?includeLiving=true');

    for (const tag of ['Flagged', 'Recent']) {
      for (const value of [`${tag}given /${tag}surname/`, `${tag}birthplace`, `${tag}job`, `${tag}note`]) {
        expect(gedcom).toContain(value);
      }
    }
    expect(gedcom).not.toContain('1 NAME Living //');
  });
});

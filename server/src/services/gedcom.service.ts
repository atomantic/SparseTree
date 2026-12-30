import fs from 'fs';
import type {
  Person,
  Database,
  GedcomPerson,
  GedcomFamily,
  GedcomFile,
  SourceCitation
} from '@fsf/shared';
import { postgresWriter } from '../lib/postgres-writer.ts';
import { isPossiblyLiving } from '../utils/isPossiblyLiving.ts';
import { DATA_DIR, resolveInside } from '../utils/paths.ts';
import { databaseService } from './database.service.ts';

/** Text being collected; CONT and CONC lines one level below it extend it. */
type LongText = { level: number; text: string };

/** A `0 @S1@ SOUR` record. Its repository is a name or a pointer to a `0 @R1@ REPO` record. */
type SourceRecord = { title?: LongText; author?: LongText; publisher?: LongText; repository?: LongText };

/** A SOUR line below a person or event: a pointer to a source record, or the source as text. */
type Citation = { level: number; fact: SourceCitation['fact']; source: LongText; page?: LongText };

const SOURCE_TAGS = new Map<string, keyof SourceRecord>([
  ['TITL', 'title'], ['AUTH', 'author'], ['PUBL', 'publisher'], ['REPO', 'repository'],
]);

/** Line breaks in exported text. A JS `.` also stops at U+2028 and U+2029. */
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/;

function existingTreeError(dbId: string): Error {
  return Object.assign(new Error(`A tree named "${dbId}" already exists.`), { status: 409 });
}

/**
 * GEDCOM 5.5.1 Parser and Generator
 * Handles import/export of GEDCOM files
 */
export const gedcomService = {
  /**
   * Export a database to GEDCOM 5.5.1 format.
   * Loads through the database service so canonical ids and local edits resolve.
   * Possibly living people keep only sex and family links unless `includeLiving` is set.
   */
  async exportToGedcom(dbId: string, { includeLiving = false } = {}): Promise<string> {
    const db = await databaseService.getDatabase(dbId);
    const lines: string[] = [];

    // Header
    lines.push('0 HEAD');
    lines.push('1 SOUR FamilySearchFinder');
    lines.push('2 VERS 1.0');
    lines.push('2 NAME FamilySearchFinder');
    lines.push('1 DEST GEDCOM');
    lines.push(`1 DATE ${formatGedcomDate(new Date())}`);
    lines.push('1 GEDC');
    lines.push('2 VERS 5.5.1');
    lines.push('2 FORM LINEAGE-LINKED');
    lines.push('1 CHAR UTF-8');

    // Create family records from parent relationships
    const families = buildFamilyRecords(db);
    const personToFamilyChild: Map<string, string[]> = new Map();
    const personToFamilySpouse: Map<string, string[]> = new Map();

    // Map persons to their family relationships
    for (const [famId, family] of Object.entries(families)) {
      if (family.husbandId) {
        const existing = personToFamilySpouse.get(family.husbandId) || [];
        existing.push(famId);
        personToFamilySpouse.set(family.husbandId, existing);
      }
      if (family.wifeId) {
        const existing = personToFamilySpouse.get(family.wifeId) || [];
        existing.push(famId);
        personToFamilySpouse.set(family.wifeId, existing);
      }
      for (const childId of family.childIds || []) {
        const existing = personToFamilyChild.get(childId) || [];
        existing.push(famId);
        personToFamilyChild.set(childId, existing);
      }
    }

    const sourceWriter = createSourceWriter();

    // Individual records
    for (const [personId, person] of Object.entries(db)) {
      lines.push(`0 @I${sanitizeId(personId)}@ INDI`);
      const redacted = !includeLiving && isPossiblyLiving(person);

      // Name
      if (redacted) {
        lines.push('1 NAME Living //');
      } else if (person.name) {
        // The preferred name goes first
        for (const name of new Set([person.name, ...(person.aliases ?? [])])) {
          lines.push(...nameLines(name));
        }
      }

      // Gender
      if (person.gender) {
        const sex = person.gender === 'male' ? 'M' : person.gender === 'female' ? 'F' : 'U';
        lines.push(`1 SEX ${sex}`);
      }

      if (!redacted) {
        const citationLines = (level: number, fact?: SourceCitation['fact']) => (person.sources ?? [])
          .filter(source => source.fact === fact)
          .flatMap(source => sourceWriter.cite(level, source));

        for (const [tag, fact] of [['BIRT', 'birth'], ['DEAT', 'death'], ['BURI', 'burial']] as const) {
          const event = person[fact];
          if (!event) continue;
          lines.push(`1 ${tag}`);
          if (event.date) lines.push(`2 DATE ${singleLine(event.date)}`);
          if (event.place) lines.push(`2 PLAC ${singleLine(event.place)}`);
          lines.push(...citationLines(2, fact));
        }

        const occupations = person.occupations?.length ? person.occupations : [person.occupation];
        for (const occupation of occupations) {
          if (occupation) lines.push(`1 OCCU ${singleLine(occupation)}`);
        }

        // Note (bio)
        if (person.bio) lines.push(...textLines(1, 'NOTE', person.bio, 70));

        lines.push(...citationLines(1));
      }

      // Family links as child
      const familyChildLinks = personToFamilyChild.get(personId) || [];
      for (const famId of familyChildLinks) {
        lines.push(`1 FAMC @${famId}@`);
      }

      // Family links as spouse
      const familySpouseLinks = personToFamilySpouse.get(personId) || [];
      for (const famId of familySpouseLinks) {
        lines.push(`1 FAMS @${famId}@`);
      }
    }

    // Family records
    for (const [famId, family] of Object.entries(families)) {
      lines.push(`0 @${famId}@ FAM`);
      if (family.husbandId) {
        lines.push(`1 HUSB @I${sanitizeId(family.husbandId)}@`);
      }
      if (family.wifeId) {
        lines.push(`1 WIFE @I${sanitizeId(family.wifeId)}@`);
      }
      for (const childId of family.childIds || []) {
        lines.push(`1 CHIL @I${sanitizeId(childId)}@`);
      }
    }

    lines.push(...sourceWriter.records);

    // Trailer
    lines.push('0 TRLR');

    return lines.join('\n');
  },

  /**
   * Parse a GEDCOM file content
   */
  parseGedcom(content: string): GedcomFile {
    const lines = content.split(/\r?\n/).filter(l => l.trim());
    const result: GedcomFile = {
      header: {},
      individuals: {},
      families: {}
    };

    let currentRecord: { type: string; id?: string; data: Record<string, unknown> } | null = null;
    let currentEvent: { type: string; data: Record<string, string> } | null = null;
    let isPreferredName = false;
    let openText: LongText | null = null;
    // `0 @N1@ NOTE`, SOUR and REPO records may follow the people who point to them
    const noteRecords = new Map<string, LongText>();
    const personNotes = new Map<string, Array<LongText | string>>();
    const sourceRecords = new Map<string, SourceRecord>();
    const repositoryNames = new Map<string, LongText>();
    const personCitations = new Map<string, Citation[]>();
    let openCitation: Citation | null = null;

    for (const line of lines) {
      const match = line.match(/^(\d+)\s+(@[^@]+@\s+)?(\S+)(.*)$/s);
      if (!match) continue;

      const level = parseInt(match[1], 10);
      const idPart = match[2]?.trim();
      const tag = match[3].trim();
      const value = match[4]?.trim() || '';
      // Long text keeps its spaces; only the delimiter after the tag is removed
      const text = match[4].replace(/^[ \t]/, '');

      if (tag === 'CONT' || tag === 'CONC') {
        if (openText && level === openText.level + 1) {
          openText.text += tag === 'CONT' ? `\n${text}` : text;
        }
        continue;
      }
      if (openText && level <= openText.level) openText = null;
      if (openCitation && level <= openCitation.level) openCitation = null;

      // Level 0 starts new record
      if (level === 0) {
        saveCurrentRecord(result, currentRecord);
        currentRecord = null;
        currentEvent = null;

        const id = idPart?.replace(/@/g, '') || '';
        if (tag === 'HEAD') {
          currentRecord = { type: 'HEAD', data: {} };
        } else if (['INDI', 'FAM', 'SOUR', 'REPO'].includes(tag)) {
          currentRecord = { type: tag, id, data: {} };
          if (tag === 'SOUR') sourceRecords.set(id, currentRecord.data);
        } else if (tag === 'NOTE') {
          openText = { level, text };
          noteRecords.set(id, openText);
        }
        continue;
      }

      if (!currentRecord) continue;

      // Process based on record type
      if (currentRecord.type === 'HEAD') {
        if (tag === 'SOUR') result.header.source = value;
        if (tag === 'VERS') result.header.version = value;
        if (tag === 'CHAR') result.header.charset = value;
      } else if (currentRecord.type === 'SOUR') {
        const field = SOURCE_TAGS.get(tag);
        if (level === 1 && field && !currentRecord.data[field]) {
          openText = { level, text };
          currentRecord.data[field] = openText;
        }
      } else if (currentRecord.type === 'REPO') {
        if (level === 1 && tag === 'NAME') {
          openText = { level, text };
          repositoryNames.set(currentRecord.id!, openText);
        }
      } else if (currentRecord.type === 'INDI') {
        if (tag === 'SOUR' && (level === 1 || (level === 2 && currentEvent))) {
          const source = { level, text };
          if (!pointerId(value)) openText = source;
          openCitation = { level, source, fact: level === 2 ? currentEvent!.type as SourceCitation['fact'] : undefined };
          const id = currentRecord.id!.replace(/^I/, '');
          personCitations.set(id, [...(personCitations.get(id) ?? []), openCitation]);
        } else if (tag === 'PAGE' && openCitation && level === openCitation.level + 1) {
          openText = { level, text };
          openCitation.page = openText;
        }

        if (level === 1) {
          currentEvent = null;
          isPreferredName = false;

          if (tag === 'NAME') {
            // GEDCOM marks the surname as /Surname/; the first NAME is the preferred one
            const name = value.replace(/\//g, ' ').replace(/\s+/g, ' ').trim();
            if (currentRecord.data.name === undefined) {
              isPreferredName = true;
              currentRecord.data.name = name;
              // Parse given/surname from GEDCOM format: Given /Surname/
              const nameMatch = value.match(/^([^/]*)\s*\/([^/]*)\/?\s*$/);
              if (nameMatch) {
                currentRecord.data.givenName = nameMatch[1].trim();
                currentRecord.data.surname = nameMatch[2].trim();
              }
            } else if (name) {
              const aliases = (currentRecord.data.aliases as string[]) || [];
              currentRecord.data.aliases = [...aliases, name];
            }
          } else if (tag === 'SEX') {
            currentRecord.data.gender = value;
          } else if (tag === 'BIRT' || tag === 'DEAT' || tag === 'BURI') {
            // Only the first of each event counts
            const type = tag === 'BIRT' ? 'birth' : tag === 'DEAT' ? 'death' : 'burial';
            if (!currentRecord.data[type]) {
              currentEvent = { type, data: {} };
              currentRecord.data[type] = currentEvent.data;
            }
          } else if (tag === 'OCCU') {
            if (value) {
              const occupations = (currentRecord.data.occupations as string[]) || [];
              currentRecord.data.occupations = [...occupations, value];
            }
          } else if (tag === 'FAMC') {
            const famId = value.replace(/@/g, '');
            const existing = (currentRecord.data.familyChildIds as string[]) || [];
            existing.push(famId);
            currentRecord.data.familyChildIds = existing;
          } else if (tag === 'FAMS') {
            const famId = value.replace(/@/g, '');
            const existing = (currentRecord.data.familySpouseIds as string[]) || [];
            existing.push(famId);
            currentRecord.data.familySpouseIds = existing;
          } else if (tag === 'NOTE') {
            const pointer = pointerId(value);
            if (!pointer) openText = { level, text };
            const id = currentRecord.id!.replace(/^I/, '');
            personNotes.set(id, [...(personNotes.get(id) ?? []), pointer ?? openText!]);
          }
        } else if (level === 2 && currentEvent) {
          if (tag === 'DATE') currentEvent.data.date = value;
          if (tag === 'PLAC') currentEvent.data.place = value;
        } else if (level === 2 && isPreferredName) {
          if (tag === 'GIVN') currentRecord.data.givenName = value;
          if (tag === 'SURN') currentRecord.data.surname = value;
        }
      } else if (currentRecord.type === 'FAM') {
        if (tag === 'HUSB') {
          currentRecord.data.husbandId = value.replace(/@/g, '').replace(/^I/, '');
        } else if (tag === 'WIFE') {
          currentRecord.data.wifeId = value.replace(/@/g, '').replace(/^I/, '');
        } else if (tag === 'CHIL') {
          const childId = value.replace(/@/g, '').replace(/^I/, '');
          const existing = (currentRecord.data.childIds as string[]) || [];
          existing.push(childId);
          currentRecord.data.childIds = existing;
        } else if (tag === 'MARR') {
          currentEvent = { type: 'marriage', data: {} };
        } else if (level === 2 && currentEvent?.type === 'marriage') {
          if (tag === 'DATE') currentRecord.data.marriageDate = value;
          if (tag === 'PLAC') currentRecord.data.marriagePlace = value;
        }
      }
    }

    // Save last record
    saveCurrentRecord(result, currentRecord);

    for (const [id, notes] of personNotes) {
      const joined = notes
        .map(note => (typeof note === 'string' ? noteRecords.get(note)?.text : note.text))
        // Older SparseTree exports left the NOTE line empty and began with CONT
        .map(text => text?.replace(/^\n+/, ''))
        .filter(text => text?.trim())
        .join('\n\n');
      if (joined && result.individuals[id]) result.individuals[id].notes = joined;
    }

    for (const [id, citations] of personCitations) {
      const sources = new Map<string, SourceCitation>();
      for (const { fact, source, page } of citations) {
        const pointer = pointerId(source.text.trim());
        const record = pointer ? sourceRecords.get(pointer) : { title: source };
        const repository = trimmedText(record?.repository);
        const repositoryPointer = repository && pointerId(repository);
        const citation = {
          title: trimmedText(record?.title),
          author: trimmedText(record?.author),
          publisher: trimmedText(record?.publisher),
          repository: repositoryPointer ? trimmedText(repositoryNames.get(repositoryPointer)) : repository,
          page: trimmedText(page),
        };
        if (Object.values(citation).some(Boolean)) sources.set(JSON.stringify([fact, citation]), { fact, ...citation });
      }
      if (sources.size && result.individuals[id]) result.individuals[id].sources = [...sources.values()];
    }

    return result;
  },

  /**
   * Validate GEDCOM file content
   */
  validateGedcom(content: string): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    // Check for required header
    if (!content.includes('0 HEAD')) {
      errors.push('Missing GEDCOM header (0 HEAD)');
    }

    // Check for trailer
    if (!content.includes('0 TRLR')) {
      errors.push('Missing GEDCOM trailer (0 TRLR)');
    }

    // Check for at least one individual
    if (!content.includes('INDI')) {
      errors.push('No individual records found');
    }

    // Try to parse to check for structural errors
    const parsed = this.parseGedcom(content);
    const individualCount = Object.keys(parsed.individuals).length;
    const familyCount = Object.keys(parsed.families).length;

    if (individualCount === 0) {
      errors.push('No valid individual records could be parsed');
    }

    return {
      valid: errors.length === 0,
      errors
    };
  },

  /**
   * Import GEDCOM file and create a new database.
   * The first individual is the home person. PostgreSQL, when configured,
   * stores the tree under a gedcom id namespace scoped to this database.
   */
  async importGedcom(
    content: string,
    dbName: string,
    replace = false,
  ): Promise<{ dbId: string; personCount: number; rootId: string }> {
    const gedcom = this.parseGedcom(content);

    // Create database from GEDCOM data
    const db: Database = {};

    // First pass: Create all persons
    for (const [gedId, gedPerson] of Object.entries(gedcom.individuals)) {
      const personId = gedId.replace(/^I/, '');
      const person = this.gedcomToPerson(gedPerson);
      db[personId] = person;
    }

    // Second pass: Resolve family relationships
    for (const family of Object.values(gedcom.families)) {
      const childIds = family.childIds || [];

      for (const childId of childIds) {
        const child = db[childId];
        if (!child) continue;

        if (family.husbandId && db[family.husbandId]) {
          child.parents[0] = family.husbandId;
        }
        if (family.wifeId && db[family.wifeId]) {
          child.parents[1] = family.wifeId;
        }
      }

      // Add children to parents
      if (family.husbandId && db[family.husbandId]) {
        db[family.husbandId].children = db[family.husbandId].children || [];
        db[family.husbandId].children.push(...childIds.filter(id => db[id]));
      }
      if (family.wifeId && db[family.wifeId]) {
        db[family.wifeId].children = db[family.wifeId].children || [];
        db[family.wifeId].children.push(...childIds.filter(id => db[id]));
      }

      // Add spouses
      if (family.husbandId && family.wifeId) {
        if (db[family.husbandId]) {
          db[family.husbandId].spouses = db[family.husbandId].spouses || [];
          if (!db[family.husbandId].spouses!.includes(family.wifeId)) {
            db[family.husbandId].spouses!.push(family.wifeId);
          }
        }
        if (db[family.wifeId]) {
          db[family.wifeId].spouses = db[family.wifeId].spouses || [];
          if (!db[family.wifeId].spouses!.includes(family.husbandId)) {
            db[family.wifeId].spouses!.push(family.husbandId);
          }
        }
      }
    }

    // Integer-like xrefs sort numerically in object key order, so read the file
    // instead of Object.keys when choosing the home person.
    const homeId = content.match(/^0\s+@([^@]+)@\s+INDI/m)?.[1].replace(/^I/, '');
    if (!homeId || !db[homeId]) throw new Error('No individual records found');

    // Save database
    const dbId = dbName.toLowerCase().replace(/[^a-z0-9]/g, '-');
    const dbPath = resolveInside(DATA_DIR, `db-${dbId}.json`);
    const usePostgres = postgresWriter.isConfigured();
    if (!replace && (fs.existsSync(dbPath) || (usePostgres && await postgresWriter.databaseExists(dbId)))) {
      throw existingTreeError(dbId);
    }

    try {
      // Exclusive creation also protects against another import creating the file during the DB check.
      fs.writeFileSync(dbPath, JSON.stringify(db, null, 2), { flag: replace ? 'w' : 'wx' });
    } catch (error) {
      if (!replace && (error as NodeJS.ErrnoException).code === 'EEXIST') throw existingTreeError(dbId);
      throw error;
    }

    const rebuilt = usePostgres
      ? await postgresWriter.rebuildDatabase({
        rootExternalId: homeId,
        database: db,
        databaseId: dbId,
        source: 'gedcom',
      })
      : null;

    return {
      dbId,
      personCount: Object.keys(db).length,
      rootId: rebuilt?.rootPersonId ?? homeId,
    };
  },

  /**
   * Convert a GEDCOM person to our Person format
   */
  gedcomToPerson(gedPerson: GedcomPerson): Person {
    const person: Person = {
      name: gedPerson.name || 'Unknown',
      lifespan: '',
      living: false,
      parents: [],
      children: []
    };

    // Gender
    if (gedPerson.gender) {
      person.gender = gedPerson.gender === 'M' ? 'male' :
        gedPerson.gender === 'F' ? 'female' : 'unknown';
    }

    // Birth
    if (gedPerson.birth) {
      person.birth = {
        date: gedPerson.birth.date,
        place: gedPerson.birth.place
      };
    }

    // Death
    if (gedPerson.death) {
      person.death = {
        date: gedPerson.death.date,
        place: gedPerson.death.place
      };
    }

    // Burial
    if (gedPerson.burial) {
      person.burial = {
        date: gedPerson.burial.date,
        place: gedPerson.burial.place
      };
    }

    if (gedPerson.aliases) person.aliases = gedPerson.aliases;
    if (gedPerson.occupations) {
      person.occupations = gedPerson.occupations;
      person.occupation = gedPerson.occupations[0];
    }

    // Compute lifespan
    const birthYear = extractYear(gedPerson.birth?.date);
    const deathYear = extractYear(gedPerson.death?.date);
    if (birthYear || deathYear) {
      person.lifespan = `${birthYear || '?'}-${deathYear || ''}`;
    }

    // Location (first available place)
    person.location = person.birth?.place || person.death?.place;

    // Notes as bio
    if (gedPerson.notes) {
      person.bio = gedPerson.notes;
    }
    if (gedPerson.sources) person.sources = gedPerson.sources;

    return person;
  },

};

/**
 * Helper: Save current record to result
 */
function saveCurrentRecord(
  result: GedcomFile,
  record: { type: string; id?: string; data: Record<string, unknown> } | null
): void {
  if (!record || !record.id) return;

  if (record.type === 'INDI') {
    const id = record.id.replace(/^I/, '');
    const name = record.data.name as string || 'Unknown';
    const aliases = [...new Set(record.data.aliases as string[] | undefined)].filter(alias => alias !== name);
    const occupations = record.data.occupations as string[] | undefined;
    result.individuals[id] = {
      id,
      name,
      aliases: aliases.length ? aliases : undefined,
      occupations: occupations && [...new Set(occupations)],
      givenName: record.data.givenName as string,
      surname: record.data.surname as string,
      gender: record.data.gender as 'M' | 'F' | 'U',
      birth: record.data.birth as { date?: string; place?: string },
      death: record.data.death as { date?: string; place?: string },
      burial: record.data.burial as { date?: string; place?: string },
      familyChildIds: record.data.familyChildIds as string[],
      familySpouseIds: record.data.familySpouseIds as string[]
    };
  } else if (record.type === 'FAM') {
    result.families[record.id] = {
      id: record.id,
      husbandId: record.data.husbandId as string,
      wifeId: record.data.wifeId as string,
      childIds: record.data.childIds as string[],
      marriageDate: record.data.marriageDate as string,
      marriagePlace: record.data.marriagePlace as string
    };
  }
}

/**
 * Helper: Build family records from database
 */
function buildFamilyRecords(db: Database): Record<string, GedcomFamily> {
  const families: Record<string, GedcomFamily> = {};
  const parentPairsProcessed = new Set<string>();

  for (const [personId, person] of Object.entries(db)) {
    if (person.parents.length === 0) continue;

    const fatherId = person.parents[0] || undefined;
    const motherId = person.parents[1] || undefined;

    // Create unique key for parent pair
    const pairKey = `${fatherId || ''}_${motherId || ''}`;
    if (!parentPairsProcessed.has(pairKey) && (fatherId || motherId)) {
      const famId = `F${Object.keys(families).length + 1}`;
      families[famId] = {
        id: famId,
        husbandId: fatherId,
        wifeId: motherId,
        childIds: []
      };
      parentPairsProcessed.add(pairKey);
    }

    // Find the family and add this person as a child
    for (const family of Object.values(families)) {
      if (family.husbandId === fatherId && family.wifeId === motherId) {
        family.childIds = family.childIds || [];
        family.childIds.push(personId);
        break;
      }
    }
  }

  return families;
}

/**
 * Helper: Format date for GEDCOM
 */
function formatGedcomDate(date: Date): string {
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
}

/** Helper: GEDCOM values end at the line break */
function singleLine(value: string): string {
  return value.split(LINE_BREAK).filter(Boolean).join(' ');
}

/** Helper: NAME record with its given/surname parts */
function nameLines(name: string): string[] {
  // Slashes delimit the surname, so a stored name must not add its own
  const { given, surname } = parseNameParts(name.replace(/\//g, ' '));
  const lines = [`1 NAME ${given || ''} /${surname || ''}/`];
  if (given) lines.push(`2 GIVN ${given}`);
  if (surname) lines.push(`2 SURN ${surname}`);
  return lines;
}

/** Helper: a line with CONT for line breaks and CONC for long text. GEDCOM allows 255 characters per line. */
function textLines(level: number, tag: string, text: string, maxLength = 240): string[] {
  return text.split(LINE_BREAK).flatMap((paragraph, i) =>
    splitLongText(paragraph, maxLength).map((chunk, j) => {
      const prefix = j > 0 ? `${level + 1} CONC` : i > 0 ? `${level + 1} CONT` : `${level} ${tag}`;
      return chunk ? `${prefix} ${chunk}` : prefix;
    }),
  );
}

/** Helper: id in a value such as `@S1@`, which points to another record */
function pointerId(value: string): string | undefined {
  return value.match(/^@([^@]+)@$/)?.[1];
}

/** Helper: collected text, or undefined when it is blank */
function trimmedText(text: LongText | undefined): string | undefined {
  return text?.text.trim() || undefined;
}

/** Helper: writes citations and collects the source and repository records they point to */
function createSourceWriter() {
  const records: string[] = [];
  const sourceIds = new Map<string, string>();
  const repositoryIds = new Map<string, string>();

  const repositoryId = (name: string): string => {
    const known = repositoryIds.get(name);
    if (known) return known;
    const id = `R${repositoryIds.size + 1}`;
    repositoryIds.set(name, id);
    records.push(`0 @${id}@ REPO`, ...textLines(1, 'NAME', name));
    return id;
  };

  const sourceId = ({ title, author, publisher, repository }: SourceCitation): string => {
    const key = JSON.stringify([title, author, publisher, repository]);
    const known = sourceIds.get(key);
    if (known) return known;
    const id = `S${sourceIds.size + 1}`;
    sourceIds.set(key, id);
    const repositoryLine = repository ? [`1 REPO @${repositoryId(repository)}@`] : [];
    records.push(
      `0 @${id}@ SOUR`,
      ...(title ? textLines(1, 'TITL', title) : []),
      ...(author ? textLines(1, 'AUTH', author) : []),
      ...(publisher ? textLines(1, 'PUBL', publisher) : []),
      ...repositoryLine,
    );
    return id;
  };

  return {
    records,
    cite: (level: number, source: SourceCitation): string[] => [
      `${level} SOUR @${sourceId(source)}@`,
      ...(source.page ? textLines(level + 1, 'PAGE', source.page) : []),
    ],
  };
}

/**
 * Helper: Parse name into given/surname parts
 */
function parseNameParts(name: string): { given?: string; surname?: string } {
  if (!name) return {};

  // Try to split on last space for "Given Surname" format
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return { surname: parts[0] };
  }

  return {
    given: parts.slice(0, -1).join(' '),
    surname: parts[parts.length - 1]
  };
}

/**
 * Helper: Extract year from date string
 */
function extractYear(date: string | undefined): string | undefined {
  if (!date) return undefined;

  // Handle BC dates
  const bcMatch = date.match(/(\d+)\s*BC/i);
  if (bcMatch) return `-${bcMatch[1]}`;

  // Handle regular years
  const yearMatch = date.match(/(\d{4})/);
  return yearMatch?.[1];
}

/**
 * Helper: Sanitize ID for GEDCOM
 */
function sanitizeId(id: string): string {
  return id.replace(/[^A-Za-z0-9-]/g, '_');
}

/**
 * Helper: Split a line into chunks that concatenate back to it.
 * Breaks inside a word, because many readers drop spaces at either end of a CONC.
 */
function splitLongText(text: string, maxLength: number): string[] {
  const result: string[] = [];
  let remaining = text;

  while (remaining.length > maxLength) {
    // With the `u` flag a surrogate pair is one character, so no pattern splits it
    const findBreak = (neighbours: RegExp) => {
      for (let i = maxLength; i > 0; i--) {
        if (neighbours.test(remaining.slice(i - 1, i + 1))) return i;
      }
      return undefined;
    };
    // Without a break inside a word, leave the space before the break rather than after it
    const breakPoint = findBreak(/^\S\S$/u) ?? findBreak(/^\s\S$/u) ?? maxLength;

    result.push(remaining.slice(0, breakPoint));
    remaining = remaining.slice(breakPoint);
  }

  result.push(remaining);
  return result;
}

import { ulid } from '../utils/ulid.ts';
import type {
  VerificationDecision, VerificationDecisionInput, VerificationGeneration, VerificationItem, VerificationOverview,
  VerificationSavedDecision, VerificationSubject,
} from '@fsf/shared';
import { postgresService } from '../db/postgres.service.ts';
import { createPostgresDatabase, type PostgresStore } from './postgres-database.ts';

type Transaction = Parameters<Parameters<PostgresStore['transaction']>[0]>[0];
type Tree = { dbId: string; rootId: string };
type QueueRow = { personId: string; parentId: string | null; decided: boolean };
type DecisionRow = Omit<VerificationSavedDecision, 'subject' | 'decidedAt'> & {
  personId: string;
  parentId: string | null;
  decidedAt: Date;
};
const cursorFor = (row: QueueRow) => JSON.stringify([row.personId, row.parentId]);
const subjectFor = (personId: string, parentId: string | null): VerificationSubject => parentId === null
  ? { subjectType: 'person', personId }
  : { subjectType: 'parent_edge', personId, parentId };

export class VerificationError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function createVerificationService(store: PostgresStore = postgresService) {
  async function resolveTree(id: string, db: PostgresStore): Promise<Tree> {
    const dbId = await createPostgresDatabase(db).resolveDbId(id);
    const tree = await db.queryOne<Tree>(
      'SELECT db_id AS "dbId", root_id AS "rootId" FROM database_info WHERE db_id = @dbId AND root_id IS NOT NULL',
      { dbId },
    );
    if (!tree) throw new VerificationError('This tree must be indexed in PostgreSQL before it can be verified.', 404);
    return tree;
  }

  async function* generations(tx: Transaction, { dbId, rootId }: Tree) {
    const visited = new Set([rootId]);
    let frontier = [rootId];
    for (let generation = 0; frontier.length; generation++) {
      const rows = await tx.queryAll<QueueRow>(
        `WITH subjects AS (
           SELECT person_id, NULL::text AS parent_id, 0 AS role_order
           FROM unnest(@frontier::text[]) AS ids(person_id)
           UNION ALL
           SELECT pe.child_id, pe.parent_id,
             CASE pe.parent_role WHEN 'father' THEN 1 WHEN 'mother' THEN 2 ELSE 3 END
           FROM parent_edge pe
           JOIN database_membership dm ON dm.db_id = @dbId AND dm.person_id = pe.parent_id
           WHERE pe.child_id = ANY(@frontier::text[])
         )
         SELECT s.person_id AS "personId", s.parent_id AS "parentId",
           d.decision_id IS NOT NULL AS decided
         FROM subjects s
         LEFT JOIN review_decision d ON d.db_id = @dbId AND d.person_id = s.person_id
           AND d.subject_type = CASE WHEN s.parent_id IS NULL THEN 'person' ELSE 'parent_edge' END
           AND COALESCE(d.parent_id, '') = COALESCE(s.parent_id, '')
         ORDER BY s.person_id, s.role_order, s.parent_id`,
        { dbId, frontier },
      );
      yield { generation, rows };
      frontier = [];
      for (const { parentId } of rows) {
        if (parentId === null || visited.has(parentId)) continue;
        visited.add(parentId);
        frontier.push(parentId);
      }
    }
  }

  // A rebuild may replace edges and membership together. Use one snapshot for
  // traversal and context, and expand each person only at their shortest depth.
  const readTree = <T>(id: string, read: (db: PostgresStore, tree: Tree) => Promise<T>) =>
    store.transaction(async tx => {
      await tx.run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const db = { ...store, ...tx };
      return read(db, await resolveTree(id, db));
    });

  async function buildItem(db: PostgresStore, tree: Tree, row: QueueRow, generation: number): Promise<VerificationItem> {
    const { personId, parentId } = row;
    const subject = subjectFor(personId, parentId);
    const personIds = parentId === null || parentId === personId ? [personId] : [personId, parentId];
    const [person, other] = await createPostgresDatabase(db).getPersonsBatch(personIds);
    const relatives = await db.queryAll<VerificationItem['relatives'][number]>(
        `SELECT DISTINCT p.person_id AS id, p.display_name AS name, r.relationship
         FROM (
           SELECT parent_id AS id, 'parent' AS relationship FROM parent_edge WHERE child_id = @personId
           UNION ALL SELECT child_id, 'child' FROM parent_edge WHERE parent_id = @personId
           UNION ALL SELECT person2_id, 'spouse' FROM spouse_edge WHERE person1_id = @personId
           UNION ALL SELECT person1_id, 'spouse' FROM spouse_edge WHERE person2_id = @personId
         ) r JOIN person_effective p ON p.person_id = r.id
         JOIN database_membership dm ON dm.db_id = @dbId AND dm.person_id = r.id
         ORDER BY r.relationship, p.display_name, p.person_id`, { dbId: tree.dbId, personId },
    );
    const issues = await db.queryAll<VerificationItem['issues'][number]>(
        `SELECT i.issue_id AS "issueId", i.person_id AS "personId", i.severity, i.description
         FROM audit_issue i JOIN audit_run r ON r.run_id = i.run_id
         WHERE r.db_id = @dbId AND i.person_id = ANY(@personIds::text[]) AND i.status = 'open'
         ORDER BY i.created_at DESC, i.issue_id`, { dbId: tree.dbId, personIds },
    );
    return { subject, generation, cursor: cursorFor(row), person, parent: parentId === personId ? person : other, relatives, issues };
  }

  function readQueue(id: string, after: string | undefined, includeItem: boolean, includeProgress: boolean) {
    return readTree(id, async (db, tree): Promise<VerificationOverview> => {
      let first: { row: QueueRow; generation: number } | undefined;
      let candidate: typeof first;
      let reachedCursor = !after;
      const progress: VerificationGeneration[] = [];
      for await (const { generation, rows } of generations(db, tree)) {
        if (includeProgress) {
          progress.push({ generation, decided: rows.filter(row => row.decided).length, total: rows.length });
        }
        if (!includeItem || candidate) continue;
        for (const row of rows) {
          if (!row.decided) {
            if (reachedCursor) {
              candidate = { row, generation };
              break;
            }
            first ??= { row, generation };
          }
          if (!reachedCursor && cursorFor(row) === after) reachedCursor = true;
        }
        if (candidate && !includeProgress) break;
      }
      // If re-indexing removed the skip anchor, resume at the first undecided item.
      const selected = candidate ?? (reachedCursor ? undefined : first);
      return {
        item: selected ? await buildItem(db, tree, selected.row, selected.generation) : null,
        progress,
      };
    });
  }

  return {
    async next(id: string, after?: string) {
      return (await readQueue(id, after, true, false)).item;
    },
    overview: (id: string, after?: string) => readQueue(id, after, true, true),
    async progress(id: string) {
      return (await readQueue(id, undefined, false, true)).progress;
    },

    listDecisions(id: string, decision: VerificationDecision): Promise<VerificationSavedDecision[]> {
      return readTree(id, async (db, { dbId }) => {
        // Read saved decisions even if a rebuild removed a parent link or tree membership.
        const rows = await db.queryAll<DecisionRow>(
          `SELECT d.decision_id AS "decisionId", d.person_id AS "personId", d.parent_id AS "parentId",
             p.display_name AS "personName", parent.display_name AS "parentName",
             d.decision, d.note, d.decided_at AS "decidedAt"
           FROM review_decision d
           JOIN person_effective p ON p.person_id = d.person_id
           LEFT JOIN person_effective parent ON parent.person_id = d.parent_id
           WHERE d.db_id = @dbId AND d.decision = @decision
           ORDER BY d.decided_at DESC, d.decision_id DESC
           LIMIT 500`, { dbId, decision },
        );
        return rows.map(({ personId, parentId, decidedAt, ...row }) => ({
          ...row, subject: subjectFor(personId, parentId), decidedAt: decidedAt.toISOString(),
        }));
      });
    },

    async decide(id: string, input: VerificationDecisionInput) {
      const tree = await resolveTree(id, store);
      const result = await store.run(
        `WITH RECURSIVE ancestors(person_id) AS (
           SELECT root_id FROM database_info WHERE db_id = @dbId
           UNION
           SELECT pe.parent_id FROM ancestors a
           JOIN parent_edge pe ON pe.child_id = a.person_id
           JOIN database_membership dm ON dm.db_id = @dbId AND dm.person_id = pe.parent_id
         )
         INSERT INTO review_decision (decision_id, db_id, subject_type, person_id, parent_id, decision, note)
         SELECT @decisionId, @dbId, @subjectType, a.person_id, @parentId, @decision, @note
         FROM ancestors a WHERE a.person_id = @personId
           AND (@parentId::text IS NULL OR EXISTS (
             SELECT 1 FROM parent_edge pe
             JOIN database_membership dm ON dm.db_id = @dbId AND dm.person_id = pe.parent_id
             WHERE pe.child_id = a.person_id AND pe.parent_id = @parentId
           ))
         ON CONFLICT (db_id, subject_type, person_id, COALESCE(parent_id, '')) DO UPDATE
         SET decision = EXCLUDED.decision, note = EXCLUDED.note, decided_at = CURRENT_TIMESTAMP`,
        { ...tree, ...input, parentId: input.parentId ?? null, note: input.note ?? null, decisionId: ulid() },
      );
      if (!result.rowCount) throw new VerificationError('This subject is no longer in the verification queue.', 404);
    },

    async clear(id: string, subject: VerificationSubject) {
      const { dbId } = await resolveTree(id, store);
      await store.run(
        `DELETE FROM review_decision WHERE db_id = @dbId AND subject_type = @subjectType
         AND person_id = @personId AND COALESCE(parent_id, '') = COALESCE(@parentId, '')`,
        { dbId, ...subject, parentId: subject.parentId ?? null },
      );
    },
  };
}

import { DatabaseSync } from 'node:sqlite';

type SqlValue = null | string | number | bigint | Uint8Array;
type SqlParams = Record<string, SqlValue> | readonly SqlValue[];
interface RunResult { changes: number }

function normalizeParams(params: readonly unknown[]): SqlParams | undefined {
  if (params.length === 0) return undefined;
  const normalize = (value: unknown): SqlValue => value === undefined ? null
    : typeof value === 'boolean' ? Number(value) : value as SqlValue;
  const [first] = params;
  if (params.length === 1 && first !== null && typeof first === 'object' && !Array.isArray(first) && !(first instanceof Uint8Array)) {
    return Object.fromEntries(Object.entries(first as Record<string, unknown>).map(([name, value]) => [
      name.replace(/^[\$:@]/, ''), normalize(value),
    ])) as Record<string, SqlValue>;
  }
  return params.map(normalize);
}

/** Small in-memory SQLite adapter for route integration tests; production uses PostgreSQL. */
export class SqliteTestDatabase {
  private readonly raw: DatabaseSync;

  constructor() {
    this.raw = new DatabaseSync(':memory:');
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  prepare(sql: string) {
    const all = (...params: unknown[]): Array<Record<string, unknown>> => {
      const statement = this.raw.prepare(sql);
      const normalized = normalizeParams(params);
      return (normalized === undefined
        ? statement.all()
        : Array.isArray(normalized)
          ? statement.all(...normalized as SqlValue[])
          : statement.all(normalized as Record<string, SqlValue>)) as Array<Record<string, unknown>>;
    };
    const run = (...params: unknown[]): RunResult => {
      const statement = this.raw.prepare(sql);
      const normalized = normalizeParams(params);
      const result = normalized === undefined ? statement.run()
        : Array.isArray(normalized) ? statement.run(...normalized)
          : statement.run(normalized as Record<string, SqlValue>);
      return { changes: Number(result.changes) };
    };
    return {
      all,
      get: (...params: unknown[]) => all(...params)[0],
      run,
    };
  }

  close(): void {
    this.raw.close();
  }
}

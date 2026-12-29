import { describe, expect, it } from 'vitest';
import { SqliteTestDatabase } from '../../utils/sqliteTestDatabase.js';

describe('SQLite test database adapter', () => {
  it('converts undefined and booleans to SQLite-compatible values', () => {
    const db = new SqliteTestDatabase();
    db.exec('CREATE TABLE sample (value TEXT, enabled INTEGER)');
    db.prepare('INSERT INTO sample (value, enabled) VALUES (?, ?)').run(undefined, true);
    db.prepare('INSERT INTO sample (value, enabled) VALUES (@value, @enabled)').run({ value: 'yes', enabled: false });
    expect(db.prepare('SELECT value, enabled FROM sample ORDER BY rowid').all()).toEqual([
      { value: null, enabled: 1 }, { value: 'yes', enabled: 0 },
    ]);
    db.close();
  });
});

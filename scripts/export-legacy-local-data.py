#!/usr/bin/env python3
"""Read supported local metadata tables from a legacy SQLite snapshot as JSON."""

import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

TABLES = (
    'person', 'external_identity', 'database_info', 'database_membership', 'vital_event',
    'claim', 'local_override', 'favorite', 'discovery_dismissed', 'blob', 'media',
    'description', 'provider_mapping', 'place_geocode', 'unusual_death_keyword',
    'parent_edge', 'spouse_edge',
)


# Keep the columns used for identity reconciliation and local-data transfer.
PROJECTIONS = {
    'person': ('person_id', 'display_name', 'birth_name', 'gender', 'living', 'bio',
               'is_unusual_death', 'created_at', 'updated_at'),
    'external_identity': ('person_id', 'source', 'external_id', 'url', 'confidence', 'last_seen_at'),
    'database_info': ('db_id', 'root_id', 'root_name', 'source_provider', 'max_generations',
                      'is_sample', 'created_at', 'updated_at'),
    'database_membership': ('db_id', 'person_id', 'is_root', 'generation'),
}
OVERRIDABLE = {'vital_event': 'id', 'claim': 'claim_id'}


def rows_for(source, table, tables, identities_only):
    if table not in tables:
        return ()
    if identities_only:
        return source.execute(
            "SELECT person_id, external_id FROM external_identity WHERE source = 'familysearch'"
        )
    columns = '*'
    if table in PROJECTIONS:
        available = {row['name'] for row in source.execute(f'PRAGMA table_info("{table}")')}
        selected = [column for column in PROJECTIONS[table] if column in available]
        if selected:
            if table == 'person' and 'bio' in selected and 'external_identity' in tables:
                # Rebuilt FamilySearch people do not need their potentially large legacy biographies.
                selected[selected.index('bio')] = """CASE WHEN EXISTS (
                    SELECT 1 FROM external_identity WHERE external_identity.person_id = person.person_id
                    AND source = 'familysearch'
                ) THEN NULL ELSE bio END AS bio"""
            columns = ', '.join(selected)

    query = f'SELECT {columns} FROM "{table}"'
    if table in ('parent_edge', 'spouse_edge'):
        query += " WHERE source IS NOT 'familysearch'"
    elif table in OVERRIDABLE:
        query += " WHERE source = 'local'"
        if 'local_override' in tables:
            key = OVERRIDABLE[table]
            # The importer indexes both keys as strings. Compare the exact textual
            # representation so an edit for e.g. '041' stays an orphan of row 41.
            query += f"""
                OR CAST("{key}" AS TEXT) COLLATE BINARY IN (
                    SELECT CAST(entity_id AS TEXT) FROM local_override WHERE entity_type = ?
                )
            """
            return source.execute(query, (table,))
    return source.execute(query)


def main() -> None:
    identities_only = sys.argv[2:] == ['--familysearch-identities']
    if len(sys.argv) != 2 and not identities_only:
        raise SystemExit('Usage: export-legacy-local-data.py <snapshot.db> [--familysearch-identities]')
    uri = Path(sys.argv[1]).resolve(strict=True).as_uri() + '?mode=ro'
    with closing(sqlite3.connect(uri, uri=True)) as source:
        source.row_factory = sqlite3.Row
        source.execute('PRAGMA query_only = ON')
        source.execute('PRAGMA trusted_schema = OFF')
        source.execute('BEGIN')
        tables = {
            row['name']
            for row in source.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        }
        if 'person' not in tables:
            raise SystemExit('The source is not a SparseTree SQLite database.')

        export_tables = ('external_identity',) if identities_only else TABLES
        # Emit rows as SQLite yields them so the exporter does not build a second
        # copy of the snapshot in memory.
        sys.stdout.write('{')
        for table_index, table in enumerate(export_tables):
            if table_index:
                sys.stdout.write(',')
            sys.stdout.write(f'"{table}":[')
            rows = rows_for(source, table, tables, identities_only)
            for row_index, row in enumerate(rows):
                if row_index:
                    sys.stdout.write(',')
                sys.stdout.write(json.dumps(dict(row), separators=(',', ':')))
            sys.stdout.write(']')
        sys.stdout.write('}\n')


if __name__ == '__main__':
    try:
        main()
    except (OSError, sqlite3.Error) as error:
        raise SystemExit(str(error)) from None

// An in-memory Postgres (PGlite) for the tests and for developing without the real database.
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { useSql } from './songs.js';

export async function useMemoryDb() {
  const db = await PGlite.create({ extensions: { pg_trgm } });
  useSql(async (strings, ...values) => (await db.query(strings.reduce((q, s, i) => `${q}$${i}${s}`), values)).rows);
  return db;
}

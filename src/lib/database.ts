import { Pool } from 'pg';

const globalForDb = globalThis as unknown as { pool?: Pool };
const connectionString = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/pti_telegram';

function createPool() {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000 });
  // An idle connection that the database closes (a Postgres restart or a
  // network drop) is reported here. Without a listener Node treats it as an
  // unhandled 'error' event and the whole service exits. The pool has already
  // discarded the broken connection and opens a new one on the next query.
  pool.on('error', error => {
    console.error('Database connection lost; the pool will reconnect:', error.message);
  });
  return pool;
}

export const db = globalForDb.pool ?? createPool();
if (process.env.NODE_ENV !== 'production') globalForDb.pool = db;

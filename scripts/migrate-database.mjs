import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const migrationDir = path.join(process.cwd(), 'database', 'migrations');
const connectionString = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/pti_telegram';
const connectAttempts = Number(process.env.MIGRATE_CONNECT_ATTEMPTS ?? 10);

if (!existsSync(migrationDir)) throw new Error(`Migration directory not found: ${migrationDir}`);

// The database can be briefly unreachable while it restarts. Wait for it
// instead of failing the start, which would put the service in a crash loop.
async function connect(attempt = 1) {
  const candidate = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  // A connection the server closes mid-run is reported as an 'error' event;
  // the query in flight rejects too, so logging is all that is needed here.
  candidate.on('error', error => console.error('Database connection error during migration:', error.message));
  try {
    await candidate.connect();
    return candidate;
  } catch (error) {
    await candidate.end().catch(() => undefined);
    // Wrong credentials or a missing database will not fix themselves.
    const permanent = ['28P01', '28000', '3D000'].includes(error?.code);
    if (permanent || attempt >= connectAttempts) throw error;
    const delay = Math.min(15_000, 2_000 * attempt);
    console.warn(`Could not reach the database (attempt ${attempt} of ${connectAttempts}): ${error?.code ?? error?.message ?? 'connection failed'}. Retrying in ${delay / 1000}s.`);
    await new Promise(resolve => setTimeout(resolve, delay));
    return connect(attempt + 1);
  }
}

const client = await connect();
try {
  await client.query("select set_config('app.pti_time_zone', $1, false)", [process.env.PTI_TIME_ZONE || 'America/New_York']);
  await client.query("select pg_advisory_lock(hashtext('pti_database_migrations'))");
  await client.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  for (const name of readdirSync(migrationDir).filter(file => file.endsWith('.sql')).sort()) {
    const applied = await client.query('select 1 from schema_migrations where name=$1', [name]);
    if (applied.rowCount) continue;
    await client.query('begin');
    try {
      await client.query(readFileSync(path.join(migrationDir, name), 'utf8'));
      await client.query('insert into schema_migrations(name) values($1)', [name]);
      await client.query('commit');
      console.info(`Applied migration: ${name}`);
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  }
  console.info('Database migrations are up to date.');
} finally {
  await client.query("select pg_advisory_unlock(hashtext('pti_database_migrations'))").catch(() => undefined);
  await client.end();
}

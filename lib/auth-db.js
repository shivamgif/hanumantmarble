import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from '@neondatabase/serverless';

// Next.js HMR caches
let databaseInstance = globalThis._authDatabaseInstance || null;

function getDatabaseUrl() {
  return String(process.env.DATABASE_URL || '').trim();
}

export function getAuthDatabase() {
  if (databaseInstance || !getDatabaseUrl()) {
    return databaseInstance;
  }

  const pool = new Pool({ connectionString: getDatabaseUrl() });
  // Neon drops idle connections; without a listener that 'error' kills the process.
  pool.on('error', (error) => console.error('[auth-db] idle connection error:', error.message));

  databaseInstance = {
    db: new Kysely({
      dialect: new PostgresDialect({ pool }),
    }),
    type: 'postgres',
  };

  globalThis._authDatabaseInstance = databaseInstance;

  return databaseInstance;
}

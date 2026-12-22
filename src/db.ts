import pg from 'pg';

const local = 'postgres://jobs:jobs@127.0.0.1:5433/jobs'; // matches compose.yaml

export function createPool(overrides: pg.PoolConfig = {}) {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL ?? local,
    connectionTimeoutMillis: 5000,
    ...overrides,
  });
  // Without this, a dropped idle connection (database restart) crashes Node.
  pool.on('error', (err) => console.error('idle database connection lost:', err.message));
  return pool;
}

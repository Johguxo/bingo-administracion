import pg from 'pg';

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error(
    '\n[bingo] Falta la variable DATABASE_URL.\n' +
      'Copia .env.example a .env y pega la URL de tu PostgreSQL de Railway,\n' +
      'o expórtala antes de arrancar:  export DATABASE_URL="postgresql://..."\n'
  );
  process.exit(1);
}

// SSL: Railway (host remoto) lo requiere; en localhost lo desactivamos.
function resolveSsl() {
  const mode = (process.env.PGSSL || '').toLowerCase();
  if (mode === 'disable') return false;
  if (mode === 'require') return { rejectUnauthorized: false };
  const isLocal = /@(localhost|127\.0\.0\.1)/.test(connectionString);
  return isLocal ? false : { rejectUnauthorized: false };
}

export const pool = new Pool({
  connectionString,
  ssl: resolveSsl(),
  max: 10,
  idleTimeoutMillis: 30_000,
});

pool.on('error', (err) => {
  console.error('[bingo] Error inesperado en el pool de PostgreSQL:', err.message);
});

export function query(text, params) {
  return pool.query(text, params);
}

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

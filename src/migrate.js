import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pool } from './db.js';
import { hashPassword } from './auth.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function migrate() {
  const sql = await readFile(join(__dirname, 'schema.sql'), 'utf8');
  console.log('[bingo] Aplicando esquema en PostgreSQL...');
  await pool.query(sql);

  // Admin inicial (solo si no existe ninguno).
  const { rows: admins } = await pool.query(`SELECT 1 FROM usuarios WHERE rol = 'admin' LIMIT 1`);
  if (admins.length === 0) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    const password = process.env.ADMIN_PASSWORD || 'admin123';
    await pool.query(
      `INSERT INTO usuarios (nombre, rol, username, password_hash) VALUES ($1, 'admin', $2, $3)`,
      ['Administrador', username, hashPassword(password)]
    );
    console.log(`[bingo] ✓ Admin inicial creado → usuario: "${username}" / contraseña: "${password}"`);
    if (!process.env.ADMIN_PASSWORD) console.log('         ⚠ Cambia esta contraseña cuanto antes (define ADMIN_PASSWORD).');
  }

  // Bingo inicial (solo si no existe ninguno).
  const { rows: bingos } = await pool.query(`SELECT 1 FROM bingos LIMIT 1`);
  if (bingos.length === 0) {
    await pool.query(
      `INSERT INTO bingos (nombre, fecha, precio) VALUES ($1, CURRENT_DATE, 5.00)`,
      ['Bingo Parroquial']
    );
    console.log('[bingo] ✓ Bingo inicial creado.');
  }

  console.log('[bingo] ✓ Migración completa.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('[bingo] ✗ Falló la migración:', err.message);
  process.exit(1);
});

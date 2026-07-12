import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { query, withTransaction } from './db.js';
import { hashPassword, verifyPassword, hmacCodigo, newToken, hashToken } from './auth.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());

const METODOS = [
  { id: 'yape', label: 'Yape', color: '#7A2A90' },
  { id: 'efectivo', label: 'Efectivo', color: '#1B9E5A' },
  { id: 'transferencia', label: 'Transfer.', color: '#2D6FE0' },
];
const METODOS_VALIDOS = new Set(METODOS.map((m) => m.id));

// ----- Utilidades ------------------------------------------------------------
function wrap(handler) {
  return (req, res) => {
    handler(req, res).catch((err) => {
      console.error('[bingo] API error:', err);
      if (!res.headersSent) res.status(500).json({ error: 'Error interno del servidor.' });
    });
  };
}

// Límite simple de intentos de login (en memoria) para frenar fuerza bruta.
const intentos = new Map();
function loginPermitido(clave) {
  const ahora = Date.now();
  const reg = intentos.get(clave) || { n: 0, t: ahora };
  if (ahora - reg.t > 15 * 60_000) { reg.n = 0; reg.t = ahora; }
  return reg.n < 10;
}
function registrarIntento(clave, ok) {
  const ahora = Date.now();
  if (ok) { intentos.delete(clave); return; }
  const reg = intentos.get(clave) || { n: 0, t: ahora };
  reg.n += 1; reg.t = reg.t || ahora;
  intentos.set(clave, reg);
}

async function crearSesion(usuarioId) {
  const token = newToken();
  await query('INSERT INTO sesiones (token_hash, usuario_id) VALUES ($1, $2)', [hashToken(token), usuarioId]);
  return token;
}

function userPublic(u) {
  return { id: u.id, nombre: u.nombre, rol: u.rol, username: u.username || null };
}

// ----- Middlewares de auth ---------------------------------------------------
async function attachUser(req, _res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (token) {
    const { rows } = await query(
      `SELECT u.* FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
        WHERE s.token_hash = $1 AND u.activo = true`,
      [hashToken(token)]
    );
    if (rows[0]) {
      req.user = rows[0];
      query('UPDATE sesiones SET last_seen = now() WHERE token_hash = $1', [hashToken(token)]).catch(() => {});
    }
  }
  next();
}
app.use((req, res, next) => attachUser(req, res, next).catch(next));

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'No autenticado.' });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'No autenticado.' });
  if (req.user.rol !== 'admin') return res.status(403).json({ error: 'Requiere rol administrador.' });
  next();
}

// ============================================================================
//  AUTENTICACIÓN
// ============================================================================
app.post(
  '/api/auth/login-admin',
  wrap(async (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const clave = 'admin:' + (req.ip || '') + ':' + username;
    if (!loginPermitido(clave)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });

    const { rows } = await query(
      `SELECT * FROM usuarios WHERE username = $1 AND rol = 'admin' AND activo = true`,
      [username]
    );
    const u = rows[0];
    const ok = u && verifyPassword(password, u.password_hash);
    registrarIntento(clave, ok);
    if (!ok) return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });

    const token = await crearSesion(u.id);
    res.json({ token, user: userPublic(u) });
  })
);

app.post(
  '/api/auth/login-vendedor',
  wrap(async (req, res) => {
    const codigo = String(req.body?.codigo || '').trim();
    const clave = 'vend:' + (req.ip || '');
    if (!loginPermitido(clave)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    if (!codigo) return res.status(400).json({ error: 'Ingresa tu código.' });

    const { rows } = await query(
      `SELECT * FROM usuarios WHERE codigo_hash = $1 AND rol = 'vendedor' AND activo = true`,
      [hmacCodigo(codigo)]
    );
    const u = rows[0];
    registrarIntento(clave, !!u);
    if (!u) return res.status(401).json({ error: 'Código no válido.' });

    const token = await crearSesion(u.id);
    res.json({ token, user: userPublic(u) });
  })
);

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: userPublic(req.user) }));

app.post(
  '/api/auth/logout',
  wrap(async (req, res) => {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (token) await query('DELETE FROM sesiones WHERE token_hash = $1', [hashToken(token)]);
    res.json({ ok: true });
  })
);

// ============================================================================
//  BINGOS
// ============================================================================
app.get(
  '/api/bingos',
  requireAuth,
  wrap(async (req, res) => {
    // El vendedor solo ve su bingo asignado (aunque esté cerrado, para mostrar el nombre).
    const esVendedor = req.user.rol !== 'admin';
    if (esVendedor && req.user.bingo_id == null) return res.json({ bingos: [] });
    const { rows } = await query(
      `SELECT b.id, b.nombre, b.fecha, b.precio, b.card_min, b.card_max, b.estado,
              COUNT(v.id) FILTER (WHERE v.status = 'activa') AS vendidos
         FROM bingos b
         LEFT JOIN ventas v ON v.bingo_id = b.id
        ${esVendedor ? `WHERE b.id = $1` : ''}
        GROUP BY b.id
        ORDER BY b.created_at DESC`,
      esVendedor ? [req.user.bingo_id] : []
    );
    res.json({
      bingos: rows.map((b) => ({
        id: Number(b.id), nombre: b.nombre, fecha: b.fecha, precio: Number(b.precio),
        min: Number(b.card_min), max: Number(b.card_max), estado: b.estado,
        vendidos: Number(b.vendidos), total: Number(b.card_max) - Number(b.card_min) + 1,
      })),
    });
  })
);

app.post(
  '/api/bingos',
  requireAdmin,
  wrap(async (req, res) => {
    const nombre = String(req.body?.nombre || '').trim();
    const precio = Number(req.body?.precio);
    const min = Number(req.body?.min);
    const max = Number(req.body?.max);
    const fecha = req.body?.fecha || null;
    if (!nombre) return res.status(400).json({ error: 'El bingo necesita un nombre.' });
    if (!Number.isFinite(precio) || precio < 0) return res.status(400).json({ error: 'Precio inválido.' });
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min)
      return res.status(400).json({ error: 'Rango de cartones inválido.' });

    const { rows } = await query(
      `INSERT INTO bingos (nombre, fecha, precio, card_min, card_max)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [nombre, fecha, precio, min, max]
    );
    res.status(201).json({ id: Number(rows[0].id) });
  })
);

app.patch(
  '/api/bingos/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bingo inválido.' });
    const campos = [];
    const valores = [];
    const set = (col, val) => { valores.push(val); campos.push(`${col} = $${valores.length}`); };

    if (req.body?.nombre != null) set('nombre', String(req.body.nombre).trim());
    if (req.body?.precio != null) {
      const p = Number(req.body.precio);
      if (!Number.isFinite(p) || p < 0) return res.status(400).json({ error: 'Precio inválido.' });
      set('precio', p);
    }
    if (req.body?.estado != null) {
      if (!['activo', 'cerrado'].includes(req.body.estado)) return res.status(400).json({ error: 'Estado inválido.' });
      set('estado', req.body.estado);
    }
    if (req.body?.fecha !== undefined) set('fecha', req.body.fecha || null);
    if (!campos.length) return res.status(400).json({ error: 'Nada que actualizar.' });

    valores.push(id);
    const { rowCount } = await query(`UPDATE bingos SET ${campos.join(', ')} WHERE id = $${valores.length}`, valores);
    if (!rowCount) return res.status(404).json({ error: 'Bingo no encontrado.' });
    res.json({ ok: true });
  })
);

// Reiniciar un bingo: anula todas sus ventas activas.
app.post(
  '/api/bingos/:id/reset',
  requireAdmin,
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bingo inválido.' });
    const { rowCount } = await query(
      `UPDATE ventas SET status = 'anulada', voided_at = now(), anulada_por = $1
         WHERE bingo_id = $2 AND status = 'activa'`,
      [req.user.id, id]
    );
    res.json({ anuladas: rowCount });
  })
);

// ============================================================================
//  GRUPOS / ZONAS (por bingo — solo admin)
// ============================================================================
app.post(
  '/api/zonas',
  requireAdmin,
  wrap(async (req, res) => {
    const bingoId = Number(req.body?.bingo);
    const nombre = String(req.body?.nombre || '').trim();
    if (!Number.isInteger(bingoId)) return res.status(400).json({ error: 'Bingo inválido.' });
    if (!nombre) return res.status(400).json({ error: 'La zona necesita un nombre.' });
    const { rows: b } = await query('SELECT 1 FROM bingos WHERE id = $1', [bingoId]);
    if (!b.length) return res.status(404).json({ error: 'Bingo no encontrado.' });
    try {
      const { rows } = await query(
        `INSERT INTO bingo_zonas (bingo_id, nombre) VALUES ($1, $2) RETURNING id`,
        [bingoId, nombre]
      );
      res.status(201).json({ id: Number(rows[0].id) });
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'Esa zona ya existe en este bingo.' });
      throw e;
    }
  })
);

// Asignar (zona = id) o quitar (zona = null) la zona de un conjunto de cartones.
app.post(
  '/api/zonas/asignar',
  requireAdmin,
  wrap(async (req, res) => {
    const bingoId = Number(req.body?.bingo);
    if (!Number.isInteger(bingoId)) return res.status(400).json({ error: 'Bingo inválido.' });
    const { rows: bRows } = await query('SELECT * FROM bingos WHERE id = $1', [bingoId]);
    const bingo = bRows[0];
    if (!bingo) return res.status(404).json({ error: 'Bingo no encontrado.' });

    const cards = Array.isArray(req.body?.cards) ? req.body.cards : [];
    const nums = [...new Set(cards.map(Number))].filter(
      (n) => Number.isInteger(n) && n >= bingo.card_min && n <= bingo.card_max
    );
    if (!nums.length) return res.status(400).json({ error: 'Ningún cartón es válido para este bingo.' });

    if (req.body?.zona == null) {
      const { rowCount } = await query(
        `DELETE FROM tarjeta_zonas WHERE bingo_id = $1 AND card_number = ANY($2::int[])`,
        [bingoId, nums]
      );
      return res.json({ quitados: rowCount, asignados: 0 });
    }

    const zonaId = Number(req.body.zona);
    if (!Number.isInteger(zonaId)) return res.status(400).json({ error: 'Zona inválida.' });
    const { rows: z } = await query('SELECT 1 FROM bingo_zonas WHERE id = $1 AND bingo_id = $2', [zonaId, bingoId]);
    if (!z.length) return res.status(404).json({ error: 'Esa zona no pertenece a este bingo.' });

    const { rowCount } = await query(
      `INSERT INTO tarjeta_zonas (bingo_id, card_number, zona_id)
         SELECT $1, unnest($2::int[]), $3
         ON CONFLICT (bingo_id, card_number) DO UPDATE SET zona_id = EXCLUDED.zona_id`,
      [bingoId, nums, zonaId]
    );
    res.json({ asignados: rowCount, quitados: 0 });
  })
);

// ============================================================================
//  USUARIOS (gestión — solo admin)
// ============================================================================
app.get(
  '/api/usuarios',
  requireAdmin,
  wrap(async (_req, res) => {
    const { rows } = await query(
      `SELECT u.id, u.nombre, u.rol, u.username, u.activo, u.created_at, u.bingo_id,
              b.nombre AS bingo_nombre,
              COUNT(v.id) FILTER (WHERE v.status = 'activa') AS ventas
         FROM usuarios u
         LEFT JOIN bingos b ON b.id = u.bingo_id
         LEFT JOIN ventas v ON v.vendedor_id = u.id
        GROUP BY u.id, b.nombre
        ORDER BY u.rol, u.nombre`
    );
    res.json({
      usuarios: rows.map((u) => ({
        id: Number(u.id), nombre: u.nombre, rol: u.rol, username: u.username,
        activo: u.activo, ventas: Number(u.ventas),
        bingoId: u.bingo_id == null ? null : Number(u.bingo_id),
        bingoNombre: u.bingo_nombre || null,
      })),
    });
  })
);

app.post(
  '/api/usuarios',
  requireAdmin,
  wrap(async (req, res) => {
    const rol = req.body?.rol === 'admin' ? 'admin' : 'vendedor';
    const nombre = String(req.body?.nombre || '').trim();
    if (!nombre) return res.status(400).json({ error: 'El usuario necesita un nombre.' });

    if (rol === 'vendedor') {
      const codigo = String(req.body?.codigo || '').trim();
      if (codigo.length < 4) return res.status(400).json({ error: 'El código debe tener al menos 4 caracteres.' });
      let bingoId = null;
      if (req.body?.bingo != null && req.body.bingo !== '') {
        bingoId = Number(req.body.bingo);
        if (!Number.isInteger(bingoId)) return res.status(400).json({ error: 'Bingo inválido.' });
        const { rows: b } = await query('SELECT 1 FROM bingos WHERE id = $1', [bingoId]);
        if (!b.length) return res.status(400).json({ error: 'Ese bingo no existe.' });
      }
      try {
        const { rows } = await query(
          `INSERT INTO usuarios (nombre, rol, codigo_hash, bingo_id) VALUES ($1, 'vendedor', $2, $3) RETURNING id`,
          [nombre, hmacCodigo(codigo), bingoId]
        );
        return res.status(201).json({ id: Number(rows[0].id) });
      } catch (e) {
        if (e.code === '23505') return res.status(409).json({ error: 'Ese código ya está en uso.' });
        throw e;
      }
    } else {
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      if (!username) return res.status(400).json({ error: 'El admin necesita un usuario.' });
      if (password.length < 6) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
      try {
        const { rows } = await query(
          `INSERT INTO usuarios (nombre, rol, username, password_hash) VALUES ($1, 'admin', $2, $3) RETURNING id`,
          [nombre, username, hashPassword(password)]
        );
        return res.status(201).json({ id: Number(rows[0].id) });
      } catch (e) {
        if (e.code === '23505') return res.status(409).json({ error: 'Ese usuario ya existe.' });
        throw e;
      }
    }
  })
);

app.patch(
  '/api/usuarios/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Usuario inválido.' });
    const { rows: targetRows } = await query('SELECT * FROM usuarios WHERE id = $1', [id]);
    const target = targetRows[0];
    if (!target) return res.status(404).json({ error: 'Usuario no encontrado.' });

    const campos = [];
    const valores = [];
    const set = (col, val) => { valores.push(val); campos.push(`${col} = $${valores.length}`); };

    if (req.body?.nombre != null) set('nombre', String(req.body.nombre).trim());
    if (req.body?.activo != null) {
      if (target.id === req.user.id && req.body.activo === false)
        return res.status(400).json({ error: 'No puedes desactivar tu propia cuenta.' });
      set('activo', !!req.body.activo);
    }
    if (req.body?.codigo) {
      if (target.rol !== 'vendedor') return res.status(400).json({ error: 'Solo los vendedores usan código.' });
      if (String(req.body.codigo).trim().length < 4) return res.status(400).json({ error: 'Código muy corto.' });
      set('codigo_hash', hmacCodigo(String(req.body.codigo).trim()));
    }
    if (req.body?.password) {
      if (target.rol !== 'admin') return res.status(400).json({ error: 'Solo los admin usan contraseña.' });
      if (String(req.body.password).length < 6) return res.status(400).json({ error: 'Contraseña muy corta.' });
      set('password_hash', hashPassword(String(req.body.password)));
    }
    if (req.body?.bingo !== undefined) {
      if (target.rol !== 'vendedor') return res.status(400).json({ error: 'Solo los vendedores se asocian a un bingo.' });
      if (req.body.bingo === null || req.body.bingo === '') {
        set('bingo_id', null);
      } else {
        const bingoId = Number(req.body.bingo);
        if (!Number.isInteger(bingoId)) return res.status(400).json({ error: 'Bingo inválido.' });
        const { rows: b } = await query('SELECT 1 FROM bingos WHERE id = $1', [bingoId]);
        if (!b.length) return res.status(400).json({ error: 'Ese bingo no existe.' });
        set('bingo_id', bingoId);
      }
    }
    if (!campos.length) return res.status(400).json({ error: 'Nada que actualizar.' });

    valores.push(id);
    try {
      await query(`UPDATE usuarios SET ${campos.join(', ')} WHERE id = $${valores.length}`, valores);
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'Ese código ya está en uso.' });
      throw e;
    }
    // Al cambiar credenciales o desactivar, cerramos sus sesiones.
    if (req.body?.codigo || req.body?.password || req.body?.activo === false)
      await query('DELETE FROM sesiones WHERE usuario_id = $1', [id]);
    res.json({ ok: true });
  })
);

// ============================================================================
//  OPERACIÓN (caja) — vendedor y admin
// ============================================================================
const SIN_BINGO = 'Aún no tienes un bingo asignado. Pide al administrador que te asigne uno.';

async function getBingo(req) {
  // El vendedor opera únicamente sobre su bingo asignado; se ignora ?bingo / body.bingo.
  if (req.user.rol === 'vendedor') {
    if (req.user.bingo_id == null) return null;
    const { rows } = await query('SELECT * FROM bingos WHERE id = $1', [req.user.bingo_id]);
    return rows[0] || null;
  }
  const id = Number(req.query.bingo || req.body?.bingo);
  if (Number.isInteger(id)) {
    const { rows } = await query('SELECT * FROM bingos WHERE id = $1', [id]);
    return rows[0] || null;
  }
  const { rows } = await query(`SELECT * FROM bingos WHERE estado = 'activo' ORDER BY created_at DESC LIMIT 1`);
  return rows[0] || null;
}

app.get(
  '/api/state',
  requireAuth,
  wrap(async (req, res) => {
    const bingo = await getBingo(req);
    if (!bingo) {
      const msg = req.user.rol === 'vendedor' && req.user.bingo_id == null ? SIN_BINGO : 'No hay ningún bingo disponible.';
      return res.status(404).json({ error: msg });
    }

    const [{ rows: zonaRows }, { rows: asigRows }, { rows: ventaRows }] = await Promise.all([
      query('SELECT id, nombre FROM bingo_zonas WHERE bingo_id = $1 ORDER BY orden, nombre', [bingo.id]),
      query('SELECT card_number, zona_id FROM tarjeta_zonas WHERE bingo_id = $1', [bingo.id]),
      query(
        `SELECT v.card_number, v.metodo, v.precio, v.created_at, u.nombre AS vendedor
           FROM ventas v LEFT JOIN usuarios u ON u.id = v.vendedor_id
          WHERE v.bingo_id = $1 AND v.status = 'activa'`,
        [bingo.id]
      ),
    ]);

    const ventas = {};
    for (const v of ventaRows) {
      ventas[v.card_number] = {
        metodo: v.metodo, precio: Number(v.precio),
        fecha: new Date(v.created_at).getTime(), vendedor: v.vendedor || '—',
      };
    }
    const asignaciones = {};
    for (const a of asigRows) asignaciones[a.card_number] = Number(a.zona_id);

    res.json({
      bingo: {
        id: Number(bingo.id), nombre: bingo.nombre, precio: Number(bingo.precio),
        min: Number(bingo.card_min), max: Number(bingo.card_max), estado: bingo.estado,
      },
      zonas: zonaRows.map((z) => ({ id: Number(z.id), nombre: z.nombre })),
      asignaciones,
      metodos: METODOS,
      ventas,
    });
  })
);

app.post(
  '/api/ventas',
  requireAuth,
  wrap(async (req, res) => {
    const bingo = await getBingo(req);
    if (!bingo) {
      const msg = req.user.rol === 'vendedor' && req.user.bingo_id == null ? SIN_BINGO : 'Bingo no encontrado.';
      return res.status(404).json({ error: msg });
    }
    if (bingo.estado !== 'activo') return res.status(400).json({ error: 'El bingo está cerrado.' });

    const { cards, metodo } = req.body || {};
    if (!Array.isArray(cards) || cards.length === 0) return res.status(400).json({ error: 'Envía al menos un cartón.' });
    if (!METODOS_VALIDOS.has(metodo)) return res.status(400).json({ error: 'Método de pago inválido.' });

    const nums = [...new Set(cards.map(Number))].filter(
      (n) => Number.isInteger(n) && n >= bingo.card_min && n <= bingo.card_max
    );
    if (!nums.length) return res.status(400).json({ error: 'Ningún cartón es válido para este bingo.' });

    const insertados = await withTransaction(async (client) => {
      const out = [];
      for (const n of nums) {
        const { rows } = await client.query(
          `INSERT INTO ventas (bingo_id, card_number, metodo, precio, vendedor_id)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (bingo_id, card_number) WHERE status = 'activa' DO NOTHING
             RETURNING card_number`,
          [bingo.id, n, metodo, bingo.precio, req.user.id]
        );
        if (rows.length) out.push(n);
      }
      return out;
    });

    res.status(201).json({
      registrados: insertados,
      omitidos: nums.filter((n) => !insertados.includes(n)),
      total: insertados.length * Number(bingo.precio),
      precio: Number(bingo.precio),
      vendedor: req.user.nombre,
    });
  })
);

app.delete(
  '/api/ventas/:bingo/:card',
  requireAuth,
  wrap(async (req, res) => {
    const bingoId = Number(req.params.bingo);
    const card = Number(req.params.card);
    if (!Number.isInteger(bingoId) || !Number.isInteger(card))
      return res.status(400).json({ error: 'Parámetros inválidos.' });
    if (req.user.rol === 'vendedor' && Number(req.user.bingo_id) !== bingoId)
      return res.status(403).json({ error: 'No puedes anular ventas de otro bingo.' });
    const { rowCount } = await query(
      `UPDATE ventas SET status = 'anulada', voided_at = now(), anulada_por = $1
         WHERE bingo_id = $2 AND card_number = $3 AND status = 'activa'`,
      [req.user.id, bingoId, card]
    );
    if (!rowCount) return res.status(404).json({ error: 'No hay venta activa para ese cartón.' });
    res.json({ anulado: card });
  })
);

app.get('/health', (_req, res) => res.json({ ok: true }));

// ----- Estáticos -------------------------------------------------------------
app.use(express.static(join(__dirname, '..', 'public')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`[bingo] Servidor escuchando en http://localhost:${PORT}`));

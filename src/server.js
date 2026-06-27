import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { query, withTransaction } from './db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());

const METODOS_VALIDOS = new Set(['yape', 'efectivo', 'transferencia']);

// ---- Helpers ----------------------------------------------------------------

async function getConfig() {
  const { rows } = await query('SELECT precio, card_min, card_max FROM config WHERE id = 1');
  const c = rows[0] || { precio: 5, card_min: 3450, card_max: 5450 };
  return {
    precio: Number(c.precio),
    min: Number(c.card_min),
    max: Number(c.card_max),
  };
}

function wrap(handler) {
  return (req, res) => {
    handler(req, res).catch((err) => {
      console.error('[bingo] API error:', err);
      res.status(500).json({ error: 'Error interno del servidor.' });
    });
  };
}

// ---- API --------------------------------------------------------------------

// Estado completo: config, zonas y mapa de ventas activas { num: {metodo, zona, fecha} }.
app.get(
  '/api/state',
  wrap(async (_req, res) => {
    const config = await getConfig();
    const [{ rows: zonaRows }, { rows: ventaRows }] = await Promise.all([
      query('SELECT nombre FROM zonas ORDER BY orden, nombre'),
      query(
        `SELECT card_number, metodo, zona, precio, created_at
           FROM ventas WHERE status = 'activa'`
      ),
    ]);

    const ventas = {};
    for (const v of ventaRows) {
      ventas[v.card_number] = {
        metodo: v.metodo,
        zona: v.zona,
        precio: Number(v.precio),
        fecha: new Date(v.created_at).getTime(),
      };
    }

    res.json({
      config,
      zonas: zonaRows.map((z) => z.nombre),
      metodos: [
        { id: 'yape', label: 'Yape', color: '#7A2A90' },
        { id: 'efectivo', label: 'Efectivo', color: '#1B9E5A' },
        { id: 'transferencia', label: 'Transfer.', color: '#2D6FE0' },
      ],
      ventas,
    });
  })
);

// Registrar una venta para uno o varios cartones.
app.post(
  '/api/ventas',
  wrap(async (req, res) => {
    const { cards, metodo, zona } = req.body || {};

    if (!Array.isArray(cards) || cards.length === 0) {
      return res.status(400).json({ error: 'Envía al menos un cartón.' });
    }
    if (!METODOS_VALIDOS.has(metodo)) {
      return res.status(400).json({ error: 'Método de pago inválido.' });
    }

    const config = await getConfig();
    const grupo = typeof zona === 'string' && zona.trim() ? zona.trim() : 'Sin asignar';

    // Normaliza, valida rango y deduplica.
    const nums = [...new Set(cards.map(Number))].filter(
      (n) => Number.isInteger(n) && n >= config.min && n <= config.max
    );
    if (nums.length === 0) {
      return res.status(400).json({ error: 'Ningún cartón es válido para el rango actual.' });
    }

    const result = await withTransaction(async (client) => {
      const insertados = [];
      for (const n of nums) {
        // ON CONFLICT con el índice parcial: si ya hay venta activa, no inserta.
        const { rows } = await client.query(
          `INSERT INTO ventas (card_number, metodo, zona, precio)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (card_number) WHERE status = 'activa' DO NOTHING
             RETURNING card_number`,
          [n, metodo, grupo, config.precio]
        );
        if (rows.length) insertados.push(n);
      }
      return insertados;
    });

    res.status(201).json({
      registrados: result,
      omitidos: nums.filter((n) => !result.includes(n)),
      total: result.length * config.precio,
      precio: config.precio,
    });
  })
);

// Anular la venta activa de un cartón (soft-delete).
app.delete(
  '/api/ventas/:card',
  wrap(async (req, res) => {
    const card = Number(req.params.card);
    if (!Number.isInteger(card)) {
      return res.status(400).json({ error: 'Número de cartón inválido.' });
    }
    const { rowCount } = await query(
      `UPDATE ventas SET status = 'anulada', voided_at = now()
         WHERE card_number = $1 AND status = 'activa'`,
      [card]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: 'No hay venta activa para ese cartón.' });
    }
    res.json({ anulado: card });
  })
);

// Actualizar configuración (precio).
app.put(
  '/api/config',
  wrap(async (req, res) => {
    const precio = Number(req.body?.precio);
    if (!Number.isFinite(precio) || precio < 0) {
      return res.status(400).json({ error: 'Precio inválido.' });
    }
    await query('UPDATE config SET precio = $1 WHERE id = 1', [precio]);
    res.json(await getConfig());
  })
);

// Reiniciar el bingo: anula todas las ventas activas (conserva auditoría).
app.post(
  '/api/reset',
  wrap(async (_req, res) => {
    const { rowCount } = await query(
      `UPDATE ventas SET status = 'anulada', voided_at = now() WHERE status = 'activa'`
    );
    res.json({ anuladas: rowCount });
  })
);

// Healthcheck para Railway.
app.get('/health', (_req, res) => res.json({ ok: true }));

// ---- Estáticos --------------------------------------------------------------
app.use(express.static(join(__dirname, '..', 'public')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`[bingo] Servidor escuchando en http://localhost:${PORT}`);
});

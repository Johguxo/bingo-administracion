-- ============================================================
--  Bingo Parroquial · esquema de base de datos (PostgreSQL)
-- ============================================================

-- Configuracion global del bingo (una sola fila).
CREATE TABLE IF NOT EXISTS config (
  id        SMALLINT     PRIMARY KEY DEFAULT 1,
  precio    NUMERIC(10,2) NOT NULL DEFAULT 5.00 CHECK (precio >= 0),
  card_min  INTEGER       NOT NULL DEFAULT 3450,
  card_max  INTEGER       NOT NULL DEFAULT 5450,
  CONSTRAINT config_single_row CHECK (id = 1),
  CONSTRAINT config_rango_valido CHECK (card_max >= card_min)
);

INSERT INTO config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Catalogo de grupos / zonas (editable a futuro).
CREATE TABLE IF NOT EXISTS zonas (
  nombre TEXT PRIMARY KEY,
  orden  SMALLINT NOT NULL DEFAULT 0
);

INSERT INTO zonas (nombre, orden) VALUES
  ('Sin asignar', 0),
  ('Zona Centro', 1),
  ('Zona Norte', 2),
  ('Zona Sur', 3),
  ('Grupo Juvenil', 4),
  ('Coro Parroquial', 5),
  ('Catequesis', 6),
  ('Pastoral Social', 7)
ON CONFLICT (nombre) DO NOTHING;

-- Ventas de cartones. Cada fila es una venta con su precio "congelado".
-- Anular una venta no borra el registro: cambia status a 'anulada' (auditoria).
CREATE TABLE IF NOT EXISTS ventas (
  id           BIGSERIAL    PRIMARY KEY,
  card_number  INTEGER      NOT NULL,
  metodo       TEXT         NOT NULL CHECK (metodo IN ('yape', 'efectivo', 'transferencia')),
  zona         TEXT         NOT NULL DEFAULT 'Sin asignar',
  precio       NUMERIC(10,2) NOT NULL CHECK (precio >= 0),
  status       TEXT         NOT NULL DEFAULT 'activa' CHECK (status IN ('activa', 'anulada')),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  voided_at    TIMESTAMPTZ
);

-- Solo puede existir UNA venta activa por numero de carton.
-- (Permite re-vender un carton despues de anularlo.)
CREATE UNIQUE INDEX IF NOT EXISTS ventas_carton_activo
  ON ventas (card_number) WHERE status = 'activa';

CREATE INDEX IF NOT EXISTS ventas_status_idx ON ventas (status);
CREATE INDEX IF NOT EXISTS ventas_metodo_idx ON ventas (metodo);
CREATE INDEX IF NOT EXISTS ventas_zona_idx   ON ventas (zona);

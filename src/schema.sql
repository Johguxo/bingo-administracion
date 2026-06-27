-- ============================================================
--  Bingo Parroquial · esquema de base de datos (PostgreSQL)
--  Roles (admin / vendedor), múltiples bingos y trazabilidad.
-- ============================================================

-- Usuarios del sistema.
--   admin    -> entra con username + password (password_hash, scrypt)
--   vendedor -> entra con un código de ingreso (codigo_hash, HMAC)
CREATE TABLE IF NOT EXISTS usuarios (
  id            BIGSERIAL   PRIMARY KEY,
  nombre        TEXT        NOT NULL,
  rol           TEXT        NOT NULL CHECK (rol IN ('admin', 'vendedor')),
  username      TEXT        UNIQUE,            -- solo admin
  password_hash TEXT,                          -- solo admin (scrypt$salt$hash)
  codigo_hash   TEXT        UNIQUE,            -- solo vendedor (HMAC del código)
  activo        BOOLEAN     NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sesiones: se guarda el hash del token, el token plano vive solo en el cliente.
CREATE TABLE IF NOT EXISTS sesiones (
  token_hash  TEXT        PRIMARY KEY,
  usuario_id  BIGINT      NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sesiones_usuario_idx ON sesiones (usuario_id);

-- Cada bingo es un evento independiente con su propio precio y rango de cartones.
CREATE TABLE IF NOT EXISTS bingos (
  id          BIGSERIAL    PRIMARY KEY,
  nombre      TEXT         NOT NULL,
  fecha       DATE,
  precio      NUMERIC(10,2) NOT NULL DEFAULT 5.00 CHECK (precio >= 0),
  card_min    INTEGER      NOT NULL DEFAULT 3450,
  card_max    INTEGER      NOT NULL DEFAULT 5450,
  estado      TEXT         NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'cerrado')),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT bingo_rango_valido CHECK (card_max >= card_min)
);

-- Catálogo de grupos / zonas.
CREATE TABLE IF NOT EXISTS zonas (
  nombre TEXT PRIMARY KEY,
  orden  SMALLINT NOT NULL DEFAULT 0
);
INSERT INTO zonas (nombre, orden) VALUES
  ('Sin asignar', 0), ('Zona Centro', 1), ('Zona Norte', 2), ('Zona Sur', 3),
  ('Grupo Juvenil', 4), ('Coro Parroquial', 5), ('Catequesis', 6), ('Pastoral Social', 7)
ON CONFLICT (nombre) DO NOTHING;

-- Ventas de cartones, enlazadas a un bingo y al vendedor que las registró.
CREATE TABLE IF NOT EXISTS ventas (
  id           BIGSERIAL    PRIMARY KEY,
  bingo_id     BIGINT       NOT NULL REFERENCES bingos(id) ON DELETE CASCADE,
  card_number  INTEGER      NOT NULL,
  metodo       TEXT         NOT NULL CHECK (metodo IN ('yape', 'efectivo', 'transferencia')),
  zona         TEXT         NOT NULL DEFAULT 'Sin asignar',
  precio       NUMERIC(10,2) NOT NULL CHECK (precio >= 0),
  vendedor_id  BIGINT       REFERENCES usuarios(id) ON DELETE SET NULL,
  status       TEXT         NOT NULL DEFAULT 'activa' CHECK (status IN ('activa', 'anulada')),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  anulada_por  BIGINT       REFERENCES usuarios(id) ON DELETE SET NULL,
  voided_at    TIMESTAMPTZ
);

-- Solo una venta activa por (bingo, número de cartón). Permite re-vender tras anular.
CREATE UNIQUE INDEX IF NOT EXISTS ventas_carton_activo
  ON ventas (bingo_id, card_number) WHERE status = 'activa';

CREATE INDEX IF NOT EXISTS ventas_bingo_idx    ON ventas (bingo_id);
CREATE INDEX IF NOT EXISTS ventas_vendedor_idx ON ventas (vendedor_id);
CREATE INDEX IF NOT EXISTS ventas_status_idx   ON ventas (status);

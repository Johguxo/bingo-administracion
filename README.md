# 🎲 Bingo Parroquial — Caja & Administración

App web (mobile-first) para llevar la **contabilidad de bingos**: registrar la venta de
cartones, ver el tablero, anular ventas y consultar estadísticas, con **roles**
(administrador / vendedor), **múltiples bingos** y **trazabilidad** de quién registró
cada venta. Los datos se guardan en **PostgreSQL** (pensado para **Railway**).

Implementa el diseño `Bingo Parroquial.dc.html` de Claude Design, reemplazando el
`localStorage` original por base de datos real, autenticación y administración.

## Roles

- **Administrador** — entra con **usuario + contraseña**. Accede a *Configuración*:
  crea/cierra bingos, edita precios, reinicia un bingo y gestiona usuarios
  (crear vendedores con su código, activar/desactivar, cambiar credenciales).
  También puede usar la caja.
- **Vendedor** — entra solo con un **código de ingreso** que le da el admin. Ve los
  bingos activos y registra ventas. Su sesión queda guardada en el navegador para no
  reingresar a cada rato.

### Cómo funciona el login (seguridad)

El vendedor escribe su código **una sola vez**. El servidor lo valida y devuelve un
**token de sesión** aleatorio que se guarda en `localStorage` — **el código nunca se
guarda en el navegador**. En la base, el código del vendedor se guarda como HMAC y la
contraseña del admin con **scrypt** (hash con salt). Así:

- Puedes **revocar** o cambiarle el código a un vendedor sin afectar a los demás
  (al hacerlo, sus sesiones se cierran automáticamente).
- Cada venta queda enlazada al `vendedor_id` → **trazabilidad** completa (quién vendió,
  quién anuló).
- Hay **límite de intentos** de login para frenar adivinanzas de código/contraseña.

## Modelo de datos

| Tabla      | Para qué sirve |
|------------|----------------|
| `usuarios` | Admins (username + `password_hash` scrypt) y vendedores (`codigo_hash` HMAC). `activo` para revocar. |
| `sesiones` | Token de sesión (se guarda solo su hash). |
| `bingos`   | Cada bingo/evento: nombre, fecha, precio, rango de cartones y estado (`activo`/`cerrado`). |
| `zonas`    | Catálogo de grupos/zonas. |
| `ventas`   | Una fila por venta con **precio congelado**, `metodo`, `zona`, `bingo_id`, `vendedor_id`, `status` (`activa`/`anulada`), `anulada_por`. |

Decisiones para que sirva como contabilidad real:

- **Anular no borra**: cambia `status` a `anulada` y guarda `voided_at`/`anulada_por` → auditoría.
- Índice único parcial sobre `(bingo_id, card_number) WHERE status='activa'` → una sola
  venta activa por cartón en cada bingo, pero se puede re-vender tras anular.
- Cada venta guarda su propio `precio`: cambiar el precio a futuro no altera la
  recaudación histórica.

## Variables de entorno

Copia `.env.example` a `.env` y completa:

| Variable | Descripción |
|----------|-------------|
| `DATABASE_URL` | URL de PostgreSQL (Railway → Postgres → *Connect*). Usa la **Public Network** para local. |
| `SERVER_SECRET` | Secreto para HMAC de códigos y tokens. **Obligatorio en producción.** Genera uno con `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Admin inicial que crea la migración (solo si aún no hay admin). |
| `PORT` | Puerto web (Railway lo inyecta). |

## Correr en local

```bash
cp .env.example .env          # completa DATABASE_URL y SERVER_SECRET
npm install
node --env-file=.env src/migrate.js   # crea tablas + admin inicial + bingo inicial
node --env-file=.env src/server.js     # http://localhost:3000
```

Entra como **Administrador** con el `ADMIN_USERNAME`/`ADMIN_PASSWORD` que pusiste,
crea vendedores con su código, y comparte ese código con cada vendedor.

## Desplegar en Railway

1. Sube el repo a GitHub → en Railway, **New Project → Deploy from GitHub repo**.
2. Agrega un servicio **PostgreSQL** al proyecto.
3. En el servicio de la app, *Variables*:
   - `DATABASE_URL = ${{ Postgres.DATABASE_URL }}`
   - `SERVER_SECRET = <valor aleatorio largo>`
   - `ADMIN_USERNAME` / `ADMIN_PASSWORD`
4. `railway.json` corre `npm run migrate && npm start`; healthcheck en `/health`.

## API REST (resumen)

| Método | Ruta | Auth | Descripción |
|--------|------|------|-------------|
| `POST` | `/api/auth/login-admin` | — | Login admin (`username`, `password`). |
| `POST` | `/api/auth/login-vendedor` | — | Login vendedor (`codigo`). |
| `GET`  | `/api/auth/me` | sesión | Usuario actual. |
| `POST` | `/api/auth/logout` | sesión | Cierra sesión. |
| `GET`  | `/api/bingos` | sesión | Bingos (admin: todos; vendedor: activos). |
| `POST` | `/api/bingos` | admin | Crear bingo. |
| `PATCH`| `/api/bingos/:id` | admin | Editar (precio, estado, nombre, fecha). |
| `POST` | `/api/bingos/:id/reset` | admin | Anular todas las ventas del bingo. |
| `GET`  | `/api/usuarios` | admin | Listar usuarios. |
| `POST` | `/api/usuarios` | admin | Crear vendedor/admin. |
| `PATCH`| `/api/usuarios/:id` | admin | Activar/desactivar, cambiar código/contraseña. |
| `GET`  | `/api/state?bingo=ID` | sesión | Estado del bingo + ventas. |
| `POST` | `/api/ventas` | sesión | Registrar cartones. |
| `DELETE`| `/api/ventas/:bingo/:card` | sesión | Anular venta. |

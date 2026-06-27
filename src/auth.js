import crypto from 'node:crypto';

const SERVER_SECRET = process.env.SERVER_SECRET || 'dev-insecure-secret-cambiame';
if (!process.env.SERVER_SECRET) {
  console.warn(
    '[bingo] ⚠ SERVER_SECRET no está definido; usando uno inseguro de desarrollo.\n' +
      '         Define SERVER_SECRET en producción (Railway) con un valor aleatorio largo.'
  );
}

// ----- Contraseñas de admin (scrypt, con salt por usuario) -------------------
export function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(plain, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const calc = crypto.scryptSync(String(plain), salt, 64);
  const orig = Buffer.from(hash, 'hex');
  return calc.length === orig.length && crypto.timingSafeEqual(calc, orig);
}

// ----- Códigos de vendedor (HMAC determinista para poder buscarlos) ----------
export function hmacCodigo(codigo) {
  return crypto.createHmac('sha256', SERVER_SECRET).update(String(codigo).trim()).digest('hex');
}

// ----- Tokens de sesión ------------------------------------------------------
export function newToken() {
  return crypto.randomBytes(32).toString('hex');
}
export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

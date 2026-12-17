// Ataques al token de sesión (JWT): falsificarlo, modificarlo, reutilizarlo cuando ya no vale.
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { request } = require('../lib/http');

const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

module.exports = {
  id: 'tokens',
  titulo: 'Token de sesión (JWT)',
  async run({ r, proxy, cuentas, tokenFor }) {
    const me = (token, extra = {}) => request(proxy.base, 'GET', '/api/users/me', { token, ...extra });
    const users = (token) => request(proxy.base, 'GET', '/api/users', { token });
    const secret = process.env.JWT_SECRET;
    const socioTok = await tokenFor(cuentas.socio);

    r.status(await me(socioTok), 200, 'Token válido de un socio (control)');
    r.status(await me(undefined), 401, 'Sin token → 401');
    r.status(await request(proxy.base, 'GET', '/api/users/me', { headers: { Authorization: 'Bearer' } }), 401, 'Cabecera "Bearer" vacía → 401');
    r.status(await request(proxy.base, 'GET', '/api/users/me', { headers: { Authorization: `Basic ${socioTok}` } }), 401, 'Token con otro esquema (Basic) → 401');
    r.status(await request(proxy.base, 'GET', `/api/users/me?token=${socioTok}`), 401, 'Token en la URL en vez de en la cabecera → no se acepta');

    // Falsificaciones: quien no conoce JWT_SECRET no puede fabricar un token de admin
    const adminClaims = { id: cuentas.admin.id, rol: 'admin', tv: 0 };
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(adminClaims)}.`;
    r.status(await users(none), 401, 'Token sin firma (alg "none") haciéndose pasar por admin → 401');
    const otherSecret = jwt.sign(adminClaims, crypto.randomBytes(32).toString('hex'), { algorithm: 'HS256', expiresIn: '1h' });
    r.status(await users(otherSecret), 401, 'Token de admin firmado con otra clave → 401');
    const [head, , sig] = socioTok.split('.');
    const tampered = `${head}.${b64({ ...jwt.decode(socioTok), id: cuentas.admin.id, rol: 'admin' })}.${sig}`;
    r.status(await users(tampered), 401, 'Token de socio editado a mano para decir "admin" (firma original) → 401');
    const hs512 = jwt.sign({ id: cuentas.socio.id, rol: 'user', tv: 0 }, secret, { algorithm: 'HS512', expiresIn: '1h' });
    r.status(await me(hs512), 401, 'Token con otro algoritmo (HS512) aunque use la clave buena → 401');
    r.status(await me('x'.repeat(8000)), 401, 'Token basura muy largo → 401 (no error 500)');

    // Tokens bien firmados pero que ya no deben valer (se usa la clave real para fabricarlos)
    const sign = (claims, opts = {}) => jwt.sign(claims, secret, { algorithm: 'HS256', expiresIn: '1h', ...opts });
    const expired = jwt.sign({ id: cuentas.socio.id, rol: 'user', tv: 0, exp: Math.floor(Date.now() / 1000) - 60 }, secret, { algorithm: 'HS256' });
    r.status(await me(expired), 401, 'Token caducado → 401');
    r.status(await me(sign({ id: cuentas.socio.id, rol: 'user' })), 401, 'Token antiguo sin versión de sesión (anterior a la sesión 2) → 401');
    r.status(await me(sign({ id: cuentas.socio.id, rol: 'user', tv: 7 })), 401, 'Token con una versión de sesión que no es la actual → 401');
    r.status(await me(sign({ id: crypto.randomUUID(), rol: 'admin', tv: 0 })), 401, 'Token de una cuenta que ya no existe → 401');
    r.status(await me(sign({ id: "x' or 1=1--", rol: 'admin', tv: 0 })), 401, 'Token con una inyección en el id → 401 (no error 500)');
    r.status(await me(await tokenFor(cuentas.inactivo)), 401, 'Token de una cuenta desactivada → 401');

    // El rol que manda es el de la base de datos, no el que diga el token
    const fakeRole = sign({ id: cuentas.socio.id, rol: 'admin', tv: cuentas.socio.token_version ?? 0 });
    r.status(await users(fakeRole), 403, 'Token de socio que dice "rol: admin" → el servidor usa el rol real (403)');

    // Cambiar la contraseña cierra las demás sesiones
    const acc = cuentas.sesiones;
    const oldTok = await tokenFor(acc);
    const otherDevice = await tokenFor(acc);
    const newPassword = `${acc.password} nueva`;
    const change = await request(proxy.base, 'PATCH', '/api/users/me/password', {
      token: oldTok, body: { contraseñaActual: acc.password, contraseñaNueva: newPassword },
    });
    r.status(change, 200, 'Cambio de contraseña (control)');
    const newTok = change.json?.token;
    const [a, b, c] = [await me(oldTok), await me(otherDevice), await me(newTok)];
    r.check(a.status === 401 && b.status === 401 && c.status === 200,
      'Tras cambiar la contraseña: los tokens anteriores dejan de valer y el nuevo sí',
      `anterior ${a.status}, otro dispositivo ${b.status}, nuevo ${c.status}`);
    acc.password = newPassword;
  },
};

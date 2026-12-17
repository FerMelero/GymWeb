// Ataques de permisos: un socio o la tablet del escáner intentando hacer cosas de admin,
// ver datos de otros, o subirse el rol; y un admin intentando lo que tampoco debe poder hacer.
const crypto = require('node:crypto');
const { request } = require('../lib/http');

module.exports = {
  id: 'permisos',
  titulo: 'Permisos: escalar privilegios y acceder a datos ajenos',
  async run({ r, proxy, cuentas, tokenFor, db }) {
    const call = (method, path, token, body, raw) => request(proxy.base, method, path, { token, body, raw });
    const { socio, socio2, admin, admin2, escaner, inactivo } = cuentas;
    const tSocio = await tokenFor(socio);
    const tEsc = await tokenFor(escaner);
    const tAdmin = await tokenFor(admin);

    // --- Socio intentando usar rutas de admin o de recepción ---
    const adminOnly = [
      ['GET', '/api/users'], ['GET', `/api/users/${socio2.id}`], ['PATCH', `/api/users/${socio2.id}`, { nombre: 'Hackeado' }],
      ['PATCH', `/api/users/${socio2.id}/status`, { activo: false }], ['DELETE', `/api/users/${socio2.id}`, { confirmar: socio2.username }],
      ['GET', '/api/audit'], ['GET', '/api/entries/all'], ['GET', '/api/entries/today'], ['GET', '/api/entries/inside'],
      ['POST', '/api/entries', { qr_code: socio2.qr_code }],
    ];
    const leaks = [];
    for (const [m, p, body] of adminOnly) {
      const res = await call(m, p, tSocio, body);
      if (res.status !== 403) leaks.push(`${m} ${p.replace(/[0-9a-f-]{36}/, ':id')} → ${res.status}`);
    }
    r.check(leaks.length === 0, `Socio llamando a ${adminOnly.length} rutas de admin/recepción: todas 403`, leaks.join(', ') || 'todas 403');

    // --- Socio intentando subirse el rol o tocar campos internos de su cuenta ---
    const escalations = [
      { rol: 'admin' }, { activo: true }, { qr_code: crypto.randomUUID() }, { id: admin.id }, { token_version: 0 },
      { password_hash: '$2b$12$abcdefghijklmnopqrstuuJ8nB2b2.tWv8hJg7qSx7l9GzG8t0a5W' }, { politica_version: 'x' },
      { nombre: 'Ok', rol: 'admin' },
    ];
    const accepted = [];
    for (const body of escalations) {
      const res = await call('PATCH', '/api/users/me', tSocio, body);
      if (res.status !== 400) accepted.push(`${Object.keys(body).join('+')} → ${res.status}`);
    }
    for (const raw of ['{"__proto__":{"rol":"admin"}}', '{"constructor":{"prototype":{"rol":"admin"}}}', '{"nombre":"Prueba","__proto__":{"activo":false}}']) {
      const res = await call('PATCH', '/api/users/me', tSocio, undefined, raw);
      if (res.status !== 400 && res.status !== 200) accepted.push(`${raw.slice(0, 25)} → ${res.status}`);
    }
    const { data: after } = await db.from('users').select('rol, activo, qr_code').eq('id', socio.id).single();
    r.check(accepted.length === 0 && after.rol === 'user' && after.activo === true && after.qr_code === socio.qr_code,
      'Socio intentando cambiarse rol, estado, QR, id o contraseña cifrada desde su perfil (también con __proto__): rechazado',
      accepted.length ? accepted.join(', ') : `rol sigue "${after.rol}", cuenta activa, QR sin cambios`);

    // --- Historial: cada uno solo ve el suyo ---
    const scan = await call('POST', '/api/entries', tEsc, { qr_code: socio2.qr_code });
    r.status(scan, [200, 201], 'Escáner registra la entrada de un socio (control)');
    const mine = await call('GET', '/api/entries', tSocio);
    const foreign = (mine.json?.entries || []).filter((e) => e.user_id !== socio.id).length;
    r.check(mine.status === 200 && foreign === 0, 'Un socio solo recibe su propio historial', `${foreign} entradas de otras personas`);
    const adminMine = await call('GET', '/api/entries', tAdmin);
    r.check((adminMine.json?.entries || []).every((e) => e.user_id === admin.id), 'GET /api/entries da a un admin solo las suyas (el resto, en /all, paginado)');

    // --- Tablet del escáner: solo registrar entradas ---
    const scannerDenied = [];
    for (const [m, p, body] of [['GET', '/api/users'], ['GET', '/api/entries/all'], ['GET', '/api/audit'], ['GET', '/api/entries/today'],
      ['PATCH', '/api/users/me', { nombre: 'Tablet' }], ['PATCH', '/api/users/me/password', { contraseñaActual: escaner.password, contraseñaNueva: 'otra frase muy larga 99' }]]) {
      const res = await call(m, p, tEsc, body);
      if (res.status !== 403) scannerDenied.push(`${m} ${p} → ${res.status}`);
    }
    r.check(scannerDenied.length === 0, 'Tablet del escáner: no puede listar socios, ver historiales, auditoría ni cambiar su cuenta', scannerDenied.join(', ') || 'todas 403');
    r.status(await call('POST', '/api/entries', tEsc, { qr_code: crypto.randomUUID() }), 404, 'QR inventado → 404');
    r.status(await call('POST', '/api/entries', tEsc, { qr_code: inactivo.qr_code }), 403, 'QR de una cuenta desactivada → 403');
    r.status(await call('POST', '/api/entries', tEsc, { qr_code: "' or 1=1--" }), 400, 'QR con una inyección → 400');
    r.status(await call('POST', '/api/entries', tEsc, { qr_code: { $ne: null } }), 400, 'QR como objeto → 400');

    // --- Admin: tampoco puede tocar accesos ni a otros admins ---
    const adminTouches = [];
    for (const body of [{ rol: 'admin' }, { username: 'robada' }, { contraseña: 'nueva frase larga 1' }, { password_hash: 'x' }, { activo: false }, { qr_code: crypto.randomUUID() }]) {
      const res = await call('PATCH', `/api/users/${socio.id}`, tAdmin, body);
      if (res.status !== 400) adminTouches.push(`${Object.keys(body)[0]} → ${res.status}`);
    }
    r.check(adminTouches.length === 0, 'Admin no puede cambiar el rol, usuario, contraseña o QR de un socio', adminTouches.join(', ') || 'todo 400');
    r.status(await call('PATCH', `/api/users/${admin2.id}/status`, tAdmin, { activo: false }), 403, 'Admin no puede desactivar a otro admin');
    r.status(await call('DELETE', `/api/users/${admin2.id}`, tAdmin, { confirmar: admin2.username }), 403, 'Admin no puede borrar a otro admin');
    r.status(await call('PATCH', `/api/users/${admin.id}/status`, tAdmin, { activo: false }), 400, 'Admin no puede desactivarse a sí mismo');
    r.status(await call('DELETE', `/api/users/${socio2.id}`, tAdmin, { confirmar: 'otro_usuario' }), 400, 'Borrar una cuenta exige escribir su usuario exacto');

    // --- Ids raros en la URL ---
    r.status(await call('GET', `/api/users/${crypto.randomUUID()}`, tAdmin), 404, 'Id que no existe → 404');
    r.status(await call('GET', '/api/users/no-es-un-id', tAdmin), [400, 404], 'Id con formato incorrecto → 400 (no error 500)');
    r.status(await call('GET', `/api/users/${encodeURIComponent("1' or '1'='1")}`, tAdmin), [400, 404], 'Id con inyección → 400');

    // --- Datos mínimos: el QR (la llave de entrada) no sale en lo que ve el admin ---
    const list = await call('GET', '/api/users?limit=100', tAdmin);
    const detail = await call('GET', `/api/users/${socio.id}`, tAdmin);
    const listHasQr = (list.json?.users || []).some((u) => 'qr_code' in u || 'password_hash' in u);
    r.check(list.status === 200 && !listHasQr && detail.status === 200 && !('qr_code' in (detail.json?.user || {})),
      'El listado y la ficha de socio que ve el admin no incluyen el QR ni la contraseña cifrada');
  },
};

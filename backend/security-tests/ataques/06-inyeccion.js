// Inyecciones en búsquedas y filtros (PostgREST/Supabase), tipos de datos raros y caracteres peligrosos.
const { request } = require('../lib/http');

module.exports = {
  id: 'inyeccion',
  titulo: 'Inyección en búsquedas, filtros y campos de texto',
  async run({ r, proxy, cuentas, tokenFor, db }) {
    const tAdmin = await tokenFor(cuentas.admin);
    const tSocio = await tokenFor(cuentas.socio);
    const get = (path) => request(proxy.base, 'GET', path, { token: tAdmin });

    // Filtros de la API de Supabase: comas y paréntesis permitirían añadir condiciones propias
    const queries = [
      '/api/users?q=a,rol.eq.admin', '/api/users?q=a)', '/api/users?q=%25', '/api/users?q=*', '/api/users?q=%22x%22',
      '/api/users?q=a%5C', '/api/users?q=' + 'a'.repeat(61), '/api/users?rol=admin,user', '/api/users?rol=admin)',
      '/api/users?page=-1', '/api/users?page=abc', '/api/users?limit=0', '/api/users?limit=1000000000',
      '/api/audit?usuario=a)', '/api/audit?usuario=a,b', '/api/audit?action=drop', "/api/audit?desde=2020-01-01'--",
      '/api/audit?hasta=2020-13-45T00:00', '/api/entries/all?limit=1000000000', '/api/entries/all?page=0',
    ];
    const notRejected = [];
    for (const q of queries) {
      const res = await get(q);
      if (res.status !== 400) notRejected.push(`${q} → ${res.status}`);
    }
    r.check(notRejected.length === 0, `${queries.length} búsquedas/filtros manipulados (comas, paréntesis, comodines, números absurdos): todos 400`, notRejected.join(', ') || 'todos 400');

    const legit = await get(`/api/users?q=${encodeURIComponent(cuentas.socio.email)}`);
    r.check(legit.status === 200 && legit.json?.total === 1, 'Búsqueda legítima por email (con @ y .) sigue funcionando (control)', `total ${legit.json?.total}`);
    const wildcard = await get('/api/users?q=_');
    r.check(wildcard.status === 200, 'El "_" (comodín de SQL LIKE) solo amplía la búsqueda, no salta filtros', `recibido ${wildcard.status}`);

    // Tipos de datos inesperados en el cuerpo
    const patch = (body, raw) => request(proxy.base, 'PATCH', '/api/users/me', { token: tSocio, body, raw });
    const typeBodies = [{ nombre: ['a', 'b'] }, { nombre: { $gt: '' } }, { telefono: 600000000 }, { nombre: null }, { email: true }];
    const typeBad = [];
    for (const body of typeBodies) {
      const res = await patch(body);
      if (res.status !== 400) typeBad.push(`${JSON.stringify(body)} → ${res.status}`);
    }
    r.check(typeBad.length === 0, 'Campos con el tipo equivocado (listas, objetos, números, null) → 400', typeBad.join(', ') || 'todos 400');
    r.status(await patch({ nombre: 'a'.repeat(5000) }), 400, 'Nombre de 5.000 caracteres → 400');

    // Caracteres invisibles o de control
    const ctrl = await patch({ nombre: 'Ana\u0000Admin' });
    r.status(ctrl, 400, 'Nombre con carácter nulo (\\u0000) → 400 (no error 500)');
    const bidi = await patch({ nombre: 'Ana \u202Enimda' });
    r.status(bidi, 400, 'Nombre con carácter que invierte el texto (\\u202E, para disfrazar nombres) → 400');
    const nl = await patch({ direccion: 'Calle 1\r\nX-Inyectada: si' });
    r.status(nl, 400, 'Dirección con saltos de línea ocultos → 400');
    const reg = await request(proxy.base, 'POST', '/api/auth/register', {
      body: { nombre: 'Eva\u0000', username: `${cuentas.socio.username.slice(0, 12)}x`, email: `sectest_ctrl@example.com`, contraseña: 'tres tigres comen fideos', aceptaPolitica: true },
    });
    r.status(reg, 400, 'Registro con caracteres de control en el nombre → 400');

    // Nada de lo anterior ha cambiado la cuenta
    const { data } = await db.from('users').select('nombre, rol').eq('id', cuentas.socio.id).single();
    r.check(data.rol === 'user' && !['\u0000', '\u202E'].some((c) => data.nombre.includes(c)), 'La cuenta atacada sigue intacta', `nombre "${data.nombre}", rol ${data.rol}`);
  },
};

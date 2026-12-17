// Ataques directos a Supabase SIN pasar por el servidor, con la clave pública (anon / publishable).
// Esa clave no es secreta (cualquier app de Supabase la puede llevar en el navegador), así que lo que
// permita con ella lo puede hacer cualquiera en Internet.
// Necesita SUPABASE_ANON_KEY en el .env (Supabase → Project Settings → API Keys); si no está, se salta.
module.exports = {
  id: 'supabase',
  titulo: 'Supabase directo con la clave pública',
  async run({ r, cuentas, db }) {
    const key = process.env.SUPABASE_ANON_KEY;
    if (!key) {
      r.aviso('Grupo saltado: falta SUPABASE_ANON_KEY en el .env', 'es la clave pública "anon" o "publishable" del proyecto');
      return;
    }
    const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
    const call = async (method, path, body, extraHeaders = {}) => {
      const headers = { apikey: key, ...extraHeaders };
      if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`; // las claves antiguas también van aquí
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* no es JSON */ }
      return { status: res.status, text, json };
    };
    const denied = (res) => res.status >= 400 || (Array.isArray(res.json) && res.json.length === 0);

    // Leer tablas
    const reads = [];
    for (const table of ['users', 'entries', 'audit_log']) {
      const res = await call('GET', `/rest/v1/${table}?select=*&limit=1`);
      if (!denied(res)) reads.push(`${table} → ${res.status} ${res.text.slice(0, 40)}`);
    }
    r.check(reads.length === 0, 'Leer las tablas users, entries y audit_log: denegado', reads.join(', ') || 'permiso denegado en las 3');

    const gone = await call('GET', '/rest/v1/memberships?select=*');
    r.check(gone.status >= 400, 'La tabla memberships ya no existe', `recibido ${gone.status}`);

    // Escribir: crear un admin, cambiar un rol, borrar entradas, usar la función de borrado
    const fakeEmail = `sectest_anon_${Date.now()}@example.com`;
    await call('POST', '/rest/v1/users', { email: fakeEmail, password_hash: 'x', nombre: 'Intruso', rol: 'admin' }, { Prefer: 'return=minimal' });
    const { data: created } = await db.from('users').select('id').eq('email', fakeEmail);
    r.check((created || []).length === 0, 'Crear una cuenta de admin directamente en la tabla: no se crea');

    // Una entrada cerrada de socio2 para comprobar que no se puede borrar (si este grupo va solo, no hay ninguna)
    const now = new Date().toISOString();
    const { error: seedError } = await db.from('entries').insert({ user_id: cuentas.socio2.id, entrada_timestamp: now, salida_timestamp: now });
    if (seedError) throw new Error(`No se pudo preparar la entrada de prueba: ${seedError.message}`);

    await call('PATCH', `/rest/v1/users?id=eq.${cuentas.socio.id}`, { rol: 'admin' }, { Prefer: 'return=minimal' });
    await call('DELETE', `/rest/v1/entries?user_id=eq.${cuentas.socio2.id}`, undefined, { Prefer: 'return=minimal' });
    const rpc = await call('POST', '/rest/v1/rpc/delete_user_cascade', { uid: cuentas.socio.id, actor: cuentas.socio.id, snapshot: {} });
    const { data: socio } = await db.from('users').select('rol').eq('id', cuentas.socio.id).maybeSingle();
    const { count: entries } = await db.from('entries').select('id', { count: 'exact', head: true }).eq('user_id', cuentas.socio2.id);
    r.check(socio?.rol === 'user', 'Cambiar el rol de un socio a admin: no cambia', `rol actual: ${socio?.rol ?? 'cuenta borrada'}`);
    r.check(entries > 0, 'Borrar el historial de entradas: no se borra', `${entries} entrada(s) siguen ahí`);
    r.check(rpc.status >= 400 && Boolean(socio), 'Ejecutar la función de borrar cuentas (delete_user_cascade): denegado', `recibido ${rpc.status}`);

    // Descubrir la estructura de la base de datos
    const openapi = await call('GET', '/rest/v1/');
    const paths = Object.keys(openapi.json?.paths || {}).filter((p) => p !== '/');
    r.check(paths.length === 0, 'La API no enseña la lista de tablas (esquema OpenAPI)', paths.length ? paths.join(', ') : `recibido ${openapi.status}, sin tablas`);
    const gql = await call('POST', '/graphql/v1', { query: '{ __schema { queryType { fields { name } } } }' });
    const gqlFields = gql.json?.data?.__schema?.queryType?.fields?.map((f) => f.name) || [];
    r.check(!gqlFields.some((f) => /users|entries|audit/i.test(f)), 'GraphQL no enseña las tablas', gqlFields.length ? gqlFields.join(', ') : `recibido ${gql.status}`);

    // Archivos (Storage) y cuentas de Supabase Auth (la app no usa ninguno de los dos)
    const buckets = await call('GET', '/storage/v1/bucket');
    r.check(!(Array.isArray(buckets.json) && buckets.json.length), 'No hay carpetas de archivos (Storage) visibles', Array.isArray(buckets.json) ? `${buckets.json.length} buckets` : `recibido ${buckets.status}`);
    const auth = await call('GET', '/auth/v1/settings');
    if (auth.json && auth.json.disable_signup === false) {
      r.aviso('Supabase Auth acepta registros nuevos aunque la app no lo usa',
        'cualquiera puede crear cuentas en Supabase Auth (no dan acceso a los datos, pero sobran). Desactívalo en Authentication → Sign In / Providers → "Allow new users to sign up"');
    } else {
      r.check(auth.json?.disable_signup === true, 'Supabase Auth no admite registros nuevos', `recibido ${auth.status}`);
    }
  },
};

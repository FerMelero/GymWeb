// Cuentas de prueba. Se crean directamente en la base de datos (con la clave service_role del .env)
// y se borran al terminar. Todas empiezan por "sectest_" y usan el dominio reservado example.com,
// así que nunca se confunden con socios reales: la limpieza SOLO toca cuentas que cumplen las dos cosas.
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { createClient } = require('@supabase/supabase-js');
const { signSessionToken } = require('../../src/utils/tokens');

const PREFIX = 'sectest_';
const DOMAIN = 'example.com';

// Rol y estado de cada cuenta que usan los ataques
const ACCOUNTS = {
  socio: { rol: 'user' },
  socio2: { rol: 'user' },
  sesiones: { rol: 'user' }, // para cambiar su contraseña sin afectar a las demás pruebas
  inactivo: { rol: 'user', activo: false },
  admin: { rol: 'admin' },
  admin2: { rol: 'admin' },
  escaner: { rol: 'scanner' },
  antiguo: { rol: 'user', cost: 10 }, // contraseña cifrada como antes de la sesión 1
};

function db() {
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const isTestEmail = (email) => typeof email === 'string' && email.startsWith(PREFIX) && email.endsWith(`@${DOMAIN}`);

// Borra lo que haya quedado de ejecuciones anteriores (o de esta)
async function cleanup(client) {
  const { data: users, error } = await client
    .from('users')
    .select('id, username, email')
    .like('username', `${PREFIX.replace('_', '\\_')}%`)
    .like('email', `%@${DOMAIN}`);
  if (error) throw new Error(`No se pudieron buscar las cuentas de prueba: ${error.message}`);

  const ids = (users || []).filter((u) => u.username.startsWith(PREFIX) && isTestEmail(u.email)).map((u) => u.id);
  let deleted = 0;
  if (ids.length) {
    // audit_log guarda los ids como texto y no tiene clave foránea: se borra aparte
    const r1 = await client.from('audit_log').delete().in('actor_id', ids);
    const r2 = await client.from('audit_log').delete().in('target_id', ids);
    const r3 = await client.from('users').delete().in('id', ids).select('id'); // entries se borran en cascada
    for (const r of [r1, r2, r3]) if (r.error) throw new Error(`No se pudieron borrar las cuentas de prueba: ${r.error.message}`);
    deleted = r3.data.length;
  }
  return deleted;
}

async function create(client) {
  const runId = crypto.randomBytes(3).toString('hex');
  const accounts = {};
  const rows = await Promise.all(Object.entries(ACCOUNTS).map(async ([key, cfg]) => {
    // Contraseña aleatoria y fuerte; coste 12 como las cuentas actuales (importa en la prueba de tiempos)
    const password = `${crypto.randomBytes(9).toString('base64url')} pesas ${runId}`;
    const username = `${PREFIX}${key}_${runId}`.slice(0, 20);
    accounts[key] = { key, username, password, email: `${username}@${DOMAIN}` };
    return {
      email: accounts[key].email,
      username,
      nombre: `Prueba seguridad ${key}`,
      password_hash: await bcrypt.hash(password, cfg.cost ?? 12),
      rol: cfg.rol,
      activo: cfg.activo ?? true,
      qr_code: crypto.randomUUID(),
      politica_version: 'pruebas-seguridad',
      politica_aceptada_en: new Date().toISOString(),
    };
  }));

  const { data, error } = await client.from('users').insert(rows).select('id, username, rol, qr_code, token_version');
  if (error) throw new Error(`No se pudieron crear las cuentas de prueba: ${error.message}`);
  for (const row of data) {
    const acc = Object.values(accounts).find((a) => a.username === row.username);
    Object.assign(acc, row);
  }
  return accounts;
}

// Token de sesión válido para una cuenta de prueba, con su token_version actual de la base de datos.
// Así se prueba cada ruta sin pasar por el login (que tiene su propio límite de intentos).
async function tokenFor(client, account) {
  const { data, error } = await client.from('users').select('id, rol, token_version').eq('id', account.id).single();
  if (error) throw new Error(`No se pudo leer la cuenta ${account.username}: ${error.message}`);
  return signSessionToken(data);
}

module.exports = { db, cleanup, create, tokenFor, PREFIX, DOMAIN, isTestEmail };

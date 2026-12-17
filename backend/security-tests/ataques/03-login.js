// Ataques al inicio de sesión: fuerza bruta, saltarse los límites, averiguar qué cuentas existen
// e inyecciones en el usuario o la contraseña.
const { request } = require('../lib/http');
const { PREFIX } = require('../lib/cuentas');

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const login = (srv, identifier, password, opts = {}) =>
  request(srv.base, 'POST', '/api/auth/login', { body: { identifier, password }, ...opts });

module.exports = {
  id: 'login',
  titulo: 'Inicio de sesión: fuerza bruta, enumeración e inyección',
  async run({ r, cuentas, startServer, db }) {
    // --- 1. Fuerza bruta desde una IP, inventando una X-Forwarded-For distinta en cada intento ---
    // Servidor sin proxy delante (TRUST_PROXY=0): la cabecera inventada no debe servir de nada.
    const direct = await startServer({ trustProxy: 0 });
    try {
      let blockedAt = null;
      for (let i = 1; i <= 12 && !blockedAt; i += 1) {
        const res = await login(direct, `${PREFIX}noexiste${i}`, 'loquesea123'); // IP falsa distinta cada vez
        if (res.status === 429) blockedAt = i;
      }
      r.check(blockedAt === 11, 'Fuerza bruta cambiando la IP con X-Forwarded-For: bloqueado tras 10 intentos', blockedAt ? `bloqueado en el intento ${blockedAt}` : 'no se bloqueó en 12 intentos');
    } finally {
      await direct.stop();
    }

    // --- 2. Fuerza bruta contra UNA cuenta desde muchas IPs (servidor con proxy: cada IP cuenta aparte) ---
    const srv = await startServer({ trustProxy: 1 });
    try {
      const victim = cuentas.socio2;
      const fails = [];
      for (let i = 0; i < 10; i += 1) fails.push((await login(srv, victim.username, `incorrecta-${i}-xx`)).status);
      const after = await login(srv, victim.username, victim.password);
      r.check(fails.every((s) => s === 401) && after.status === 429,
        'Fuerza bruta contra una cuenta desde 11 IPs distintas: la cuenta se bloquea 15 min',
        `10 fallos → ${[...new Set(fails)].join('/')}; intento 11 (con la contraseña buena) → ${after.status}`);
      r.aviso('Efecto secundario aceptado: cualquiera puede bloquear 15 min el inicio de sesión de una cuenta concreta',
        'fallando 10 veces a propósito. Las sesiones ya abiertas siguen funcionando');

      // --- 3. Respuestas iguales para "no existe" y "contraseña incorrecta" ---
      const good = await login(srv, cuentas.socio.username, cuentas.socio.password);
      r.check(good.status === 200 && Boolean(good.json?.token), 'Inicio de sesión correcto (control)', `recibido ${good.status}`);
      const leakedFields = Object.keys(good.json?.user || {}).filter((k) => ['password_hash', 'qr_code', 'email', 'token_version', 'activo'].includes(k));
      r.check(leakedFields.length === 0, 'La respuesta del login no incluye datos sensibles', leakedFields.join(', ') || 'solo id, nombre, usuario y rol');

      const wrong = await login(srv, cuentas.socio.username, 'no-es-esta-123');
      const ghost = await login(srv, `${PREFIX}fantasma`, 'no-es-esta-123');
      r.check(wrong.status === ghost.status && wrong.json?.message === ghost.json?.message,
        'Mismo mensaje si la cuenta no existe que si la contraseña es incorrecta', `${wrong.status} "${wrong.json?.message}" / ${ghost.status} "${ghost.json?.message}"`);

      const offWrong = await login(srv, cuentas.inactivo.username, 'no-es-esta-123');
      const offGood = await login(srv, cuentas.inactivo.username, cuentas.inactivo.password);
      r.check(offWrong.status === 401 && offGood.status === 403,
        'Cuenta desactivada: solo lo dice si la contraseña es correcta', `incorrecta → ${offWrong.status}, correcta → ${offGood.status}`);

      // --- 4. ¿Se nota en el tiempo de respuesta si la cuenta existe? ---
      // La red hasta Supabase añade ±100 ms de ruido: se alternan 9 intentos de cada tipo y se compara la
      // mediana. Lo que delataría una cuenta es una diferencia del orden de bcrypt (~200 ms o más).
      const real = [];
      const fake = [];
      for (let i = 0; i < 9; i += 1) {
        real.push((await login(srv, cuentas.admin.username, `incorrecta-t${i}`)).ms);
        fake.push((await login(srv, `${PREFIX}nadie${i}`, `incorrecta-t${i}`)).ms);
      }
      const diff = Math.abs(median(real) - median(fake));
      r.check(diff < 150, 'Tiempo de respuesta igual exista o no la cuenta (no se puede adivinar por el tiempo)',
        `mediana cuenta real ${median(real).toFixed(0)} ms, inexistente ${median(fake).toFixed(0)} ms`);

      // Una cuenta con el cifrado antiguo (coste 10) responde ~200 ms más rápido: al entrar se actualiza
      const old = cuentas.antiguo;
      const oldLogin = await login(srv, old.username, old.password);
      const { data: oldRow } = await db.from('users').select('password_hash').eq('id', old.id).single();
      r.check(oldLogin.status === 200 && /^\$2[aby]\$12\$/.test(oldRow.password_hash),
        'Cuenta con el cifrado antiguo (coste 10): al iniciar sesión se vuelve a cifrar con coste 12',
        `login ${oldLogin.status}, ahora ${oldRow.password_hash.slice(0, 7)}`);

      const { data: hashes, error } = await db.from('users').select('password_hash, username');
      if (error) throw error;
      const weakCost = (hashes || []).filter((u) => !u.username?.startsWith(PREFIX) && !/^\$2[aby]\$1[2-9]\$/.test(u.password_hash || '')).length;
      if (weakCost) {
        r.aviso(`${weakCost} cuenta(s) real(es) aún con el cifrado antiguo de bcrypt (coste 10)`,
          'responden algo más rápido y se distinguen por tiempo; se actualizan solas en su próximo inicio de sesión');
      } else {
        r.check(true, 'Todas las cuentas reales usan bcrypt de coste 12 o más');
      }

      // --- 5. Inyecciones en el usuario y la contraseña ---
      const payloads = [
        ["' OR '1'='1", 'x'], ['admin\'--', 'x'], ['a,rol.eq.admin', 'x'], ['*', 'x'], ['%', 'x'],
        [`${cuentas.socio.username}' or 1=1--`, 'x'], [`${cuentas.socio.username},username.neq.x`, 'x'],
        [{ $ne: null }, { $ne: null }], [[cuentas.socio.username], [cuentas.socio.password]],
        [cuentas.socio.username, { $gt: '' }], [true, true], [123456, 123456], [null, null],
        ['a'.repeat(5000), 'x'], [cuentas.socio.username, 'x'.repeat(73)],
      ];
      const bad = [];
      for (const [identifier, password] of payloads) {
        const res = await login(srv, identifier, password);
        if (![400, 401].includes(res.status)) bad.push(`${JSON.stringify(identifier).slice(0, 30)} → ${res.status}`);
      }
      r.check(bad.length === 0, `${payloads.length} inyecciones en usuario/contraseña (SQL, filtros de Supabase, objetos tipo NoSQL, tipos raros): todas rechazadas`, bad.join(', ') || 'todas 400/401');

      // --- 6. Registro: ¿dice si un email ya existe? ---
      const dup = await request(srv.base, 'POST', '/api/auth/register', {
        body: { nombre: 'Prueba duplicada', username: `${PREFIX}dup`, email: cuentas.socio.email, contraseña: 'tres tigres comen fideos', aceptaPolitica: true },
      });
      if (dup.status === 409) {
        r.aviso('El registro avisa si el email o el usuario ya existen (B1, aceptado)', 'es lo normal para que el socio sepa qué pasa; limitado a 10 intentos por IP');
      } else {
        r.check(dup.status === 400, 'Registro con un email que ya existe', `recibido ${dup.status}`);
      }
      const escalate = await request(srv.base, 'POST', '/api/auth/register', {
        body: { nombre: 'Prueba rol', username: `${PREFIX}rol`, email: `${PREFIX}rol@example.com`, contraseña: 'tres tigres comen fideos', aceptaPolitica: true, rol: 'admin', activo: true },
      });
      if (escalate.status === 201) {
        r.check(escalate.json?.user?.rol === 'user', 'Registrarse enviando "rol": "admin" no da permisos de admin', `rol creado: ${escalate.json?.user?.rol}`);
      } else {
        r.check([400, 429].includes(escalate.status), 'Registrarse enviando "rol": "admin" no da permisos de admin', `recibido ${escalate.status}`);
      }
    } finally {
      await srv.stop();
    }
  },
};

#!/usr/bin/env node
// Pruebas de seguridad de GymWeb: lanza ataques reales contra una copia del servidor que arranca en
// esta máquina, usando la base de datos del .env con cuentas de prueba que se crean y se borran solas.
//
//   npm run security-test                     todos los grupos
//   npm run security-test -- login tokens     solo esos grupos
//   npm run security-test -- --json res.json  además guarda los resultados en un archivo
//
// No ataca ningún servidor publicado ni toca a los socios reales: solo crea, modifica y borra
// cuentas "sectest_*@example.com". Ver README, sección "Pruebas de seguridad".
const fs = require('node:fs');
const path = require('node:path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { Informe } = require('./lib/informe');
const { startServer } = require('./lib/servidor');
const cuentasLib = require('./lib/cuentas');

const GROUPS = fs.readdirSync(path.join(__dirname, 'ataques'))
  .filter((f) => /^\d+-.+\.js$/.test(f))
  .sort()
  .map((f) => require(path.join(__dirname, 'ataques', f)));

function parseArgs(argv) {
  const out = { groups: [], json: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') out.json = argv[++i];
    else if (argv[i] === '--help' || argv[i] === '-h') out.help = true;
    else out.groups.push(argv[i]);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Uso: npm run security-test -- [grupo...] [--json archivo]\nGrupos: ${GROUPS.map((g) => g.id).join(', ')}`);
    return 0;
  }
  const unknown = args.groups.filter((g) => !GROUPS.some((x) => x.id === g));
  if (unknown.length) {
    console.error(`Grupos desconocidos: ${unknown.join(', ')}. Disponibles: ${GROUPS.map((g) => g.id).join(', ')}`);
    return 2;
  }
  const missing = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'JWT_SECRET'].filter((k) => !process.env[k]);
  if (missing.length) {
    console.error(`Faltan variables en backend/.env: ${missing.join(', ')}`);
    return 2;
  }
  const selected = args.groups.length ? GROUPS.filter((g) => args.groups.includes(g.id)) : GROUPS;

  console.log(`Pruebas de seguridad contra un servidor local y la base de datos ${new URL(process.env.SUPABASE_URL).host}`);
  console.log(`Cuentas de prueba: ${cuentasLib.PREFIX}*@${cuentasLib.DOMAIN} (se borran al terminar)`);

  const r = new Informe();
  const db = cuentasLib.db();
  const servers = [];
  const start = async (opts) => {
    const s = await startServer(opts);
    servers.push(s);
    return s;
  };

  const leftovers = await cuentasLib.cleanup(db);
  if (leftovers) console.log(`(borradas ${leftovers} cuentas de prueba de una ejecución anterior)`);

  const started = Date.now();
  try {
    const cuentas = await cuentasLib.create(db);
    // Servidor compartido "detrás de un proxy": cada petición lleva una IP falsa distinta,
    // así los límites de intentos no interfieren entre pruebas. Los grupos que prueban esos
    // límites arrancan su propio servidor.
    const proxy = await start({ trustProxy: 1 });
    const ctx = {
      r, db, cuentas, proxy,
      startServer: start,
      tokenFor: (account) => cuentasLib.tokenFor(db, account),
    };

    for (const group of selected) {
      r.grupo(group.titulo);
      try {
        await group.run(ctx);
      } catch (err) {
        r.add('fallo', 'El grupo no pudo terminar', err.message);
      }
    }

    // Errores 500 o excepciones que el servidor haya escrito en su consola durante los ataques
    // (se descarta el aviso de express-rate-limit por recibir X-Forwarded-For sin proxy: lo provoca a
    // propósito el ataque de IPs falsas, y en producción es justo el aviso que delataría un proxy mal configurado)
    r.grupo('Consola del servidor');
    const lines = servers.flatMap((s) => s.errors());
    const expectedXff = lines.some((l) => l.includes('ERR_ERL_UNEXPECTED_X_FORWARDED_FOR'));
    const serverErrors = lines.filter((l) => !/^\s+at |ERR_ERL_UNEXPECTED_X_FORWARDED_FOR|^\s*[{}]|^\s+\w+: /.test(l));
    r.check(serverErrors.length === 0, 'Ningún error interno durante los ataques',
      serverErrors.length ? `${serverErrors.length} líneas: ${[...new Set(serverErrors)].slice(0, 5).join(' | ')}` : 'consola limpia');
    if (expectedXff) r.check(true, 'La librería de límites avisa al recibir una IP falsa sin proxy configurado (esperado)');
  } finally {
    await Promise.all(servers.map((s) => s.stop()));
    const removed = await cuentasLib.cleanup(db).catch((err) => {
      console.error(`\n¡No se pudieron borrar las cuentas de prueba! ${err.message}`);
      return 0;
    });
    console.log(`\nCuentas de prueba borradas: ${removed}`);
  }

  const counts = r.resumen();
  console.log(`Duración: ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (args.json) {
    fs.writeFileSync(args.json, JSON.stringify({
      fecha: new Date().toISOString(),
      grupos: selected.map((g) => g.id),
      resumen: counts,
      resultados: r.results,
    }, null, 2));
    console.log(`Resultados guardados en ${args.json}`);
  }
  return counts.fallo ? 1 : 0;
}

main().then((code) => { process.exitCode = code; }).catch((err) => {
  console.error(err);
  process.exitCode = 2;
});

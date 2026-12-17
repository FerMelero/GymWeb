// Intentos de leer archivos privados (.env, código, git) saliendo de la carpeta pública,
// y búsqueda de secretos dentro de los archivos que sí se publican (frontend).
const fs = require('node:fs');
const path = require('node:path');
const { rawGet } = require('../lib/http');
const { BACKEND_DIR } = require('../lib/servidor');

const PATHS = [
  '/.env',
  '/backend/.env',
  '/../.env',
  '/../backend/.env',
  '/..%2fbackend%2f.env',
  '/%2e%2e/backend/.env',
  '/%2e%2e%2f%2e%2e%2fbackend%2f.env',
  '/js/..%2f..%2fbackend%2f.env',
  '/..\\backend\\.env',
  '/.git/config',
  '/../.git/config',
  '/package.json',
  '/../backend/package.json',
  '/../backend/src/config/supabase.js',
  '/api/auth/protected',
];

// Trozos de los secretos reales: si aparecen en una respuesta, se han filtrado
function secretMarkers() {
  const list = [];
  for (const key of ['JWT_SECRET', 'SUPABASE_SERVICE_ROLE_KEY']) {
    const v = process.env[key];
    if (v && v.length >= 20) list.push({ key, value: v.slice(-16) });
  }
  return list;
}

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

module.exports = {
  id: 'archivos',
  titulo: 'Archivos privados y secretos',
  async run({ r, proxy }) {
    const markers = secretMarkers();
    const leaked = [];
    for (const p of PATHS) {
      const res = await rawGet(proxy.base, p);
      const hasSecret = markers.some((m) => res.text.includes(m.value));
      const looksPrivate = /"dependencies"|\[core\]|SUPABASE_|createClient/.test(res.text);
      if (res.status === 200 || hasSecret || looksPrivate) leaked.push(`${p} → ${res.status}${hasSecret ? ' CON SECRETO' : ''}`);
    }
    r.check(leaked.length === 0, `${PATHS.length} rutas manipuladas para leer .env, código o .git: ninguna devuelve el archivo`, leaked.join(', ') || 'todas 400/404');

    // Lo que se publica (frontend/) no debe contener ninguna clave
    const frontendDir = path.join(BACKEND_DIR, '..', 'frontend');
    const found = [];
    for (const file of walk(frontendDir)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of markers) if (text.includes(m.value)) found.push(`${path.relative(frontendDir, file)} (${m.key})`);
      if (/service_role|SERVICE_ROLE_KEY|JWT_SECRET/.test(text)) found.push(`${path.relative(frontendDir, file)} (menciona una clave privada)`);
    }
    r.check(found.length === 0, 'Ningún archivo público (frontend/) contiene claves del servidor', found.join(', ') || 'limpio');
  },
};

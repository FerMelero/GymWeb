// Peticiones HTTP para los ataques. Todas van contra el servidor local que arranca el propio script.
const http = require('node:http');

// IPs falsas del rango 198.18.0.0/15, reservado para pruebas: nunca son de nadie real
let ipCounter = 0;
function fakeIp() {
  ipCounter += 1;
  return `198.18.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

/**
 * Petición a la API.
 * @param {string} base  p. ej. http://127.0.0.1:5123
 * @param {string} method
 * @param {string} path
 * @param {object} [opts]
 * @param {*} [opts.body]     se envía como JSON
 * @param {string} [opts.raw] cuerpo tal cual (para JSON mal formado, etc.)
 * @param {string} [opts.token] token de sesión (cabecera Authorization: Bearer)
 * @param {string|false} [opts.ip] IP en X-Forwarded-For. Por defecto, una distinta en cada petición
 *   (solo tiene efecto en un servidor arrancado con trustProxy=1). false = sin cabecera.
 * @param {object} [opts.headers]
 */
async function request(base, method, path, { body, raw, token, ip, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (ip !== false) h['X-Forwarded-For'] = ip || fakeIp();

  let payload;
  if (raw !== undefined) {
    payload = raw;
    h['Content-Type'] = h['Content-Type'] || 'application/json';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    h['Content-Type'] = 'application/json';
  }

  const t0 = performance.now();
  const res = await fetch(base + path, { method, headers: h, body: payload, redirect: 'manual' });
  const text = await res.text();
  const ms = performance.now() - t0;
  let json = null;
  try { json = JSON.parse(text); } catch { /* no es JSON */ }
  return { status: res.status, headers: res.headers, text, json, ms };
}

/**
 * GET con la ruta exactamente como se escribe (fetch normaliza "/../", aquí no):
 * sirve para probar si se puede salir de la carpeta pública con rutas manipuladas.
 */
function rawGet(base, rawPath) {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port, path: rawPath, method: 'GET' }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, text: data, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { request, rawGet, fakeIp, sleep };

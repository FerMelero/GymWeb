// Cabeceras de seguridad, CORS y mensajes de error: lo que el servidor cuenta de sí mismo.
const { request } = require('../lib/http');

module.exports = {
  id: 'cabeceras',
  titulo: 'Cabeceras de seguridad, CORS y mensajes de error',
  async run({ r, proxy }) {
    const page = await request(proxy.base, 'GET', '/login');
    const h = page.headers;
    const csp = h.get('content-security-policy') || '';
    const scriptSrc = (csp.split(';').find((d) => d.trim().startsWith('script-src')) || '').trim();

    r.check(scriptSrc === "script-src 'self'", 'CSP: solo scripts del propio servidor (bloquea <script> y onerror= inyectados)', scriptSrc || 'sin script-src');
    r.check(/frame-ancestors 'none'/.test(csp), 'CSP: la página no se puede meter en un iframe ajeno (clickjacking)');
    r.check(/object-src 'none'/.test(csp), 'CSP: sin plugins (object/embed)');
    r.check(/base-uri 'self'/.test(csp), 'CSP: no se puede cambiar la URL base de la página');
    r.check(h.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff');
    r.check(/max-age=\d{7,}/.test(h.get('strict-transport-security') || ''), 'HSTS presente (obliga a HTTPS cuando hay dominio)');
    r.check(!h.has('x-powered-by'), 'No dice con qué está hecho (sin X-Powered-By)');
    r.check(Boolean(h.get('referrer-policy')), 'Referrer-Policy presente', h.get('referrer-policy') || 'falta');

    // CORS: una web ajena no debe poder leer las respuestas de la API desde el navegador de un socio
    const evil = { Origin: 'https://atacante.example' };
    const cors = await request(proxy.base, 'GET', '/api/legal', { headers: evil });
    r.check(!cors.headers.has('access-control-allow-origin'), 'CORS: una web ajena no puede leer la API', cors.headers.get('access-control-allow-origin') || 'sin cabecera CORS');
    const pre = await request(proxy.base, 'OPTIONS', '/api/auth/login', {
      headers: { ...evil, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,authorization' },
    });
    r.check(!pre.headers.has('access-control-allow-origin'), 'CORS: el "preflight" desde otra web tampoco se autoriza');

    // Errores: nunca deben mostrar trazas internas ni detalles de la base de datos
    const bad = await request(proxy.base, 'POST', '/api/auth/login', { raw: '{"identifier": "a", ' });
    r.status(bad, 400, 'JSON mal formado → 400');
    r.check(!/SyntaxError|at .+\.js:\d+|node_modules/.test(bad.text), 'El error no muestra trazas internas', bad.text.slice(0, 80));
    const nf = await request(proxy.base, 'GET', '/api/no-existe');
    r.check(nf.status === 404 && nf.json?.success === false, 'Ruta de la API que no existe → 404 en JSON');
    const nfPage = await request(proxy.base, 'GET', '/no-existe');
    r.check(nfPage.status === 404, 'Página que no existe → 404 (no 200)', `recibido ${nfPage.status}`);
  },
};

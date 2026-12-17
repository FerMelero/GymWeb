// XSS (meter código en la página de otra persona a través de un dato guardado, p. ej. el nombre).
// La API guarda el texto tal cual; la defensa está en el navegador: el frontend escapa todo lo que
// muestra (escapeHtml) y la CSP impide ejecutar scripts que no vengan del propio servidor.
// La prueba en un navegador real se hace aparte (ver README, "Pruebas de seguridad").
const fs = require('node:fs');
const path = require('node:path');
const { request } = require('../lib/http');
const { BACKEND_DIR } = require('../lib/servidor');

const PAYLOAD = '<img src=x onerror=alert(1)>';

module.exports = {
  id: 'xss',
  titulo: 'XSS: código escondido en datos que luego ven otros',
  async run({ r, proxy, cuentas, tokenFor }) {
    const tSocio = await tokenFor(cuentas.socio);
    const save = await request(proxy.base, 'PATCH', '/api/users/me', { token: tSocio, body: { nombre: PAYLOAD, direccion: '"><script>alert(2)</script>' } });
    r.status(save, 200, 'Un socio se pone como nombre <img onerror=...> (se guarda como texto, control)');

    const tAdmin = await tokenFor(cuentas.admin);
    const list = await request(proxy.base, 'GET', `/api/users?q=${encodeURIComponent(cuentas.socio.username)}`, { token: tAdmin });
    r.check((list.headers.get('content-type') || '').startsWith('application/json') && list.headers.get('x-content-type-options') === 'nosniff',
      'La API responde como JSON con nosniff: el navegador nunca lo interpreta como página', list.headers.get('content-type'));

    // Ningún sitio del frontend mete en la página (innerHTML) un dato de usuario sin escapar.
    // Busca plantillas ${...} con campos de usuario que no pasen por escapeHtml y no estén en la lista
    // de usos revisados a mano (texto que acaba en textContent o en un título que se escapa después).
    const REVIEWED = [
      /admin\.js: +title: `(Editar|Desactivar|Reactivar|Eliminar) a \$\{u\.nombre\}`/, // openFormModal escapa title
      /admin\.js: +title: turnOff \?/, /admin\.js: +subtitle: `@\$\{u\.username\}/, // subtitle también se escapa
      /admin\.js: .*label: `Escribe \$\{u\.username\} para confirmar`/, // label de campo: se escapa en fieldHtml
      /profile\.js: +\['at', 'Usuario', `@\$\{u\.username\}`\]/, // va a escapeHtml(value) al pintar
      /profile\.js: +a\.download = /, // nombre de archivo, no HTML
      /login\.js: +toast\(/, // toast() escapa el mensaje
      /register\.js: +location\.replace/, // encodeURIComponent
    ];
    const FIELD = /\$\{[^}]*\b(nombre|username|email|telefono|direccion|nombre_fiscal|nif_cif|direccion_cobro|message)\b[^}]*\}/;
    const jsDir = path.join(BACKEND_DIR, '..', 'frontend', 'js');
    const suspicious = [];
    for (const file of fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'))) {
      fs.readFileSync(path.join(jsDir, file), 'utf8').split('\n').forEach((line, i) => {
        const tag = `${file}: ${line}`;
        if (FIELD.test(line) && !/escapeHtml\(|encodeURIComponent\(/.test(line) && !REVIEWED.some((re) => re.test(tag))) {
          suspicious.push(`${file}:${i + 1}`);
        }
      });
    }
    r.check(suspicious.length === 0, 'Frontend: todos los datos de usuario que se pintan pasan por escapeHtml', suspicious.join(', ') || 'revisados todos los archivos de frontend/js');

    // Registro con email que lleva HTML: el validador de email lo rechaza
    const reg = await request(proxy.base, 'POST', '/api/auth/register', {
      body: { nombre: 'Prueba xss', username: 'sectest_xss', email: '"<svg/onload=alert(1)>"@example.com', contraseña: 'tres tigres comen fideos', aceptaPolitica: true },
    });
    r.status(reg, 400, 'Registro con HTML en el email → 400');
  },
};

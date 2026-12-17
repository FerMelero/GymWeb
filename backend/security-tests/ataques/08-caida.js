// Intentos LIGEROS de tumbar o atascar el servidor: cuerpos enormes, textos pensados para que una
// expresión regular tarde muchísimo (ReDoS) y una ráfaga de peticiones. Todo contra una copia local
// del servidor; no es una prueba de carga ni se debe lanzar contra un servidor publicado.
const { request } = require('../lib/http');

module.exports = {
  id: 'caida',
  titulo: 'Caída del servicio (ligero, solo en local)',
  async run({ r, startServer }) {
    const srv = await startServer({ trustProxy: 0 }); // todas las peticiones cuentan como la misma IP
    try {
      const big = await request(srv.base, 'POST', '/api/auth/register', { raw: JSON.stringify({ nombre: 'x'.repeat(1024 * 1024) }) });
      r.check(big.status === 400 && big.ms < 2000, 'Cuerpo de 1 MB → rechazado enseguida (límite 10 KB)', `${big.status} en ${big.ms.toFixed(0)} ms`);

      const nested = await request(srv.base, 'POST', '/api/auth/login', { raw: '['.repeat(4000) + ']'.repeat(4000) });
      r.check([400, 401].includes(nested.status) && nested.ms < 2000, 'JSON anidado 4.000 niveles → rechazado sin colgarse', `${nested.status} en ${nested.ms.toFixed(0)} ms`);

      // ReDoS: textos casi válidos y muy largos contra las expresiones regulares del login y del registro
      const evilId = `a@${'a.'.repeat(4500)} `;
      const redos1 = await request(srv.base, 'POST', '/api/auth/login', { body: { identifier: evilId, password: 'x' } });
      r.check(redos1.ms < 1000, 'Usuario de 9.000 caracteres pensado para atascar la comprobación de email (ReDoS)', `${redos1.status} en ${redos1.ms.toFixed(0)} ms`);
      const redos2 = await request(srv.base, 'POST', '/api/auth/register', {
        body: { nombre: 'Prueba', username: 'sectest_redos', email: `${'a'.repeat(4000)}@${'b.'.repeat(2000)}`, contraseña: 'x', aceptaPolitica: true },
      });
      r.check(redos2.ms < 1000, 'Email de 8.000 caracteres en el registro (ReDoS)', `${redos2.status} en ${redos2.ms.toFixed(0)} ms`);

      // Ráfaga: 150 peticiones a la vez desde la misma IP. El límite general es 120 por minuto.
      const burst = await Promise.all(Array.from({ length: 150 }, () => request(srv.base, 'GET', '/api/legal', { ip: false })));
      const ok = burst.filter((x) => x.status === 200).length;
      const limited = burst.filter((x) => x.status === 429).length;
      r.check(limited > 0 && ok + limited === 150, 'Ráfaga de 150 peticiones a la vez: el límite general corta el exceso', `${ok} atendidas, ${limited} con 429`);

      const page = await request(srv.base, 'GET', '/login', { ip: false });
      r.check(srv.alive() && page.status === 200, 'El servidor sigue vivo y sirviendo páginas después de todo', `proceso ${srv.alive() ? 'activo' : 'CAÍDO'}, /login → ${page.status}`);
    } finally {
      await srv.stop();
    }
  },
};

// Recoge el resultado de cada ataque y lo muestra por consola.
//   ok    = el ataque no funcionó (la defensa aguanta)
//   fallo = el ataque funcionó o la respuesta no es la esperada: hay que arreglarlo
//   aviso = no es un fallo, pero conviene saberlo (decisión aceptada, configuración externa...)
const ICON = { ok: '\u001b[32m✔\u001b[0m', fallo: '\u001b[31m✘\u001b[0m', aviso: '\u001b[33m!\u001b[0m' };

class Informe {
  constructor() {
    this.results = [];
    this.group = '';
  }

  grupo(titulo) {
    this.group = titulo;
    console.log(`\n\u001b[1m── ${titulo}\u001b[0m`);
  }

  add(estado, prueba, detalle = '') {
    this.results.push({ grupo: this.group, estado, prueba, detalle });
    console.log(`  ${ICON[estado]} ${prueba}${detalle ? `\u001b[2m — ${detalle}\u001b[0m` : ''}`);
  }

  check(cond, prueba, detalle) {
    this.add(cond ? 'ok' : 'fallo', prueba, detalle);
    return cond;
  }

  aviso(prueba, detalle) {
    this.add('aviso', prueba, detalle);
  }

  /** Comprueba el código HTTP. `expected` puede ser un número o una lista de números aceptables. */
  status(res, expected, prueba) {
    const list = [].concat(expected);
    return this.check(list.includes(res.status), prueba, `esperado ${list.join(' o ')}, recibido ${res.status}`);
  }

  counts() {
    const c = { ok: 0, fallo: 0, aviso: 0 };
    for (const r of this.results) c[r.estado] += 1;
    return c;
  }

  resumen() {
    const c = this.counts();
    console.log(`\n\u001b[1mResultado:\u001b[0m ${c.ok} superados, ${c.fallo} fallos, ${c.aviso} avisos`);
    for (const estado of ['fallo', 'aviso']) {
      const list = this.results.filter((r) => r.estado === estado);
      if (!list.length) continue;
      console.log(`\n${estado === 'fallo' ? 'Fallos' : 'Avisos'}:`);
      for (const r of list) console.log(`  ${ICON[estado]} [${r.grupo}] ${r.prueba}${r.detalle ? ` — ${r.detalle}` : ''}`);
    }
    return c;
  }
}

module.exports = { Informe };

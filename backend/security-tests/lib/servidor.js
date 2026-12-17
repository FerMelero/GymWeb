// Arranca una copia del servidor en un puerto libre de esta máquina, solo para las pruebas.
// Cada grupo de ataques que necesita los contadores de intentos a cero arranca la suya.
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const BACKEND_DIR = path.join(__dirname, '..', '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/**
 * @param {object} opts
 * @param {number} [opts.trustProxy=0] 0 = sin proxy delante (como en producción sin Caddy/nginx).
 *   1 = como si hubiera un proxy: el servidor se fía de X-Forwarded-For, lo que permite simular
 *   visitantes con IPs distintas.
 */
async function startServer({ trustProxy = 0 } = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: BACKEND_DIR,
    env: { ...process.env, PORT: String(port), TRUST_PROXY: String(trustProxy) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const logs = [];
  const collect = (stream) => (chunk) => {
    for (const line of String(chunk).split('\n')) if (line.trim()) logs.push({ stream, line });
  };
  child.stdout.on('data', collect('out'));
  child.stderr.on('data', collect('err'));

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`El servidor no arrancó en 15 s:\n${logs.map((l) => l.line).join('\n')}`)), 15000);
    const onData = () => {
      if (logs.some((l) => l.line.includes('Servidor corriendo'))) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`El servidor se cerró al arrancar (código ${code}):\n${logs.map((l) => l.line).join('\n')}`));
    });
  });

  return {
    base: `http://127.0.0.1:${port}`,
    port,
    logs,
    alive: () => child.exitCode === null && child.signalCode === null,
    // Errores que el servidor escribió en su consola (console.error) desde que arrancó
    // (sin el aviso de datos legales pendientes, que también sale por la salida de errores)
    errors: () => logs.filter((l) => l.stream === 'err' && !/^(⚠️|\s+- )/.test(l.line)).map((l) => l.line),
    stop: () => new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
    }),
  };
}

module.exports = { startServer, BACKEND_DIR };

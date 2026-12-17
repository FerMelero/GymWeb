const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const path = require('path');
require('dotenv').config({ quiet: true });

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('❌ Error: JWT_SECRET no está definido o tiene menos de 32 caracteres');
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');
// IP real del visitante. Solo hay que fiarse de la cabecera X-Forwarded-For si delante hay un
// proxy (Caddy/nginx) que la escribe: sin proxy, cualquiera puede inventarse una IP en cada
// petición y saltarse los límites de intentos. TRUST_PROXY = número de proxies delante (0 = ninguno).
const trustProxy = Number(process.env.TRUST_PROXY || 0);
app.set('trust proxy', Number.isInteger(trustProxy) && trustProxy > 0 ? trustProxy : false);

// Cabeceras de seguridad.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null, // solo con HTTPS real; en http rompería los assets
    },
  },
}));

// Sin CORS: el frontend se sirve desde este mismo origen
app.use(express.json({ limit: '10kb' }));

// Límites de peticiones
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Demasiados intentos, espera unos minutos' },
});
// Límite por cuenta en el login: no depende de la IP, así que cambiar de IP no sirve para seguir
// probando contraseñas contra el mismo usuario. Solo cuentan los intentos fallidos.
const loginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `cuenta:${String(req.body?.identifier ?? '').trim().toLowerCase().slice(0, 254)}`,
  message: { success: false, message: 'Demasiados intentos, espera unos minutos' },
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Demasiadas peticiones, espera un momento' },
});

// Cambios de perfil y contraseña (piden la contraseña actual): evita fuerza bruta sobre ella
const profileLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Demasiados intentos, espera unos minutos' },
});

// Acciones destructivas del admin (cambiar estado, eliminar)
const adminActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Demasiadas acciones seguidas, espera unos minutos' },
});

app.use('/api/auth/login', authLimiter);
app.post('/api/auth/login', loginAccountLimiter);
app.use('/api/auth/register', authLimiter);
app.patch('/api/users/me', profileLimiter);
app.patch('/api/users/me/password', profileLimiter);
app.patch('/api/users/:id/status', adminActionLimiter);
app.delete('/api/users/:id', adminActionLimiter);
app.use('/api', apiLimiter);

// Importar rutas
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const entryRoutes = require('./routes/entryRoutes');
const auditRoutes = require('./routes/auditRoutes');
const legalRoutes = require('./routes/legalRoutes');
const { pendingKeys } = require('./config/legal');

// Página de inicio: el login (si ya hay sesión, login.js redirige a la página de su rol)
const frontendDir = path.join(__dirname, '../../frontend');
app.get('/', (req, res) => {
  res.sendFile(path.join(frontendDir, 'login.html'));
});

// Usar las rutas
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/entries', entryRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/legal', legalRoutes);

// 403 con su código HTTP real (la página estática por sí sola respondería 200)
app.get(['/403', '/403.html'], (req, res) => res.status(403).sendFile(path.join(frontendDir, '403.html')));

// extensions: permite /login, /admin, /scanner... sin escribir .html
app.use(express.static(frontendDir, { extensions: ['html'] }));

// 404: JSON para la API y página para el navegador
app.use('/api', (req, res) => res.status(404).json({ success: false, message: 'Ruta no encontrada' }));
app.use((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(404).json({ success: false, message: 'Ruta no encontrada' });
  }
  res.status(404).sendFile(path.join(frontendDir, '404.html'));
});

// Manejador de errores genérico (JSON mal formado, etc.)
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ success: false, message: 'Petición no válida' });
  }
  console.error(err);
  res.status(500).json({ success: false, message: 'Error interno del servidor' });
});

// Iniciar servidor
app.listen(PORT, () => {
  console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);

  // Recordatorio: los documentos legales no deben publicarse con datos pendientes
  const pending = pendingKeys();
  if (pending.length) {
    console.warn(`⚠️  Faltan ${pending.length} datos legales por completar en backend/src/config/legal.js:`);
    pending.forEach((key) => console.warn(`   - ${key}`));
  }
});

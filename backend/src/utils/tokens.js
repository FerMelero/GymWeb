const jwt = require('jsonwebtoken');

// Crea el token de sesión. `tv` es la versión de sesiones del usuario (columna token_version):
// al cambiar la contraseña se incrementa y todos los tokens anteriores dejan de valer
// (ver middleware/auth.js). La tablet del escáner tiene sesiones largas, el resto 8 h.
function signSessionToken(user) {
  return jwt.sign(
    { id: user.id, rol: user.rol, tv: user.token_version ?? 0 },
    process.env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: user.rol === 'scanner' ? '30d' : '8h' }
  );
}

module.exports = { signSessionToken };

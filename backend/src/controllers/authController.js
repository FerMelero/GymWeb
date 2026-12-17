const supabase = require('../config/supabase');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const { z } = require('zod');
const { legal } = require('../config/legal');
const { signSessionToken } = require('../utils/tokens');
const { passwordProblem } = require('../utils/passwordPolicy');
const { safeText } = require('../utils/validators');
const saltRounds = 12;

// ---------------------- REGISTER ----------------------
const registerSchema = z.object({
  nombre: z.string().trim().min(2).max(60).refine(safeText),
  telefono: z.string().trim().regex(/^[+\d][\d\s-]{6,19}$/).optional().or(z.literal('')),
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_.]{3,20}$/),
  email: z.string().trim().toLowerCase().email().max(254),
  contraseña: z.string().max(200), // longitud, bytes y fortaleza: passwordProblem, más abajo
  // Debe llegar marcada: es la constancia de que el usuario ha leído la política de privacidad
  aceptaPolitica: z.literal(true),
});

exports.register = async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      const missingConsent = parsed.error.issues.some((i) => i.path[0] === 'aceptaPolitica');
      return res.status(400).json({
        success: false,
        message: missingConsent
          ? 'Debes aceptar la política de privacidad y los términos de uso para registrarte'
          : 'Datos de registro no válidos',
      });
    }
    const { email, contraseña, nombre, telefono, username } = parsed.data;

    // Contraseña: mínimo 8 caracteres, máximo 72 bytes y difícil de adivinar (ni común ni con sus datos)
    const weak = passwordProblem(contraseña, [nombre, username, email, email.split('@')[0]]);
    if (weak) {
      return res.status(400).json({ success: false, message: weak, errors: { contraseña: weak } });
    }

    const password_hash = await bcrypt.hash(contraseña, saltRounds);

    const { data, error } = await supabase
      .from('users')
      .insert({
        email,
        password_hash,
        nombre,
        username,
        telefono: telefono || null,
        rol: 'user',
        qr_code: crypto.randomUUID(),
        // Prueba de la aceptación: qué versión de los documentos y cuándo
        politica_version: legal.version,
        politica_aceptada_en: new Date().toISOString(),
      })
      .select('id, nombre, username, rol')
      .single();

    if (error) {
      // 23505 = violación de UNIQUE (email o username repetido)
      if (error.code === '23505') {
        return res.status(409).json({ success: false, message: 'El email o el usuario ya están registrados' });
      }
      throw error;
    }

    return res.status(201).json({
      success: true,
      message: 'Usuario registrado correctamente',
      user: data
    });

  } catch (error) {
    console.error('Error en register:', error);
    res.status(500).json({ success: false, message: 'Error interno del servidor' });
  }
};

// ---------------------- LOGIN ----------------------
// regex para excluir ciertas cosas
const EMAIL_RE = /^[^\s@,()]+@[^\s@,()]+\.[^\s@,()]+$/;
const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;
// Hash falso para que "usuario no existe" tarde lo mismo que "contraseña incorrecta"
const DUMMY_HASH = bcrypt.hashSync('dummy-password-no-real', saltRounds);

// mejor filtramos lo que realmente necesitamos
const publicUser = (u) => ({ id: u.id, nombre: u.nombre, username: u.username, rol: u.rol });

// Solo textos y con un tamaño razonable ANTES de pasar por las expresiones regulares: un usuario de
// miles de caracteres hecho a propósito tenía a EMAIL_RE ~1 s calculando (y el servidor parado).
// Listas u objetos (p. ej. ["usuario"]) tampoco se convierten a texto: se rechazan.
const loginSchema = z.object({
  identifier: z.string().max(254),
  password: z.string().max(72),
});

exports.login = async (req, res) => {
  try {
    // En Express 5, req.body es undefined si la petición llega sin cuerpo JSON
    const parsed = loginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(401).json({ success: false, message: 'Credenciales incorrectas' });
    }
    const identifier = parsed.data.identifier.trim().toLowerCase();
    const { password } = parsed.data;

    const column = EMAIL_RE.test(identifier) ? 'email'
                 : USERNAME_RE.test(identifier) ? 'username'
                 : null;

    if (!column || !password) {
      return res.status(401).json({ success: false, message: 'Credenciales incorrectas' });
    }

    // .eq() escapa el valor: no hay inyección de filtros
    const { data: user } = await supabase
      .from('users')
      .select('id, nombre, username, rol, activo, password_hash, token_version')
      .eq(column, identifier)
      .maybeSingle();

    // se calcula un hash falso una vez, para que el tiempo de respuesta o delate
    const coincide = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);

    if (!user || !coincide) {
      return res.status(401).json({ success: false, message: 'Credenciales incorrectas' });
    }

    if (!user.activo) {
      return res.status(403).json({ success: false, message: 'Cuenta desactivada. Contacta con recepción' });
    }

    // Contraseñas guardadas con un coste de bcrypt antiguo (10): se vuelven a cifrar con el actual.
    // Si no, esas cuentas responden más rápido que una inexistente y se delatan por el tiempo.
    if (bcrypt.getRounds(user.password_hash) < saltRounds) {
      const password_hash = await bcrypt.hash(password, saltRounds);
      const { error: rehashError } = await supabase.from('users').update({ password_hash }).eq('id', user.id);
      if (rehashError) console.error('No se pudo actualizar el cifrado de la contraseña:', rehashError.message);
    }

    const token = signSessionToken(user);

    res.json({ success: true, token, user: publicUser(user) });
  // error por consola, ya no devuelve info de supabase
  } catch (error) {
    console.error('Error en login:', error);
    res.status(500).json({ success: false, message: 'Error interno del servidor' });
  }
};


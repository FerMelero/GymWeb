
const jwt = require('jsonwebtoken');

const supabase = require('../config/supabase');

const authMiddleware = async (req, res, next) => {
    const header = req.headers.authorization || '';

    const [scheme, token] = header.split(' ');

    if (scheme !== 'Bearer' || !token) {
        return res
            .status(401)
            .json({ success: false, message: 'Token no proporcionado' });
    }

    try {
        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET,
            { algorithms: ['HS256'] }
        );

        const { data: user } = await supabase
            .from('users')
            .select('id, rol, activo, token_version')
            .eq('id', decoded.id)
            .maybeSingle();

        // tv distinto = la contraseña cambió después de crear este token: esa sesión ya está cerrada.
        // Los tokens anteriores a esta versión no llevan tv y también dejan de valer (hay que volver a entrar).
        if (!user || !user.activo || decoded.tv !== (user.token_version ?? 0)) {
            return res
                .status(401)
                .json({ success: false, message: 'Token inválido o expirado' });
        }

        req.userId = user.id;
        req.userRol = user.rol; // rol de la BD, no el del token

        next();
    } catch {
        return res
            .status(401)
            .json({ success: false, message: 'Token inválido o expirado' });
    }
};

const adminMiddleware = (req, res, next) => {
    if (req.userRol !== 'admin') {
        return res.status(403).json({
            success: false,
            message: 'Acceso denegado: se requiere rol admin'
        });
    }

    next();
};

// Escáner de recepción: lo puede usar un admin o la cuenta dedicada 'scanner'
const scannerMiddleware = (req, res, next) => {
    if (req.userRol !== 'admin' && req.userRol !== 'scanner') {
        return res.status(403).json({
            success: false,
            message: 'Acceso denegado: se requiere rol admin o scanner'
        });
    }

    next();
};

module.exports = { authMiddleware, adminMiddleware, scannerMiddleware };


const supabase = require('../config/supabase');
const { z } = require('zod');

// Función para calcular duración entre dos fechas
function calcularDuracion(entrada, salida) {
  const diff = new Date(salida) - new Date(entrada);
  const horas = Math.floor(diff / 1000 / 60 / 60);
  const minutos = Math.floor((diff / 1000 / 60) % 60);
  return `${horas}h ${minutos}min`;
}

// ========== REGISTRAR ENTRADA O SALIDA ==========
exports.registerEntry = async (req, res) => {
  try {
    const { qr_code } = req.body ?? {}; // Express 5: undefined si llega sin cuerpo JSON

    // 1. Validar que llegue el qr_code y tenga formato de UUID
    if (typeof qr_code !== 'string' || !/^[0-9a-f-]{36}$/i.test(qr_code)) {
      return res.status(400).json({
        success: false,
        message: 'Código QR inválido'
      });
    }

    // 2. Buscar el usuario por su qr_code
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id, nombre, activo')
      .eq('qr_code', qr_code)
      .maybeSingle();

    // Si no existe el usuario
    if (userError || !user) {
      return res.status(404).json({
        success: false,
        message: 'Código QR inválido'
      });
    }

    // 3. Verificar que el usuario esté activo
    if (!user.activo) {
      return res.status(403).json({
        success: false,
        message: 'Cuenta desactivada. Contacta con recepción'
      });
    }

    // 4. Buscar si tiene una entrada abierta (sin salida)
    const { data: entradaAbierta, error: entryError } = await supabase
      .from('entries')
      .select('*')
      .eq('user_id', user.id)
      .is('salida_timestamp', null)
      .order('entrada_timestamp', { ascending: false })
      .limit(1)
      .maybeSingle(); // maybeSingle permite que no haya resultados

    // Si la consulta falla no sabemos si hay una entrada abierta: no se debe asumir que no
    if (entryError) throw entryError;

    // 5. CASO A: No tiene entrada abierta → REGISTRAR ENTRADA
    if (!entradaAbierta) {
      const { data: nuevaEntrada, error: insertError } = await supabase
        .from('entries')
        .insert({ 
          user_id: user.id,
          entrada_timestamp: new Date().toISOString()
        })
        .select()
        .single();

      // 23505 = índice único: ya hay una entrada abierta (doble escaneo simultáneo)
      if (insertError?.code === '23505') {
        return res.status(409).json({
          success: false,
          message: 'Escaneo duplicado, inténtalo de nuevo'
        });
      }
      if (insertError) throw insertError;

      return res.status(201).json({
        success: true,
        action: 'entrada',
        message: `¡Bienvenido ${user.nombre}!`,
        user: {
          nombre: user.nombre
        },
        timestamp: nuevaEntrada.entrada_timestamp
      });
    }

    // 6. CASO B: Sí tiene entrada abierta → REGISTRAR SALIDA
    const salidaTimestamp = new Date().toISOString();
    
    const { error: updateError } = await supabase
      .from('entries')
      .update({ salida_timestamp: salidaTimestamp })
      .eq('id', entradaAbierta.id)
      .select()
      .single();

    if (updateError) throw updateError;

    const duracion = calcularDuracion(
      entradaAbierta.entrada_timestamp, 
      salidaTimestamp
    );

    return res.json({
      success: true,
      action: 'salida',
      message: `¡Hasta luego ${user.nombre}!`,
      user: {
        nombre: user.nombre
      },
      entrada: entradaAbierta.entrada_timestamp,
      salida: salidaTimestamp,
      duracion: duracion
    });

  } catch (error) {
    console.error('Error en registerEntry:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al registrar entrada/salida',
    });
  }
};

// ========== VER HISTORIAL DE ENTRADAS ==========
exports.getEntries = async (req, res) => {
  try {
    // Siempre el historial PROPIO, también para un admin (el de todos: GET /api/entries/all, paginado).
    // Las 1000 visitas más recientes de una persona bastan para su perfil y sus estadísticas.
    const { data: entries, error } = await supabase
      .from('entries')
      .select('id, user_id, entrada_timestamp, salida_timestamp')
      .eq('user_id', req.userId)
      .order('entrada_timestamp', { ascending: false })
      .limit(1000);

    if (error) throw error;

    return res.json({
      success: true,
      count: entries.length,
      entries: entries
    });

  } catch (error) {
    console.error('Error en getEntries:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener entradas',
    });
  }
};

// ========== HISTORIAL DE TODOS (SOLO ADMIN, PAGINADO) ==========
const allSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

exports.getAllEntries = async (req, res) => {
  try {
    const parsed = allSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: 'Parámetros no válidos' });
    }
    const { page, limit } = parsed.data;

    const { count, error: countError } = await supabase
      .from('entries')
      .select('id', { count: 'exact', head: true });
    if (countError) throw countError;

    const total = count ?? 0;
    const pages = Math.ceil(total / limit);
    const current = Math.min(page, Math.max(pages, 1));
    const from = (current - 1) * limit;

    let entries = [];
    if (total) {
      const { data, error } = await supabase
        .from('entries')
        .select('id, user_id, entrada_timestamp, salida_timestamp, users (id, nombre, username)')
        .order('entrada_timestamp', { ascending: false })
        .order('id', { ascending: false })
        .range(from, from + limit - 1);
      if (error) throw error;
      entries = data;
    }

    return res.json({ success: true, page: current, limit, total, pages, entries });
  } catch (error) {
    console.error('Error en getAllEntries:', error);
    return res.status(500).json({ success: false, message: 'Error al obtener el historial' });
  }
};

// ========== VER ENTRADAS DE HOY (SOLO ADMIN) ==========
exports.getTodayEntries = async (req, res) => {
  try {
    // Obtener fecha de hoy a las 00:00
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);

    const { data: entries, error } = await supabase
      .from('entries')
      .select(`
        *,
        users (id, nombre, username)
      `)
      .gte('entrada_timestamp', hoy.toISOString())
      .order('entrada_timestamp', { ascending: false });

    if (error) throw error;

    // Separar quién está dentro y quién ya salió
    const dentroDelGym = entries.filter(e => !e.salida_timestamp);
    const yaSalieron = entries.filter(e => e.salida_timestamp);

    return res.json({
      success: true,
      fecha: hoy.toISOString().split('T')[0],
      total_entradas: entries.length,
      dentro_ahora: dentroDelGym.length,
      ya_salieron: yaSalieron.length,
      entradas: entries
    });

  } catch (error) {
    console.error('Error en getTodayEntries:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener entradas de hoy',
    });
  }
};

// ========== VER QUIÉN ESTÁ DENTRO EN X MOMENTO ==========
exports.getCurrentlyInside = async (req, res) => {
  try {
    const { data: entries, error } = await supabase
      .from('entries')
      .select(`
        *,
        users (id, nombre, username)
      `)
      .is('salida_timestamp', null)
      .order('entrada_timestamp', { ascending: false });

    if (error) throw error;

    return res.json({
      success: true,
      count: entries.length,
      usuarios_dentro: entries
    });

  } catch (error) {
    console.error('Error en getCurrentlyInside:', error);
    return res.status(500).json({
      success: false,
      message: 'Error al obtener usuarios dentro',
    });
  }
};
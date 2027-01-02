// routes/palabras_rotas.js
// API de Palabras Rotas. Se monta desde server.js en /palabras_rotas.
// Requiere SUPABASE_URL y SUPABASE_SERVICE_ROLE configuradas en Render.

'use strict';

const express = require('express');
const { createClient } = require('@supabase/supabase-js');

const router = express.Router();

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE) {
  throw new Error('[PALABRAS_ROTAS] Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE en Render.');
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE, {
  auth: { autoRefreshToken: false, persistSession: false }
});

const TABLA_JUGADORES = 'jugadores_palabras_rotas';
const TABLA_PUNTAJES = 'puntajes_palabras_rotas';
const TABLA_RECORDS = 'records_por_jugada_palabras_rotas';

function errorRespuesta(res, status, mensaje, detalle) {
  const cuerpo = { error: mensaje };
  if (detalle) cuerpo.detalle = detalle;
  return res.status(status).json(cuerpo);
}

function esObjeto(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function esUUID(valor) {
  return typeof valor === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(valor);
}

function entero(valor, minimo = 0) {
  return Number.isSafeInteger(valor) && valor >= minimo;
}

function texto(valor, maximo = 120) {
  return typeof valor === 'string' && valor.trim().length > 0 &&
    valor.trim().length <= maximo;
}

// Acepta YYYYMMDD-HHMMSS (formato histórico de Godot) o ISO 8601.
function fechaAISO(valor) {
  if (valor === undefined || valor === null || valor === '') {
    return new Date().toISOString();
  }

  if (typeof valor !== 'string') return null;

  if (/^\d{8}-\d{6}$/.test(valor)) {
    const anio = Number(valor.slice(0, 4));
    const mes = Number(valor.slice(4, 6));
    const dia = Number(valor.slice(6, 8));
    const hora = Number(valor.slice(9, 11));
    const minuto = Number(valor.slice(11, 13));
    const segundo = Number(valor.slice(13, 15));
    const fecha = new Date(Date.UTC(anio, mes - 1, dia, hora, minuto, segundo));

    if (
      fecha.getUTCFullYear() !== anio ||
      fecha.getUTCMonth() !== mes - 1 ||
      fecha.getUTCDate() !== dia ||
      fecha.getUTCHours() !== hora ||
      fecha.getUTCMinutes() !== minuto ||
      fecha.getUTCSeconds() !== segundo
    ) return null;

    return fecha.toISOString();
  }

  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? null : fecha.toISOString();
}

function fechaAFormatoGodot(valor) {
  if (!valor) return null;
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) return null;

  const dos = n => String(n).padStart(2, '0');
  return `${fecha.getUTCFullYear()}${dos(fecha.getUTCMonth() + 1)}${dos(fecha.getUTCDate())}-${dos(fecha.getUTCHours())}${dos(fecha.getUTCMinutes())}${dos(fecha.getUTCSeconds())}`;
}

function presentarRegistro(registro) {
  if (!registro) return registro;
  return { ...registro, fechaHora: fechaAFormatoGodot(registro.fechahora) };
}

function numeroASufijo(numero) {
  let n = Math.max(1, numero);
  let salida = '';
  while (n > 0) {
    n--;
    salida = String.fromCharCode(65 + (n % 26)) + salida;
    n = Math.floor(n / 26);
  }
  return salida;
}

function paginacion(query, limiteDefecto = 50, limiteMaximo = 100) {
  const offsetRaw = query.offset === undefined ? 0 : Number(query.offset);
  const limitRaw = query.limit === undefined ? limiteDefecto : Number(query.limit);

  if (!Number.isSafeInteger(offsetRaw) || offsetRaw < 0 ||
      !Number.isSafeInteger(limitRaw) || limitRaw < 1 || limitRaw > limiteMaximo) {
    return null;
  }
  return { offset: offsetRaw, limit: limitRaw };
}

async function obtenerJugador(idJugador) {
  return supabase
    .from(TABLA_JUGADORES)
    .select('id_jugador,id_instalacion,apodo,sufijo,alias_publico,activo')
    .eq('id_jugador', idJugador)
    .maybeSingle();
}

// -----------------------------------------------------------------------------
// IDENTIDADES
// POST /palabras_rotas/jugadores
// Reutiliza la identidad de la misma instalación y apodo; crea una nueva si no
// existe. El servidor asigna sufijo y alias_publico.
// -----------------------------------------------------------------------------

router.post('/jugadores', async (req, res) => {
  const body = req.body;

  if (!esObjeto(body)) return errorRespuesta(res, 400, 'El cuerpo debe ser un objeto JSON.');
  if (!esUUID(body.id_instalacion)) {
    return errorRespuesta(res, 400, "El campo 'id_instalacion' debe ser un UUID válido.");
  }
  if (!texto(body.apodo, 24)) {
    return errorRespuesta(res, 400, "El campo 'apodo' debe contener entre 1 y 24 caracteres.");
  }

  const apodo = body.apodo.trim();
  try {
    const { data: existentes, error: errorBusqueda } = await supabase
      .from(TABLA_JUGADORES)
      .select('id_jugador,id_instalacion,apodo,sufijo,alias_publico,fecha_alta,fecha_ultima_actividad,activo')
      .eq('id_instalacion', body.id_instalacion)
      .ilike('apodo', apodo)
      .order('fecha_alta', { ascending: true })
      .limit(1);

    if (errorBusqueda) throw errorBusqueda;

    if (existentes && existentes.length > 0) {
      const jugador = existentes[0];
      const { error: errorActividad } = await supabase
        .from(TABLA_JUGADORES)
        .update({ fecha_ultima_actividad: new Date().toISOString(), activo: true })
        .eq('id_jugador', jugador.id_jugador);
      if (errorActividad) throw errorActividad;

      return res.status(200).json({
        mensaje: 'Identidad existente recuperada',
        existente: true,
        data: { ...jugador, activo: true }
      });
    }

    // El sufijo se calcula contando identidades con el mismo apodo en el
    // conjunto actual. La tabla existente no tiene una restricción UNIQUE
    // para apodo+sufijo; por eso no se promete unicidad transaccional ante
    // dos altas simultáneas. El alta normal desde el juego es secuencial.
    const { count, error: errorConteo } = await supabase
      .from(TABLA_JUGADORES)
      .select('id_jugador', { count: 'exact', head: true })
      .ilike('apodo', apodo);

    if (errorConteo) throw errorConteo;

    const sufijo = numeroASufijo((count || 0) + 1);
    const nuevo = {
      id_instalacion: body.id_instalacion,
      apodo,
      sufijo,
      alias_publico: `${apodo} (${sufijo})`,
      activo: true
    };

    const { data, error } = await supabase
      .from(TABLA_JUGADORES)
      .insert([nuevo])
      .select('id_jugador,id_instalacion,apodo,sufijo,alias_publico,fecha_alta,fecha_ultima_actividad,activo')
      .single();

    if (error) throw error;

    return res.status(201).json({
      mensaje: 'Identidad creada',
      existente: false,
      data
    });
  } catch (error) {
    console.error('[PALABRAS_ROTAS] Error en POST /jugadores:', error);
    return errorRespuesta(res, 500, 'No se pudo crear o recuperar la identidad.', error.message);
  }
});

// GET /palabras_rotas/jugadores?id_instalacion=UUID
// GET /palabras_rotas/jugadores?id_jugador=UUID
router.get('/jugadores', async (req, res) => {
  const { id_instalacion: idInstalacion, id_jugador: idJugador } = req.query;

  if ((!idInstalacion && !idJugador) || (idInstalacion && idJugador)) {
    return errorRespuesta(res, 400, 'Enviar exactamente uno: id_instalacion o id_jugador.');
  }
  if (idInstalacion && !esUUID(idInstalacion)) {
    return errorRespuesta(res, 400, "'id_instalacion' no es un UUID válido.");
  }
  if (idJugador && !esUUID(idJugador)) {
    return errorRespuesta(res, 400, "'id_jugador' no es un UUID válido.");
  }

  try {
    let consulta = supabase
      .from(TABLA_JUGADORES)
      .select('id_jugador,id_instalacion,apodo,sufijo,alias_publico,fecha_alta,fecha_ultima_actividad,activo');

    consulta = idInstalacion
      ? consulta.eq('id_instalacion', idInstalacion)
      : consulta.eq('id_jugador', idJugador);

    const { data, error } = await consulta
      .order('fecha_alta', { ascending: true })
      .limit(100);

    if (error) throw error;
    return res.json(data || []);
  } catch (error) {
    console.error('[PALABRAS_ROTAS] Error en GET /jugadores:', error);
    return errorRespuesta(res, 500, 'No se pudieron consultar las identidades.', error.message);
  }
});

// -----------------------------------------------------------------------------
// PUNTAJES DEL RANKING GENERAL
// Godot decide qué méritos insertar y cuántos conservar.
// -----------------------------------------------------------------------------

// GET /palabras_rotas/puntajes?version=...&id_jugador=...&offset=0&limit=50
router.get('/puntajes', async (req, res) => {
  const { id_jugador: idJugador, version } = req.query;
  const pagina = paginacion(req.query);

  if (!pagina) return errorRespuesta(res, 400, 'Paginación inválida: offset >= 0 y limit entre 1 y 100.');
  if (idJugador && !esUUID(idJugador)) return errorRespuesta(res, 400, "'id_jugador' no es un UUID válido.");
  if (version !== undefined && !texto(version, 80)) return errorRespuesta(res, 400, "'version' no es válida.");

  try {
    let consulta = supabase
      .from(TABLA_PUNTAJES)
      .select('*')
      .order('puntaje', { ascending: false })
      .order('fechahora', { ascending: true })
      .range(pagina.offset, pagina.offset + pagina.limit - 1);

    if (idJugador) consulta = consulta.eq('id_jugador', idJugador);
    if (version) consulta = consulta.eq('version', version);

    const { data, error } = await consulta;
    if (error) throw error;
    return res.json((data || []).map(presentarRegistro));
  } catch (error) {
    console.error('[PALABRAS_ROTAS] Error en GET /puntajes:', error);
    return errorRespuesta(res, 500, 'No se pudieron consultar los puntajes.', error.message);
  }
});

// POST /palabras_rotas/puntajes
router.post('/puntajes', async (req, res) => {
  const body = req.body;
  if (!esObjeto(body)) return errorRespuesta(res, 400, 'El cuerpo debe ser un objeto JSON.');
  if (!esUUID(body.id_jugador)) return errorRespuesta(res, 400, "'id_jugador' debe ser un UUID válido.");
  if (!entero(body.puntaje, 0)) return errorRespuesta(res, 400, "'puntaje' debe ser un entero >= 0.");
  if (!entero(body.jugada, 1)) return errorRespuesta(res, 400, "'jugada' debe ser un entero >= 1.");
  if (body.version !== undefined && !texto(body.version, 80)) return errorRespuesta(res, 400, "'version' no es válida.");
  if (body.dispositivo !== undefined && body.dispositivo !== null && !texto(body.dispositivo, 80)) return errorRespuesta(res, 400, "'dispositivo' no es válido.");
  if (body.ubicacion !== undefined && body.ubicacion !== null && !texto(body.ubicacion, 120)) return errorRespuesta(res, 400, "'ubicacion' no es válida.");
  if (body.desafios !== undefined && !entero(body.desafios, 0)) return errorRespuesta(res, 400, "'desafios' debe ser un entero >= 0.");

  const fecha = fechaAISO(body.fechahora);
  if (!fecha) return errorRespuesta(res, 400, "'fechahora' debe ser YYYYMMDD-HHMMSS o una fecha ISO válida.");

  try {
    const { data: jugador, error: errorJugador } = await obtenerJugador(body.id_jugador);
    if (errorJugador) throw errorJugador;
    if (!jugador || jugador.activo === false) return errorRespuesta(res, 404, 'La identidad no existe o está inactiva.');

    const registro = {
      id_jugador: jugador.id_jugador,
      nombre: jugador.alias_publico,
      puntaje: body.puntaje,
      jugada: body.jugada,
      version: body.version ? body.version.trim() : 'desconocida',
      dispositivo: body.dispositivo ?? null,
      ubicacion: body.ubicacion ?? null,
      fechahora: fecha,
      nivel: body.nivel !== undefined ? String(body.nivel) : String(body.jugada),
      desafios: body.desafios ?? 0
    };

    const { data, error } = await supabase
      .from(TABLA_PUNTAJES)
      .insert([registro])
      .select()
      .single();

    if (error) throw error;
    return res.status(201).json({ mensaje: 'Puntaje insertado', data: presentarRegistro(data) });
  } catch (error) {
    console.error('[PALABRAS_ROTAS] Error en POST /puntajes:', error);
    return errorRespuesta(res, 500, 'No se pudo insertar el puntaje.', error.message);
  }
});

// -----------------------------------------------------------------------------
// RECORDS POR JUGADA
// Un registro por jugador y jugada. Supabase administra atómicamente el
// reemplazo y el máximo global de 10 registros por número de jugada.
// -----------------------------------------------------------------------------

// GET /palabras_rotas/records-por-jugada?jugada=...&version=...&id_jugador=...
router.get('/records-por-jugada', async (req, res) => {
  const { jugada, version, id_jugador: idJugador } = req.query;
  const pagina = paginacion(req.query);

  if (!pagina) return errorRespuesta(res, 400, 'Paginación inválida: offset >= 0 y limit entre 1 y 100.');
  if (jugada !== undefined && (!/^[1-9]\d*$/.test(String(jugada)) || !Number.isSafeInteger(Number(jugada)))) {
    return errorRespuesta(res, 400, "'jugada' debe ser un entero >= 1.");
  }
  if (version !== undefined && !texto(version, 80)) return errorRespuesta(res, 400, "'version' no es válida.");
  if (idJugador && !esUUID(idJugador)) return errorRespuesta(res, 400, "'id_jugador' no es un UUID válido.");

  try {
    let consulta = supabase
      .from(TABLA_RECORDS)
      .select('*')
      .order('jugada', { ascending: true })
      .order('puntaje', { ascending: false })
      .order('fechahora', { ascending: true })
      .range(pagina.offset, pagina.offset + pagina.limit - 1);

    if (jugada !== undefined) consulta = consulta.eq('jugada', Number(jugada));
    if (version) consulta = consulta.eq('version', version);
    if (idJugador) consulta = consulta.eq('id_jugador', idJugador);

    const { data, error } = await consulta;
    if (error) throw error;
    return res.json((data || []).map(presentarRegistro));
  } catch (error) {
    console.error('[PALABRAS_ROTAS] Error en GET /records-por-jugada:', error);
    return errorRespuesta(res, 500, 'No se pudieron consultar los records por jugada.', error.message);
  }
});

// POST /palabras_rotas/records-por-jugada
// La función SQL incorpora/actualiza el resultado y recorta a 10 registros
// globales para esa jugada dentro de una única transacción.
router.post('/records-por-jugada', async (req, res) => {
  const body = req.body;
  if (!esObjeto(body)) return errorRespuesta(res, 400, 'El cuerpo debe ser un objeto JSON.');
  if (!esUUID(body.id_jugador)) return errorRespuesta(res, 400, "'id_jugador' debe ser un UUID válido.");
  if (!entero(body.jugada, 1)) return errorRespuesta(res, 400, "'jugada' debe ser un entero >= 1.");
  if (!entero(body.puntaje, 0)) return errorRespuesta(res, 400, "'puntaje' debe ser un entero >= 0.");
  if (!texto(body.version, 80)) return errorRespuesta(res, 400, "'version' debe ser un texto no vacío.");

  const fecha = fechaAISO(body.fechahora);
  if (!fecha) return errorRespuesta(res, 400, "'fechahora' debe ser YYYYMMDD-HHMMSS o una fecha ISO válida.");

  try {
    const { data: jugador, error: errorJugador } = await obtenerJugador(body.id_jugador);
    if (errorJugador) throw errorJugador;
    if (!jugador || jugador.activo === false) return errorRespuesta(res, 404, 'La identidad no existe o está inactiva.');

    const { data, error } = await supabase.rpc('registrar_record_por_jugada', {
      p_id_jugador: jugador.id_jugador,
      p_jugada: body.jugada,
      p_puntaje: body.puntaje,
      p_version: body.version.trim(),
      p_fechahora: fecha
    });

    if (error) throw error;
    if (!data || typeof data !== 'object') {
      throw new Error('La función registrar_record_por_jugada devolvió una respuesta inválida.');
    }

    return res.status(200).json({
      mensaje: data.conservado
        ? 'Record procesado y conservado'
        : 'El resultado no quedó entre los 10 registros conservados para esta jugada',
      conservado: data.conservado === true,
      motivo: data.motivo || null,
      data: data.registro ? presentarRegistro(data.registro) : null
    });
  } catch (error) {
    console.error('[PALABRAS_ROTAS] Error en POST /records-por-jugada:', error);
    return errorRespuesta(res, 500, 'No se pudo procesar el record por jugada.', error.message);
  }
});

// -----------------------------------------------------------------------------
// COMPATIBILIDAD CON la versión anterior de Godot.
// Estas rutas NO crean identidad ni asocian id_jugador/jugada.
// ----------------------------------------------------------------------------- 

router.get('/', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from(TABLA_PUNTAJES)
      .select('*')
      .order('puntaje', { ascending: false })
      .limit(100);

    if (error) throw error;
    return res.json((data || []).map(presentarRegistro));
  } catch (error) {
    console.error('[PALABRAS_ROTAS] Error en GET legado:', error);
    return errorRespuesta(res, 500, 'No se pudo leer el ranking.', error.message);
  }
});

router.post('/', async (req, res) => {
  const body = req.body;
  if (!esObjeto(body) || !texto(body.nombre, 120) ||
      typeof body.puntaje !== 'number' || !Number.isFinite(body.puntaje) ||
      body.puntaje < 0) {
    return errorRespuesta(res, 400, 'Formato inválido: se requiere nombre y puntaje numérico >= 0.');
  }

  const fecha = fechaAISO(body.fechaHora ?? body.fechahora);
  if (!fecha) return errorRespuesta(res, 400, "'fechaHora' debe ser YYYYMMDD-HHMMSS o una fecha ISO válida.");

  const registro = {
    nombre: body.nombre.trim(),
    puntaje: Math.trunc(body.puntaje),
    version: texto(body.version, 80) ? body.version.trim() : 'desconocida',
    dispositivo: body.dispositivo ?? null,
    ubicacion: body.ubicacion ?? null,
    fechahora: fecha,
    nivel: body.nivel !== undefined ? String(body.nivel) : '1',
    desafios: entero(body.desafios, 0) ? body.desafios : 0
  };

  try {
    const { data, error } = await supabase
      .from(TABLA_PUNTAJES)
      .insert([registro])
      .select()
      .single();

    if (error) throw error;
    return res.status(201).json({ mensaje: 'Puntaje guardado', data: presentarRegistro(data) });
  } catch (error) {
    console.error('[PALABRAS_ROTAS] Error en POST legado:', error);
    return errorRespuesta(res, 500, 'No se pudo guardar el puntaje.', error.message);
  }
});

module.exports = router;

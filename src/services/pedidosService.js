import { supabase } from './supabaseClient.js'
import { MENSAJES_VALIDACION } from '../utils/validacionPedido.js'

/**
 * Acceso a los datos de pedidos (tarea 4.1): lectura, creación, edición, marcado
 * como preparado y suscripción Realtime a los cambios de pedidos.
 *
 * El aislamiento entre carnicerías lo garantiza RLS en PostgreSQL:
 *   - empleados_negocios: solo la membresía de auth.uid()
 *   - pedidos: solo los del negocio de esa membresía
 * Los filtros de este archivo expresan la intención, pero no sustituyen a RLS.
 *
 * Ninguna función lanza excepciones: devuelven { data, error } con mensajes
 * comprensibles y nunca el texto técnico del servidor.
 */

// Columnas explícitas en lugar de '*': solo se pide lo que usa la aplicación.
const COLUMNAS_PEDIDO = [
  'id',
  'negocio_id',
  'folio',
  'fecha_hora',
  'cliente_nombre',
  'cliente_telefono',
  'tipo_entrega',
  'entrega_direccion',
  'entrega_zona',
  'productos',
  'importe',
  'forma_pago',
  'observaciones',
  'estado',
].join(', ')

export const MENSAJES_CONSULTA = {
  configuracion:
    'No se pudo acceder a los datos de la carnicería. La configuración del servidor está incompleta; contacta al administrador.',
  membresiaInvalida:
    'Tu cuenta tiene una asociación de carnicería inválida. Contacta al administrador.',
  permiso: 'No tienes permiso para consultar esta información.',
  sesion: 'Tu sesión ha expirado. Por favor inicia sesión de nuevo.',
  conexion: 'No se pudieron cargar los pedidos. Verifica tu conexión a internet.',
  sinNegocio: 'No hay una carnicería asociada a tu cuenta.',
  generico: 'Ocurrió un error inesperado al cargar los datos. Intenta de nuevo más tarde.',
}

/**
 * Traduce un error de PostgREST / supabase-js (o de red) a un mensaje para el empleado.
 * @param {unknown} error
 * @returns {string}
 */
export function mensajeErrorConsulta(error) {
  if (!error || typeof error !== 'object') return MENSAJES_CONSULTA.generico
  const { code, status, message = '' } = error

  // Tabla o esquema no expuestos en la Data API.
  if (code === 'PGRST205' || code === 'PGRST106' || status === 404) {
    return MENSAJES_CONSULTA.configuracion
  }
  // maybeSingle() recibió más de una fila: viola UNIQUE (user_id); no se elige ninguna.
  if (code === 'PGRST116') return MENSAJES_CONSULTA.membresiaInvalida
  // Token inválido o expirado.
  if (code === 'PGRST301' || code === 'PGRST303' || status === 401) {
    return MENSAJES_CONSULTA.sesion
  }
  // Permiso SQL denegado.
  if (code === '42501' || status === 403) return MENSAJES_CONSULTA.permiso
  // Fallo de red.
  if (error instanceof TypeError || /failed to fetch|network|fetch failed/i.test(message)) {
    return MENSAJES_CONSULTA.conexion
  }
  return MENSAJES_CONSULTA.generico
}

/**
 * Convierte una fila de PostgreSQL (snake_case) al objeto Pedido del diseño (camelCase).
 * NULL en importe se conserva como null (Importe_Pendiente); NUMERIC pasa a number.
 */
export function mapearDesdeSQL(row) {
  return {
    id: row.id,
    negocioId: row.negocio_id,
    folio: Number(row.folio),
    fechaHora: row.fecha_hora,
    cliente: {
      nombre: row.cliente_nombre ?? '',
      telefono: row.cliente_telefono ?? '',
    },
    tipoEntrega: row.tipo_entrega,
    entrega: {
      direccion: row.entrega_direccion ?? '',
      zona: row.entrega_zona ?? '',
    },
    productos: row.productos ?? '',
    importe: row.importe === null || row.importe === undefined ? null : Number(row.importe),
    formaPago: row.forma_pago ?? '',
    observaciones: row.observaciones ?? '',
    estado: row.estado,
  }
}

/**
 * Obtiene la carnicería del empleado autenticado.
 *
 * No filtra por user_id: la política RLS "empleado_lee_su_membresia" ya limita
 * la consulta a auth.uid(), y UNIQUE (user_id) garantiza como máximo una fila.
 * No se usa ningún identificador fijo ni metadatos del usuario.
 *
 * @returns {Promise<{ data: string | null, error: string | null }>}
 *   data = negocio_id, o null si la cuenta no tiene carnicería.
 */
export async function obtenerNegocioDelEmpleado() {
  try {
    const { data, error } = await supabase
      .from('empleados_negocios')
      .select('negocio_id')
      .maybeSingle()

    if (error) return { data: null, error: mensajeErrorConsulta(error) }
    return { data: data?.negocio_id ?? null, error: null }
  } catch (error) {
    return { data: null, error: mensajeErrorConsulta(error) }
  }
}

/**
 * Carga los pedidos de una carnicería, del más reciente al más antiguo.
 *
 * @param {string} negocioId  obtenido con obtenerNegocioDelEmpleado()
 * @returns {Promise<{ data: object[], error: string | null }>}
 */
export async function getPedidos(negocioId) {
  if (!negocioId) return { data: [], error: MENSAJES_CONSULTA.sinNegocio }

  try {
    const { data, error } = await supabase
      .from('pedidos')
      .select(COLUMNAS_PEDIDO)
      .eq('negocio_id', negocioId)
      .order('fecha_hora', { ascending: false })

    if (error) return { data: [], error: mensajeErrorConsulta(error) }

    const filas = Array.isArray(data) ? data : []
    // Defensa adicional: RLS ya impide ver otros negocios; si apareciera alguna
    // fila ajena, se descarta en lugar de mostrarla.
    return {
      data: filas.filter((fila) => fila.negocio_id === negocioId).map(mapearDesdeSQL),
      error: null,
    }
  } catch (error) {
    return { data: [], error: mensajeErrorConsulta(error) }
  }
}

// ---------------------------------------------------------------------------
// Creación de pedidos: ÚNICAMENTE mediante la función SQL crear_pedido.
// No existe INSERT directo (está revocado en la base de datos).
// ---------------------------------------------------------------------------

export const MENSAJES_GUARDADO = {
  datos: 'Revisa los datos del pedido e intenta de nuevo.',
  accesoDenegado: 'No tienes permiso para registrar pedidos en esta carnicería.',
  sesion: MENSAJES_CONSULTA.sesion,
  permiso: 'No tienes permiso para realizar esta acción.',
  configuracion: MENSAJES_CONSULTA.configuracion,
  folio: 'No se pudo asignar el folio. Intenta de nuevo.',
  conexion:
    'No se pudo confirmar el guardado por un problema de conexión. Revisa la lista de pedidos antes de volver a intentarlo.',
  sinConfirmacion:
    'El servidor no confirmó el registro del pedido. Revisa la lista de pedidos antes de volver a intentarlo.',
  sinNegocio: MENSAJES_CONSULTA.sinNegocio,
  generico: 'Ocurrió un error inesperado al guardar el pedido.',
}

// Fragmentos de los mensajes DATOS_INVALIDOS definidos en las migraciones 002 y 003.
// Se usan solo para ELEGIR un mensaje propio; el texto del servidor nunca se muestra.
// El orden importa: "decimales" se revisa antes que el fragmento general "importe".
const ERRORES_DE_DATOS = [
  ['nombre del cliente', MENSAJES_VALIDACION.clienteNombre],
  ['tipo de entrega', MENSAJES_VALIDACION.tipoEntrega],
  ['direcci', MENSAJES_VALIDACION.direccion],
  ['zona', MENSAJES_VALIDACION.zona],
  ['productos', MENSAJES_VALIDACION.productos],
  ['forma de pago', MENSAJES_VALIDACION.formaPago],
  ['decimales', MENSAJES_VALIDACION.importeFormato],
  ['importe', MENSAJES_VALIDACION.importe],
]

const esFalloDeRed = (error) =>
  error instanceof TypeError ||
  error.status === 0 ||
  /failed to fetch|fetch failed|network|load failed/i.test(error.message ?? '')

/**
 * Clasificación común a las funciones RPC de escritura (crear_pedido y
 * editar_pedido). `mensajes` aporta los textos propios de cada operación.
 * `incierto: true` indica que la operación PUDO haberse aplicado (p. ej. se
 * perdió la respuesta): no se debe reintentar a ciegas.
 */
function clasificarErrorComun(error, MENSAJES) {
  const resultado = (mensaje, incierto = false) => ({ mensaje, incierto })
  if (!error || typeof error !== 'object') return resultado(MENSAJES.generico)

  const { code, status } = error
  const texto = String(error.message ?? '').toLowerCase()

  if (code === '22023' || texto.startsWith('datos_invalidos')) {
    const conocido = ERRORES_DE_DATOS.find(([fragmento]) => texto.includes(fragmento))
    return resultado(conocido ? conocido[1] : MENSAJES.datos)
  }
  if (texto.startsWith('acceso_denegado')) return resultado(MENSAJES.accesoDenegado)
  if (
    texto.startsWith('no_autenticado') ||
    code === 'PGRST301' ||
    code === 'PGRST303' ||
    status === 401
  ) {
    return resultado(MENSAJES.sesion)
  }
  if (code === '42501' || status === 403) return resultado(MENSAJES.permiso)
  if (
    code === 'PGRST202' ||
    code === 'PGRST106' ||
    code === 'P0002' ||
    texto.startsWith('negocio_no_encontrado') ||
    status === 404
  ) {
    return resultado(MENSAJES.configuracion)
  }
  if (code === '23505') return resultado(MENSAJES.folio)
  if (code === '23514' || code === '23502') return resultado(MENSAJES.datos)
  if (esFalloDeRed(error)) return resultado(MENSAJES.conexion, true)
  if (typeof status === 'number' && status >= 500 && !code) {
    return resultado(MENSAJES.sinConfirmacion, true)
  }
  return resultado(MENSAJES.generico)
}

/**
 * Clasifica un error de supabase.rpc('crear_pedido').
 * @returns {{ mensaje: string, incierto: boolean }}
 */
export function clasificarErrorGuardado(error) {
  return clasificarErrorComun(error, MENSAJES_GUARDADO)
}

/** Parámetros de datos comunes a crear_pedido y editar_pedido. */
function parametrosDeDatos(datos) {
  const texto = (valor) => String(valor ?? '').trim()
  return {
    p_cliente_nombre: texto(datos.clienteNombre),
    p_cliente_telefono: texto(datos.clienteTelefono),
    p_tipo_entrega: datos.tipoEntrega,
    p_entrega_dir: texto(datos.direccion),
    p_entrega_zona: texto(datos.zona),
    p_productos: texto(datos.productos),
    p_importe: datos.importe ?? null,
    p_forma_pago: datos.formaPago,
    p_observaciones: texto(datos.observaciones),
  }
}

/**
 * Registra un pedido con la función SQL crear_pedido. La función verifica la
 * membresía del empleado, genera el folio de forma atómica e inserta el pedido
 * en una sola transacción.
 *
 * @param {string} negocioId  obtenido con obtenerNegocioDelEmpleado() (nunca fijo)
 * @param {object} datos      resultado de prepararDatosPedido()
 * @returns {Promise<{ data: object | null, error: string | null, incierto: boolean }>}
 */
export async function createPedido(negocioId, datos) {
  if (!negocioId) return { data: null, error: MENSAJES_GUARDADO.sinNegocio, incierto: false }

  try {
    const { data, error } = await supabase.rpc('crear_pedido', {
      p_negocio_id: negocioId,
      ...parametrosDeDatos(datos),
    })

    if (error) {
      const { mensaje, incierto } = clasificarErrorGuardado(error)
      return { data: null, error: mensaje, incierto }
    }

    const fila = Array.isArray(data) ? data[0] : data
    if (!fila || !fila.id || fila.negocio_id !== negocioId) {
      return { data: null, error: MENSAJES_GUARDADO.sinConfirmacion, incierto: true }
    }
    return { data: mapearDesdeSQL(fila), error: null, incierto: false }
  } catch (error) {
    const { mensaje, incierto } = clasificarErrorGuardado(error)
    return { data: null, error: mensaje, incierto }
  }
}

// ---------------------------------------------------------------------------
// Edición de pedidos: ÚNICAMENTE mediante la función SQL editar_pedido (003).
// No existe UPDATE directo (está revocado en la base de datos). La función toma
// la carnicería de la membresía del empleado; aquí no se envía negocio_id.
// ---------------------------------------------------------------------------

export const MENSAJES_EDICION = {
  datos: MENSAJES_GUARDADO.datos,
  accesoDenegado: 'No tienes permiso para modificar pedidos de esta carnicería.',
  sesion: MENSAJES_CONSULTA.sesion,
  permiso: MENSAJES_GUARDADO.permiso,
  configuracion: MENSAJES_CONSULTA.configuracion,
  noEncontrado: 'Este pedido ya no está disponible. Revisa la lista de pedidos.',
  noEditable: 'Este pedido ya no está pendiente y no se puede editar.',
  sinPedido: 'No se indicó qué pedido modificar.',
  conexion:
    'No se pudo confirmar si los cambios se guardaron por un problema de conexión. Revisa el pedido antes de volver a intentarlo.',
  sinConfirmacion:
    'El servidor no confirmó los cambios del pedido. Revisa el pedido antes de volver a intentarlo.',
  generico: 'Ocurrió un error inesperado al guardar los cambios del pedido.',
}
// editar_pedido no asigna folios; un 23505 se trata como error genérico.
const MENSAJES_EDICION_COMUNES = { ...MENSAJES_EDICION, folio: MENSAJES_EDICION.generico }

/**
 * Clasifica un error de supabase.rpc('editar_pedido').
 * `desactualizado: true` indica que la lista local ya no refleja el servidor
 * (el pedido no existe, es de otra carnicería o ya no está pendiente).
 *
 * @returns {{ mensaje: string, incierto: boolean, desactualizado: boolean }}
 */
export function clasificarErrorEdicion(error) {
  const texto = String(error?.message ?? '').toLowerCase()
  const code = error?.code

  if (code === 'CF001' || texto.startsWith('pedido_no_encontrado') || code === '22P02') {
    return { mensaje: MENSAJES_EDICION.noEncontrado, incierto: false, desactualizado: true }
  }
  if (code === 'CF002' || texto.startsWith('pedido_no_editable')) {
    return { mensaje: MENSAJES_EDICION.noEditable, incierto: false, desactualizado: true }
  }
  return { ...clasificarErrorComun(error, MENSAJES_EDICION_COMUNES), desactualizado: false }
}

/**
 * Modifica los datos de un pedido pendiente con la función SQL editar_pedido.
 * La función valida sesión, membresía, estado y datos, y actualiza solo los
 * campos editables: id, negocio_id, folio, fecha_hora y estado no cambian.
 *
 * @param {string} id      id del pedido a modificar
 * @param {object} datos   resultado de prepararDatosPedido()
 * @returns {Promise<{ data: object | null, error: string | null, incierto: boolean, desactualizado: boolean }>}
 */
export async function updatePedido(id, datos) {
  const fallo = (r) => ({ data: null, error: r.mensaje, incierto: r.incierto, desactualizado: r.desactualizado })

  if (!id) return fallo({ mensaje: MENSAJES_EDICION.sinPedido, incierto: false, desactualizado: false })

  try {
    const { data, error } = await supabase.rpc('editar_pedido', {
      p_pedido_id: id,
      ...parametrosDeDatos(datos),
    })

    if (error) return fallo(clasificarErrorEdicion(error))

    const fila = Array.isArray(data) ? data[0] : data
    if (!fila || fila.id !== id) {
      return fallo({ mensaje: MENSAJES_EDICION.sinConfirmacion, incierto: true, desactualizado: false })
    }
    return { data: mapearDesdeSQL(fila), error: null, incierto: false, desactualizado: false }
  } catch (error) {
    return fallo(clasificarErrorEdicion(error))
  }
}

// ---------------------------------------------------------------------------
// Marcar preparado: ÚNICAMENTE mediante la función SQL marcar_pedido_preparado
// (migración 005). No existe UPDATE directo (003 lo revocó, incluido estado).
// Solo se envía el id: la función toma la carnicería de la membresía del
// empleado y el único cambio posible es 'pendiente' → 'preparado'.
// ---------------------------------------------------------------------------

export const MENSAJES_PREPARADO = {
  accesoDenegado: 'No tienes permiso para modificar pedidos de esta carnicería.',
  sesion: MENSAJES_CONSULTA.sesion,
  permiso: MENSAJES_GUARDADO.permiso,
  configuracion: MENSAJES_CONSULTA.configuracion,
  noEncontrado: 'Este pedido ya no está disponible. Revisa la lista de pedidos.',
  yaPreparado: 'Este pedido ya está preparado.',
  concurrencia:
    'Otro empleado estaba modificando este pedido. Revisa la lista de pedidos e intenta de nuevo.',
  sinPedido: 'No se indicó qué pedido marcar como preparado.',
  conexion:
    'No se pudo confirmar si el pedido se marcó como preparado por un problema de conexión. Revisa la lista de pedidos antes de volver a intentarlo.',
  sinConfirmacion:
    'El servidor no confirmó que el pedido se marcara como preparado. Revisa la lista de pedidos antes de volver a intentarlo.',
  generico: 'Ocurrió un error inesperado al marcar el pedido como preparado.',
}
// marcar_pedido_preparado no valida datos ni asigna folios: esos casos (que no
// deberían ocurrir) se presentan con el mensaje genérico.
const MENSAJES_PREPARADO_COMUNES = {
  ...MENSAJES_PREPARADO,
  datos: MENSAJES_PREPARADO.generico,
  folio: MENSAJES_PREPARADO.generico,
}

/**
 * Clasifica un error de supabase.rpc('marcar_pedido_preparado').
 * `desactualizado: true` indica que la lista local ya no refleja el servidor
 * (el pedido no existe, es de otra carnicería, ya está preparado o lo estaba
 * modificando otra operación).
 *
 * @returns {{ mensaje: string, incierto: boolean, desactualizado: boolean }}
 */
export function clasificarErrorPreparado(error) {
  const texto = String(error?.message ?? '').toLowerCase()
  const code = error?.code
  const desactualizado = (mensaje) => ({ mensaje, incierto: false, desactualizado: true })

  if (code === 'CF001' || texto.startsWith('pedido_no_encontrado') || code === '22P02') {
    return desactualizado(MENSAJES_PREPARADO.noEncontrado)
  }
  if (code === 'CF002' || texto.startsWith('pedido_no_pendiente')) {
    return desactualizado(MENSAJES_PREPARADO.yaPreparado)
  }
  // Conflicto de concurrencia (aislamiento SERIALIZABLE o bloqueo mutuo): la
  // transacción se revirtió, nada se aplicó; conviene recargar.
  if (code === '40001' || code === '40P01') {
    return desactualizado(MENSAJES_PREPARADO.concurrencia)
  }
  // La función no valida datos: un 22023 no debe mostrarse como error de formulario.
  if (code === '22023' || texto.startsWith('datos_invalidos')) {
    return { mensaje: MENSAJES_PREPARADO.generico, incierto: false, desactualizado: false }
  }
  return { ...clasificarErrorComun(error, MENSAJES_PREPARADO_COMUNES), desactualizado: false }
}

/**
 * Marca un pedido pendiente como preparado con la función SQL
 * marcar_pedido_preparado. La función valida sesión, membresía y estado, y
 * actualiza solo la columna estado.
 *
 * @param {string} id  id del pedido a marcar
 * @returns {Promise<{ data: object | null, error: string | null, incierto: boolean, desactualizado: boolean }>}
 */
export async function marcarPedidoPreparado(id) {
  const fallo = (r) => ({ data: null, error: r.mensaje, incierto: r.incierto, desactualizado: r.desactualizado })

  if (!id) return fallo({ mensaje: MENSAJES_PREPARADO.sinPedido, incierto: false, desactualizado: false })

  try {
    const { data, error } = await supabase.rpc('marcar_pedido_preparado', { p_pedido_id: id })

    if (error) return fallo(clasificarErrorPreparado(error))

    const fila = Array.isArray(data) ? data[0] : data
    // Solo se acepta la confirmación del mismo pedido, ya en estado 'preparado'.
    if (!fila || fila.id !== id || fila.estado !== 'preparado') {
      return fallo({ mensaje: MENSAJES_PREPARADO.sinConfirmacion, incierto: true, desactualizado: false })
    }
    return { data: mapearDesdeSQL(fila), error: null, incierto: false, desactualizado: false }
  } catch (error) {
    return fallo(clasificarErrorPreparado(error))
  }
}

// ---------------------------------------------------------------------------
// Realtime: suscripción a INSERT y UPDATE de pedidos (tarea 4.1)
//
// La tabla public.pedidos está en la publicación supabase_realtime (migración 004).
// Realtime autoriza cada evento con la política SELECT de pedidos para el rol del
// suscriptor: RLS es la barrera de seguridad. El filtro por negocio_id del canal
// solo reduce el tráfico, y además cada fila se valida aquí antes de entregarla.
// ---------------------------------------------------------------------------

/** Estados que suscribirPedidos comunica a onEstado. */
export const ESTADO_REALTIME = Object.freeze({
  conectado: 'conectado',
  desconectado: 'desconectado',
})

/** Motivos de una desconexión inesperada. */
export const MOTIVO_DESCONEXION = Object.freeze({
  error: 'error',
  tiempoAgotado: 'tiempo_agotado',
  cerrado: 'cerrado',
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ESTADOS_PEDIDO = ['pendiente', 'preparado']
const TIPOS_ENTREGA = ['domicilio', 'tienda']
// No hace nada: se devuelve cuando no hay nada que cancelar.
const CANCELAR_VACIO = () => Promise.resolve()

let contadorCanales = 0

/**
 * Nombre de canal único por suscripción. supabase-js 2.119 devuelve el canal ya
 * existente si se pide uno con el mismo nombre (RealtimeClient.channel busca por
 * topic): con un nombre fijo, una segunda suscripción (StrictMode, cambio de
 * sesión) reutilizaría el canal anterior y acumularía callbacks. El nombre no
 * incluye el negocioId, para no exponerlo en el topic.
 */
function nombreDeCanal() {
  contadorCanales += 1
  const aleatorio =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : Math.random().toString(36).slice(2)
  return `pedidos-${contadorCanales}-${aleatorio}`
}

/**
 * Valida una fila recibida por Realtime antes de entregarla. Solo acepta filas
 * completas del negocio suscrito; cualquier otra se descarta.
 */
function esFilaValida(fila, negocioId) {
  if (!fila || typeof fila !== 'object') return false
  if (typeof fila.id !== 'string' || !UUID.test(fila.id)) return false
  if (fila.negocio_id !== negocioId) return false
  const folio = Number(fila.folio)
  if (!Number.isSafeInteger(folio) || folio < 1) return false
  if (typeof fila.fecha_hora !== 'string' || Number.isNaN(Date.parse(fila.fecha_hora))) return false
  if (!ESTADOS_PEDIDO.includes(fila.estado)) return false
  if (!TIPOS_ENTREGA.includes(fila.tipo_entrega)) return false
  if (fila.importe !== null && fila.importe !== undefined && !Number.isFinite(Number(fila.importe))) {
    return false
  }
  return true
}

// Llama a un callback del consumidor sin dejar que un error suyo se propague al
// cliente de Realtime.
function notificar(callback, ...argumentos) {
  if (typeof callback !== 'function') return
  try {
    callback(...argumentos)
  } catch {
    // Un error del consumidor no debe romper la suscripción.
  }
}

/**
 * Se suscribe a los INSERT y UPDATE de los pedidos de una carnicería.
 *
 * - No se suscribe si negocioId no es un UUID válido: devuelve una función de
 *   cancelación que no hace nada.
 * - onInsert(pedido) y onUpdate(pedido) reciben el Pedido ya convertido con
 *   mapearDesdeSQL. Las filas inválidas, de otro negocio o con un tipo de evento
 *   inesperado se descartan.
 * - onEstado({ estado, motivo?, reconexion? }):
 *     SUBSCRIBED     → { estado: 'conectado', reconexion } (reconexion = true si
 *                      ya hubo un SUBSCRIBED antes en esta suscripción)
 *     CHANNEL_ERROR  → { estado: 'desconectado', motivo: 'error' }
 *     TIMED_OUT      → { estado: 'desconectado', motivo: 'tiempo_agotado' }
 *     CLOSED         → { estado: 'desconectado', motivo: 'cerrado' } solo si el
 *                      cierre es inesperado; el cierre por cancelar() no se notifica.
 * - Devuelve cancelar(): idempotente. Desde la primera llamada ningún callback
 *   vuelve a ejecutarse, aunque lleguen eventos tardíos. Libera el canal con
 *   supabase.removeChannel y devuelve una promesa que nunca se rechaza, aunque la
 *   limpieza falle de forma síncrona o asíncrona.
 * - Nunca lanza excepciones. Si no se puede crear el canal, notifica
 *   { estado: 'desconectado', motivo: 'error' }.
 *
 * @param {string} negocioId
 * @param {{
 *   onInsert?: (pedido: object) => void,
 *   onUpdate?: (pedido: object) => void,
 *   onEstado?: (estado: { estado: string, motivo?: string, reconexion?: boolean }) => void,
 * }} [manejadores]
 * @returns {() => Promise<void>} cancelar
 */
export function suscribirPedidos(negocioId, manejadores = {}) {
  if (typeof negocioId !== 'string' || !UUID.test(negocioId)) return CANCELAR_VACIO

  const { onInsert, onUpdate, onEstado } = manejadores ?? {}
  let cancelado = false
  let canal = null
  let yaConectado = false
  let limpieza = null

  function cancelar() {
    if (limpieza) return limpieza
    cancelado = true
    limpieza = new Promise((resolver) => {
      if (!canal) {
        resolver()
        return
      }
      try {
        Promise.resolve(supabase.removeChannel(canal)).then(
          () => resolver(),
          () => resolver(),
        )
      } catch {
        resolver()
      }
    })
    return limpieza
  }

  function recibir(tipoEsperado, callback) {
    return (payload) => {
      if (cancelado) return
      if (payload?.eventType !== undefined && payload.eventType !== tipoEsperado) return
      const fila = payload?.new
      if (!esFilaValida(fila, negocioId)) return
      notificar(callback, mapearDesdeSQL(fila))
    }
  }

  function alCambiarEstado(estado) {
    if (cancelado) return
    if (estado === 'SUBSCRIBED') {
      const reconexion = yaConectado
      yaConectado = true
      notificar(onEstado, { estado: ESTADO_REALTIME.conectado, reconexion })
    } else if (estado === 'CHANNEL_ERROR') {
      notificar(onEstado, { estado: ESTADO_REALTIME.desconectado, motivo: MOTIVO_DESCONEXION.error })
    } else if (estado === 'TIMED_OUT') {
      notificar(onEstado, { estado: ESTADO_REALTIME.desconectado, motivo: MOTIVO_DESCONEXION.tiempoAgotado })
    } else if (estado === 'CLOSED') {
      notificar(onEstado, { estado: ESTADO_REALTIME.desconectado, motivo: MOTIVO_DESCONEXION.cerrado })
    }
  }

  const filtro = { schema: 'public', table: 'pedidos', filter: `negocio_id=eq.${negocioId}` }
  try {
    canal = supabase.channel(nombreDeCanal())
    canal
      .on('postgres_changes', { event: 'INSERT', ...filtro }, recibir('INSERT', onInsert))
      .on('postgres_changes', { event: 'UPDATE', ...filtro }, recibir('UPDATE', onUpdate))
      .subscribe(alCambiarEstado)
  } catch {
    notificar(onEstado, { estado: ESTADO_REALTIME.desconectado, motivo: MOTIVO_DESCONEXION.error })
    cancelar()
  }

  return cancelar
}
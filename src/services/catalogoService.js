import { supabase } from './supabaseClient.js'
import { normalizarPrecioTexto, validarPrecioTexto } from '../utils/precio.js'

/**
 * Acceso a los datos del Catálogo de productos (tarea 2.12).
 *
 * Seguridad: la barrera real es PostgreSQL (RLS, privilegios y funciones
 * SECURITY DEFINER de la migración 006). Este archivo NUNCA envía negocio_id ni
 * rol: la base los toma de la membresía de auth.uid(). Las lecturas no filtran
 * por negocio como medida de seguridad; RLS ya limita las filas. Solo se usa el
 * cliente de supabaseClient.js (clave pública anon).
 *
 * Precio como texto. Verificado en node_modules/@supabase/postgrest-js 2.119.0
 * (PostgrestQueryBuilder.select): el cliente solo elimina espacios en blanco
 * fuera de comillas y envía el resto tal cual en ?select=, de modo que
 * `alias:columna::text` llega intacto a PostgREST (que soporta el cast de
 * columnas en select). Los tipos de la librería también reconocen `::tipo` en
 * el select (parser de tipos GetResult). Por eso se usa
 * `precio_vigente:precio_vigente::text`. Las escrituras reciben el precio como
 * TEXT (nunca Number) y el historial lo devuelve como TEXT desde la función SQL.
 * No se ejecutó contra un servidor real (eso corresponde a las tareas 4.x).
 *
 * Ninguna función lanza excepciones: devuelven { data, error, incierto } con
 * mensajes en español y nunca el texto técnico del servidor.
 */

// Columnas explícitas en lugar de '*'.
export const COLUMNAS_PRODUCTO = [
  'id',
  'negocio_id',
  'categoria_id',
  'nombre',
  'sku',
  'descripcion',
  'unidad_venta',
  'precio_vigente:precio_vigente::text',
  'estado',
  'creado_en',
  'actualizado_en',
].join(', ')

export const COLUMNAS_CATEGORIA = ['id', 'negocio_id', 'nombre'].join(', ')
export const COLUMNAS_MEMBRESIA = ['rol', 'negocio_id'].join(', ')

export const USUARIO_NO_DISPONIBLE = 'Usuario no disponible'

const MENSAJE_SESION = 'Tu sesión ha expirado. Por favor inicia sesión de nuevo.'

export const MENSAJES_CATALOGO = Object.freeze({
  CF101: MENSAJE_SESION,
  CF102: 'No tienes permiso para realizar esta acción.',
  CF103: 'Este producto ya no está disponible. Actualiza el catálogo.',
  CF104: 'La categoría seleccionada ya no está disponible. Actualiza el catálogo.',
  CF105: 'El nombre debe tener entre 1 y 100 caracteres.',
  CF105_CATEGORIA: 'El nombre debe tener entre 1 y 50 caracteres.',
  CF106: 'Ya existe un producto activo con ese nombre.',
  CF106_CATEGORIA: 'Esa categoría ya existe.',
  CF107: 'No se puede reactivar: ya hay un producto activo con ese nombre.',
  CF108: 'El SKU debe tener entre 1 y 40 caracteres: letras, dígitos, guion y guion bajo.',
  CF109: 'Ya existe un producto con ese SKU en tu negocio.',
  CF110: 'La descripción no puede superar los 500 caracteres.',
  CF111: 'Selecciona una unidad de venta válida.',
  CF112: 'La unidad de venta no se puede cambiar. Desactiva este producto y crea uno nuevo.',
  CF113: 'Ingresa un precio válido mayor que 0.00 y hasta 9,999,999.99, con máximo 2 decimales.',
  CF114: 'No se puede reactivar un producto con precio $0.00. Cambia el precio primero.',
  CF115: 'El precio nuevo es igual al precio vigente.',
  CF116: 'El motivo no puede superar los 200 caracteres.',
  CF117: 'No se puede cambiar el precio de un producto inactivo.',
  CF118: 'No se pudo actualizar el estado del producto. Intenta de nuevo.',
  generico: 'La operación no se completó. Puedes intentarlo de nuevo.',
  incierto:
    'No se pudo confirmar la operación por un problema de conexión. Actualiza el catálogo antes de volver a intentarlo.',
  sinConfirmacion:
    'El servidor no confirmó la operación. Actualiza el catálogo antes de volver a intentarlo.',
  sesion: MENSAJE_SESION,
  configuracion:
    'No se pudo acceder a los datos del catálogo. La configuración del servidor está incompleta; contacta al administrador.',
  sinProducto: 'No se indicó qué producto modificar.',
  sinCategoria: 'No se indicó qué categoría modificar.',
  datos: 'Revisa los datos e intenta de nuevo.',
  lecturaConexion: 'No se pudo cargar el catálogo. Verifica tu conexión a internet.',
  lecturaGenerico: 'Ocurrió un error inesperado al cargar el catálogo. Intenta de nuevo más tarde.',
  membresiaInvalida: 'Tu cuenta tiene una asociación de carnicería inválida. Contacta al administrador.',
  sinMembresia: 'No hay una carnicería asociada a tu cuenta.',
})

const CODIGOS_CF = /^CF1(0[1-9]|1[0-8])$/

const esFalloDeRed = (error) =>
  error instanceof TypeError ||
  error.status === 0 ||
  /failed to fetch|fetch failed|network|load failed/i.test(error.message ?? '')

/**
 * Clasifica un error de supabase-js / PostgREST o de red.
 * `incierto: true` indica que la escritura PUDO haberse aplicado (se perdió la
 * respuesta): no se debe reintentar a ciegas.
 *
 * @param {unknown} error
 * @param {'producto' | 'categoria'} [contexto]  elige el texto de CF105/CF106
 * @returns {{ mensaje: string, incierto: boolean }}
 */
export function clasificarErrorCatalogo(error, contexto = 'producto') {
  const resultado = (mensaje, incierto = false) => ({ mensaje, incierto })
  if (!error || typeof error !== 'object') return resultado(MENSAJES_CATALOGO.generico)

  const { code, status } = error
  const esCategoria = contexto === 'categoria'

  if (typeof code === 'string' && CODIGOS_CF.test(code)) {
    if (code === 'CF105' && esCategoria) return resultado(MENSAJES_CATALOGO.CF105_CATEGORIA)
    if (code === 'CF106' && esCategoria) return resultado(MENSAJES_CATALOGO.CF106_CATEGORIA)
    return resultado(MENSAJES_CATALOGO[code])
  }
  if (code === 'PGRST301' || code === 'PGRST303' || status === 401) {
    return resultado(MENSAJES_CATALOGO.sesion)
  }
  if (code === '42501' || status === 403) return resultado(MENSAJES_CATALOGO.CF102)
  if (code === 'PGRST202' || code === 'PGRST205' || code === 'PGRST106' || status === 404) {
    return resultado(MENSAJES_CATALOGO.configuracion)
  }
  if (esFalloDeRed(error)) return resultado(MENSAJES_CATALOGO.incierto, true)
  if (typeof status === 'number' && status >= 500 && !code) {
    return resultado(MENSAJES_CATALOGO.sinConfirmacion, true)
  }
  return resultado(MENSAJES_CATALOGO.generico)
}

// Mensaje para una lectura fallida (no hay "incierto": leer no cambia nada).
function mensajeLectura(error, contexto) {
  if (error && typeof error === 'object') {
    if (error.code === 'PGRST116') return MENSAJES_CATALOGO.membresiaInvalida
    if (esFalloDeRed(error)) return MENSAJES_CATALOGO.lecturaConexion
    const { mensaje } = clasificarErrorCatalogo(error, contexto)
    if (mensaje !== MENSAJES_CATALOGO.generico && mensaje !== MENSAJES_CATALOGO.sinConfirmacion) {
      return mensaje
    }
    if (typeof error.status === 'number' && error.status >= 500 && !error.code) {
      return MENSAJES_CATALOGO.lecturaConexion
    }
  }
  return MENSAJES_CATALOGO.lecturaGenerico
}

// ---------------------------------------------------------------------------
// Mapeo SQL (snake_case) → objetos de la aplicación (camelCase)
// ---------------------------------------------------------------------------

export function mapearProductoDesdeSQL(row) {
  return {
    id: row.id,
    negocioId: row.negocio_id,
    categoriaId: row.categoria_id ?? null,
    nombre: row.nombre ?? '',
    sku: row.sku ?? null,
    descripcion: row.descripcion ?? '',
    unidadVenta: row.unidad_venta,
    // Texto canónico del servidor ("189.50"); nunca se convierte a number.
    precioVigente: row.precio_vigente === null || row.precio_vigente === undefined ? null : String(row.precio_vigente),
    estado: row.estado,
    creadoEn: row.creado_en ?? null,
    actualizadoEn: row.actualizado_en ?? null,
  }
}

export function mapearCategoriaDesdeSQL(row) {
  return { id: row.id, negocioId: row.negocio_id, nombre: row.nombre ?? '' }
}

const textoOpcional = (valor) => (valor === null || valor === undefined ? null : String(valor))

export function mapearRegistroPrecioDesdeSQL(row) {
  const nombre = typeof row.usuario_nombre === 'string' && row.usuario_nombre.trim() !== '' ? row.usuario_nombre : null
  const correo = typeof row.usuario_correo === 'string' && row.usuario_correo.trim() !== '' ? row.usuario_correo : null
  return {
    id: row.id,
    productoId: row.producto_id,
    precioAnterior: textoOpcional(row.precio_anterior),
    precioNuevo: textoOpcional(row.precio_nuevo),
    motivo: row.motivo ?? '',
    cambiadoPor: row.cambiado_por ?? null,
    cambiadoEn: row.cambiado_en ?? null,
    secuencia: row.secuencia === null || row.secuencia === undefined ? null : String(row.secuencia),
    usuario: nombre ?? correo ?? USUARIO_NO_DISPONIBLE,
  }
}

// ---------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------

/**
 * Rol y carnicería del empleado autenticado. RLS (política de membresía propia)
 * limita la consulta a auth.uid(). .single() devuelve PGRST116 si no hay
 * exactamente una fila, y se presenta como error (no se asume un rol).
 * El rol solo sirve para mostrar u ocultar controles; no es una barrera.
 *
 * `sinMembresia: true` distingue la falta de membresía de un fallo de lectura.
 *
 * @returns {Promise<{ data: { rol: string, negocioId: string } | null, error: string | null,
 *                     sinMembresia?: boolean }>}
 */
export async function obtenerRolPropio() {
  try {
    const { data, error } = await supabase.from('empleados_negocios').select(COLUMNAS_MEMBRESIA).single()
    if (error) {
      if (error.code === 'PGRST116') {
        // Falta de membresía: no es un fallo de lectura y no se ofrece reintentar.
        return { data: null, error: MENSAJES_CATALOGO.sinMembresia, sinMembresia: true }
      }
      return { data: null, error: mensajeLectura(error) }
    }
    if (!data || (data.rol !== 'administrador' && data.rol !== 'empleado')) {
      return { data: null, error: MENSAJES_CATALOGO.membresiaInvalida }
    }
    return { data: { rol: data.rol, negocioId: data.negocio_id ?? null }, error: null }
  } catch (error) {
    return { data: null, error: mensajeLectura(error) }
  }
}

/**
 * Productos y categorías visibles para el usuario (RLS decide qué filas: el
 * empleado solo ve productos activos). No se filtra por negocio.
 *
 * @returns {Promise<{ data: { productos: object[], categorias: object[] } | null, error: string | null }>}
 */
export async function obtenerCatalogo() {
  try {
    const [respuestaProductos, respuestaCategorias] = await Promise.all([
      supabase.from('productos').select(COLUMNAS_PRODUCTO),
      supabase.from('categorias').select(COLUMNAS_CATEGORIA),
    ])
    const fallo = respuestaProductos.error || respuestaCategorias.error
    if (fallo) return { data: null, error: mensajeLectura(fallo) }

    const productos = Array.isArray(respuestaProductos.data) ? respuestaProductos.data : []
    const categorias = Array.isArray(respuestaCategorias.data) ? respuestaCategorias.data : []
    return {
      data: {
        productos: productos.map(mapearProductoDesdeSQL),
        categorias: categorias.map(mapearCategoriaDesdeSQL),
      },
      error: null,
    }
  } catch (error) {
    return { data: null, error: mensajeLectura(error) }
  }
}

/**
 * Historial de precios de un producto (solo administrador; lo aplica la función
 * SQL). Los precios llegan como texto.
 *
 * @param {string} productoId
 * @returns {Promise<{ data: object[] | null, error: string | null }>}
 */
export async function obtenerHistorial(productoId) {
  if (!productoId) return { data: null, error: MENSAJES_CATALOGO.sinProducto }
  try {
    const { data, error } = await supabase.rpc('historial_precios_producto', { p_producto_id: productoId })
    if (error) {
      return { data: null, error: clasificarErrorCatalogo(error).mensaje }
    }
    const filas = Array.isArray(data) ? data : []
    return { data: filas.map(mapearRegistroPrecioDesdeSQL), error: null }
  } catch (error) {
    return { data: null, error: clasificarErrorCatalogo(error).mensaje }
  }
}

// ---------------------------------------------------------------------------
// Escrituras: ÚNICAMENTE mediante funciones SQL (no hay INSERT/UPDATE directo).
// ---------------------------------------------------------------------------

const fallo = (mensaje, incierto = false) => ({ data: null, error: mensaje, incierto })

// El servidor recorta solo espacios U+0020 (btrim); aquí se hace igual.
const recortarEspacios = (texto) => texto.replace(/^ +| +$/g, '')

function textoOCadenaVacia(valor) {
  return valor === null || valor === undefined ? '' : String(valor)
}

function textoONulo(valor) {
  if (valor === null || valor === undefined) return null
  const t = recortarEspacios(String(valor))
  return t === '' ? null : t
}

/**
 * Valida el precio en el cliente y devuelve su texto canónico.
 * @returns {{ ok: true, texto: string } | { ok: false, mensaje: string }}
 */
function precioParaEnviar(precio) {
  const validacion = validarPrecioTexto(precio)
  if (!validacion.ok) return { ok: false, mensaje: validacion.mensaje }
  try {
    return { ok: true, texto: normalizarPrecioTexto(precio) }
  } catch {
    return { ok: false, mensaje: MENSAJES_CATALOGO.CF113 }
  }
}

/**
 * Ejecuta una RPC de escritura y valida la fila devuelta.
 * @param {string} funcion
 * @param {object} parametros
 * @param {{ contexto?: string, id?: string, validar?: (fila: object) => boolean, mapear: (fila: object) => object }} opciones
 */
async function ejecutarEscritura(funcion, parametros, { contexto, id, validar, mapear }) {
  try {
    const { data, error } = await supabase.rpc(funcion, parametros)
    if (error) {
      const { mensaje, incierto } = clasificarErrorCatalogo(error, contexto)
      return fallo(mensaje, incierto)
    }
    const fila = Array.isArray(data) ? data[0] : data
    const coincide = id === undefined ? Boolean(fila?.id) : fila?.id === id
    if (!fila || typeof fila !== 'object' || !coincide || (validar && !validar(fila))) {
      return fallo(MENSAJES_CATALOGO.sinConfirmacion, true)
    }
    return { data: mapear(fila), error: null, incierto: false }
  } catch (error) {
    const { mensaje, incierto } = clasificarErrorCatalogo(error, contexto)
    return fallo(mensaje, incierto)
  }
}

/**
 * Crea un producto activo con crear_producto. El negocio y el rol salen de la
 * membresía en la base; aquí no se envían.
 * @param {{ nombre: string, unidadVenta: string, precio: string, categoriaId?: string | null, descripcion?: string, sku?: string | null }} datos
 */
export async function crearProducto(datos) {
  const d = datos ?? {}
  const precio = precioParaEnviar(d.precio)
  if (!precio.ok) return fallo(precio.mensaje)

  return ejecutarEscritura(
    'crear_producto',
    {
      p_nombre: textoOCadenaVacia(d.nombre),
      p_unidad_venta: d.unidadVenta,
      p_precio: precio.texto,
      p_categoria_id: d.categoriaId || null,
      p_descripcion: textoOCadenaVacia(d.descripcion),
      p_sku: textoONulo(d.sku),
    },
    { mapear: mapearProductoDesdeSQL },
  )
}

/**
 * Edita nombre, categoría, descripción y SKU (reemplazo) con editar_producto.
 * No envía unidad, precio ni estado.
 */
export async function editarProducto(id, datos) {
  if (!id) return fallo(MENSAJES_CATALOGO.sinProducto)
  const d = datos ?? {}
  return ejecutarEscritura(
    'editar_producto',
    {
      p_producto_id: id,
      p_nombre: textoOCadenaVacia(d.nombre),
      p_categoria_id: d.categoriaId || null,
      p_descripcion: textoOCadenaVacia(d.descripcion),
      p_sku: textoONulo(d.sku),
    },
    { id, mapear: mapearProductoDesdeSQL },
  )
}

/**
 * Cambia el precio con cambiar_precio_producto. El precio viaja como texto
 * canónico, solo tras superar validarPrecioTexto; si no, no se llama a la RPC.
 */
export async function cambiarPrecio(id, precio, motivo = '') {
  if (!id) return fallo(MENSAJES_CATALOGO.sinProducto)
  const validado = precioParaEnviar(precio)
  if (!validado.ok) return fallo(validado.mensaje)

  return ejecutarEscritura(
    'cambiar_precio_producto',
    {
      p_producto_id: id,
      p_precio_nuevo: validado.texto,
      p_motivo: textoOCadenaVacia(motivo),
    },
    { id, mapear: mapearProductoDesdeSQL },
  )
}

/** Activa o desactiva un producto con cambiar_estado_producto. */
export async function cambiarEstado(id, estado) {
  if (!id) return fallo(MENSAJES_CATALOGO.sinProducto)
  return ejecutarEscritura(
    'cambiar_estado_producto',
    { p_producto_id: id, p_estado: estado },
    { id, validar: (fila) => fila.estado === estado, mapear: mapearProductoDesdeSQL },
  )
}

/** Crea una categoría con crear_categoria. */
export async function crearCategoria(nombre) {
  return ejecutarEscritura(
    'crear_categoria',
    { p_nombre: textoOCadenaVacia(nombre) },
    { contexto: 'categoria', mapear: mapearCategoriaDesdeSQL },
  )
}

/** Renombra una categoría con renombrar_categoria. */
export async function renombrarCategoria(id, nombre) {
  if (!id) return fallo(MENSAJES_CATALOGO.sinCategoria)
  return ejecutarEscritura(
    'renombrar_categoria',
    { p_categoria_id: id, p_nombre: textoOCadenaVacia(nombre) },
    { id, contexto: 'categoria', mapear: mapearCategoriaDesdeSQL },
  )
}

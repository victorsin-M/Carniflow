// Modelo puro en memoria del Catálogo de productos (tarea 2.8).
//
// Réplica ejecutable de las reglas de las funciones SQL de
// supabase/migrations/006_catalogo.sql (crear_producto, editar_producto,
// cambiar_precio_producto, cambiar_estado_producto, historial_precios_producto).
// Sirve de referencia para las pruebas de propiedad (6 a 8). NO se usa en
// producción ni como barrera de seguridad: los permisos los imponen la base de
// datos y RLS.
//
// Convenciones:
//  - Funciones puras: nunca mutan el estado de entrada; devuelven estados nuevos.
//  - Resultado: { ok: true, estado, ... } o { ok: false, codigo, estado }, donde
//    `estado` es el estado resultante (en un rechazo, el mismo objeto recibido).
//  - Los precios son texto canónico ("12.50"); las comparaciones usan centavos
//    BigInt (src/utils/precio.js). Nunca Number ni parseFloat.
//  - Orden de comprobaciones idéntico al SQL: sesión/membresía (CF101), rol
//    (CF102), validación de datos, existencia del recurso en el negocio, y por
//    último las unicidades (que en SQL imponen los índices únicos).

import {
  centavosDePrecio,
  normalizarPrecioTexto,
  validarPrecioTexto,
} from './precio.js'
import { normalizarSku, normalizarTexto } from './filtrosCatalogo.js'

export const ESTADO_ACTIVO = 'activo'
export const ESTADO_INACTIVO = 'inactivo'
export const ROL_ADMINISTRADOR = 'administrador'
export const ROL_EMPLEADO = 'empleado'

export const UNIDADES_VENTA = ['kilogramo', 'pieza', 'paquete']

export const CODIGOS = {
  SIN_MEMBRESIA: 'CF101',
  PERMISO_DENEGADO: 'CF102',
  PRODUCTO_NO_ENCONTRADO: 'CF103',
  CATEGORIA_NO_ENCONTRADA: 'CF104',
  NOMBRE_INVALIDO: 'CF105',
  NOMBRE_DUPLICADO: 'CF106',
  CONFLICTO_NOMBRE_REACTIVAR: 'CF107',
  SKU_INVALIDO: 'CF108',
  SKU_DUPLICADO: 'CF109',
  DESCRIPCION_INVALIDA: 'CF110',
  UNIDAD_INVALIDA: 'CF111',
  PRECIO_INVALIDO: 'CF113',
  PRECIO_INVALIDO_ACTIVO: 'CF114',
  PRECIO_SIN_CAMBIOS: 'CF115',
  MOTIVO_INVALIDO: 'CF116',
  PRODUCTO_INACTIVO: 'CF117',
  ESTADO_INVALIDO: 'CF118',
}

const PATRON_SKU_SQL = /^[A-Za-z0-9_-]{1,40}$/

// ---------------------------------------------------------------------------
// Utilidades internas
// ---------------------------------------------------------------------------

/** btrim de PostgreSQL: recorta solo espacios U+0020. */
function btrim(texto) {
  return texto.replace(/^ +| +$/g, '')
}

/** char_length de PostgreSQL: cuenta caracteres (puntos de código). */
function longitud(texto) {
  return [...texto].length
}

const rechazo = (estado, codigo) => ({ ok: false, codigo, estado })

/** Estado vacío del modelo. */
export function crearEstadoInicial({ categorias = [], productos = [], registros = [] } = {}) {
  return {
    categorias: [...categorias],
    productos: [...productos],
    registros: [...registros],
    siguienteId: 1,
    siguienteSecuencia: 1,
  }
}

function esAdministrador(usuario) {
  return usuario?.rol === ROL_ADMINISTRADOR
}

/** CF101 sin sesión o sin negocio; CF102 si no es administrador; null si puede escribir. */
function verificarEscritura(usuario) {
  if (!usuario || typeof usuario !== 'object' || !usuario.id || !usuario.negocioId) {
    return CODIGOS.SIN_MEMBRESIA
  }
  if (!esAdministrador(usuario)) return CODIGOS.PERMISO_DENEGADO
  return null
}

function buscarProducto(estado, usuario, productoId) {
  return estado.productos.find((p) => p.id === productoId && p.negocioId === usuario.negocioId) ?? null
}

function categoriaDelNegocio(estado, usuario, categoriaId) {
  return estado.categorias.some((c) => c.id === categoriaId && c.negocioId === usuario.negocioId)
}

/** Nombre: 1 a 100 caracteres tras btrim y no vacío tras normalizar. Devuelve texto recortado o null. */
function validarNombre(nombre) {
  if (typeof nombre !== 'string') return null
  const recortado = btrim(nombre)
  const n = longitud(recortado)
  if (n < 1 || n > 100 || normalizarTexto(recortado) === '') return null
  return recortado
}

/** Descripción: null/undefined = ''; máximo 500 caracteres tras btrim. */
function validarDescripcion(descripcion) {
  if (descripcion === null || descripcion === undefined) return ''
  if (typeof descripcion !== 'string') return null
  const recortada = btrim(descripcion)
  return longitud(recortada) > 500 ? null : recortada
}

/** SKU: null/undefined/vacío = sin SKU (devuelve {valor: null}); formato inválido devuelve null. */
function validarSkuModelo(sku) {
  if (sku === null || sku === undefined) return { valor: null }
  if (typeof sku !== 'string') return null
  const recortado = btrim(sku)
  if (recortado === '') return { valor: null }
  return PATRON_SKU_SQL.test(recortado) ? { valor: recortado } : null
}

/** Validación de datos comunes de alta y edición. Devuelve { datos } o { codigo }. */
function validarDatosProducto({ nombre, descripcion, sku }) {
  const n = validarNombre(nombre)
  if (n === null) return { codigo: CODIGOS.NOMBRE_INVALIDO }
  const d = validarDescripcion(descripcion)
  if (d === null) return { codigo: CODIGOS.DESCRIPCION_INVALIDA }
  const s = validarSkuModelo(sku)
  if (s === null) return { codigo: CODIGOS.SKU_INVALIDO }
  return { datos: { nombre: n, descripcion: d, sku: s.valor } }
}

/** Índice idx_productos_sku_unico: SKU único en el negocio, activos e inactivos. */
function skuEnUso(productos, negocioId, sku, idPropio) {
  if (sku === null) return false
  const clave = normalizarSku(sku)
  return productos.some(
    (p) => p.negocioId === negocioId && p.id !== idPropio && p.sku !== null && normalizarSku(p.sku) === clave,
  )
}

// ---------------------------------------------------------------------------
// Reglas puras reutilizables (Propiedades 6 a 8)
// ---------------------------------------------------------------------------

/**
 * Unicidad de nombre solo contra productos ACTIVOS (índice
 * idx_productos_nombre_unico_activo). `productos` son los del negocio; los
 * inactivos nunca bloquean y el producto `idPropio` se excluye.
 * @returns {boolean} true si ningún otro producto activo tiene el mismo nombre normalizado.
 */
export function puedeActivarNombre(productos, candidato, idPropio) {
  const clave = normalizarTexto(candidato)
  return !productos.some(
    (p) => p.estado === ESTADO_ACTIVO && p.id !== idPropio && normalizarTexto(p.nombre) === clave,
  )
}

/**
 * Cambio de estado de un producto (cambiar_estado_producto, sin permisos ni
 * negocio). Idempotente: con el mismo estado devuelve el mismo producto sin tocar
 * `actualizadoEn`. Al activar rechaza precio <= 0 (CF114) y conflicto de nombre
 * con otro activo (CF107; `productos` son los del negocio).
 * @returns {{ ok: true, producto: object } | { ok: false, codigo: string, producto: object }}
 */
export function aplicarCambioEstado(producto, estado, { productos = [], ahora = 0 } = {}) {
  if (estado !== ESTADO_ACTIVO && estado !== ESTADO_INACTIVO) {
    return { ok: false, codigo: CODIGOS.ESTADO_INVALIDO, producto }
  }
  if (producto.estado === estado) return { ok: true, producto }
  if (estado === ESTADO_ACTIVO) {
    const centavos = centavosDePrecio(producto.precioVigente)
    if (centavos === null || centavos <= 0n) {
      return { ok: false, codigo: CODIGOS.PRECIO_INVALIDO_ACTIVO, producto }
    }
    if (!puedeActivarNombre(productos, producto.nombre, producto.id)) {
      return { ok: false, codigo: CODIGOS.CONFLICTO_NOMBRE_REACTIVAR, producto }
    }
  }
  return { ok: true, producto: { ...producto, estado, actualizadoEn: ahora } }
}

/**
 * Cambio de precio (cambiar_precio_producto, sin permisos ni negocio). Orden de
 * comprobaciones del SQL: motivo (CF116), precio (CF113), producto inactivo
 * (CF117), precio sin cambios (CF115). El registro nuevo lleva como anterior el
 * precio vigente previo.
 * @param {object[]} historial registros existentes del producto (sin mutar)
 * @returns {{ ok: true, producto, historial, registro } | { ok: false, codigo, producto, historial }}
 */
export function aplicarCambioPrecio(
  historial,
  producto,
  precioNuevo,
  { motivo = null, usuarioId = null, ahora = 0, secuencia = null, id = null } = {},
) {
  const fallo = (codigo) => ({ ok: false, codigo, producto, historial })

  let motivoFinal = ''
  if (motivo !== null && motivo !== undefined) {
    if (typeof motivo !== 'string') return fallo(CODIGOS.MOTIVO_INVALIDO)
    motivoFinal = btrim(motivo)
  }
  if (longitud(motivoFinal) > 200) return fallo(CODIGOS.MOTIVO_INVALIDO)

  if (!validarPrecioTexto(precioNuevo).ok) return fallo(CODIGOS.PRECIO_INVALIDO)
  const canonico = normalizarPrecioTexto(precioNuevo)

  if (producto.estado !== ESTADO_ACTIVO) return fallo(CODIGOS.PRODUCTO_INACTIVO)
  if (centavosDePrecio(producto.precioVigente) === centavosDePrecio(canonico)) {
    return fallo(CODIGOS.PRECIO_SIN_CAMBIOS)
  }

  const maxSecuencia = historial.reduce((m, r) => Math.max(m, r.secuencia), 0)
  const seq = secuencia ?? maxSecuencia + 1
  const registro = {
    id: id ?? `r${seq}`,
    negocioId: producto.negocioId,
    productoId: producto.id,
    precioAnterior: producto.precioVigente,
    precioNuevo: canonico,
    motivo: motivoFinal,
    cambiadoPor: usuarioId,
    cambiadoEn: ahora,
    secuencia: seq,
  }
  return {
    ok: true,
    producto: { ...producto, precioVigente: canonico, actualizadoEn: ahora },
    historial: [...historial, registro],
    registro,
  }
}

/**
 * Ordena el historial de más reciente a más antiguo por `secuencia` descendente,
 * igual que `historial_precios_producto` (ORDER BY secuencia DESC). La secuencia
 * es el criterio definitivo de la cadena; `cambiadoEn` es solo la fecha mostrada.
 * Acepta secuencias numéricas o texto de enteros (bigint). Devuelve un arreglo nuevo.
 */
export function ordenarHistorial(registros) {
  return [...registros].sort((a, b) => {
    const x = BigInt(a.secuencia)
    const y = BigInt(b.secuencia)
    if (x === y) return 0
    return x < y ? 1 : -1
  })
}

// ---------------------------------------------------------------------------
// Operaciones completas sobre el estado (réplica de las funciones SQL)
// `usuario` = { id, negocioId, rol } (la membresía); null = sin sesión (CF101).
// `ahora` = instante del cambio (número o texto ISO comparable).
// ---------------------------------------------------------------------------

/** crear_producto: el producto nace activo y su primer registro tiene precioAnterior null. */
export function crearProducto(estado, usuario, datos, { ahora = 0, id = null } = {}) {
  const acceso = verificarEscritura(usuario)
  if (acceso) return rechazo(estado, acceso)

  const v = validarDatosProducto(datos ?? {})
  if (v.codigo) return rechazo(estado, v.codigo)

  if (!UNIDADES_VENTA.includes(datos.unidadVenta)) return rechazo(estado, CODIGOS.UNIDAD_INVALIDA)
  if (!validarPrecioTexto(datos.precio).ok) return rechazo(estado, CODIGOS.PRECIO_INVALIDO)
  const precio = normalizarPrecioTexto(datos.precio)

  const categoriaId = datos.categoriaId ?? null
  if (categoriaId !== null && !categoriaDelNegocio(estado, usuario, categoriaId)) {
    return rechazo(estado, CODIGOS.CATEGORIA_NO_ENCONTRADA)
  }

  const delNegocio = estado.productos.filter((p) => p.negocioId === usuario.negocioId)
  // En SQL el índice de nombre se crea antes que el de SKU y se evalúa primero.
  if (!puedeActivarNombre(delNegocio, v.datos.nombre, null)) {
    return rechazo(estado, CODIGOS.NOMBRE_DUPLICADO)
  }
  if (skuEnUso(estado.productos, usuario.negocioId, v.datos.sku, null)) {
    return rechazo(estado, CODIGOS.SKU_DUPLICADO)
  }

  const productoId = id ?? `p${estado.siguienteId}`
  const producto = {
    id: productoId,
    negocioId: usuario.negocioId,
    categoriaId,
    nombre: v.datos.nombre,
    sku: v.datos.sku,
    descripcion: v.datos.descripcion,
    unidadVenta: datos.unidadVenta,
    precioVigente: precio,
    estado: ESTADO_ACTIVO,
    creadoPor: usuario.id,
    actualizadoEn: ahora,
  }
  const secuencia = estado.siguienteSecuencia
  const registro = {
    id: `r${secuencia}`,
    negocioId: usuario.negocioId,
    productoId,
    precioAnterior: null,
    precioNuevo: precio,
    motivo: '',
    cambiadoPor: usuario.id,
    cambiadoEn: ahora,
    secuencia,
  }
  return {
    ok: true,
    producto,
    registro,
    estado: {
      ...estado,
      productos: [...estado.productos, producto],
      registros: [...estado.registros, registro],
      siguienteId: estado.siguienteId + 1,
      siguienteSecuencia: secuencia + 1,
    },
  }
}

/**
 * editar_producto: reemplaza nombre, categoría, descripción y SKU. No toca unidad,
 * precio ni estado y no crea registros. Un producto inactivo puede tomar el nombre
 * de uno activo (el conflicto se resuelve al reactivar, CF107).
 */
export function editarProducto(estado, usuario, productoId, datos, { ahora = 0 } = {}) {
  const acceso = verificarEscritura(usuario)
  if (acceso) return rechazo(estado, acceso)

  const v = validarDatosProducto(datos ?? {})
  if (v.codigo) return rechazo(estado, v.codigo)

  const actual = buscarProducto(estado, usuario, productoId)
  if (!actual) return rechazo(estado, CODIGOS.PRODUCTO_NO_ENCONTRADO)

  const categoriaId = datos.categoriaId ?? null
  if (categoriaId !== null && !categoriaDelNegocio(estado, usuario, categoriaId)) {
    return rechazo(estado, CODIGOS.CATEGORIA_NO_ENCONTRADA)
  }

  if (actual.estado === ESTADO_ACTIVO) {
    const delNegocio = estado.productos.filter((p) => p.negocioId === usuario.negocioId)
    if (!puedeActivarNombre(delNegocio, v.datos.nombre, actual.id)) {
      return rechazo(estado, CODIGOS.NOMBRE_DUPLICADO)
    }
  }
  if (skuEnUso(estado.productos, usuario.negocioId, v.datos.sku, actual.id)) {
    return rechazo(estado, CODIGOS.SKU_DUPLICADO)
  }

  const producto = {
    ...actual,
    nombre: v.datos.nombre,
    categoriaId,
    descripcion: v.datos.descripcion,
    sku: v.datos.sku,
    actualizadoEn: ahora,
  }
  return {
    ok: true,
    producto,
    estado: { ...estado, productos: estado.productos.map((p) => (p === actual ? producto : p)) },
  }
}

/** cambiar_precio_producto: actualiza el precio vigente y añade un registro. */
export function cambiarPrecioProducto(estado, usuario, productoId, precioNuevo, { motivo = null, ahora = 0 } = {}) {
  const acceso = verificarEscritura(usuario)
  if (acceso) return rechazo(estado, acceso)

  // El SQL valida motivo y precio antes de buscar el producto; el orden de los
  // códigos lo conserva aplicarCambioPrecio, que se llama tras la búsqueda solo
  // cuando el producto existe. Aquí se anticipan las dos validaciones de datos.
  let motivoFinal = ''
  if (motivo !== null && motivo !== undefined) {
    if (typeof motivo !== 'string') return rechazo(estado, CODIGOS.MOTIVO_INVALIDO)
    motivoFinal = btrim(motivo)
  }
  if (longitud(motivoFinal) > 200) return rechazo(estado, CODIGOS.MOTIVO_INVALIDO)
  if (!validarPrecioTexto(precioNuevo).ok) return rechazo(estado, CODIGOS.PRECIO_INVALIDO)

  const actual = buscarProducto(estado, usuario, productoId)
  if (!actual) return rechazo(estado, CODIGOS.PRODUCTO_NO_ENCONTRADO)

  const r = aplicarCambioPrecio(estado.registros, actual, precioNuevo, {
    motivo: motivoFinal,
    usuarioId: usuario.id,
    ahora,
    secuencia: estado.siguienteSecuencia,
  })
  if (!r.ok) return rechazo(estado, r.codigo)
  return {
    ok: true,
    producto: r.producto,
    registro: r.registro,
    estado: {
      ...estado,
      productos: estado.productos.map((p) => (p === actual ? r.producto : p)),
      registros: r.historial,
      siguienteSecuencia: estado.siguienteSecuencia + 1,
    },
  }
}

/** cambiar_estado_producto: idempotente; reactivar valida precio (CF114) y nombre (CF107). */
export function cambiarEstadoProducto(estado, usuario, productoId, nuevoEstado, { ahora = 0 } = {}) {
  const acceso = verificarEscritura(usuario)
  if (acceso) return rechazo(estado, acceso)

  if (nuevoEstado !== ESTADO_ACTIVO && nuevoEstado !== ESTADO_INACTIVO) {
    return rechazo(estado, CODIGOS.ESTADO_INVALIDO)
  }
  const actual = buscarProducto(estado, usuario, productoId)
  if (!actual) return rechazo(estado, CODIGOS.PRODUCTO_NO_ENCONTRADO)

  const delNegocio = estado.productos.filter((p) => p.negocioId === usuario.negocioId)
  const r = aplicarCambioEstado(actual, nuevoEstado, { productos: delNegocio, ahora })
  if (!r.ok) return rechazo(estado, r.codigo)
  if (r.producto === actual) return { ok: true, producto: actual, estado }
  return {
    ok: true,
    producto: r.producto,
    estado: { ...estado, productos: estado.productos.map((p) => (p === actual ? r.producto : p)) },
  }
}

/**
 * historial_precios_producto: solo administrador del mismo negocio; del más
 * reciente al más antiguo.
 */
export function consultarHistorial(estado, usuario, productoId) {
  const acceso = verificarEscritura(usuario)
  if (acceso) return rechazo(estado, acceso)
  const actual = buscarProducto(estado, usuario, productoId)
  if (!actual) return rechazo(estado, CODIGOS.PRODUCTO_NO_ENCONTRADO)
  const registros = ordenarHistorial(
    estado.registros.filter((r) => r.productoId === actual.id && r.negocioId === usuario.negocioId),
  )
  return { ok: true, registros, estado }
}

/**
 * Lectura de productos según RLS: el empleado ve solo activos de su negocio; el
 * administrador, activos e inactivos. Sin membresía no ve nada.
 */
export function productosVisibles(estado, usuario) {
  if (!usuario || !usuario.negocioId) return []
  return estado.productos.filter(
    (p) => p.negocioId === usuario.negocioId && (p.estado === ESTADO_ACTIVO || esAdministrador(usuario)),
  )
}

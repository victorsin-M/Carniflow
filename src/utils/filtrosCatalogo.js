// Filtros, orden y validación de SKU del Catálogo de productos (Requisitos 4.3, 5.2 a
// 5.5, 5.7, 19.2, 19.3 y 19.10). Funciones puras: no consultan Supabase ni mutan nada.
import { normalizarTexto } from './filtrosPedido.js'

// Misma normalización que Pedidos: reutilizada, no duplicada.
export { normalizarTexto }

/** Valor del filtro de categoría "Todas las categorías". */
export const FILTRO_CATEGORIA_TODAS = ''
/** Valor del filtro de categoría "Sin categoría". */
export const FILTRO_SIN_CATEGORIA = 'sin-categoria'
/** Valor del filtro de estado "Todos". */
export const FILTRO_ESTADO_TODOS = ''
/** Valores válidos del filtro de estado (Administrador). */
export const FILTROS_ESTADO_PRODUCTO = Object.freeze([FILTRO_ESTADO_TODOS, 'activo', 'inactivo'])

const COMPARADOR_ES = new Intl.Collator('es', { sensitivity: 'base' })

function esProducto(producto) {
  return producto !== null && typeof producto === 'object'
}

/**
 * Indica si el producto coincide con la consulta: cada palabra normalizada de la
 * consulta debe estar contenida en el nombre o en el SKU normalizados, en cualquier
 * orden. Consulta vacía (o no textual): coincide siempre. La ñ no equivale a la n.
 */
export function coincideBusquedaProducto(producto, consulta) {
  const texto = normalizarTexto(consulta)
  if (texto === '') return true
  if (!esProducto(producto)) return false
  const nombre = normalizarTexto(producto.nombre)
  const sku = normalizarTexto(producto.sku)
  return texto.split(' ').every((palabra) => nombre.includes(palabra) || sku.includes(palabra))
}

/**
 * Filtra por categoría. '' (o valor no textual) devuelve la MISMA lista;
 * 'sin-categoria' deja los productos sin categoriaId; otro texto es un id de categoría.
 * Si `productos` no es un arreglo, devuelve [].
 */
export function filtrarPorCategoria(productos, categoriaId) {
  if (!Array.isArray(productos)) return []
  if (typeof categoriaId !== 'string' || categoriaId === FILTRO_CATEGORIA_TODAS) return productos
  if (categoriaId === FILTRO_SIN_CATEGORIA) {
    return productos.filter((p) => esProducto(p) && (p.categoriaId == null || p.categoriaId === ''))
  }
  return productos.filter((p) => esProducto(p) && p.categoriaId === categoriaId)
}

/**
 * Filtra por Estado_Producto: '' = todos (misma lista), 'activo', 'inactivo'.
 * Un filtro inválido se comporta como "Todos". Si `productos` no es un arreglo, [].
 */
export function filtrarPorEstadoProducto(productos, filtro) {
  if (!Array.isArray(productos)) return []
  if (filtro === FILTRO_ESTADO_TODOS || !FILTROS_ESTADO_PRODUCTO.includes(filtro)) return productos
  return productos.filter((p) => esProducto(p) && p.estado === filtro)
}

/**
 * Intersección de búsqueda (nombre o SKU), categoría y estado. El filtro de estado
 * solo se aplica si `esAdministrador` es true (por defecto); el Empleado solo recibe
 * productos activos desde la base de datos. Sin filtros activos devuelve la misma lista.
 */
export function filtrarCatalogo(
  productos,
  { busqueda = '', categoriaId = FILTRO_CATEGORIA_TODAS, estado = FILTRO_ESTADO_TODOS, esAdministrador = true } = {},
) {
  if (!Array.isArray(productos)) return []
  const porCategoria = filtrarPorCategoria(productos, categoriaId)
  const porEstado = esAdministrador ? filtrarPorEstadoProducto(porCategoria, estado) : porCategoria
  if (normalizarTexto(busqueda) === '') return porEstado
  return porEstado.filter((p) => coincideBusquedaProducto(p, busqueda))
}

/**
 * Devuelve una copia ordenada por nombre (alfabeto español, sin distinguir
 * mayúsculas ni tildes). Desempate estable por id. No muta la lista.
 */
export function ordenarProductos(productos) {
  if (!Array.isArray(productos)) return []
  return [...productos].sort((a, b) => {
    const porNombre = COMPARADOR_ES.compare(String(a?.nombre ?? ''), String(b?.nombre ?? ''))
    if (porNombre !== 0) return porNombre
    const idA = String(a?.id ?? '')
    const idB = String(b?.id ?? '')
    return idA < idB ? -1 : idA > idB ? 1 : 0
  })
}

/**
 * Opciones del selector de categoría: "Todas las categorías", cada categoría
 * ({ id, nombre }) ordenada por nombre, y "Sin categoría" al final.
 * @returns {{ valor: string, etiqueta: string }[]}
 */
export function opcionesCategoria(categorias) {
  const lista = Array.isArray(categorias) ? categorias.filter(esProducto) : []
  const ordenadas = [...lista].sort((a, b) => {
    const porNombre = COMPARADOR_ES.compare(String(a.nombre ?? ''), String(b.nombre ?? ''))
    if (porNombre !== 0) return porNombre
    return String(a.id ?? '') < String(b.id ?? '') ? -1 : 1
  })
  return [
    { valor: FILTRO_CATEGORIA_TODAS, etiqueta: 'Todas las categorías' },
    ...ordenadas.map((c) => ({ valor: c.id, etiqueta: c.nombre })),
    { valor: FILTRO_SIN_CATEGORIA, etiqueta: 'Sin categoría' },
  ]
}

// ---------------------------------------------------------------------------
// SKU
// ---------------------------------------------------------------------------

// PostgreSQL btrim() recorta solo espacios U+0020 (no tabuladores ni saltos de
// línea); String.prototype.trim() recorta más, así que no se usa para el SKU.
const recortarEspacios = (texto) => texto.replace(/^ +| +$/g, '')

/** Formato permitido de un SKU ya recortado: 1 a 40 caracteres ASCII [A-Za-z0-9_-]. */
export const PATRON_SKU = /^[A-Za-z0-9_-]{1,40}$/

export const MENSAJE_SKU_INVALIDO =
  'El SKU debe tener de 1 a 40 caracteres: letras, dígitos, guion y guion bajo.'

/**
 * Valida un SKU. Vacío, solo espacios, null o undefined es "sin SKU" y es válido.
 * @returns {{ ok: boolean, mensaje?: string }}
 */
export function validarSku(texto) {
  if (texto === null || texto === undefined) return { ok: true }
  if (typeof texto !== 'string') return { ok: false, mensaje: MENSAJE_SKU_INVALIDO }
  const recortado = recortarEspacios(texto)
  if (recortado === '' || PATRON_SKU.test(recortado)) return { ok: true }
  return { ok: false, mensaje: MENSAJE_SKU_INVALIDO }
}

/** Forma comparable de un SKU para la unicidad en el cliente: minúsculas y sin espacios exteriores. */
export function normalizarSku(texto) {
  return typeof texto === 'string' ? recortarEspacios(texto).toLowerCase() : ''
}

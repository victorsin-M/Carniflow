// Validación, normalización, comparación y formato de precios en MXN.
//
// Regla de fondo (Requisito 8.6 y 8.9): el precio se valida sobre su TEXTO, antes
// de cualquier conversión numérica, y nunca pasa por Number ni parseFloat. Los
// importes se manejan como texto canónico ("1234.50") o como centavos en BigInt.

/**
 * Misma expresión que las funciones SQL de la migración 006, que la aplican sobre
 * btrim(texto): 1 a 8 dígitos enteros y, opcionalmente, punto con 1 o 2 decimales.
 * No admite signos, comas, exponentes, espacios interiores, ".5" ni "5.".
 */
export const PATRON_PRECIO = /^[0-9]{1,8}(\.[0-9]{1,2})?$/

/** Precio máximo permitido (9,999,999.99 MXN) como texto y en centavos. */
export const PRECIO_MAXIMO = '9999999.99'
export const PRECIO_MAXIMO_CENTAVOS = 999999999n

export const MENSAJES_PRECIO = {
  vacio: 'Escribe el precio.',
  noNumerico:
    'El precio no es válido. Usa solo dígitos y punto decimal, sin signos, comas ni letras.',
  negativo: 'El precio no puede ser negativo.',
  decimales: 'El precio admite como máximo 2 decimales.',
  cero: 'El precio debe ser mayor que 0.00.',
  maximo: 'El precio no puede ser mayor que $9,999,999.99.',
}

const ETIQUETA_UNIDAD = {
  kilogramo: 'kg',
  pieza: 'pieza',
  paquete: 'paquete',
}

/** Equivale a btrim de PostgreSQL: recorta solo espacios (U+0020), no tabuladores. */
function recortarEspacios(texto) {
  return texto.replace(/^ +| +$/g, '')
}

/**
 * Texto que representa el valor recibido, sin aritmética. Los números se pasan a
 * texto con String (representación más corta, sin redondeo); si el resultado no
 * cumple el patrón (por ejemplo notación exponencial), no es un precio válido.
 */
function comoTexto(valor) {
  if (typeof valor === 'string') return recortarEspacios(valor)
  if (typeof valor === 'number' && Number.isFinite(valor)) return String(valor)
  return null
}

/** Centavos exactos (BigInt) de un texto que cumple PATRON_PRECIO. */
function centavosDeTextoValido(texto) {
  const [enteros, decimales = ''] = texto.split('.')
  return BigInt(enteros + decimales.padEnd(2, '0'))
}

/**
 * Valida el texto de un precio. Por omisión exige 0 < precio <= 9,999,999.99;
 * con `permitirCero` acepta también 0.00.
 * @returns {{ ok: true } | { ok: false, mensaje: string }}
 */
export function validarPrecioTexto(texto, { permitirCero = false } = {}) {
  if (typeof texto !== 'string') return { ok: false, mensaje: MENSAJES_PRECIO.vacio }
  const t = recortarEspacios(texto)
  if (t === '') return { ok: false, mensaje: MENSAJES_PRECIO.vacio }

  if (!PATRON_PRECIO.test(t)) {
    if (/^-[0-9]+(\.[0-9]+)?$/.test(t)) return { ok: false, mensaje: MENSAJES_PRECIO.negativo }
    const plano = /^([0-9]+)(?:\.([0-9]+))?$/.exec(t)
    if (plano) {
      if (plano[2] && plano[2].length > 2) return { ok: false, mensaje: MENSAJES_PRECIO.decimales }
      return { ok: false, mensaje: MENSAJES_PRECIO.maximo } // más de 8 dígitos enteros
    }
    return { ok: false, mensaje: MENSAJES_PRECIO.noNumerico }
  }

  const centavos = centavosDeTextoValido(t)
  if (centavos > PRECIO_MAXIMO_CENTAVOS) return { ok: false, mensaje: MENSAJES_PRECIO.maximo }
  if (centavos === 0n && !permitirCero) return { ok: false, mensaje: MENSAJES_PRECIO.cero }
  return { ok: true }
}

/**
 * Convierte un texto con formato válido (PATRON_PRECIO tras recortar espacios) a
 * texto canónico con 2 decimales y sin ceros a la izquierda: " 12.5 " → "12.50".
 * No comprueba el rango ni el cero: usar antes validarPrecioTexto.
 * @throws {TypeError} si el texto no cumple el patrón.
 */
export function normalizarPrecioTexto(texto) {
  const t = typeof texto === 'string' ? recortarEspacios(texto) : ''
  if (!PATRON_PRECIO.test(t)) throw new TypeError('Texto de precio no válido.')
  const [enteros, decimales = ''] = t.split('.')
  return `${enteros.replace(/^0+(?=[0-9])/, '')}.${decimales.padEnd(2, '0')}`
}

/**
 * Centavos exactos (BigInt) de un precio en texto o número con formato válido, o
 * null si no tiene el formato del patrón.
 */
export function centavosDePrecio(precio) {
  const t = comoTexto(precio)
  if (t === null || !PATRON_PRECIO.test(t)) return null
  return centavosDeTextoValido(t)
}

/**
 * Compara dos precios sin punto flotante.
 * @returns {-1 | 0 | 1 | null} null si alguno no tiene formato de precio válido.
 */
export function compararPrecios(a, b) {
  const ca = centavosDePrecio(a)
  const cb = centavosDePrecio(b)
  if (ca === null || cb === null) return null
  if (ca === cb) return 0
  return ca < cb ? -1 : 1
}

/** true si ambos precios tienen formato válido y el mismo valor ("12.5" = "12.50"). */
export function preciosIguales(a, b) {
  return compararPrecios(a, b) === 0
}

/**
 * Formatea un precio (texto o número finito) como "$1,234.50", con sufijo de
 * unidad opcional: "$189.50 / kg", "$1,250.00 / pieza", "$320.00 / paquete".
 * Un valor sin formato de precio válido se muestra como "—".
 * @param {string | number} precio
 * @param {'kilogramo' | 'pieza' | 'paquete'} [unidadVenta]
 */
export function formatearPrecio(precio, unidadVenta) {
  const t = comoTexto(precio)
  if (t === null || !PATRON_PRECIO.test(t)) return '—'
  const [enteros, decimales] = normalizarPrecioTexto(t).split('.')
  const conMiles = enteros.replace(/\B(?=([0-9]{3})+(?![0-9]))/g, ',')
  const importe = `$${conMiles}.${decimales}`
  const unidad = ETIQUETA_UNIDAD[unidadVenta]
  return unidad ? `${importe} / ${unidad}` : importe
}

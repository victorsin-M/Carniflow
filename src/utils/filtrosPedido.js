// Filtros de la lista de pedidos: por Estado_Pedido (Requisitos 5.3 y 5.5), por zona
// de entrega (Requisitos 5.2, 5.4 y 5.5) y búsqueda por nombre del cliente o folio
// (Requisito 4).
// Funciones puras: no consultan Supabase, no cambian el orden y no mutan nada.

/** Valor del filtro "Todos": no filtra por estado. */
export const FILTRO_TODOS = ''

/** Únicos valores válidos del filtro de estado, en el orden en que se ofrecen. */
export const FILTROS_ESTADO = Object.freeze([FILTRO_TODOS, 'pendiente', 'preparado'])

/**
 * Indica si `filtro` es uno de los valores válidos (comparación estricta: no
 * se aceptan variantes como 'Pendiente', ' pendiente', 'pendientes', null ni
 * undefined). El hook la usará para ignorar valores inválidos.
 */
export function esFiltroEstadoValido(filtro) {
  return FILTROS_ESTADO.includes(filtro)
}

/**
 * Devuelve los pedidos que cumplen el filtro de estado, en el mismo orden.
 *
 * - "Todos" (''): devuelve la MISMA lista recibida, sin copiarla.
 * - 'pendiente' / 'preparado': devuelve un arreglo nuevo solo con esos pedidos,
 *   conservando el orden relativo y las mismas referencias de cada pedido.
 * - Filtro inválido: se comporta como "Todos". Un valor erróneo nunca oculta
 *   pedidos al empleado.
 * - Si `pedidos` no es un arreglo, devuelve [].
 *
 * Nunca muta la lista ni los pedidos.
 *
 * @param {object[]} pedidos
 * @param {string} filtro  '' | 'pendiente' | 'preparado'
 * @returns {object[]}
 */
export function filtrarPorEstado(pedidos, filtro) {
  if (!Array.isArray(pedidos)) return []
  if (filtro === FILTRO_TODOS || !esFiltroEstadoValido(filtro)) return pedidos
  return pedidos.filter((pedido) => pedido?.estado === filtro)
}

// ---------------------------------------------------------------------------
// Búsqueda por nombre del cliente o folio
// ---------------------------------------------------------------------------

/** Longitud máxima de la consulta (la interfaz la aplica con maxLength). */
export const LONGITUD_MAXIMA_BUSQUEDA = 50

const MARCAS_COMBINANTES = /\p{M}/gu
const N_CON_VIRGULILLA = /n\u0303/g
const ESPACIOS = /\s+/g
// Solo dígitos ASCII, con un '#' opcional delante: "7", "0007", "#7".
const CONSULTA_FOLIO = /^#?([0-9]+)$/

/**
 * Normaliza un texto para comparar:
 *  - minúsculas;
 *  - sin tildes, diéresis ni otras marcas (á → a, ü → u, ç → c);
 *  - la ñ se conserva distinta de la n, tanto si llega compuesta (U+00F1) como
 *    descompuesta (n + U+0303), y en mayúscula;
 *  - espacios exteriores eliminados y espacios interiores (tabuladores,
 *    saltos de línea, espacios no separables…) reducidos a uno solo.
 * Un valor que no es texto devuelve ''.
 *
 * Las minúsculas se aplican antes de descomponer, para que letras como 'İ',
 * que al pasar a minúscula generan una marca, también queden limpias.
 */
export function normalizarTexto(valor) {
  if (typeof valor !== 'string') return ''
  return valor
    .toLowerCase()
    .normalize('NFD')
    .replace(N_CON_VIRGULILLA, '\u00f1')
    .replace(MARCAS_COMBINANTES, '')
    .replace(ESPACIOS, ' ')
    .trim()
}

/**
 * Recorta la consulta a LONGITUD_MAXIMA_BUSQUEDA unidades UTF-16, igual que
 * maxLength en un input, sin partir un par sustituto (un emoji, por ejemplo).
 * No quita espacios: conserva lo que el empleado escribió. Un valor que no es
 * texto devuelve ''. El hook la usará para validar la consulta.
 */
export function limitarConsulta(valor) {
  if (typeof valor !== 'string') return ''
  if (valor.length <= LONGITUD_MAXIMA_BUSQUEDA) return valor
  const corte = valor.slice(0, LONGITUD_MAXIMA_BUSQUEDA)
  const ultimo = corte.charCodeAt(corte.length - 1)
  return ultimo >= 0xd800 && ultimo <= 0xdbff ? corte.slice(0, -1) : corte
}

/**
 * Interpreta una consulta:
 *  - { tipo: 'vacia' }: texto vacío, solo espacios, solo '#' o valor no textual;
 *  - { tipo: 'folio', folio }: '#' opcional y solo dígitos. `folio` son los
 *    dígitos sin ceros iniciales ('' si la consulta era solo ceros);
 *  - { tipo: 'nombre', palabras }: cualquier otra cosa, separada en palabras.
 * Una consulta numérica busca solo por folio, no en el nombre.
 */
export function analizarConsulta(consulta) {
  const texto = normalizarTexto(consulta)
  if (texto === '' || texto === '#') return { tipo: 'vacia' }
  const folio = CONSULTA_FOLIO.exec(texto)
  if (folio) return { tipo: 'folio', folio: folio[1].replace(/^0+/, '') }
  return { tipo: 'nombre', palabras: texto.split(' ') }
}

// Folio de un pedido como texto decimal, o null si no es un entero positivo
// seguro. Se compara como texto: no se convierte la consulta en número, así que
// no hay pérdida de precisión con consultas de muchos dígitos.
function folioComoTexto(folio) {
  return Number.isSafeInteger(folio) && folio > 0 ? String(folio) : null
}

function cumpleConsulta(pedido, consulta) {
  if (consulta.tipo === 'vacia') return true
  if (!pedido || typeof pedido !== 'object') return false
  if (consulta.tipo === 'folio') {
    return consulta.folio !== '' && folioComoTexto(pedido.folio) === consulta.folio
  }
  const nombre = normalizarTexto(pedido.cliente?.nombre)
  return consulta.palabras.every((palabra) => nombre.includes(palabra))
}

/**
 * Indica si un pedido coincide con la consulta.
 *  - Folio: valor numérico exacto. "7", "07", "0007" y "#7" encuentran solo el
 *    folio 7 (no 17, 70 ni 700); "0" no coincide con ningún folio.
 *  - Nombre: cada palabra de la consulta debe aparecer dentro del nombre
 *    normalizado, en cualquier orden ("lopez ana" encuentra "Ana López").
 *  - Consulta vacía: coincide siempre.
 */
export function coincideBusqueda(pedido, consulta) {
  return cumpleConsulta(pedido, analizarConsulta(consulta))
}

/**
 * Devuelve los pedidos que coinciden con la consulta, en el mismo orden.
 *
 * - Consulta vacía (también solo espacios, solo '#' o valor no textual):
 *   devuelve la MISMA lista recibida, sin copiarla. Un valor erróneo nunca
 *   oculta pedidos.
 * - Con consulta: arreglo nuevo con las mismas referencias de cada pedido.
 * - Si `pedidos` no es un arreglo, devuelve [].
 *
 * La consulta se interpreta una sola vez. No aplica el límite de longitud: eso
 * lo hace quien guarda la consulta (limitarConsulta). Nunca muta nada.
 * Se puede combinar con filtrarPorEstado en cualquier orden.
 *
 * @param {object[]} pedidos
 * @param {string} consulta
 * @returns {object[]}
 */
export function filtrarPorBusqueda(pedidos, consulta) {
  if (!Array.isArray(pedidos)) return []
  const analizada = analizarConsulta(consulta)
  if (analizada.tipo === 'vacia') return pedidos
  return pedidos.filter((pedido) => cumpleConsulta(pedido, analizada))
}

// ---------------------------------------------------------------------------
// Filtro por zona de entrega
// ---------------------------------------------------------------------------

/** Valor del filtro "Todas": no filtra por zona. */
export const FILTRO_ZONA_TODAS = ''

/**
 * Clave interna de "Tienda" (pedidos para recoger en tienda). No colisiona con
 * ninguna zona escrita: las claves de zona siempre empiezan por 'zona:'.
 */
export const ZONA_TIENDA = 'tienda'

const PREFIJO_ZONA = 'zona:'
const ETIQUETA_TIENDA = 'Tienda'
const COMPARADOR_ES = new Intl.Collator('es', { sensitivity: 'base', numeric: true })

/**
 * Clave de zona de un pedido:
 *  - 'tienda' si es para recoger en tienda (aunque tuviera texto de zona);
 *  - 'zona:' + normalizarTexto(zona) si es a domicilio con zona: "Centro",
 *    "centro " y "Céntro" comparten clave; "Peña" y "Pena" no;
 *  - null si no tiene zona (pedidos antiguos a domicilio sin zona) o no es un
 *    pedido válido: solo aparece con "Todas".
 */
export function claveDeZona(pedido) {
  if (!pedido || typeof pedido !== 'object') return null
  if (pedido.tipoEntrega === 'tienda') return ZONA_TIENDA
  const zona = normalizarTexto(pedido.entrega?.zona)
  return zona === '' ? null : `${PREFIJO_ZONA}${zona}`
}

/**
 * Indica si `clave` es un valor válido del filtro de zona: '' (Todas), 'tienda'
 * o 'zona:' seguido de un texto ya normalizado. El hook la usará para ignorar
 * valores inválidos. Una clave válida puede no tener pedidos (zona desaparecida).
 */
export function esClaveZonaValida(clave) {
  if (clave === FILTRO_ZONA_TODAS || clave === ZONA_TIENDA) return true
  if (typeof clave !== 'string' || !clave.startsWith(PREFIJO_ZONA)) return false
  const zona = clave.slice(PREFIJO_ZONA.length)
  return zona !== '' && normalizarTexto(zona) === zona
}

function marcaDeTiempo(pedido) {
  const ms = Date.parse(pedido?.fechaHora)
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms
}

// Zonas escritas en orden alfabético español (ñ tras n, números naturales);
// "Tienda" siempre al final. Desempate por clave para un orden estable.
function compararOpciones(a, b) {
  if (a.clave === ZONA_TIENDA) return b.clave === ZONA_TIENDA ? 0 : 1
  if (b.clave === ZONA_TIENDA) return -1
  return COMPARADOR_ES.compare(a.etiqueta, b.etiqueta) || (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0)
}

/**
 * Zonas presentes en los pedidos, una por clave, como { clave, etiqueta }.
 *  - La etiqueta es el texto guardado (sin espacios exteriores) del pedido más
 *    reciente de esa zona, por fechaHora; si hay empate o fechas inválidas, el
 *    que aparece antes en la lista. "Tienda" se etiqueta "Tienda".
 *  - Orden: zonas alfabéticamente en español y "Tienda" al final. La opción
 *    "Todas" no se incluye: la añade la interfaz.
 *  - Los pedidos sin zona no generan opción.
 * Si `pedidos` no es un arreglo, devuelve []. No muta nada.
 */
export function zonasDisponibles(pedidos) {
  if (!Array.isArray(pedidos)) return []
  const porClave = new Map()
  for (const pedido of pedidos) {
    const clave = claveDeZona(pedido)
    if (clave === null) continue
    const momento = marcaDeTiempo(pedido)
    const actual = porClave.get(clave)
    if (!actual || momento > actual.momento) {
      const etiqueta = clave === ZONA_TIENDA ? ETIQUETA_TIENDA : String(pedido.entrega.zona).trim()
      porClave.set(clave, { clave, etiqueta, momento })
    }
  }
  return [...porClave.values()].map(({ clave, etiqueta }) => ({ clave, etiqueta })).sort(compararOpciones)
}

/**
 * Opciones del selector: las zonas disponibles más la zona seleccionada si ya no
 * tiene pedidos (decisión E), marcada con `sinPedidos: true` y en su posición
 * alfabética. `seleccionada` es { clave, etiqueta } (la etiqueta se guarda al
 * elegirla, porque la clave normalizada pierde tildes y mayúsculas) o null.
 * Si la seleccionada está disponible, o es "Todas" o inválida, devuelve `zonas`
 * tal cual (misma referencia). No muta nada.
 */
export function opcionesDeZona(zonas, seleccionada) {
  const lista = Array.isArray(zonas) ? zonas : []
  const clave = seleccionada?.clave
  if (clave === FILTRO_ZONA_TODAS || !esClaveZonaValida(clave)) return lista
  if (lista.some((zona) => zona.clave === clave)) return lista
  const etiqueta =
    clave === ZONA_TIENDA
      ? ETIQUETA_TIENDA
      : typeof seleccionada.etiqueta === 'string' && seleccionada.etiqueta.trim() !== ''
        ? seleccionada.etiqueta.trim()
        : clave.slice(PREFIJO_ZONA.length)
  return [...lista, { clave, etiqueta, sinPedidos: true }].sort(compararOpciones)
}

/**
 * Devuelve los pedidos de la zona elegida, en el mismo orden.
 *  - "Todas" ('') o una clave inválida: la MISMA lista, sin copiarla. Un valor
 *    erróneo nunca oculta pedidos.
 *  - Clave válida: arreglo nuevo con las mismas referencias; [] si la zona ya no
 *    tiene pedidos.
 * Si `pedidos` no es un arreglo, devuelve []. No muta nada.
 */
export function filtrarPorZona(pedidos, clave) {
  if (!Array.isArray(pedidos)) return []
  if (clave === FILTRO_ZONA_TODAS || !esClaveZonaValida(clave)) return pedidos
  return pedidos.filter((pedido) => claveDeZona(pedido) === clave)
}

/**
 * Combina zona, estado y búsqueda. Los tres son filtros sobre la misma lista, así
 * que el orden de aplicación no cambia el resultado. Sin ningún filtro activo
 * devuelve la misma lista.
 *
 * @param {object[]} pedidos
 * @param {{ zona?: string, estado?: string, busqueda?: string }} filtros
 */
export function filtrarPedidos(pedidos, { zona = FILTRO_ZONA_TODAS, estado = FILTRO_TODOS, busqueda = '' } = {}) {
  return filtrarPorBusqueda(filtrarPorEstado(filtrarPorZona(pedidos, zona), estado), busqueda)
}
// Formato de los datos de un pedido para mostrarlos en la lista.

export const MENSAJES_LISTA = {
  sinPedidos: 'No hay pedidos registrados.',
  sinCoincidencias: 'Ningún pedido coincide con los filtros aplicados.',
  // Filtro por estado sin resultados (hay pedidos, pero ninguno de ese estado).
  sinPendientes: 'No hay pedidos pendientes.',
  sinPreparados: 'No hay pedidos preparados.',
  // Búsqueda sin coincidencias (hay pedidos, pero ninguno coincide), según el estado elegido.
  sinCoincidenciasBusqueda: 'Ningún pedido coincide con la búsqueda.',
  sinPendientesBusqueda: 'Ningún pedido pendiente coincide con la búsqueda.',
  sinPreparadosBusqueda: 'Ningún pedido preparado coincide con la búsqueda.',
}

/** Pausa antes de anunciar el número de resultados de la búsqueda o el filtro. */
export const PAUSA_ANUNCIO_RESULTADOS_MS = 500

/**
 * Texto del anuncio de resultados para lectores de pantalla. Con 0 resultados
 * devuelve '': ese caso ya lo comunica el mensaje de lista vacía de la tabla, y así
 * no se anuncia dos veces.
 */
export function textoAnuncioResultados(cantidad) {
  if (!Number.isInteger(cantidad) || cantidad <= 0) return ''
  return cantidad === 1 ? '1 pedido encontrado.' : `${cantidad} pedidos encontrados.`
}

/** Textos del estado de la conexión en tiempo real (Requisito 10.4 y 10.5). */
export const MENSAJES_CONEXION = {
  sinConexion: 'Sin conexión en tiempo real. Los datos pueden no estar actualizados.',
  resincronizando: 'Actualizando la lista de pedidos…',
  recuperada: 'Conexión recuperada. La lista está actualizada.',
}

/** Tiempo que permanece visible la confirmación de "conexión recuperada". */
export const PAUSA_CONEXION_RECUPERADA_MS = 4000
/** Pausa para agrupar pedidos remotos que llegan casi a la vez en un solo anuncio. */
export const PAUSA_ANUNCIO_REMOTOS_MS = 500
/** Tras este tiempo la región de anuncios de pedidos remotos vuelve a quedar vacía. */
export const PAUSA_LIMPIAR_ANUNCIO_MS = 8000
/** Tiempo que permanece visible un aviso de cambio remoto. */
export const PAUSA_AVISO_REMOTO_MS = 10000
/** Hasta cuántos folios se listan en el anuncio de varios pedidos nuevos. */
export const MAX_FOLIOS_ANUNCIO = 3

/**
 * Texto del anuncio de pedidos nuevos creados por otros empleados. Agrupa todo lo
 * pendiente en un solo mensaje y cuenta también los anuncios que salieron de la cola
 * por el límite (`omitidos`), para decir siempre el total real.
 *   1 pedido:          "Nuevo pedido #0012 de Ana."
 *   2 o 3 pedidos:     "3 pedidos nuevos: #0012, #0013 y #0014."
 *   más (u omitidos):  "25 pedidos nuevos."
 */
export function textoAnuncioPedidosRemotos(pedidos, omitidos = 0) {
  const lista = Array.isArray(pedidos) ? pedidos : []
  const extra = Number.isInteger(omitidos) && omitidos > 0 ? omitidos : 0
  const total = lista.length + extra
  if (total === 0) return ''

  if (total === 1) {
    const folio = formatearFolio(lista[0].folio)
    const nombre = String(lista[0].cliente?.nombre ?? '').trim()
    return nombre ? `Nuevo pedido ${folio} de ${nombre}.` : `Nuevo pedido ${folio}.`
  }
  if (extra === 0 && total <= MAX_FOLIOS_ANUNCIO) {
    const folios = lista
      .map((p) => p.folio)
      .sort((a, b) => a - b)
      .map(formatearFolio)
    const ultimo = folios.pop()
    return `${total} pedidos nuevos: ${folios.join(', ')} y ${ultimo}.`
  }
  return `${total} pedidos nuevos.`
}

const ETIQUETA_ESTADO = {
  pendiente: 'Pendiente',
  preparado: 'Preparado',
}

/** Folio visible: 7 → "#0007". */
export function formatearFolio(folio) {
  const n = Number(folio)
  if (!Number.isInteger(n) || n < 1) return '—'
  return `#${String(n).padStart(4, '0')}`
}

/**
 * Hora de recepción en formato HH:MM (24 h).
 * @param {string} fechaIso   fecha_hora del pedido (ISO 8601)
 * @param {string} [zonaHoraria]  por defecto, la del navegador
 */
export function formatearHora(fechaIso, zonaHoraria) {
  const fecha = new Date(fechaIso)
  if (!fechaIso || Number.isNaN(fecha.getTime())) return '—'
  return new Intl.DateTimeFormat('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(zonaHoraria ? { timeZone: zonaHoraria } : {}),
  }).format(fecha)
}

/** Zona de entrega, o "Tienda" cuando el cliente recoge en tienda (Requisito 3.1). */
export function textoZona(pedido) {
  if (pedido?.tipoEntrega === 'tienda') return 'Tienda'
  return pedido?.entrega?.zona?.trim() || '—'
}

export function etiquetaEstado(estado) {
  return ETIQUETA_ESTADO[estado] ?? 'Desconocido'
}
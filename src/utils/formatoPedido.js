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
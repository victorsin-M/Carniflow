import { useEffect, useId, useRef, useState } from 'react'
import {
  etiquetaEstado,
  formatearFolio,
  formatearHora,
  textoZona,
} from '../../utils/formatoPedido.js'

const ESTILO_FILA = {
  pendiente: 'bg-carni-crema/60',
  preparado: 'bg-carni-verde/10',
}

const ESTILO_ESTADO = {
  pendiente: 'border-carni-carbon/30 bg-white text-carni-carbon',
  preparado: 'border-carni-verde bg-carni-verde text-white',
}

const CLASE_BOTON_BASE =
  'rounded-md border px-3 py-1 text-xs font-semibold focus-visible:outline-2 ' +
  'focus-visible:outline-offset-2 focus-visible:outline-carni-carbon ' +
  'aria-disabled:cursor-wait aria-disabled:opacity-60'

const CLASE_BOTON_EDITAR = `${CLASE_BOTON_BASE} border-carni-carbon/40 bg-white hover:bg-carni-crema`

const CLASE_BOTON_MARCAR = `${CLASE_BOTON_BASE} border-carni-verde bg-white text-carni-verde hover:bg-carni-verde/10`

const CLASE_BOTON_CONFIRMAR = `${CLASE_BOTON_BASE} border-carni-verde bg-carni-verde text-white`

/**
 * Fila de un pedido (tarea 10.1, parcial).
 * - Sin acciones (`onEditar` y `marcado` ausentes): solo lectura, sin columna de acciones.
 * - Con acciones: "Editar" y "Marcar preparado" SOLO en pedidos pendientes.
 *   Un pedido preparado nunca muestra acciones (Requisitos 6.1, 6.4, 7.1, 7.5).
 * - `faseMarcado`: null | 'confirmando' | 'marcando'. Mientras se confirma o se
 *   marca, la celda muestra solo la confirmación (no se puede editar a la vez).
 * El estado se indica con texto, no solo con color.
 */
export default function PedidoRow({ pedido, onEditar, marcado, faseMarcado = null }) {
  const { estado } = pedido
  const folio = formatearFolio(pedido.folio)
  const pendiente = estado === 'pendiente'
  const conAcciones = Boolean(onEditar || marcado)

  let acciones = <span className="sr-only">Sin acciones disponibles</span>
  if (pendiente && marcado && faseMarcado) {
    acciones = (
      <ConfirmacionMarcado
        idPedido={pedido.id}
        folio={folio}
        marcando={faseMarcado === 'marcando'}
        onConfirmar={() => marcado.confirmar(pedido.id)}
        onCancelar={() => marcado.cancelar(pedido.id)}
      />
    )
  } else if (pendiente) {
    acciones = (
      <div className="flex items-center gap-2">
        {onEditar && (
          <button
            type="button"
            data-editar-id={pedido.id}
            aria-label={`Editar pedido ${folio}`}
            onClick={() => onEditar(pedido)}
            className={CLASE_BOTON_EDITAR}
          >
            Editar
          </button>
        )}
        {marcado && (
          <button
            type="button"
            data-marcar-id={pedido.id}
            aria-label={`Marcar preparado el pedido ${folio}`}
            onClick={() => marcado.pedir(pedido)}
            className={CLASE_BOTON_MARCAR}
          >
            Marcar preparado
          </button>
        )}
      </div>
    )
  }

  return (
    <tr
      data-pedido-id={pedido.id}
      data-estado={estado}
      // Enfocable solo por programa: destino del foco si un cambio remoto retira los
      // botones de la fila (por ejemplo, al pasar a preparado).
      tabIndex={-1}
      className={`border-b border-carni-carbon/10 last:border-b-0 focus:outline-2 focus:-outline-offset-2 focus:outline-carni-carbon ${ESTILO_FILA[estado] ?? ''}`}
    >
      <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold">{folio}</td>
      <td className="whitespace-nowrap px-3 py-2">
        <time dateTime={pedido.fechaHora}>{formatearHora(pedido.fechaHora)}</time>
      </td>
      <td className="px-3 py-2">{pedido.cliente?.nombre || '—'}</td>
      <td className="px-3 py-2">{textoZona(pedido)}</td>
      <td className="max-w-xs truncate px-3 py-2" title={pedido.productos || undefined}>
        {pedido.productos || '—'}
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        <span
          className={`inline-block rounded-full border px-2 py-0.5 text-xs font-semibold ${ESTILO_ESTADO[estado] ?? ''}`}
        >
          {etiquetaEstado(estado)}
        </span>
      </td>
      {conAcciones && <td className="whitespace-nowrap px-3 py-2">{acciones}</td>}
    </tr>
  )
}

/**
 * Confirmación en la misma fila. Al aparecer, el foco va a "Cancelar" (opción
 * segura: dos pulsaciones seguidas de Enter no marcan el pedido por accidente).
 * Escape cancela. Mientras se marca, ambos botones quedan con aria-disabled (no
 * `disabled`) para que el foco no se pierda, y los clics se ignoran.
 */
function ConfirmacionMarcado({ idPedido, folio, marcando, onConfirmar, onCancelar }) {
  const idTexto = useId()
  const cancelarRef = useRef(null)

  // Solo al abrir la confirmación. Si la fila vuelve a montarse mientras ya se
  // está marcando (cambio de filtro o recarga de la lista), no se roba el foco.
  const [enfocarAlMontar] = useState(!marcando)
  useEffect(() => {
    if (enfocarAlMontar) cancelarRef.current?.focus()
  }, [enfocarAlMontar])

  function alPulsarTecla(evento) {
    if (evento.key !== 'Escape') return
    evento.stopPropagation()
    if (!marcando) onCancelar()
  }

  return (
    <div
      role="group"
      data-confirmacion-id={idPedido}
      aria-labelledby={idTexto}
      aria-busy={marcando || undefined}
      onKeyDown={alPulsarTecla}
      className="flex items-center gap-2"
    >
      <span id={idTexto} aria-live="polite" className="text-xs font-medium">
        {marcando ? `Marcando ${folio} como preparado…` : `¿Marcar ${folio} como preparado?`}
      </span>
      <button
        type="button"
        aria-disabled={marcando || undefined}
        onClick={() => {
          if (!marcando) onConfirmar()
        }}
        className={CLASE_BOTON_CONFIRMAR}
      >
        {marcando ? 'Marcando…' : 'Confirmar'}
      </button>
      <button
        ref={cancelarRef}
        type="button"
        aria-disabled={marcando || undefined}
        onClick={() => {
          if (!marcando) onCancelar()
        }}
        className={CLASE_BOTON_EDITAR}
      >
        Cancelar
      </button>
    </div>
  )
}
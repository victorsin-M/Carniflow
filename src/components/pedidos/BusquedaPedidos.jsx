import { useId, useRef } from 'react'
import { LONGITUD_MAXIMA_BUSQUEDA } from '../../utils/filtrosPedido.js'

const CLASE_CAMPO =
  'w-72 max-w-full rounded-md border border-carni-carbon/40 bg-white px-3 py-1.5 text-sm ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon ' +
  // Se oculta el botón nativo de borrar de WebKit: hay un botón "Limpiar búsqueda" propio.
  '[&::-webkit-search-cancel-button]:appearance-none'

const CLASE_LIMPIAR =
  'rounded-md border border-carni-carbon/40 bg-white px-3 py-1.5 text-sm font-semibold ' +
  'hover:bg-carni-crema focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon'

/**
 * Búsqueda de pedidos por nombre del cliente o folio (Requisito 4).
 *
 * Solo muestra y cambia el texto: la búsqueda real la hace usePedidos con
 * filtrarPorBusqueda. Filtra mientras se escribe, sin Enter ni consultas.
 * - Etiqueta visible "Buscar pedido" y pista en el placeholder.
 * - maxLength = LONGITUD_MAXIMA_BUSQUEDA (50 unidades UTF-16, igual que el hook).
 * - "Limpiar búsqueda" aparece solo con texto; al pulsarlo el foco vuelve al campo
 *   (el botón desaparece y el foco no debe caer en el body).
 * - Escape con texto también limpia, sin mover el foco.
 * - No mueve el foco por su cuenta mientras se escribe.
 *
 * @param {{ valor: string, onCambiar: (texto: string) => void }} props
 */
export default function BusquedaPedidos({ valor, onCambiar }) {
  const id = useId()
  const campoRef = useRef(null)
  const texto = typeof valor === 'string' ? valor : ''

  function limpiar() {
    onCambiar('')
    campoRef.current?.focus()
  }

  function alPulsarTecla(evento) {
    if (evento.key === 'Escape' && texto !== '') {
      evento.preventDefault()
      onCambiar('')
    }
  }

  return (
    <div role="search" aria-label="Buscar pedidos" className="mb-3 flex flex-wrap items-end gap-2">
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-semibold">
          Buscar pedido
        </label>
        <input
          ref={campoRef}
          id={id}
          type="search"
          value={texto}
          onChange={(evento) => onCambiar(evento.target.value)}
          onKeyDown={alPulsarTecla}
          placeholder="Nombre del cliente o folio"
          maxLength={LONGITUD_MAXIMA_BUSQUEDA}
          autoComplete="off"
          spellCheck={false}
          className={CLASE_CAMPO}
        />
      </div>
      {texto !== '' && (
        <button type="button" onClick={limpiar} className={CLASE_LIMPIAR}>
          Limpiar búsqueda
        </button>
      )}
    </div>
  )
}
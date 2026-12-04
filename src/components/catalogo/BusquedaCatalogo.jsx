import { useId, useRef } from 'react'

/** Longitud máxima de la búsqueda (Requisito 5.1): 50 unidades UTF-16, igual que el hook. */
export const LONGITUD_MAXIMA_BUSQUEDA_CATALOGO = 50

const CLASE_CAMPO =
  'w-72 max-w-full rounded-md border border-carni-carbon/60 bg-white px-3 py-1.5 text-sm ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon ' +
  '[&::-webkit-search-cancel-button]:appearance-none'

const CLASE_LIMPIAR =
  'rounded-md border border-carni-carbon/40 bg-white px-3 py-1.5 text-sm font-semibold ' +
  'hover:bg-carni-crema focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon'

/**
 * Búsqueda de productos por nombre o SKU (Requisitos 5.1, 5.9).
 *
 * Solo muestra y cambia el texto: el filtrado lo hace useCatalogo. Filtra al escribir.
 * - Etiqueta visible "Buscar producto" y pista "Nombre o SKU".
 * - maxLength = 50.
 * - "Limpiar búsqueda" aparece solo con texto; deja el foco en el campo.
 * - Escape con texto también limpia y conserva el foco en el campo.
 *
 * @param {{ valor: string, onCambiar: (texto: string) => void }} props
 */
export default function BusquedaCatalogo({ valor, onCambiar }) {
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
    <div role="search" aria-label="Buscar productos" className="flex max-w-full flex-wrap items-end gap-2">
      <div className="flex max-w-full flex-col gap-1">
        <label htmlFor={id} className="break-words text-sm font-semibold">
          Buscar producto
        </label>
        <input
          ref={campoRef}
          id={id}
          type="search"
          value={texto}
          onChange={(evento) => onCambiar(evento.target.value)}
          onKeyDown={alPulsarTecla}
          placeholder="Nombre o SKU"
          maxLength={LONGITUD_MAXIMA_BUSQUEDA_CATALOGO}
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

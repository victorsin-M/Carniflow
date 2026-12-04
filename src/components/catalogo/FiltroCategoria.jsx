import { useId } from 'react'
import { FILTRO_CATEGORIA_TODAS, opcionesCategoria } from '../../utils/filtrosCatalogo.js'

const CLASE_SELECT =
  'w-64 max-w-full rounded-md border border-carni-carbon/60 bg-white px-3 py-1.5 text-sm ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon'

/**
 * Selector de categoría (Requisito 5.4). Select nativo con etiqueta visible.
 * Opciones: "Todas las categorías", cada categoría por nombre y "Sin categoría".
 *
 * @param {{
 *   categorias: { id: string, nombre: string }[],
 *   valor: string,
 *   onCambiar: (valor: string) => void,
 * }} props
 */
export default function FiltroCategoria({ categorias, valor, onCambiar }) {
  const id = useId()
  const opciones = opcionesCategoria(categorias)

  return (
    <div className="flex max-w-full flex-col gap-1">
      <label htmlFor={id} className="break-words text-sm font-semibold">
        Categoría
      </label>
      <select
        id={id}
        value={valor ?? FILTRO_CATEGORIA_TODAS}
        onChange={(evento) => onCambiar(evento.target.value)}
        className={CLASE_SELECT}
      >
        {opciones.map((opcion) => (
          <option key={opcion.valor} value={opcion.valor}>
            {opcion.etiqueta}
          </option>
        ))}
      </select>
    </div>
  )
}

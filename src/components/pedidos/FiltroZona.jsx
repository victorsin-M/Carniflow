import { useId } from 'react'
import { FILTRO_ZONA_TODAS, ZONA_TIENDA, opcionesDeZona } from '../../utils/filtrosPedido.js'

export const ETIQUETA_TODAS_LAS_ZONAS = 'Todas las zonas'
// Texto visible de la clave interna ZONA_TIENDA. Distinto de una zona escrita
// "Tienda", que se muestra tal cual.
export const ETIQUETA_RECOGER_EN_TIENDA = 'Recoger en tienda'
export const SUFIJO_SIN_PEDIDOS = ' (sin pedidos)'

const CLASE_SELECT =
  'w-64 max-w-full rounded-md border border-carni-carbon/40 bg-white px-3 py-1.5 text-sm ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon'

function textoOpcion(opcion) {
  const base = opcion.clave === ZONA_TIENDA ? ETIQUETA_RECOGER_EN_TIENDA : opcion.etiqueta
  return opcion.sinPedidos ? `${base}${SUFIJO_SIN_PEDIDOS}` : base
}

/**
 * Filtro por zona de entrega (Requisito 5, tarea 11.1 parcial).
 *
 * Select nativo con etiqueta visible: teclado, lectores de pantalla y foco los
 * resuelve el navegador. Solo muestra opciones: el filtrado lo hace usePedidos.
 * - Primera opción "Todas las zonas" (valor '').
 * - Zonas en el orden de zonasDisponibles; "Recoger en tienda" al final.
 * - Una zona seleccionada que ya no tiene pedidos sigue visible y seleccionada,
 *   con " (sin pedidos)" (opcionesDeZona).
 *
 * @param {{
 *   zonas: { clave: string, etiqueta: string }[],
 *   valor: string,
 *   etiqueta: string,
 *   onCambiar: (clave: string) => void,
 * }} props
 */
export default function FiltroZona({ zonas, valor, etiqueta, onCambiar }) {
  const id = useId()
  const opciones = opcionesDeZona(zonas, { clave: valor, etiqueta })

  return (
    <div className="mb-4 flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        Zona de entrega
      </label>
      <select
        id={id}
        value={valor ?? FILTRO_ZONA_TODAS}
        onChange={(evento) => onCambiar(evento.target.value)}
        className={CLASE_SELECT}
      >
        <option value={FILTRO_ZONA_TODAS}>{ETIQUETA_TODAS_LAS_ZONAS}</option>
        {opciones.map((opcion) => (
          <option key={opcion.clave} value={opcion.clave}>
            {textoOpcion(opcion)}
          </option>
        ))}
      </select>
    </div>
  )
}
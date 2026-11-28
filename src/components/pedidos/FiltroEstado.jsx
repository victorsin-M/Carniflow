import { useId } from 'react'
import { FILTRO_TODOS } from '../../utils/filtrosPedido.js'

// Opciones en el orden en que se muestran; los valores son los de filtrosPedido.js.
const OPCIONES = [
  { valor: FILTRO_TODOS, etiqueta: 'Todos' },
  { valor: 'pendiente', etiqueta: 'Pendientes' },
  { valor: 'preparado', etiqueta: 'Preparados' },
]

const CLASE_OPCION =
  'relative inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-sm font-semibold ' +
  'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-carni-carbon'

const CLASE_SELECCIONADA = 'border-carni-carbon bg-carni-carbon text-white'
const CLASE_NO_SELECCIONADA = 'border-carni-carbon/40 bg-white text-carni-carbon hover:bg-carni-crema'

/**
 * Filtro de la lista por Estado_Pedido (tarea 11.1, parcial: solo estado).
 *
 * Grupo de botones de opción nativos (role="radiogroup"): una sola parada de
 * Tab, las flechas cambian de opción y Espacio selecciona, sin código propio.
 * Cada input está oculto visualmente (sr-only) pero sigue siendo el control real.
 * La opción seleccionada se distingue por color y además por una marca ✓, para no
 * depender solo del color. La etiqueta va en un <span> propio, no como texto suelto junto
 * al ✓ condicional, para que React no dependa de un nodo de texto que el traductor del
 * navegador pueda haber sustituido (React issue 11538). No protege contra otras
 * modificaciones externas del DOM.
 *
 * @param {{ valor: string, onCambiar: (valor: string) => void }} props
 */
export default function FiltroEstado({ valor, onCambiar }) {
  const id = useId()
  const idTitulo = `${id}-titulo`

  return (
    <div role="radiogroup" aria-labelledby={idTitulo} className="mb-4 flex flex-wrap items-center gap-2">
      <span id={idTitulo} className="mr-1 text-sm font-semibold">
        Filtrar por estado
      </span>
      {OPCIONES.map((opcion) => {
        const seleccionada = opcion.valor === valor
        return (
          <label
            key={opcion.etiqueta}
            data-seleccionada={seleccionada ? 'true' : undefined}
            className={`${CLASE_OPCION} ${seleccionada ? CLASE_SELECCIONADA : CLASE_NO_SELECCIONADA}`}
          >
            <input
              type="radio"
              name={id}
              value={opcion.valor}
              checked={seleccionada}
              onChange={() => onCambiar(opcion.valor)}
              className="sr-only"
            />
            {seleccionada && <span aria-hidden="true">✓</span>}
            <span>{opcion.etiqueta}</span>
          </label>
        )
      })}
    </div>
  )
}
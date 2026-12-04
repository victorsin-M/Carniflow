import { useId } from 'react'
import { FILTRO_ESTADO_TODOS } from '../../utils/filtrosCatalogo.js'

const OPCIONES = [
  { valor: FILTRO_ESTADO_TODOS, etiqueta: 'Todos' },
  { valor: 'activo', etiqueta: 'Activos' },
  { valor: 'inactivo', etiqueta: 'Inactivos' },
]

const CLASE_OPCION =
  'relative inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-sm font-semibold ' +
  'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-carni-carbon'

const CLASE_SELECCIONADA = 'border-carni-carbon bg-carni-carbon text-white'
const CLASE_NO_SELECCIONADA = 'border-carni-carbon/40 bg-white text-carni-carbon hover:bg-carni-crema'

/**
 * Filtro por Estado_Producto, solo para el Administrador (Requisito 5.5).
 * Con `esAdministrador` falso no renderiza nada.
 *
 * Grupo de botones de opción nativos (role="radiogroup"). La opción seleccionada
 * se distingue por color y por una marca ✓. La etiqueta va en un <span> propio para que
 * React no dependa de un nodo de texto que el traductor del navegador pueda sustituir.
 *
 * @param {{ valor: string, onCambiar: (valor: string) => void, esAdministrador: boolean }} props
 */
export default function FiltroEstadoProducto({ valor, onCambiar, esAdministrador }) {
  const id = useId()
  const idTitulo = `${id}-titulo`
  if (!esAdministrador) return null

  return (
    <div role="radiogroup" aria-labelledby={idTitulo} className="flex max-w-full flex-wrap items-center gap-2">
      <span id={idTitulo} className="mr-1 break-words text-sm font-semibold">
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

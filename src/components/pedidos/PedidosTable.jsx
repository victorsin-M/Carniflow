import PedidoRow from './PedidoRow.jsx'
import { MENSAJES_LISTA } from '../../utils/formatoPedido.js'

const COLUMNAS = ['Folio', 'Hora', 'Cliente', 'Zona', 'Productos', 'Estado']

/**
 * Lista de pedidos (tarea 10.2, parcial).
 * Muestra los pedidos en el orden recibido (el servicio ya los ordena del más
 * reciente al más antiguo). Si recibe `onEditar` o `marcado`, agrega la columna
 * "Acciones" con "Editar" y "Marcar preparado" en los pedidos pendientes.
 * `marcado` = { faseDe(id), pedir(pedido), confirmar(id), cancelar(id) }.
 * `hayFiltrosActivos` queda listo para la tarea 6.2. `mensajeVacio` (opcional) sustituye
 * el mensaje de lista vacía, p. ej. "No hay pedidos pendientes." con el filtro de estado.
 */
export default function PedidosTable({
  pedidos,
  hayFiltrosActivos = false,
  mensajeVacio,
  onEditar,
  marcado,
}) {
  if (pedidos.length === 0) {
    return (
      <p
        role="status"
        className="rounded-lg border border-carni-carbon/15 bg-white px-4 py-8 text-center"
      >
        {mensajeVacio ??
          (hayFiltrosActivos ? MENSAJES_LISTA.sinCoincidencias : MENSAJES_LISTA.sinPedidos)}
      </p>
    )
  }

  const columnas = onEditar || marcado ? [...COLUMNAS, 'Acciones'] : COLUMNAS

  return (
    // `relative` mantiene los elementos `sr-only` (absolutos) dentro del recuadro con desplazamiento.
    <div className="relative overflow-x-auto rounded-lg border border-carni-carbon/15 bg-white">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">
          Pedidos de la carnicería, del más reciente al más antiguo
        </caption>
        <thead className="bg-carni-carbon text-white">
          <tr>
            {columnas.map((columna) => (
              <th key={columna} scope="col" className="px-3 py-2 font-semibold">
                {columna}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {pedidos.map((pedido) => (
            <PedidoRow
              key={pedido.id}
              pedido={pedido}
              onEditar={onEditar}
              marcado={marcado}
              faseMarcado={marcado?.faseDe(pedido.id) ?? null}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}
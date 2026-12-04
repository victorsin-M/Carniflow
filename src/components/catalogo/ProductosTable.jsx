import ProductoRow from './ProductoRow.jsx'

/**
 * Tabla de productos, en el orden recibido (useCatalogo ya los ordena por nombre).
 * Columnas: Nombre, SKU, Categoría, Precio y, solo para el Administrador, Estado y Acciones.
 * Con lista vacía no muestra nada: el mensaje lo pone la página.
 *
 * @param {object[]} props.productos
 * @param {{ id: string, nombre: string }[]} [props.categorias]
 * @param {boolean} [props.esAdministrador]
 * @param {Set<string>} [props.operacionesEnCurso] ids con una operación en curso
 * @param {string | null} [props.confirmandoId] producto con la confirmación abierta
 * @param {object} [props.acciones] ver ProductoRow
 */
export default function ProductosTable({
  productos,
  categorias = [],
  esAdministrador = false,
  operacionesEnCurso,
  confirmandoId = null,
  acciones,
}) {
  if (productos.length === 0) return null

  const columnas = esAdministrador
    ? ['Nombre', 'SKU', 'Categoría', 'Precio', 'Estado', 'Acciones']
    : ['Nombre', 'SKU', 'Categoría', 'Precio']
  const nombresCategoria = new Map(categorias.map((c) => [c.id, c.nombre]))

  return (
    // `relative` mantiene los elementos `sr-only` (absolutos) dentro del recuadro con desplazamiento.
    <div className="relative max-w-full overflow-x-auto rounded-lg border border-carni-carbon/15 bg-white">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Productos del catálogo, ordenados por nombre</caption>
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
          {productos.map((producto) => (
            <ProductoRow
              key={producto.id}
              producto={producto}
              nombreCategoria={nombresCategoria.get(producto.categoriaId)}
              esAdministrador={esAdministrador}
              ocupado={Boolean(operacionesEnCurso?.has(producto.id))}
              confirmando={confirmandoId === producto.id}
              acciones={acciones}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

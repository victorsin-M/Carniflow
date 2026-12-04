export const MENSAJE_SIN_PRODUCTOS = 'No hay productos registrados.'
export const MENSAJE_SIN_COINCIDENCIAS =
  'Ningún producto coincide con la búsqueda o los filtros aplicados.'

/**
 * Mensaje de lista vacía (Requisito 5.10). Informativo, no error: sin role="alert".
 * - Sin productos visibles para el usuario: "No hay productos registrados."
 * - Con productos pero sin coincidencias: mensaje de búsqueda o filtros.
 * - Con resultados o cargando: no muestra nada.
 *
 * @param {{ totalVisibles: number, cantidad: number, cargando?: boolean }} props
 */
export default function MensajeCatalogoVacio({ totalVisibles, cantidad, cargando = false }) {
  if (cargando || cantidad > 0) return null
  const texto = totalVisibles > 0 ? MENSAJE_SIN_COINCIDENCIAS : MENSAJE_SIN_PRODUCTOS
  return (
    <p
      role="status"
      className="max-w-full break-words rounded-lg border border-carni-carbon/20 bg-white px-4 py-6 text-center"
    >
      {texto}
    </p>
  )
}

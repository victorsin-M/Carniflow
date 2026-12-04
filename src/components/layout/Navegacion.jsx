const DESTINOS = Object.freeze([
  { id: 'pedidos', texto: 'Pedidos' },
  { id: 'catalogo', texto: 'Catálogo' },
])

const BASE =
  'rounded-md px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon'
const ACTIVO = 'border-b-4 border-carni-rojo font-bold text-carni-rojo'
const INACTIVO = 'border-b-4 border-transparent font-medium hover:bg-carni-crema'

/**
 * Conmutador entre los dos módulos. El destino actual se indica con
 * `aria-current="page"`, negrita y subrayado grueso (no solo con el color).
 */
export default function Navegacion({ destino, onCambiar }) {
  return (
    <nav
      aria-label="Módulos"
      className="border-b border-carni-carbon/15 bg-white px-4 py-1 sm:px-6"
    >
      <ul className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
        {DESTINOS.map(({ id, texto }) => {
          const actual = id === destino
          return (
            <li key={id}>
              <button
                type="button"
                aria-current={actual ? 'page' : undefined}
                onClick={() => onCambiar(id)}
                className={`${BASE} ${actual ? ACTIVO : INACTIVO}`}
              >
                {texto}
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

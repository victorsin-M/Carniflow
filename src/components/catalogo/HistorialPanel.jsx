import { useEffect, useId, useRef, useState } from 'react'
import { formatearPrecio } from '../../utils/precio.js'
import { formatearFechaHistorial } from '../../utils/fechaHistorial.js'

const MENSAJE_ERROR = 'No se pudo cargar el historial de precios.'

const CLASE_BOTON =
  'rounded-md px-4 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon disabled:cursor-not-allowed disabled:opacity-60'

const COLUMNAS = ['Fecha', 'Usuario', 'Precio anterior', 'Precio nuevo', 'Motivo']

/**
 * Panel modal con el historial de precios de un producto (solo Administrador).
 * Muestra los registros en el orden recibido (el servidor ya los entrega del más
 * reciente al más antiguo).
 *
 * @param {{ id: string, nombre?: string }} props.producto
 * @param {(productoId: string) =>
 *   Promise<{ ok: boolean, historial?: object[], error?: string }>} props.obtenerHistorial
 * @param {() => void} props.onCerrar
 */
export default function HistorialPanel({ producto, obtenerHistorial, onCerrar }) {
  // Resultado de la última consulta, etiquetado con la consulta que lo produjo.
  const [resultado, setResultado] = useState(null)
  const [reintento, setReintento] = useState(0)

  const idTitulo = useId()
  const panelRef = useRef(null)
  const cerrarRef = useRef(null)
  const productoId = producto.id
  const clave = `${productoId}:${reintento}`
  // La última función recibida, para que una función en línea de la página no
  // provoque recargas en cada render.
  const obtenerRef = useRef(obtenerHistorial)
  useEffect(() => {
    obtenerRef.current = obtenerHistorial
  })

  useEffect(() => {
    // Al cerrar, cambiar de producto o reintentar, la respuesta pendiente se descarta.
    let vigente = true
    let llamada
    try {
      llamada = Promise.resolve(obtenerRef.current(productoId))
    } catch (e) {
      llamada = Promise.reject(e)
    }
    llamada
      .catch(() => ({ ok: false, error: MENSAJE_ERROR }))
      .then((r) => {
        if (!vigente) return
        if (r?.ok && Array.isArray(r.historial)) {
          setResultado({ clave, historial: r.historial })
        } else {
          // Sin registros parciales: solo se muestra el error.
          setResultado({ clave, error: r?.error || MENSAJE_ERROR })
        }
      })
    return () => {
      vigente = false
    }
  }, [productoId, reintento, clave])

  useEffect(() => {
    cerrarRef.current?.focus()
  }, [])

  const vigente = resultado?.clave === clave ? resultado : null
  const estado = !vigente ? 'cargando' : vigente.error ? 'error' : 'listo'
  const historial = vigente?.historial ?? []
  const error = vigente?.error ?? ''

  function manejarTeclado(evento) {
    if (evento.key === 'Escape') {
      evento.stopPropagation()
      onCerrar()
      return
    }
    if (evento.key !== 'Tab' || !panelRef.current) return

    const enfocables = [...panelRef.current.querySelectorAll('button')].filter((el) => !el.disabled)
    if (enfocables.length === 0) return
    const primero = enfocables[0]
    const ultimo = enfocables[enfocables.length - 1]
    if (evento.shiftKey && document.activeElement === primero) {
      evento.preventDefault()
      ultimo.focus()
    } else if (!evento.shiftKey && document.activeElement === ultimo) {
      evento.preventDefault()
      primero.focus()
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-carni-carbon/40" aria-hidden="true" />

      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        onKeyDown={manejarTeclado}
        className="relative flex h-full w-full max-w-3xl flex-col bg-white text-carni-carbon shadow-xl"
      >
        <header className="border-b border-carni-carbon/15 px-6 py-4">
          <h2 id={idTitulo} className="text-xl font-bold">
            Historial de precios
          </h2>
          {producto.nombre && <p className="mt-1 text-sm font-semibold">{producto.nombre}</p>}
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {estado === 'cargando' && <p role="status">Cargando historial…</p>}

          {estado === 'error' && (
            <div className="space-y-3">
              <p
                role="alert"
                className="rounded-md border border-carni-rojo/40 bg-carni-rojo/5 px-3 py-2 text-sm font-medium text-carni-rojo"
              >
                {error}
              </p>
              <button
                type="button"
                onClick={() => setReintento((n) => n + 1)}
                className={`${CLASE_BOTON} bg-carni-rojo text-white hover:bg-carni-rojo-oscuro`}
              >
                Reintentar
              </button>
            </div>
          )}

          {estado === 'listo' && (
            // `relative` mantiene los elementos `sr-only` dentro del recuadro con desplazamiento.
            <div className="relative overflow-x-auto rounded-lg border border-carni-carbon/15 bg-white">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">
                  Cambios de precio, del más reciente al más antiguo
                </caption>
                <thead className="bg-carni-carbon text-white">
                  <tr>
                    {COLUMNAS.map((c) => (
                      <th key={c} scope="col" className="px-3 py-2 font-semibold">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {historial.map((r, i) => (
                    <tr key={r.id ?? i} className="border-t border-carni-carbon/10 align-top">
                      <td className="px-3 py-2 whitespace-nowrap">
                        {formatearFechaHistorial(r.cambiadoEn)}
                      </td>
                      <td className="px-3 py-2">{r.cambiadoPor || 'Usuario no disponible'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {r.precioAnterior == null ? 'Precio inicial' : formatearPrecio(r.precioAnterior)}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatearPrecio(r.precioNuevo)}</td>
                      <td className="px-3 py-2">{r.motivo?.trim() ? r.motivo : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <footer className="flex flex-wrap justify-end gap-3 border-t border-carni-carbon/15 px-6 py-4">
          <button
            ref={cerrarRef}
            type="button"
            onClick={onCerrar}
            className={`${CLASE_BOTON} border border-carni-carbon/40 bg-white hover:bg-carni-crema`}
          >
            Cerrar
          </button>
        </footer>
      </section>
    </div>
  )
}

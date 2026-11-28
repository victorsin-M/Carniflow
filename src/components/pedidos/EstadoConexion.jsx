import { useEffect, useState } from 'react'
import { MENSAJES_CONEXION, PAUSA_CONEXION_RECUPERADA_MS } from '../../utils/formatoPedido.js'

const CLASE_BOTON_SECUNDARIO =
  'rounded-md border border-carni-carbon/40 bg-white px-4 py-2 text-sm font-semibold ' +
  'hover:bg-carni-crema focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon'

const CLASE_AVISO = 'rounded-md border bg-white px-3 py-2 text-sm font-medium'

/**
 * Estado de la conexión en tiempo real (Requisitos 10.4 y 10.5). No bloquea el trabajo
 * y distingue cuatro situaciones, siempre con texto (no solo con color):
 *   - perdida:         "Sin conexión en tiempo real. Los datos pueden no estar actualizados."
 *   - resincronizando: la conexión volvió (o se pidió reintentar) y la lista se actualiza.
 *   - error:           se agotaron los reintentos; ofrece "Reintentar" (con alerta, porque
 *                      pide una acción).
 *   - recuperada:      confirmación breve de que la lista ya está al día.
 * "Resincronizando" y "recuperada" solo aparecen tras una pérdida de conexión o un error,
 * nunca en la primera conexión normal; la confirmación se retira sola y no se repite.
 *
 * El contenedor `aria-live="polite"` está siempre montado para que los lectores de
 * pantalla detecten los cambios, y no usa `role="status"` para no sumarse a los
 * mensajes de estado de la página.
 *
 * @param {boolean} props.desconectado
 * @param {boolean} props.vistaActualizada
 * @param {string | null} props.errorResincronizacion
 * @param {() => void} props.onReintentar
 */
export default function EstadoConexion({
  desconectado,
  vistaActualizada,
  errorResincronizacion,
  onReintentar,
}) {
  // Se recuerda (ajustando el estado durante el render) que hubo un problema, para no
  // mostrar "resincronizando" ni "recuperada" en la primera conexión normal.
  const [huboProblema, setHuboProblema] = useState(false)
  const hayProblema = desconectado || Boolean(errorResincronizacion)
  if (hayProblema && !huboProblema) setHuboProblema(true)

  let situacion = null
  if (desconectado) situacion = 'perdida'
  else if (errorResincronizacion) situacion = 'error'
  else if (huboProblema) situacion = vistaActualizada ? 'recuperada' : 'resincronizando'

  // La confirmación se retira sola; un nuevo problema antes de tiempo cancela el retiro.
  useEffect(() => {
    if (situacion !== 'recuperada') return undefined
    const temporizador = setTimeout(() => setHuboProblema(false), PAUSA_CONEXION_RECUPERADA_MS)
    return () => clearTimeout(temporizador)
  }, [situacion])

  return (
    <div data-estado-conexion={situacion ?? undefined} className={situacion ? 'mb-4' : undefined}>
      <div aria-live="polite" aria-atomic="true">
        {situacion === 'perdida' && (
          <p className={`${CLASE_AVISO} border-carni-rojo/40 border-l-4 border-l-carni-rojo text-carni-carbon`}>
            {MENSAJES_CONEXION.sinConexion}
          </p>
        )}
        {situacion === 'resincronizando' && (
          <p className={`${CLASE_AVISO} border-carni-carbon/30 text-carni-carbon`}>
            {MENSAJES_CONEXION.resincronizando}
          </p>
        )}
        {situacion === 'recuperada' && (
          <p className={`${CLASE_AVISO} border-carni-verde/40 bg-carni-verde/10 text-carni-verde`}>
            {MENSAJES_CONEXION.recuperada}
          </p>
        )}
      </div>

      {/* role="alert" solo aquí: la lista puede estar desactualizada y el empleado debe
          actuar (Reintentar). Los demás estados son informativos y van en la región polite. */}
      {situacion === 'error' && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-md border border-carni-rojo/40 bg-white px-3 py-2"
        >
          <p className="text-sm font-medium text-carni-rojo">{errorResincronizacion}</p>
          <button type="button" onClick={onReintentar} className={CLASE_BOTON_SECUNDARIO}>
            Reintentar
          </button>
        </div>
      )}
    </div>
  )
}

import { useEffect, useId, useRef, useState } from 'react'
import CampoTexto from '../pedidos/campos/CampoTexto.jsx'
import CampoTextarea from '../pedidos/campos/CampoTextarea.jsx'
import { formatearPrecio, preciosIguales, validarPrecioTexto } from '../../utils/precio.js'

const MENSAJE_INESPERADO = 'Ocurrió un error inesperado al cambiar el precio.'
const MAX_MOTIVO = 200

export const MENSAJE_PRECIO_SIN_CAMBIOS = 'El precio nuevo es igual al precio vigente.'
export const MENSAJE_MOTIVO_LARGO = 'El motivo no puede superar los 200 caracteres.'
export const MENSAJE_RESULTADO_INCIERTO =
  'No se pudo confirmar el cambio de precio por un problema de conexión. Revisa el precio actual en el catálogo antes de intentarlo de nuevo.'

const ETIQUETA_UNIDAD = { kilogramo: 'Kilogramo', pieza: 'Pieza', paquete: 'Paquete' }

const CLASE_BOTON =
  'rounded-md px-4 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon disabled:cursor-not-allowed disabled:opacity-60'

const CLASE_SOLO_LECTURA = 'mt-1 rounded-md border border-carni-carbon/20 bg-carni-crema px-3 py-2'

function errorPrecio(texto, precioVigente) {
  const r = validarPrecioTexto(texto)
  if (!r.ok) return r.mensaje
  // Comparación en centavos (BigInt), sin Number.
  return preciosIguales(texto, precioVigente) ? MENSAJE_PRECIO_SIN_CAMBIOS : ''
}

function errorMotivo(texto) {
  return texto.trim().length > MAX_MOTIVO ? MENSAJE_MOTIVO_LARGO : ''
}

/**
 * Panel modal para cambiar el precio de un producto ACTIVO (la página no lo
 * ofrece para inactivos). Dos pasos dentro del panel: "Revisar cambio" valida y
 * muestra el resumen; "Confirmar cambio de $X a $Y" envía. El precio viaja como
 * texto, sin pasar por Number.
 *
 * @param {object} props.producto { nombre, unidadVenta, precioVigente }
 * @param {(datos: { precio: string, motivo: string }) =>
 *   Promise<{ ok: boolean, error?: string, incierto?: boolean }>} props.onGuardar
 * @param {() => void} props.onCancelar
 * @param {() => void} [props.onIncierto] Se llama al cerrar tras un resultado
 *   incierto; la página debe recargar el catálogo y mostrar
 *   MENSAJE_RESULTADO_INCIERTO. Si se omite, se usa onCancelar.
 */
export default function PrecioFormPanel({ producto, onGuardar, onCancelar, onIncierto }) {
  const [precio, setPrecio] = useState('')
  const [motivo, setMotivo] = useState('')
  const [errores, setErrores] = useState({})
  const [intentos, setIntentos] = useState(0)
  const [paso, setPaso] = useState('edicion')
  const [guardando, setGuardando] = useState(false)
  const [errorGuardado, setErrorGuardado] = useState(null)

  const idTitulo = useId()
  const panelRef = useRef(null)
  const precioRef = useRef(null)
  const confirmarRef = useRef(null)
  const enviando = useRef(false)

  useEffect(() => {
    precioRef.current?.focus()
  }, [])

  useEffect(() => {
    if (intentos === 0) return
    panelRef.current?.querySelector('[aria-invalid="true"]')?.focus()
  }, [intentos])

  useEffect(() => {
    if (paso === 'confirmacion') confirmarRef.current?.focus()
    else if (intentos > 0 || precio !== '') precioRef.current?.focus()
    // Solo al cambiar de paso.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paso])

  function cambiarPrecio(valor) {
    setPrecio(valor)
    setErrorGuardado(null)
    if (intentos === 0) return
    const e = errorPrecio(valor, producto.precioVigente)
    setErrores((previos) => {
      const nuevos = { ...previos }
      if (e) nuevos.precio = e
      else delete nuevos.precio
      return nuevos
    })
  }

  function cambiarMotivo(valor) {
    setMotivo(valor)
    setErrorGuardado(null)
    if (intentos === 0) return
    const e = errorMotivo(valor)
    setErrores((previos) => {
      const nuevos = { ...previos }
      if (e) nuevos.motivo = e
      else delete nuevos.motivo
      return nuevos
    })
  }

  function revisar(evento) {
    evento.preventDefault()
    const encontrados = {}
    const ep = errorPrecio(precio, producto.precioVigente)
    if (ep) encontrados.precio = ep
    const em = errorMotivo(motivo)
    if (em) encontrados.motivo = em
    setErrores(encontrados)
    if (Object.keys(encontrados).length > 0) {
      setIntentos((n) => n + 1)
      return
    }
    setIntentos((n) => n + 1)
    setPaso('confirmacion')
  }

  async function confirmar() {
    if (enviando.current) return
    enviando.current = true
    setGuardando(true)
    setErrorGuardado(null)
    let resultado
    try {
      resultado = await onGuardar({ precio: precio.trim(), motivo: motivo.trim() })
    } catch {
      resultado = { ok: false, error: MENSAJE_INESPERADO }
    } finally {
      enviando.current = false
    }
    if (resultado?.incierto) {
      // No se afirma éxito; la página recarga el catálogo para mostrar el precio real.
      ;(onIncierto ?? onCancelar)()
      return
    }
    // Si se guardó, la página cierra el panel; si no, se conservan los datos.
    if (!resultado?.ok) setErrorGuardado(resultado?.error || MENSAJE_INESPERADO)
    setGuardando(false)
  }

  function manejarTeclado(evento) {
    if (evento.key === 'Escape') {
      evento.stopPropagation()
      if (!enviando.current) onCancelar()
      return
    }
    if (evento.key !== 'Tab' || !panelRef.current) return

    const enfocables = [
      ...panelRef.current.querySelectorAll('input, select, textarea, button'),
    ].filter((el) => !el.disabled)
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

  const hayErrores = Object.keys(errores).length > 0
  const enConfirmacion = paso === 'confirmacion'
  const vigente = formatearPrecio(producto.precioVigente)
  const nuevo = formatearPrecio(precio.trim())

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-carni-carbon/40" aria-hidden="true" />

      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        onKeyDown={manejarTeclado}
        className="relative flex h-full w-full max-w-md flex-col bg-white text-carni-carbon shadow-xl"
      >
        <form onSubmit={revisar} noValidate className="flex min-h-0 flex-1 flex-col">
          <header className="border-b border-carni-carbon/15 px-6 py-4">
            <h2 id={idTitulo} className="text-xl font-bold">
              Cambiar precio
            </h2>
            <p className="mt-1 text-sm font-semibold">{producto.nombre}</p>
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
            {errorGuardado && (
              <p
                role="alert"
                className="rounded-md border border-carni-rojo/40 bg-carni-rojo/5 px-3 py-2 text-sm font-medium text-carni-rojo"
              >
                {errorGuardado}
              </p>
            )}

            <div>
              <p className="text-sm font-semibold">Unidad de venta</p>
              <p className={CLASE_SOLO_LECTURA}>
                {ETIQUETA_UNIDAD[producto.unidadVenta] ?? producto.unidadVenta}
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold">Precio vigente</p>
              <p className={CLASE_SOLO_LECTURA} data-solo-lectura="precio">
                {vigente}
              </p>
            </div>

            {enConfirmacion ? (
              <div className="rounded-md border border-carni-carbon/20 bg-carni-crema px-3 py-2 text-sm">
                <p>
                  Vas a cambiar el precio de {vigente} a {nuevo}.
                </p>
                {motivo.trim() !== '' && <p className="mt-1">Motivo: {motivo.trim()}</p>}
              </div>
            ) : (
              <>
                <CampoTexto
                  ref={precioRef}
                  name="precio"
                  label="Precio nuevo (MXN)"
                  obligatorio
                  inputMode="decimal"
                  ayuda="Usa punto para los decimales, máximo 2. Ejemplo: 189.50"
                  valor={precio}
                  onChange={cambiarPrecio}
                  error={errores.precio ?? ''}
                  deshabilitado={guardando}
                />
                <CampoTextarea
                  name="motivo"
                  label="Motivo"
                  filas={3}
                  ayuda="Opcional. Máximo 200 caracteres."
                  valor={motivo}
                  onChange={cambiarMotivo}
                  error={errores.motivo ?? ''}
                  deshabilitado={guardando}
                />
              </>
            )}
          </div>

          <footer className="flex flex-wrap justify-end gap-3 border-t border-carni-carbon/15 px-6 py-4">
            {enConfirmacion ? (
              <>
                <button
                  type="button"
                  onClick={() => setPaso('edicion')}
                  disabled={guardando}
                  className={`${CLASE_BOTON} border border-carni-carbon/40 bg-white hover:bg-carni-crema`}
                >
                  Volver
                </button>
                <button
                  ref={confirmarRef}
                  type="button"
                  onClick={confirmar}
                  disabled={guardando}
                  className={`${CLASE_BOTON} bg-carni-rojo text-white hover:bg-carni-rojo-oscuro`}
                >
                  {guardando ? 'Guardando…' : `Confirmar cambio de ${vigente} a ${nuevo}`}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onCancelar}
                  className={`${CLASE_BOTON} border border-carni-carbon/40 bg-white hover:bg-carni-crema`}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={intentos > 0 && hayErrores}
                  className={`${CLASE_BOTON} bg-carni-rojo text-white hover:bg-carni-rojo-oscuro`}
                >
                  Revisar cambio
                </button>
              </>
            )}
          </footer>
        </form>
      </section>
    </div>
  )
}

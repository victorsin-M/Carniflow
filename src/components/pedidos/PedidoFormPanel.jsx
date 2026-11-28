import { useEffect, useId, useRef, useState } from 'react'
import CampoTexto from './campos/CampoTexto.jsx'
import CampoSelector from './campos/CampoSelector.jsx'
import CampoTextarea from './campos/CampoTextarea.jsx'
import {
  CAMPOS_INICIALES,
  OPCIONES_FORMA_PAGO,
  OPCIONES_TIPO_ENTREGA,
  camposDesdePedido,
  prepararDatosPedido,
  sinCambios,
  validarCampo,
  validarPedido,
} from '../../utils/validacionPedido.js'
import { formatearFolio } from '../../utils/formatoPedido.js'

const MENSAJE_INESPERADO = 'Ocurrió un error inesperado al guardar el pedido.'

// Al cambiar el tipo de entrega también cambian las reglas de dirección y zona.
const CAMPOS_AFECTADOS = { tipoEntrega: ['tipoEntrega', 'direccion', 'zona'] }

const CLASE_BOTON =
  'rounded-md px-4 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon disabled:cursor-not-allowed disabled:opacity-60'

/**
 * Panel lateral del pedido (tareas 8.1 y 8.2): crea un pedido nuevo o edita uno
 * existente con el MISMO formulario y las mismas validaciones.
 *
 *   - pedido === null  → "Nuevo pedido"; campos vacíos.
 *   - pedido !== null  → "Editar pedido #XXXX"; campos precargados con los datos
 *     del pedido. Solo se editan los 9 campos de datos; id, folio, fecha y estado
 *     no forman parte del formulario.
 *
 * El panel no habla con Supabase: entrega los datos validados a onGuardar. En
 * modo edición la página conecta onGuardar con usePedidos().editarPedido(id, datos),
 * que usa la RPC editar_pedido.
 *
 * Los datos se cargan al montar. Para abrir otro pedido, la página debe volver a
 * montar el panel (por ejemplo con key={pedido?.id ?? 'nuevo'}); así nunca se
 * pisa lo que el empleado está escribiendo si la lista se recarga.
 *
 * Validación: no muestra errores hasta el primer intento de guardar; después,
 * revalida cada campo al modificarlo. Los datos inválidos nunca llegan a onGuardar.
 *
 * @param {object | null} [props.pedido]  pedido a editar, o null para uno nuevo
 * @param {(datos: object) => Promise<{ ok: boolean, error?: string }>} props.onGuardar
 * @param {() => void} props.onCancelar  cierra sin guardar; en edición también se usa
 *   cuando el empleado guarda sin haber cambiado nada (no se llama al servidor)
 * @param {string | null} [props.avisoRemoto]  aviso de un cambio hecho por otro empleado
 *   mientras se edita (solo informativo: no toca lo escrito)
 * @param {boolean} [props.edicionBloqueada]  el pedido ya no es editable (otro empleado lo
 *   marcó como preparado): no se puede guardar, pero lo escrito se conserva hasta cerrar
 */
export default function PedidoFormPanel({
  pedido = null,
  onGuardar,
  onCancelar,
  avisoRemoto = null,
  edicionBloqueada = false,
}) {
  const modoEdicion = Boolean(pedido)
  const [campos, setCampos] = useState(() =>
    modoEdicion ? camposDesdePedido(pedido) : CAMPOS_INICIALES,
  )
  const [errores, setErrores] = useState({})
  const [intentoGuardar, setIntentoGuardar] = useState(false)
  const [intentosFallidos, setIntentosFallidos] = useState(0)
  const [guardando, setGuardando] = useState(false)
  const [errorGuardado, setErrorGuardado] = useState(null)

  const idTitulo = useId()
  const panelRef = useRef(null)
  const primerCampoRef = useRef(null)
  // Bloqueo inmediato de envíos: el estado guardando tarda un render en aplicarse.
  const enviando = useRef(false)

  // Al abrir, el foco va al primer campo.
  useEffect(() => {
    primerCampoRef.current?.focus()
  }, [])

  // Tras un intento fallido, el foco va al primer campo con error.
  useEffect(() => {
    if (intentosFallidos === 0) return
    panelRef.current?.querySelector('[aria-invalid="true"]')?.focus()
  }, [intentosFallidos])

  const hayErrores = Object.keys(errores).length > 0
  const aDomicilio = campos.tipoEntrega === 'domicilio'

  function cambiar(nombre, valor) {
    const siguientes = { ...campos, [nombre]: valor }
    setCampos(siguientes)
    setErrorGuardado(null)
    if (!intentoGuardar) return

    setErrores((previos) => {
      const nuevos = { ...previos }
      for (const campo of CAMPOS_AFECTADOS[nombre] ?? [nombre]) {
        const error = validarCampo(campo, siguientes)
        if (error) nuevos[campo] = error
        else delete nuevos[campo]
      }
      return nuevos
    })
  }

  async function enviar(evento) {
    evento.preventDefault()
    if (enviando.current || edicionBloqueada) return

    const encontrados = validarPedido(campos)
    setIntentoGuardar(true)
    setErrores(encontrados)
    if (Object.keys(encontrados).length > 0) {
      setIntentosFallidos((n) => n + 1)
      return
    }

    const datos = prepararDatosPedido(campos)

    // Edición sin cambios reales: se cierra sin llamar al servidor.
    if (modoEdicion && sinCambios(datos, pedido)) {
      onCancelar()
      return
    }

    enviando.current = true
    setGuardando(true)
    setErrorGuardado(null)
    let resultado
    try {
      resultado = await onGuardar(datos)
    } catch {
      resultado = { ok: false, error: MENSAJE_INESPERADO }
    } finally {
      enviando.current = false
    }
    // Si se guardó, el panel lo cierra la página; si no, se conservan los datos.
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

    // Mantiene el foco dentro del panel mientras está abierto.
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

  const props = (nombre) => ({
    name: nombre,
    valor: campos[nombre],
    onChange: (valor) => cambiar(nombre, valor),
    error: errores[nombre] ?? '',
    deshabilitado: guardando,
  })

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
        <form onSubmit={enviar} noValidate className="flex min-h-0 flex-1 flex-col">
          <header className="border-b border-carni-carbon/15 px-6 py-4">
            <h2 id={idTitulo} className="text-xl font-bold">
              {modoEdicion ? `Editar pedido ${formatearFolio(pedido.folio)}` : 'Nuevo pedido'}
            </h2>
            <p className="mt-1 text-xs text-carni-carbon/70">
              Los campos marcados con <span className="text-carni-rojo">*</span> son obligatorios.
            </p>
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
            {/* alert solo cuando impide guardar y no hay ya un error de guardado (que es la
                alerta); si solo informa, status (polite). */}
            {avisoRemoto && (
              <p
                role={edicionBloqueada && !errorGuardado ? 'alert' : 'status'}
                data-aviso-remoto-edicion
                className={`rounded-md border px-3 py-2 text-sm font-medium ${
                  edicionBloqueada
                    ? 'border-carni-rojo/40 bg-carni-rojo/5 text-carni-rojo'
                    : 'border-carni-carbon/30 bg-carni-crema text-carni-carbon'
                }`}
              >
                {avisoRemoto}
              </p>
            )}
            {errorGuardado && (
              <p
                role="alert"
                className="rounded-md border border-carni-rojo/40 bg-carni-rojo/5 px-3 py-2 text-sm font-medium text-carni-rojo"
              >
                {errorGuardado}
              </p>
            )}

            <CampoTexto ref={primerCampoRef} label="Nombre del cliente" obligatorio {...props('clienteNombre')} />
            <CampoTexto label="Teléfono" type="tel" inputMode="tel" {...props('clienteTelefono')} />
            <CampoSelector
              label="Tipo de entrega"
              obligatorio
              opciones={OPCIONES_TIPO_ENTREGA}
              {...props('tipoEntrega')}
            />

            {aDomicilio && (
              <>
                <CampoTexto label="Dirección de entrega" obligatorio {...props('direccion')} />
                <CampoTexto label="Zona de entrega" obligatorio {...props('zona')} />
              </>
            )}

            <CampoTextarea label="Productos y cantidades" obligatorio {...props('productos')} />
            <CampoTexto
              label="Importe total"
              inputMode="decimal"
              ayuda="Opcional. Déjalo vacío si aún no se conoce. Usa punto o coma para los decimales."
              {...props('importe')}
            />
            <CampoSelector
              label="Forma de pago"
              obligatorio
              opciones={OPCIONES_FORMA_PAGO}
              {...props('formaPago')}
            />
            <CampoTextarea label="Observaciones" filas={2} {...props('observaciones')} />
          </div>

          <footer className="flex justify-end gap-3 border-t border-carni-carbon/15 px-6 py-4">
            <button
              type="button"
              onClick={onCancelar}
              disabled={guardando}
              className={`${CLASE_BOTON} border border-carni-carbon/40 bg-white hover:bg-carni-crema`}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando || (intentoGuardar && hayErrores)}
              aria-disabled={edicionBloqueada || undefined}
              className={`${CLASE_BOTON} bg-carni-rojo text-white hover:bg-carni-rojo-oscuro aria-disabled:cursor-not-allowed aria-disabled:opacity-60`}
            >
              {guardando ? 'Guardando…' : modoEdicion ? 'Guardar cambios' : 'Guardar pedido'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  )
}
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import CampoTexto from '../pedidos/campos/CampoTexto.jsx'
import { normalizarTexto } from '../../utils/filtrosCatalogo.js'

export const MAX_NOMBRE_CATEGORIA = 50
export const MENSAJE_NOMBRE_VACIO = 'Escribe el nombre de la categoría.'
export const MENSAJE_NOMBRE_LARGO = 'El nombre debe tener entre 1 y 50 caracteres.'
export const MENSAJE_DUPLICADA = 'Esa categoría ya existe.'
export const MENSAJE_INESPERADO_CATEGORIA = 'Ocurrió un error inesperado al guardar la categoría.'
export const MENSAJE_INCIERTO_CATEGORIA =
  'No se pudo confirmar el cambio por un problema de conexión. Revisa la lista de categorías antes de intentarlo de nuevo.'

const COMPARADOR_ES = new Intl.Collator('es', { sensitivity: 'base' })

const CLASE_BOTON =
  'rounded-md px-4 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon disabled:cursor-not-allowed disabled:opacity-60'
const CLASE_SECUNDARIO = `${CLASE_BOTON} border border-carni-carbon/40 bg-white hover:bg-carni-crema`
const CLASE_PRIMARIO = `${CLASE_BOTON} bg-carni-rojo text-white hover:bg-carni-rojo-oscuro`

/** Valida longitud y duplicado local. `idPropio` excluye a la categoría que se renombra. */
function validarNombre(texto, categorias, idPropio = null) {
  const largo = texto.trim().length
  if (largo === 0) return MENSAJE_NOMBRE_VACIO
  if (largo > MAX_NOMBRE_CATEGORIA) return MENSAJE_NOMBRE_LARGO
  const clave = normalizarTexto(texto)
  const repetida = categorias.some((c) => c.id !== idPropio && normalizarTexto(c.nombre) === clave)
  return repetida ? MENSAJE_DUPLICADA : ''
}

/**
 * Panel modal para crear y renombrar categorías (solo Administrador). Sin borrado.
 * La validación local es una ayuda: el servidor decide (CF105/CF106) y su mensaje
 * se muestra junto al campo.
 *
 * @param {{ id: string, nombre: string }[]} [props.categorias]
 * @param {(nombre: string) => Promise<{ ok: boolean, error?: string, incierto?: boolean }>} props.onCrear
 * @param {(id: string, nombre: string) => Promise<{ ok: boolean, error?: string, incierto?: boolean }>} props.onRenombrar
 * @param {() => void} props.onCerrar
 */
export default function GestorCategorias({ categorias = [], onCrear, onRenombrar, onCerrar }) {
  const [nombreNuevo, setNombreNuevo] = useState('')
  const [errorNuevo, setErrorNuevo] = useState('')
  const [editandoId, setEditandoId] = useState(null)
  const [nombreEdicion, setNombreEdicion] = useState('')
  const [errorEdicion, setErrorEdicion] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [mensaje, setMensaje] = useState('')
  const [errorGeneral, setErrorGeneral] = useState('')
  // Pide enfocar un elemento tras el siguiente render (cuando ya no está deshabilitado).
  // { campo: 'nuevo' | 'edicion' } o { campo: 'boton', id } para el botón Renombrar de una fila.
  const [pedirFoco, setPedirFoco] = useState(null)

  const idTitulo = useId()
  const panelRef = useRef(null)
  const campoNuevoRef = useRef(null)
  const campoEdicionRef = useRef(null)
  const botonesRenombrar = useRef(new Map())
  const enviando = useRef(false)

  const ordenadas = useMemo(
    () =>
      [...categorias].sort(
        (a, b) => COMPARADOR_ES.compare(a.nombre, b.nombre) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      ),
    [categorias],
  )

  useEffect(() => {
    campoNuevoRef.current?.focus()
  }, [])

  useEffect(() => {
    if (editandoId !== null) campoEdicionRef.current?.focus()
  }, [editandoId])

  useEffect(() => {
    if (pedirFoco === null) return
    if (pedirFoco.campo === 'nuevo') campoNuevoRef.current?.focus()
    else if (pedirFoco.campo === 'boton') botonesRenombrar.current.get(pedirFoco.id)?.focus()
    else campoEdicionRef.current?.focus()
  }, [pedirFoco])

  function limpiarAvisos() {
    setMensaje('')
    setErrorGeneral('')
  }

  async function ejecutar(operacion) {
    enviando.current = true
    setOcupado(true)
    let resultado
    try {
      resultado = await operacion()
    } catch {
      resultado = { ok: false, error: MENSAJE_INESPERADO_CATEGORIA }
    } finally {
      enviando.current = false
      setOcupado(false)
    }
    return resultado ?? { ok: false, error: MENSAJE_INESPERADO_CATEGORIA }
  }

  async function crear(evento) {
    evento.preventDefault()
    if (enviando.current) return
    limpiarAvisos()
    const error = validarNombre(nombreNuevo, categorias)
    setErrorNuevo(error)
    if (error) {
      campoNuevoRef.current?.focus()
      return
    }
    const nombre = nombreNuevo.trim()
    const r = await ejecutar(() => onCrear(nombre))
    if (r.incierto) {
      setErrorGeneral(MENSAJE_INCIERTO_CATEGORIA)
    } else if (r.ok) {
      setNombreNuevo('')
      setErrorNuevo('')
      setMensaje(`Categoría «${nombre}» creada.`)
    } else {
      setErrorNuevo(r.error || MENSAJE_INESPERADO_CATEGORIA)
    }
    setPedirFoco({ campo: 'nuevo' })
  }

  function empezarRenombrar(categoria) {
    if (enviando.current) return
    limpiarAvisos()
    setEditandoId(categoria.id)
    setNombreEdicion(categoria.nombre)
    setErrorEdicion('')
  }

  function cancelarRenombrar() {
    if (enviando.current) return
    const id = editandoId
    setEditandoId(null)
    setErrorEdicion('')
    setErrorGeneral('')
    setPedirFoco({ campo: 'boton', id })
  }

  async function guardarRenombrado(evento) {
    evento.preventDefault()
    if (enviando.current || editandoId === null) return
    limpiarAvisos()
    const error = validarNombre(nombreEdicion, categorias, editandoId)
    setErrorEdicion(error)
    if (error) {
      campoEdicionRef.current?.focus()
      return
    }
    const id = editandoId
    const nombre = nombreEdicion.trim()
    const r = await ejecutar(() => onRenombrar(id, nombre))
    if (r.incierto) {
      setErrorGeneral(MENSAJE_INCIERTO_CATEGORIA)
      setPedirFoco({ campo: 'edicion' })
    } else if (r.ok) {
      setEditandoId(null)
      setErrorEdicion('')
      setMensaje(`Categoría renombrada a «${nombre}».`)
      setPedirFoco({ campo: 'boton', id })
    } else {
      setErrorEdicion(r.error || MENSAJE_INESPERADO_CATEGORIA)
      setPedirFoco({ campo: 'edicion' })
    }
  }

  function manejarTeclado(evento) {
    if (evento.key === 'Escape') {
      evento.stopPropagation()
      if (enviando.current) return
      // Con una edición abierta, Escape solo la cancela.
      if (editandoId !== null) cancelarRenombrar()
      else onCerrar()
      return
    }
    if (evento.key !== 'Tab' || !panelRef.current) return

    const enfocables = [...panelRef.current.querySelectorAll('input, select, textarea, button')].filter(
      (el) => !el.disabled,
    )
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
        className="relative flex h-full w-full max-w-md flex-col bg-white text-carni-carbon shadow-xl"
      >
        <header className="border-b border-carni-carbon/15 px-6 py-4">
          <h2 id={idTitulo} className="text-xl font-bold">
            Gestionar categorías
          </h2>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          <p
            role="status"
            className={mensaje ? 'text-sm font-medium text-carni-verde' : 'sr-only'}
          >
            {mensaje}
          </p>
          <div role="alert" className={errorGeneral ? 'text-sm font-medium text-carni-rojo' : 'sr-only'}>
            {errorGeneral}
          </div>

          <form onSubmit={crear} noValidate className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1 basis-48">
              <CampoTexto
                ref={campoNuevoRef}
                label="Nueva categoría"
                name="nuevaCategoria"
                valor={nombreNuevo}
                onChange={(v) => {
                  setNombreNuevo(v)
                  setErrorNuevo('')
                  setMensaje('')
                }}
                error={errorNuevo}
                deshabilitado={ocupado}
              />
            </div>
            <button type="submit" disabled={ocupado} className={`${CLASE_PRIMARIO} mt-7`}>
              {ocupado && editandoId === null ? 'Creando…' : 'Crear categoría'}
            </button>
          </form>

          {ordenadas.length === 0 ? (
            <p className="text-sm text-carni-carbon/70">Aún no hay categorías.</p>
          ) : (
            <ul className="divide-y divide-carni-carbon/10" aria-label="Categorías">
              {ordenadas.map((c) => (
                <li key={c.id} className="py-3">
                  {editandoId === c.id ? (
                    <form
                      onSubmit={guardarRenombrado}
                      noValidate
                      className="flex flex-wrap items-start gap-3"
                    >
                      <div className="min-w-0 flex-1 basis-48">
                        <CampoTexto
                          ref={campoEdicionRef}
                          label={`Nuevo nombre de ${c.nombre}`}
                          name="renombrarCategoria"
                          valor={nombreEdicion}
                          onChange={(v) => {
                            setNombreEdicion(v)
                            setErrorEdicion('')
                          }}
                          error={errorEdicion}
                          deshabilitado={ocupado}
                        />
                      </div>
                      <div className="mt-7 flex flex-wrap gap-2">
                        <button type="submit" disabled={ocupado} className={CLASE_PRIMARIO}>
                          {ocupado ? 'Guardando…' : 'Guardar'}
                        </button>
                        <button
                          type="button"
                          onClick={cancelarRenombrar}
                          disabled={ocupado}
                          className={CLASE_SECUNDARIO}
                        >
                          Cancelar
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="min-w-0 break-words font-medium">{c.nombre}</span>
                      <button
                        type="button"
                        ref={(el) => {
                          if (el) botonesRenombrar.current.set(c.id, el)
                          else botonesRenombrar.current.delete(c.id)
                        }}
                        onClick={() => empezarRenombrar(c)}
                        disabled={ocupado}
                        aria-label={`Renombrar ${c.nombre}`}
                        className={CLASE_SECUNDARIO}
                      >
                        Renombrar
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className="flex flex-wrap justify-end gap-3 border-t border-carni-carbon/15 px-6 py-4">
          <button type="button" onClick={onCerrar} disabled={ocupado} className={CLASE_SECUNDARIO}>
            Cerrar
          </button>
        </footer>
      </section>
    </div>
  )
}

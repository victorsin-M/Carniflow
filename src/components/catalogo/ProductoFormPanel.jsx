import { useEffect, useId, useRef, useState } from 'react'
import CampoTexto from '../pedidos/campos/CampoTexto.jsx'
import CampoSelector from '../pedidos/campos/CampoSelector.jsx'
import CampoTextarea from '../pedidos/campos/CampoTextarea.jsx'
import { formatearPrecio, validarPrecioTexto } from '../../utils/precio.js'
import { validarSku } from '../../utils/filtrosCatalogo.js'

const MENSAJE_INESPERADO = 'Ocurrió un error inesperado al guardar el producto.'
const MAX_NOMBRE = 100
const MAX_DESCRIPCION = 500

const OPCIONES_UNIDAD_VENTA = [
  { valor: 'kilogramo', etiqueta: 'Kilogramo' },
  { valor: 'pieza', etiqueta: 'Pieza' },
  { valor: 'paquete', etiqueta: 'Paquete' },
]

const ETIQUETA_UNIDAD = { kilogramo: 'Kilogramo', pieza: 'Pieza', paquete: 'Paquete' }

const CLASE_BOTON =
  'rounded-md px-4 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon disabled:cursor-not-allowed disabled:opacity-60'

const CLASE_SOLO_LECTURA = 'mt-1 rounded-md border border-carni-carbon/20 bg-carni-crema px-3 py-2'

function camposIniciales(producto) {
  return {
    nombre: producto?.nombre ?? '',
    unidadVenta: '',
    precio: '',
    categoriaId: producto?.categoriaId ?? '',
    sku: producto?.sku ?? '',
    descripcion: producto?.descripcion ?? '',
  }
}

function validarCampo(nombre, campos, modoEdicion) {
  switch (nombre) {
    case 'nombre': {
      const largo = campos.nombre.trim().length
      if (largo === 0) return 'Escribe el nombre del producto.'
      if (largo > MAX_NOMBRE) return 'El nombre debe tener entre 1 y 100 caracteres.'
      return ''
    }
    case 'unidadVenta':
      if (modoEdicion) return ''
      return campos.unidadVenta ? '' : 'Selecciona una unidad de venta.'
    case 'precio': {
      if (modoEdicion) return ''
      const r = validarPrecioTexto(campos.precio)
      return r.ok ? '' : r.mensaje
    }
    case 'sku': {
      const r = validarSku(campos.sku)
      return r.ok ? '' : r.mensaje
    }
    case 'descripcion':
      return campos.descripcion.length > MAX_DESCRIPCION
        ? 'La descripción no puede superar los 500 caracteres.'
        : ''
    default:
      return ''
  }
}

const ORDEN_CAMPOS = ['nombre', 'unidadVenta', 'precio', 'sku', 'descripcion']

function validarTodo(campos, modoEdicion) {
  const errores = {}
  for (const nombre of ORDEN_CAMPOS) {
    const error = validarCampo(nombre, campos, modoEdicion)
    if (error) errores[nombre] = error
  }
  return errores
}

function prepararDatos(campos, modoEdicion) {
  const base = {
    nombre: campos.nombre.trim(),
    categoriaId: campos.categoriaId || null,
    descripcion: campos.descripcion,
    sku: campos.sku.trim() === '' ? null : campos.sku.trim(),
  }
  if (modoEdicion) return base
  // El precio viaja como texto validado, sin pasar por Number.
  return { ...base, unidadVenta: campos.unidadVenta, precio: campos.precio.trim() }
}

/**
 * Panel lateral para registrar o editar un producto del Catálogo.
 *
 *   - producto === null → "Registrar producto" (unidad y precio editables).
 *   - producto !== null → "Editar producto": unidad y precio vigente en solo
 *     lectura y NO se envían. El precio se cambia con PrecioFormPanel.
 *
 * Los datos se cargan al montar; para abrir otro producto, la página debe volver
 * a montar el panel (key). El panel no habla con Supabase: entrega los datos
 * validados a onGuardar, que devuelve la promesa { ok, error, incierto }.
 *
 * @param {object | null} [props.producto]
 * @param {{ id: string, nombre: string }[]} [props.categorias]
 * @param {(datos: object) => Promise<{ ok: boolean, error?: string, incierto?: boolean }>} props.onGuardar
 * @param {() => void} props.onCancelar
 */
export default function ProductoFormPanel({
  producto = null,
  categorias = [],
  onGuardar,
  onCancelar,
}) {
  const modoEdicion = Boolean(producto)
  const [campos, setCampos] = useState(() => camposIniciales(producto))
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

  useEffect(() => {
    primerCampoRef.current?.focus()
  }, [])

  useEffect(() => {
    if (intentosFallidos === 0) return
    panelRef.current?.querySelector('[aria-invalid="true"]')?.focus()
  }, [intentosFallidos])

  const hayErrores = Object.keys(errores).length > 0

  function cambiar(nombre, valor) {
    const siguientes = { ...campos, [nombre]: valor }
    setCampos(siguientes)
    setErrorGuardado(null)
    if (!intentoGuardar) return
    setErrores((previos) => {
      const nuevos = { ...previos }
      const error = validarCampo(nombre, siguientes, modoEdicion)
      if (error) nuevos[nombre] = error
      else delete nuevos[nombre]
      return nuevos
    })
  }

  async function enviar(evento) {
    evento.preventDefault()
    if (enviando.current) return

    const encontrados = validarTodo(campos, modoEdicion)
    setIntentoGuardar(true)
    setErrores(encontrados)
    if (Object.keys(encontrados).length > 0) {
      setIntentosFallidos((n) => n + 1)
      return
    }

    enviando.current = true
    setGuardando(true)
    setErrorGuardado(null)
    let resultado
    try {
      resultado = await onGuardar(prepararDatos(campos, modoEdicion))
    } catch {
      resultado = { ok: false, error: MENSAJE_INESPERADO }
    } finally {
      enviando.current = false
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

  const props = (nombre) => ({
    name: nombre,
    valor: campos[nombre],
    onChange: (valor) => cambiar(nombre, valor),
    error: errores[nombre] ?? '',
    deshabilitado: guardando,
  })

  const opcionesCategoria = categorias.map((c) => ({ valor: c.id, etiqueta: c.nombre }))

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
              {modoEdicion ? 'Editar producto' : 'Registrar producto'}
            </h2>
            <p className="mt-1 text-xs text-carni-carbon/70">
              Los campos marcados con <span className="text-carni-rojo">*</span> son obligatorios.
            </p>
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

            <CampoTexto ref={primerCampoRef} label="Nombre" obligatorio {...props('nombre')} />

            {modoEdicion ? (
              <>
                <div>
                  <p className="text-sm font-semibold">Unidad de venta</p>
                  <p className={CLASE_SOLO_LECTURA} data-solo-lectura="unidadVenta">
                    {ETIQUETA_UNIDAD[producto.unidadVenta] ?? producto.unidadVenta}
                  </p>
                  <p className="mt-1 text-xs text-carni-carbon/70">No se puede cambiar.</p>
                </div>
                <div>
                  <p className="text-sm font-semibold">Precio vigente</p>
                  <p className={CLASE_SOLO_LECTURA} data-solo-lectura="precio">
                    {formatearPrecio(producto.precioVigente, producto.unidadVenta)}
                  </p>
                  <p className="mt-1 text-xs text-carni-carbon/70">
                    Para modificarlo usa «Cambiar precio».
                  </p>
                </div>
              </>
            ) : (
              <>
                <CampoSelector
                  label="Unidad de venta"
                  obligatorio
                  opciones={OPCIONES_UNIDAD_VENTA}
                  {...props('unidadVenta')}
                />
                <CampoTexto
                  label="Precio (MXN)"
                  obligatorio
                  inputMode="decimal"
                  ayuda="Usa punto para los decimales, máximo 2. Ejemplo: 189.50"
                  {...props('precio')}
                />
              </>
            )}

            <CampoSelector
              label="Categoría"
              opciones={opcionesCategoria}
              textoVacio="Sin categoría"
              {...props('categoriaId')}
            />
            <CampoTexto label="SKU" ayuda="Opcional. Letras, dígitos, guion y guion bajo." {...props('sku')} />
            <CampoTextarea label="Descripción" filas={3} {...props('descripcion')} />
          </div>

          <footer className="flex flex-wrap justify-end gap-3 border-t border-carni-carbon/15 px-6 py-4">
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
              className={`${CLASE_BOTON} bg-carni-rojo text-white hover:bg-carni-rojo-oscuro`}
            >
              {guardando ? 'Guardando…' : modoEdicion ? 'Guardar cambios' : 'Guardar producto'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  )
}

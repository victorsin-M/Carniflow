import { useEffect, useId, useRef, useState } from 'react'
import { useAuth } from '../../hooks/useAuth.js'
import { useCatalogo } from '../../hooks/useCatalogo.js'
import { formatearPrecio } from '../../utils/precio.js'
import AnuncioResultadosCatalogo from './AnuncioResultadosCatalogo.jsx'
import BusquedaCatalogo from './BusquedaCatalogo.jsx'
import FiltroCategoria from './FiltroCategoria.jsx'
import FiltroEstadoProducto from './FiltroEstadoProducto.jsx'
import GestorCategorias from './GestorCategorias.jsx'
import HistorialPanel from './HistorialPanel.jsx'
import MensajeCatalogoVacio from './MensajeCatalogoVacio.jsx'
import PrecioFormPanel, { MENSAJE_RESULTADO_INCIERTO } from './PrecioFormPanel.jsx'
import ProductoFormPanel from './ProductoFormPanel.jsx'
import ProductosTable from './ProductosTable.jsx'

const CLASE_BOTON_SECUNDARIO =
  'rounded-md border border-carni-carbon/40 bg-white px-4 py-2 text-sm font-semibold ' +
  'hover:bg-carni-crema focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon aria-disabled:cursor-not-allowed disabled:cursor-not-allowed disabled:opacity-60'

const CLASE_BOTON_PRIMARIO =
  'rounded-md bg-carni-rojo px-4 py-2 text-sm font-semibold text-white hover:bg-carni-rojo-oscuro ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon'

/**
 * Página del Catálogo. Se vuelve a montar si cambia el usuario de la sesión, para que
 * nunca quede abierto un panel o una confirmación de la cuenta anterior. No incluye
 * encabezado de la aplicación ni cierre de sesión: eso lo aporta la navegación.
 *
 * ctivo indica si el módulo está a la vista (por omisión sí). La página puede
 * permanecer montada y oculta: el catálogo se carga la primera vez que se muestra y
 * se recarga cada vez que se vuelve a mostrar (Decisión S10).
 */
export default function CatalogoPage({ activo = true }) {
  const { empleado } = useAuth()
  return <ContenidoCatalogo key={empleado?.id ?? 'sin-sesion'} activo={activo} />
}

function ContenidoCatalogo({ activo }) {
  const {
    productos,
    productosFiltrados,
    categorias,
    textoBusqueda,
    setTextoBusqueda,
    filtroCategoria,
    setFiltroCategoria,
    filtroEstado,
    setFiltroEstado,
    cargando,
    errorCarga,
    puedeActualizar,
    actualizar,
    esAdministrador,
    errorRol,
    reintentarRol,
    operacionesEnCurso,
    crearProducto,
    editarProducto,
    cambiarPrecio,
    cambiarEstado,
    crearCategoria,
    renombrarCategoria,
    obtenerHistorial,
  } = useCatalogo({ activo })

  // null | { tipo: 'nuevo' | 'categorias' } | { tipo: 'editar' | 'precio' | 'historial', producto }
  const [panel, setPanel] = useState(null)
  const [confirmandoId, setConfirmandoId] = useState(null)
  const [confirmacion, setConfirmacion] = useState(null)
  const [error, setError] = useState(null)

  const idTitulo = useId()
  const raizRef = useRef(null)
  const tituloRef = useRef(null)
  const mensajeRef = useRef(null)
  // Destino del foco pendiente: { tipo: 'mensaje' | 'nuevo' | 'categorias' }
  // o { tipo: 'accion', accion, id }. Si el destino ya no existe, va al título.
  const focoPendiente = useRef(null)
  const origenPanel = useRef(null)
  // Bloqueo síncrono contra dobles clics antes de que el hook publique su candado.
  const enCursoRef = useRef(new Set())
  const montado = useRef(true)

  useEffect(() => {
    montado.current = true
    return () => {
      montado.current = false
    }
  }, [])

  // Restauración del foco: espera a que no haya panel abierto ni recarga en curso.
  useEffect(() => {
    if (panel || cargando || !focoPendiente.current) return
    const origen = focoPendiente.current
    focoPendiente.current = null

    const raiz = raizRef.current
    let destino
    if (origen.tipo === 'mensaje') {
      destino = mensajeRef.current
    } else if (origen.tipo === 'accion') {
      destino =
        [...(raiz?.querySelectorAll('[data-accion]') ?? [])].find(
          (b) => b.dataset.accion === origen.accion && b.dataset.productoId === origen.id,
        ) ?? null
    } else {
      destino = raiz?.querySelector(`[data-accion-pagina="${origen.tipo}"]`) ?? null
    }
    ;(destino ?? tituloRef.current)?.focus()
  })

  function limpiarMensajes() {
    setConfirmacion(null)
    setError(null)
  }

  function abrirPanel(tipo, producto = null) {
    if (producto) {
      const vigente = productos.find((p) => p.id === producto.id)
      if (!vigente || enCursoRef.current.has(vigente.id) || operacionesEnCurso.has(vigente.id)) return
      if (tipo === 'precio' && vigente.estado !== 'activo') return
      producto = vigente
    }
    origenPanel.current = producto
      ? { tipo: 'accion', accion: tipo, id: producto.id }
      : { tipo: tipo === 'nuevo' ? 'nuevo' : 'categorias' }
    limpiarMensajes()
    setConfirmandoId(null)
    setPanel({ tipo, producto })
  }

  function cerrarPanel(destino = origenPanel.current) {
    focoPendiente.current = destino
    setPanel(null)
  }

  function mostrarConfirmacion(texto) {
    setConfirmacion(texto)
    setError(null)
  }

  async function guardarProducto(datos) {
    const edicion = panel?.tipo === 'editar'
    const resultado = edicion
      ? await editarProducto(panel.producto.id, datos)
      : await crearProducto(datos)
    if (resultado.ok && montado.current) {
      const nombre = resultado.producto?.nombre ?? datos.nombre
      cerrarPanel()
      mostrarConfirmacion(edicion ? `Producto «${nombre}» actualizado.` : `Producto «${nombre}» registrado.`)
    }
    // Si falla, el panel sigue abierto con los datos y muestra el error.
    return resultado
  }

  async function guardarPrecio({ precio, motivo }) {
    const { producto } = panel
    const resultado = await cambiarPrecio(producto.id, precio, motivo)
    if (resultado.ok && montado.current) {
      cerrarPanel({ tipo: 'mensaje' })
      mostrarConfirmacion(
        `Precio de «${producto.nombre}» actualizado a ${formatearPrecio(precio, producto.unidadVenta)}.`,
      )
    }
    return resultado
  }

  // El resultado del cambio de precio no se pudo confirmar: el hook ya recargó el catálogo.
  function precioIncierto() {
    cerrarPanel()
    setConfirmacion(null)
    setError(MENSAJE_RESULTADO_INCIERTO)
  }

  // Cambio de estado. Desactivar pide confirmación en la fila; reactivar es directo.
  function pedirDesactivar(producto) {
    const vigente = productos.find((p) => p.id === producto.id)
    if (!vigente || vigente.estado !== 'activo' || enCursoRef.current.has(vigente.id)) return
    limpiarMensajes()
    setConfirmandoId(vigente.id)
  }

  function cancelarDesactivar(producto) {
    if (enCursoRef.current.has(producto.id)) return
    setConfirmandoId((actual) => (actual === producto.id ? null : actual))
    focoPendiente.current = { tipo: 'accion', accion: 'estado', id: producto.id }
  }

  async function cambiarEstadoProducto(producto, nuevoEstado) {
    if (enCursoRef.current.has(producto.id)) return
    enCursoRef.current.add(producto.id)
    limpiarMensajes()

    const resultado = await cambiarEstado(producto.id, nuevoEstado)
    enCursoRef.current.delete(producto.id)
    if (!montado.current) return

    setConfirmandoId((actual) => (actual === producto.id ? null : actual))
    if (resultado.ok) {
      const verbo = nuevoEstado === 'inactivo' ? 'desactivado' : 'reactivado'
      mostrarConfirmacion(`«${producto.nombre}» ${verbo}.`)
      focoPendiente.current = { tipo: 'mensaje' }
      return
    }
    // Error, incierto o no confirmado: se informa sin afirmar el cambio.
    setError(resultado.error)
    focoPendiente.current = { tipo: 'accion', accion: 'estado', id: producto.id }
  }

  // Cambiar búsqueda o filtros solo cambia la vista; cierra la confirmación que no se está procesando.
  function alCambiarVista(cambio) {
    return (valor) => {
      cambio(valor)
      setConfirmandoId((actual) => (actual && enCursoRef.current.has(actual) ? actual : null))
    }
  }

  const acciones = {
    editar: (p) => abrirPanel('editar', p),
    precio: (p) => abrirPanel('precio', p),
    historial: (p) => abrirPanel('historial', p),
    pedirDesactivar,
    confirmarDesactivar: (p) => cambiarEstadoProducto(p, 'inactivo'),
    cancelarDesactivar,
    reactivar: (p) => cambiarEstadoProducto(p, 'activo'),
  }

  // La confirmación solo vale mientras el producto siga visible y activo.
  const confirmandoVigente =
    confirmandoId &&
    productosFiltrados.some((p) => p.id === confirmandoId && p.estado === 'activo')
      ? confirmandoId
      : null

  const primeraCarga = cargando && productos.length === 0
  const falloSinLista = Boolean(errorCarga) && productos.length === 0
  const mostrarControles = !primeraCarga && !falloSinLista

  return (
    <section ref={raizRef} aria-labelledby={idTitulo} className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1
          id={idTitulo}
          ref={tituloRef}
          tabIndex={-1}
          className="break-words text-2xl font-bold focus:outline-none"
        >
          Catálogo
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={actualizar}
            disabled={!puedeActualizar}
            className={CLASE_BOTON_SECUNDARIO}
          >
            Actualizar
          </button>
          {esAdministrador && mostrarControles && (
            <>
              <button
                type="button"
                data-accion-pagina="categorias"
                onClick={() => abrirPanel('categorias')}
                className={CLASE_BOTON_SECUNDARIO}
              >
                Categorías
              </button>
              <button
                type="button"
                data-accion-pagina="nuevo"
                onClick={() => abrirPanel('nuevo')}
                className={CLASE_BOTON_PRIMARIO}
              >
                Nuevo producto
              </button>
            </>
          )}
        </div>
      </div>

      {errorRol && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-carni-carbon/30 bg-white px-3 py-2">
          <p role="alert" className="min-w-0 break-words text-sm font-medium">
            No se pudo determinar tu rol. Se ocultan los controles de gestión.
          </p>
          <button type="button" onClick={reintentarRol} className={CLASE_BOTON_SECUNDARIO}>
            Reintentar
          </button>
        </div>
      )}

      {mostrarControles && (
        <div className="mb-4 flex flex-wrap items-end gap-4">
          <BusquedaCatalogo valor={textoBusqueda} onCambiar={alCambiarVista(setTextoBusqueda)} />
          <FiltroCategoria
            categorias={categorias}
            valor={filtroCategoria}
            onCambiar={alCambiarVista(setFiltroCategoria)}
          />
          <FiltroEstadoProducto
            valor={filtroEstado}
            onCambiar={alCambiarVista(setFiltroEstado)}
            esAdministrador={esAdministrador}
          />
        </div>
      )}

      {/* Siempre montada y sin role, para no sumarse a los mensajes de estado visibles. */}
      <AnuncioResultadosCatalogo
        cantidad={productosFiltrados.length}
        cargando={cargando}
        textoBusqueda={textoBusqueda}
        filtroCategoria={filtroCategoria}
        filtroEstado={filtroEstado}
      />

      {error && (
        <p
          role="alert"
          className="mb-4 break-words rounded-md border border-carni-rojo/40 bg-white px-3 py-2 text-sm font-medium text-carni-rojo"
        >
          {error}
        </p>
      )}

      {confirmacion && (
        <p
          ref={mensajeRef}
          role="status"
          tabIndex={-1}
          className="mb-4 break-words rounded-md border border-carni-verde/40 bg-carni-verde/10 px-3 py-2 text-sm font-medium text-carni-verde focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon"
        >
          {confirmacion}
        </p>
      )}

      {cargando && (
        <p role="status" className="py-4 text-center">
          Cargando catálogo…
        </p>
      )}

      {errorCarga && (
        <div className="mb-4 rounded-lg border border-carni-rojo/40 bg-white px-4 py-4">
          <p role="alert" className="break-words font-medium text-carni-rojo">
            {errorCarga}
          </p>
          <button
            type="button"
            onClick={actualizar}
            disabled={!puedeActualizar}
            className={`mt-3 ${CLASE_BOTON_SECUNDARIO}`}
          >
            Reintentar
          </button>
        </div>
      )}

      {!primeraCarga && !falloSinLista && (
        <>
          <MensajeCatalogoVacio
            totalVisibles={productos.length}
            cantidad={productosFiltrados.length}
            cargando={cargando}
          />
          <ProductosTable
            productos={productosFiltrados}
            categorias={categorias}
            esAdministrador={esAdministrador}
            operacionesEnCurso={operacionesEnCurso}
            confirmandoId={confirmandoVigente}
            acciones={acciones}
          />
        </>
      )}

      {esAdministrador && panel?.tipo === 'nuevo' && (
        <ProductoFormPanel
          key="nuevo"
          categorias={categorias}
          onGuardar={guardarProducto}
          onCancelar={() => cerrarPanel()}
        />
      )}
      {esAdministrador && panel?.tipo === 'editar' && (
        <ProductoFormPanel
          key={`editar-${panel.producto.id}`}
          producto={panel.producto}
          categorias={categorias}
          onGuardar={guardarProducto}
          onCancelar={() => cerrarPanel()}
        />
      )}
      {esAdministrador && panel?.tipo === 'precio' && (
        <PrecioFormPanel
          key={`precio-${panel.producto.id}`}
          producto={panel.producto}
          onGuardar={guardarPrecio}
          onCancelar={() => cerrarPanel()}
          onIncierto={precioIncierto}
        />
      )}
      {esAdministrador && panel?.tipo === 'historial' && (
        <HistorialPanel
          key={`historial-${panel.producto.id}`}
          producto={panel.producto}
          obtenerHistorial={obtenerHistorial}
          onCerrar={() => cerrarPanel()}
        />
      )}
      {esAdministrador && panel?.tipo === 'categorias' && (
        <GestorCategorias
          categorias={categorias}
          onCrear={crearCategoria}
          onRenombrar={renombrarCategoria}
          onCerrar={() => cerrarPanel()}
        />
      )}
    </section>
  )
}

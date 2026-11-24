import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../hooks/useAuth.js'
import { usePedidos } from '../../hooks/usePedidos.js'
import {
  FILTRO_TODOS,
  FILTRO_ZONA_TODAS,
  analizarConsulta,
  esClaveZonaValida,
  esFiltroEstadoValido,
  filtrarPorBusqueda,
  filtrarPorEstado,
  filtrarPorZona,
  limitarConsulta,
} from '../../utils/filtrosPedido.js'
import {
  MENSAJES_LISTA,
  PAUSA_ANUNCIO_RESULTADOS_MS,
  formatearFolio,
  textoAnuncioResultados,
} from '../../utils/formatoPedido.js'
import BusquedaPedidos from './BusquedaPedidos.jsx'
import FiltroEstado from './FiltroEstado.jsx'
import FiltroZona from './FiltroZona.jsx'
import PedidosTable from './PedidosTable.jsx'
import PedidoFormPanel from './PedidoFormPanel.jsx'

const CLASE_BOTON_SECUNDARIO =
  'rounded-md border border-carni-carbon/40 bg-white px-4 py-2 text-sm font-semibold ' +
  'hover:bg-carni-crema focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon disabled:cursor-not-allowed disabled:opacity-60'

const CLASE_BOTON_PRIMARIO =
  'rounded-md bg-carni-rojo px-4 py-2 text-sm font-semibold text-white hover:bg-carni-rojo-oscuro ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon'

/**
 * Página de pedidos (tarea 12.1, parcial): lista, creación, edición, marcar preparado,
 * filtros por estado y por zona y búsqueda por nombre o folio.
 * Pendiente: aviso de Realtime.
 *
 * El contenido se vuelve a montar si cambia el usuario de la sesión: así nunca
 * queda abierto un formulario (ni una confirmación) de la cuenta anterior.
 */
export default function PedidosPage() {
  const { empleado } = useAuth()
  return <ContenidoPedidos key={empleado?.id ?? 'sin-sesion'} />
}

/**
 * No muestra correo, ids ni el identificador de la carnicería.
 * Hay una sola instancia de usePedidos: el formulario recibe las acciones por props.
 */
function ContenidoPedidos() {
  const { logout, empleado } = useAuth()
  const {
    pedidos,
    pedidosFiltrados,
    filtroEstado,
    setFiltroEstado,
    textoBusqueda,
    setTextoBusqueda,
    filtroZona,
    setFiltroZona,
    etiquetaZona,
    zonas,
    cargando,
    errorCarga,
    sinNegocio,
    recargar,
    crearPedido,
    editarPedido,
    marcarPreparado,
  } = usePedidos()

  const [cerrando, setCerrando] = useState(false)
  const [errorCierre, setErrorCierre] = useState(null)
  const [panelAbierto, setPanelAbierto] = useState(false)
  // null = "Nuevo pedido"; un pedido = edición de ese pedido.
  const [pedidoEnEdicion, setPedidoEnEdicion] = useState(null)
  const [confirmacion, setConfirmacion] = useState(null)
  // Marcar preparado: una sola confirmación visible a la vez; puede haber
  // varios pedidos marcándose (el hook bloquea cada pedido por separado).
  const [confirmandoId, setConfirmandoId] = useState(null)
  const [marcandoIds, setMarcandoIds] = useState(() => new Set())
  const [errorMarcado, setErrorMarcado] = useState(null)
  // Anuncio del número de resultados para lectores de pantalla (región aria-live).
  const [anuncio, setAnuncio] = useState('')

  const mainRef = useRef(null)
  const tituloRef = useRef(null)
  const botonNuevoRef = useRef(null)
  const mensajeRef = useRef(null)
  // Qué abrió el panel ({ tipo: 'nuevo' } o { tipo: 'editar', id }) y a dónde
  // debe volver el foco cuando se cierre.
  const origenPanel = useRef(null)
  // Destino del foco pendiente: { tipo: 'nuevo' | 'editar' | 'marcar' | 'mensaje' | 'filtro', id? }.
  // Los destinos de "marcar preparado" llevan soloSiPerdido: no se le quita el
  // foco al empleado si ya está en otro control (por ejemplo, otra confirmación).
  const focoPendiente = useRef(null)
  // Texto exacto del aviso mostrado al crear o editar un pedido que queda oculto por
  // la búsqueda o el filtro. Al cambiar la búsqueda o el filtro se retira solo si
  // sigue siendo el mensaje visible.
  const avisoFiltro = useRef(null)
  // Bloqueo síncrono contra dobles clics antes de que React vuelva a pintar.
  const marcandoRef = useRef(new Set())
  // Si cambia la sesión, este componente se desmonta: las respuestas tardías se ignoran.
  const montado = useRef(true)

  useEffect(() => {
    montado.current = true
    return () => {
      montado.current = false
    }
  }, [])

  // Restauración del foco. Si la lista se está recargando, se espera a que
  // termine. Destino, en orden: el mensaje de confirmación (tras marcar), el
  // botón del mismo pedido ("Editar" o "Marcar preparado"), el botón
  // "Nuevo pedido" y, si ninguno existe, el título de la página.
  useEffect(() => {
    if (panelAbierto || cargando || !focoPendiente.current) return
    const origen = focoPendiente.current
    focoPendiente.current = null

    const activo = document.activeElement
    if (origen.soloSiPerdido && activo && activo !== document.body) return

    let destino = null
    if (origen.tipo === 'mensaje') {
      destino = mensajeRef.current
    } else if (origen.tipo === 'filtro') {
      destino =
        mainRef.current?.querySelector('[role="radiogroup"] input[type="radio"]:checked') ?? null
    } else if (origen.tipo === 'editar' || origen.tipo === 'marcar') {
      const atributo = origen.tipo === 'editar' ? 'editarId' : 'marcarId'
      const botones =
        mainRef.current?.querySelectorAll(`[data-${origen.tipo}-id]`) ?? []
      destino = [...botones].find((b) => b.dataset[atributo] === origen.id) ?? null
    }
    destino = destino ?? botonNuevoRef.current ?? tituloRef.current
    destino?.focus()
  })

  async function cerrarSesion() {
    setCerrando(true)
    setErrorCierre(null)
    const resultado = await logout()
    if (!resultado.ok) {
      setErrorCierre(resultado.error)
      setCerrando(false)
    }
  }

  function limpiarMensajes() {
    setConfirmacion(null)
    setErrorMarcado(null)
  }

  function abrirNuevo() {
    origenPanel.current = { tipo: 'nuevo' }
    limpiarMensajes()
    setConfirmandoId(null)
    setPedidoEnEdicion(null)
    setPanelAbierto(true)
  }

  function abrirEdicion(pedido) {
    // Solo pedidos que siguen pendientes en la lista actual (Requisito 7.5).
    const vigente = pedidos.find((p) => p.id === pedido?.id)
    if (!vigente || vigente.estado !== 'pendiente' || marcandoRef.current.has(vigente.id)) return

    origenPanel.current = { tipo: 'editar', id: vigente.id }
    limpiarMensajes()
    setConfirmandoId(null)
    setPedidoEnEdicion(vigente)
    setPanelAbierto(true)
  }

  function cerrarPanel() {
    focoPendiente.current = origenPanel.current
    setPanelAbierto(false)
    setPedidoEnEdicion(null)
  }

  async function guardarPedido(datos) {
    if (pedidoEnEdicion) {
      const resultado = await editarPedido(pedidoEnEdicion.id, datos)
      if (resultado.ok) {
        cerrarPanel()
        const folio = formatearFolio(resultado.pedido.folio)
        // Editar no cambia el estado: pueden dejar de coincidir la zona o la búsqueda.
        // Si interviene la zona, aviso genérico (decisión H); si no, el de búsqueda.
        const ocultoPorZona = filtrarPorZona([resultado.pedido], filtroZona).length === 0
        const ocultoPorBusqueda = filtrarPorBusqueda([resultado.pedido], textoBusqueda).length === 0
        const oculto = ocultoPorZona || ocultoPorBusqueda
        let texto = `Pedido ${folio} actualizado.`
        if (ocultoPorZona) {
          texto = `Pedido ${folio} actualizado. Ya no coincide con los filtros actuales, por eso no aparece.`
        } else if (ocultoPorBusqueda) {
          texto = `Pedido ${folio} actualizado. Ya no coincide con la búsqueda actual, por eso no aparece.`
        }
        avisoFiltro.current = oculto ? texto : null
        setConfirmacion(texto)
      }
      // Si falla, el panel sigue abierto con los datos y muestra el error.
      return resultado
    }

    const resultado = await crearPedido(datos)
    if (resultado.ok) {
      cerrarPanel()
      const folio = formatearFolio(resultado.pedido.folio)
      // Si el pedido nuevo queda oculto por el filtro o la búsqueda, se conservan ambos
      // y se aclara por qué no aparece. Se usan las mismas funciones que la vista.
      const ocultoPorZona = filtrarPorZona([resultado.pedido], filtroZona).length === 0
      const ocultoPorEstado = filtrarPorEstado([resultado.pedido], filtroEstado).length === 0
      const ocultoPorBusqueda = filtrarPorBusqueda([resultado.pedido], textoBusqueda).length === 0
      let texto = `Pedido ${folio} registrado.`
      if (ocultoPorZona) {
        // Si interviene la zona, aviso genérico de filtros (decisión H).
        texto = `Pedido ${folio} registrado. No coincide con los filtros actuales, por eso no aparece.`
      } else if (ocultoPorEstado && ocultoPorBusqueda) {
        texto = `Pedido ${folio} registrado. Está en Pendientes y no coincide con la búsqueda actual, por eso no aparece.`
      } else if (ocultoPorEstado) {
        texto = `Pedido ${folio} registrado. Está en Pendientes, por eso no aparece con el filtro Preparados.`
      } else if (ocultoPorBusqueda) {
        texto = `Pedido ${folio} registrado. No coincide con la búsqueda actual, por eso no aparece.`
      }
      avisoFiltro.current = ocultoPorZona || ocultoPorEstado || ocultoPorBusqueda ? texto : null
      setConfirmacion(texto)
    }
    return resultado
  }

  // "Marcar preparado": solo muestra la confirmación; todavía no llama al servidor.
  function pedirConfirmacion(pedido) {
    const vigente = pedidos.find((p) => p.id === pedido?.id)
    if (!vigente || vigente.estado !== 'pendiente' || marcandoRef.current.has(vigente.id)) return
    limpiarMensajes()
    setConfirmandoId(vigente.id)
  }

  function cancelarConfirmacion(id) {
    if (marcandoRef.current.has(id)) return
    setConfirmandoId((actual) => (actual === id ? null : actual))
    focoPendiente.current = { tipo: 'marcar', id, soloSiPerdido: true }
  }

  async function confirmarMarcado(id) {
    // Una sola llamada por pedido, aunque se pulse "Confirmar" varias veces.
    if (marcandoRef.current.has(id)) return
    marcandoRef.current.add(id)
    setMarcandoIds((previo) => new Set(previo).add(id))
    limpiarMensajes()

    const resultado = await marcarPreparado(id)

    // La sesión cambió: el componente ya no existe y no se muestra nada.
    if (!montado.current) return

    marcandoRef.current.delete(id)
    setMarcandoIds((previo) => {
      const siguiente = new Set(previo)
      siguiente.delete(id)
      return siguiente
    })
    setConfirmandoId((actual) => (actual === id ? null : actual))

    if (resultado.ok) {
      setConfirmacion(`Pedido ${formatearFolio(resultado.pedido.folio)} marcado como preparado.`)
      focoPendiente.current = { tipo: 'mensaje', soloSiPerdido: true }
      return
    }
    // Error, incierto o desactualizado: se informa sin afirmar que se marcó. En
    // los dos últimos casos el hook ya recarga la lista; aquí no se reintenta.
    setErrorMarcado(resultado.error)
    focoPendiente.current = { tipo: 'marcar', id, soloSiPerdido: true }
  }

  // Cambiar el filtro solo cambia la vista. Cierra la confirmación abierta (su fila
  // podría quedar oculta); un marcado que ya se está procesando continúa, porque su
  // fase sale de marcandoIds.
  function cambiarFiltro(valor) {
    if (!esFiltroEstadoValido(valor) || valor === filtroEstado) return

    // Foco: normalmente ya está en la opción elegida y no se toca. Si sigue dentro de
    // una confirmación (algunos navegadores, como Safari, no enfocan el botón de
    // opción al hacer clic) y esa confirmación desaparece (se cierra, o el filtro oculta
    // su fila en proceso), el foco caería en el body: entonces va a la opción elegida.
    // Con soloSiPerdido no se mueve si la confirmación sigue visible (marcado en curso
    // en una fila que se sigue viendo).
    const grupo = document.activeElement?.closest?.('[data-confirmacion-id]')
    if (grupo && mainRef.current?.contains(grupo)) {
      focoPendiente.current = { tipo: 'filtro', soloSiPerdido: true }
    }

    setFiltroEstado(valor)
    setConfirmandoId(null)
    retirarAvisoDeVista()
  }

  // El aviso de pedido oculto describe la vista anterior: al cambiar la búsqueda o el
  // filtro se retira. Los demás mensajes (errores, éxito, otros registros) se conservan.
  function retirarAvisoDeVista() {
    const aviso = avisoFiltro.current
    if (aviso) {
      avisoFiltro.current = null
      setConfirmacion((actual) => (actual === aviso ? null : actual))
    }
  }

  // Cambiar la búsqueda solo cambia la vista (sin consultas). Como el filtro, cierra
  // la confirmación abierta que no se está procesando; un marcado en curso continúa.
  // No mueve el foco: el empleado está escribiendo en el campo.
  function cambiarBusqueda(valor) {
    if (limitarConsulta(valor) === textoBusqueda) return
    setTextoBusqueda(valor)
    setConfirmandoId(null)
    retirarAvisoDeVista()
  }

  // Cambiar la zona solo cambia la vista (sin consultas). Como la búsqueda y el filtro
  // de estado, cierra la confirmación que no se está procesando; un marcado en curso
  // continúa con su bloqueo. El foco se queda en el selector (un select nativo
  // conserva el foco al cambiar de opción).
  function cambiarZona(clave) {
    if (!esClaveZonaValida(clave) || clave === filtroZona) return
    setFiltroZona(clave)
    setConfirmandoId(null)
    retirarAvisoDeVista()
  }

  const marcado = {
    faseDe: (id) =>
      marcandoIds.has(id) ? 'marcando' : confirmandoId === id ? 'confirmando' : null,
    pedir: pedirConfirmacion,
    confirmar: confirmarMarcado,
    cancelar: cancelarConfirmacion,
  }

  const listaDisponible = !cargando && !errorCarga && !sinNegocio

  // La lista ya cargó bien al menos una vez en esta sesión (el contenido se vuelve a
  // montar al cambiar de usuario, así que empieza en false). Se ajusta durante el
  // render, el patrón de React para recordar datos de renders anteriores.
  const [listaCargada, setListaCargada] = useState(false)
  if (listaDisponible && !listaCargada) setListaCargada(true)

  // Búsqueda y filtro: no se muestran sin sesión, en la primera carga, con error de
  // carga ni sin carnicería. En las recargas posteriores siguen visibles, para no
  // quitarle el foco al empleado mientras escribe.
  const mostrarControles =
    Boolean(empleado) && !errorCarga && !sinNegocio && (listaDisponible || listaCargada)

  // Mensaje de lista vacía. Sin ningún pedido: "No hay pedidos registrados.". Con
  // pedidos pero sin resultados: uno de búsqueda (según el estado) o uno de estado.
  const hayBusqueda = analizarConsulta(textoBusqueda).tipo !== 'vacia'
  let mensajeVacio
  if (pedidos.length > 0 && filtroZona !== FILTRO_ZONA_TODAS) {
    // Con la zona activa, mensaje genérico de filtros combinados (decisión G).
    mensajeVacio = MENSAJES_LISTA.sinCoincidencias
  } else if (pedidos.length > 0 && hayBusqueda) {
    mensajeVacio = {
      [FILTRO_TODOS]: MENSAJES_LISTA.sinCoincidenciasBusqueda,
      pendiente: MENSAJES_LISTA.sinPendientesBusqueda,
      preparado: MENSAJES_LISTA.sinPreparadosBusqueda,
    }[filtroEstado]
  } else if (pedidos.length > 0 && filtroEstado !== FILTRO_TODOS) {
    mensajeVacio =
      filtroEstado === 'pendiente' ? MENSAJES_LISTA.sinPendientes : MENSAJES_LISTA.sinPreparados
  }

  // Anuncio de resultados: tras una pausa corta desde el último cambio de búsqueda o
  // filtro (no en cada tecla, no al cargar ni tras crear, editar o marcar, que ya
  // tienen su propio mensaje). Si el texto no cambia, la región no se toca y no se
  // repite. Con 0 resultados queda vacío: lo dice el mensaje de lista vacía.
  const resultadosRef = useRef({ cantidad: pedidosFiltrados.length, cargando })
  useEffect(() => {
    resultadosRef.current = { cantidad: pedidosFiltrados.length, cargando }
  })
  const vistaAnunciada = useRef({ textoBusqueda, filtroEstado, filtroZona })
  useEffect(() => {
    const previa = vistaAnunciada.current
    if (
      previa.textoBusqueda === textoBusqueda &&
      previa.filtroEstado === filtroEstado &&
      previa.filtroZona === filtroZona
    ) {
      return undefined
    }
    vistaAnunciada.current = { textoBusqueda, filtroEstado, filtroZona }
    const temporizador = setTimeout(() => {
      const { cantidad, cargando: recargando } = resultadosRef.current
      if (!recargando) setAnuncio(textoAnuncioResultados(cantidad))
    }, PAUSA_ANUNCIO_RESULTADOS_MS)
    return () => clearTimeout(temporizador)
  }, [textoBusqueda, filtroEstado, filtroZona])

  let contenido
  if (cargando) {
    contenido = (
      <p role="status" className="py-8 text-center">
        Cargando pedidos…
      </p>
    )
  } else if (errorCarga) {
    contenido = (
      <div className="rounded-lg border border-carni-rojo/40 bg-white px-4 py-4">
        <p role="alert" className="font-medium text-carni-rojo">
          {errorCarga}
        </p>
        <button type="button" onClick={recargar} className={`mt-3 ${CLASE_BOTON_SECUNDARIO}`}>
          Reintentar
        </button>
      </div>
    )
  } else if (sinNegocio) {
    contenido = (
      <p
        role="status"
        className="rounded-lg border border-carni-carbon/20 bg-white px-4 py-6 text-center"
      >
        Tu cuenta no está asociada a ninguna carnicería. Contacta al administrador para obtener
        acceso.
      </p>
    )
  } else {
    // La tabla muestra la vista filtrada; las acciones validan contra la lista completa.
    contenido = (
      <PedidosTable
        pedidos={pedidosFiltrados}
        mensajeVacio={mensajeVacio}
        onEditar={abrirEdicion}
        marcado={marcado}
      />
    )
  }

  return (
    <div className="min-h-screen bg-carni-crema text-carni-carbon">
      <header className="flex items-center justify-between border-b border-carni-carbon/15 bg-white px-6 py-3">
        <p className="text-xl font-bold text-carni-rojo">CarniFlow</p>
        <button
          type="button"
          onClick={cerrarSesion}
          disabled={cerrando}
          className={CLASE_BOTON_SECUNDARIO}
        >
          {cerrando ? 'Cerrando sesión…' : 'Cerrar sesión'}
        </button>
      </header>

      <main ref={mainRef} className="mx-auto max-w-6xl px-6 py-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h1 ref={tituloRef} tabIndex={-1} className="text-2xl font-bold focus:outline-none">
            Pedidos
          </h1>
          {listaDisponible && (
            <button
              ref={botonNuevoRef}
              type="button"
              onClick={abrirNuevo}
              className={CLASE_BOTON_PRIMARIO}
            >
              Nuevo pedido
            </button>
          )}
        </div>

        {mostrarControles && (
          <>
            <BusquedaPedidos valor={textoBusqueda} onCambiar={cambiarBusqueda} />
            <FiltroEstado valor={filtroEstado} onCambiar={cambiarFiltro} />
            <FiltroZona
              zonas={zonas}
              valor={filtroZona}
              etiqueta={etiquetaZona}
              onCambiar={cambiarZona}
            />
          </>
        )}

        {/* Siempre montada (para que los lectores de pantalla detecten el cambio) y sin
            role="status", para no sumarse a los mensajes de estado visibles. */}
        <p aria-live="polite" aria-atomic="true" data-anuncio-resultados className="sr-only">
          {anuncio}
        </p>

        {errorCierre && (
          <p role="alert" className="mb-4 text-sm font-medium text-carni-rojo">
            {errorCierre}
          </p>
        )}

        {errorMarcado && (
          <p
            role="alert"
            className="mb-4 rounded-md border border-carni-rojo/40 bg-white px-3 py-2 text-sm font-medium text-carni-rojo"
          >
            {errorMarcado}
          </p>
        )}

        {confirmacion && (
          <p
            ref={mensajeRef}
            role="status"
            tabIndex={-1}
            className="mb-4 rounded-md border border-carni-verde/40 bg-carni-verde/10 px-3 py-2 text-sm font-medium text-carni-verde focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon"
          >
            {confirmacion}
          </p>
        )}

        {contenido}
      </main>

      {panelAbierto && (
        <PedidoFormPanel
          key={pedidoEnEdicion?.id ?? 'nuevo'}
          pedido={pedidoEnEdicion}
          onGuardar={guardarPedido}
          onCancelar={cerrarPanel}
        />
      )}
    </div>
  )
}
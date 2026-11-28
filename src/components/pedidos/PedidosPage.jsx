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
  PAUSA_ANUNCIO_REMOTOS_MS,
  PAUSA_ANUNCIO_RESULTADOS_MS,
  PAUSA_AVISO_REMOTO_MS,
  PAUSA_LIMPIAR_ANUNCIO_MS,
  formatearFolio,
  textoAnuncioPedidosRemotos,
  textoAnuncioResultados,
} from '../../utils/formatoPedido.js'
import BusquedaPedidos from './BusquedaPedidos.jsx'
import EstadoConexion from './EstadoConexion.jsx'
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

/** Campos editables de un pedido, para saber si otro empleado cambió sus datos. */
function datosDistintos(a, b) {
  const datos = (p) => [
    p.cliente?.nombre,
    p.cliente?.telefono,
    p.tipoEntrega,
    p.entrega?.direccion,
    p.entrega?.zona,
    p.productos,
    p.importe,
    p.formaPago,
    p.observaciones,
  ]
  return JSON.stringify(datos(a)) !== JSON.stringify(datos(b))
}

/**
 * Aviso de un pedido que cambió por otro empleado y ya no se ve donde estaba (o cuya
 * confirmación se cerró). Devuelve '' si el pedido sigue visible y pendiente: entonces
 * no hay nada que avisar.
 */
function textoCambioRemoto(pedido, visible, confirmando) {
  const sujeto = pedido ? `Pedido ${formatearFolio(pedido.folio)}` : 'Este pedido'
  const preparado = pedido?.estado === 'preparado'
  if (pedido && !preparado && visible) return ''

  let texto
  if (!pedido) texto = `${sujeto} ya no está disponible.`
  else if (preparado) {
    texto = `${sujeto} fue marcado como preparado por otro empleado.`
    if (!visible) texto += ' Ya no aparece con los filtros actuales.'
  } else {
    texto = `${sujeto} cambió y ya no coincide con los filtros actuales, por eso no aparece.`
  }
  return confirmando ? `${texto} Se cerró la confirmación.` : texto
}

/**
 * Página de pedidos (tarea 12.1): lista, creación, edición, marcar preparado, filtros
 * por estado y por zona, búsqueda por nombre o folio y sincronización en tiempo real
 * (estado de la conexión, anuncio de pedidos nuevos de otros empleados, y foco,
 * confirmaciones y formularios abiertos ante cambios remotos).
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
    desconectado,
    vistaActualizada,
    errorResincronizacion,
    pedidosRemotosNuevos,
    anunciosOmitidos,
    descartarAnunciosHasta,
    reintentarResincronizacion,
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
  // Anuncio de pedidos nuevos de otros empleados (región aria-live propia, aparte de la
  // de resultados) y aviso visible de un pedido que cambió por otro empleado.
  const [anuncioRemoto, setAnuncioRemoto] = useState('')
  const [avisoRemoto, setAvisoRemoto] = useState(null)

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
    setAvisoRemoto(null)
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
    // La sesión cambió mientras se guardaba: el pedido pudo guardarse, pero no es una
    // creación de la sesión actual. Se ignora en silencio (sin "registrado", sin foco, sin
    // avisos de pedido oculto) y no se presenta como fallo. Normalmente este componente ya
    // no existe (se vuelve a montar al cambiar de sesión); si siguiera montado, se cierra el
    // panel de la sesión anterior para no invitar a guardar de nuevo el mismo pedido.
    if (resultado.sesionCambiada) {
      if (montado.current) {
        setPanelAbierto(false)
        setPedidoEnEdicion(null)
      }
      return resultado
    }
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

  // ---------------------------------------------------------------------------
  // Cambios remotos (Realtime)
  // ---------------------------------------------------------------------------

  // Confirmación "Marcar preparado" de una fila que cambió por otro empleado (pasó a
  // preparado o dejó de verse en la lista filtrada): se cierra con un aviso. No se
  // toca si el pedido se está marcando desde aquí (el hook aplaza sus eventos). Se
  // ajusta durante el render, como listaCargada; el foco lo repone el efecto de abajo.
  if (confirmandoId && listaDisponible && !marcandoIds.has(confirmandoId)) {
    const pedidoConfirmando = pedidos.find((p) => p.id === confirmandoId)
    const visible = pedidosFiltrados.some((p) => p.id === confirmandoId)
    if (!pedidoConfirmando || pedidoConfirmando.estado !== 'pendiente' || !visible) {
      setConfirmandoId(null)
      setAvisoRemoto(textoCambioRemoto(pedidoConfirmando, visible, true))
    }
  }

  // Foco en una fila: se recuerda la fila enfocada y el orden de las filas visibles. Si
  // un evento remoto retira el elemento enfocado (el pedido sale de la lista filtrada o
  // pierde sus botones al pasar a preparado), el foco no debe caer en body.
  const focoFila = useRef(null)
  useEffect(() => {
    function alEnfocar(evento) {
      const elemento = evento.target
      const fila = elemento?.closest?.('tr[data-pedido-id]')
      if (!fila || !mainRef.current?.contains(fila)) {
        focoFila.current = null
        return
      }
      focoFila.current = {
        elemento,
        id: fila.dataset.pedidoId,
        enConfirmacion: Boolean(elemento.closest('[data-confirmacion-id]')),
        orden: [...mainRef.current.querySelectorAll('tr[data-pedido-id]')].map(
          (f) => f.dataset.pedidoId,
        ),
      }
    }
    // Si el empleado quita el foco a propósito (clic fuera), el elemento sigue en el DOM:
    // se olvida. Si el elemento se retira, queda desconectado y se conserva para repararlo.
    function alDesenfocar(evento) {
      const elemento = evento.target
      queueMicrotask(() => {
        if (focoFila.current?.elemento === elemento && elemento.isConnected) focoFila.current = null
      })
    }
    document.addEventListener('focusin', alEnfocar)
    document.addEventListener('focusout', alDesenfocar)
    return () => {
      document.removeEventListener('focusin', alEnfocar)
      document.removeEventListener('focusout', alDesenfocar)
    }
  }, [])

  // Se declara después del efecto de restauración del foco: si hay un destino pendiente
  // (creación, edición, marcado local), ese mecanismo actúa primero y este no interviene.
  useEffect(() => {
    const previo = focoFila.current
    if (!previo || previo.elemento.isConnected) return
    // Con el panel abierto, durante una recarga o con un destino pendiente se espera.
    if (panelAbierto || cargando || focoPendiente.current) return

    focoFila.current = null
    const activo = document.activeElement
    if (activo && activo !== document.body) return

    // Mismo pedido si su fila sigue en la lista; si no, la siguiente fila visible, la
    // anterior y, como último recurso, el título.
    const filas = [...(mainRef.current?.querySelectorAll('tr[data-pedido-id]') ?? [])]
    const presentes = new Set(filas.map((f) => f.dataset.pedidoId))
    const posicion = previo.orden.indexOf(previo.id)
    const candidatos = [
      previo.id,
      ...previo.orden.slice(posicion + 1),
      ...previo.orden.slice(0, Math.max(posicion, 0)).reverse(),
    ]
    const idDestino = candidatos.find((id) => presentes.has(id))
    const destino = filas.find((f) => f.dataset.pedidoId === idDestino) ?? tituloRef.current
    destino?.focus()

    const cambiado = pedidos.find((p) => p.id === previo.id)
    const visible = presentes.has(previo.id)
    const texto = textoCambioRemoto(cambiado, visible, previo.enConfirmacion)
    // El retiro del elemento enfocado solo se observa en el DOM, después del render.
    if (texto) setAvisoRemoto(texto)
  }, [panelAbierto, cargando, pedidos])

  // El aviso de cambio remoto se retira solo; una acción local también lo retira.
  useEffect(() => {
    if (!avisoRemoto) return undefined
    const temporizador = setTimeout(() => setAvisoRemoto(null), PAUSA_AVISO_REMOTO_MS)
    return () => clearTimeout(temporizador)
  }, [avisoRemoto])

  // Pedidos nuevos de otros empleados: un solo anuncio por tanda (una pausa corta agrupa
  // los que llegan casi a la vez) y luego se descartan de la cola del hook hasta la
  // secuencia mayor anunciada. El hook ya excluye los pedidos propios, la carga inicial
  // y los repetidos; aquí no se vuelve a anunciar nada que ya se haya descartado.
  const colaRemota = useRef({ lista: pedidosRemotosNuevos, omitidos: anunciosOmitidos })
  useEffect(() => {
    colaRemota.current = { lista: pedidosRemotosNuevos, omitidos: anunciosOmitidos }
  })
  useEffect(() => {
    if (pedidosRemotosNuevos.length === 0) return undefined
    const temporizador = setTimeout(() => {
      const { lista, omitidos } = colaRemota.current
      if (lista.length === 0) return
      setAnuncioRemoto(textoAnuncioPedidosRemotos(lista.map((a) => a.pedido), omitidos))
      descartarAnunciosHasta(lista[lista.length - 1].secuencia)
    }, PAUSA_ANUNCIO_REMOTOS_MS)
    return () => clearTimeout(temporizador)
  }, [pedidosRemotosNuevos, descartarAnunciosHasta])

  // La región vuelve a quedar vacía tras un tiempo, para que un texto idéntico en una
  // tanda posterior (p. ej. "4 pedidos nuevos.") se anuncie otra vez.
  useEffect(() => {
    if (!anuncioRemoto) return undefined
    const temporizador = setTimeout(() => setAnuncioRemoto(''), PAUSA_LIMPIAR_ANUNCIO_MS)
    return () => clearTimeout(temporizador)
  }, [anuncioRemoto])

  // Panel de edición abierto: si otro empleado lo marcó como preparado, no se puede
  // guardar (lo escrito se conserva hasta cerrar); si solo cambiaron sus datos, se avisa
  // sin tocar lo escrito. Se deriva de la lista en cada render: no hay estado que se
  // pueda quedar desactualizado.
  const vigenteEnEdicion =
    panelAbierto && pedidoEnEdicion ? pedidos.find((p) => p.id === pedidoEnEdicion.id) : null
  const edicionBloqueada = Boolean(vigenteEnEdicion && vigenteEnEdicion.estado !== 'pendiente')
  let avisoEdicion = null
  if (edicionBloqueada) {
    avisoEdicion =
      'Este pedido fue marcado como preparado por otro empleado. Ya no se puede guardar; ' +
      'lo que escribiste se conserva hasta que cierres este panel.'
  } else if (vigenteEnEdicion && datosDistintos(pedidoEnEdicion, vigenteEnEdicion)) {
    avisoEdicion =
      'Otro empleado modificó este pedido mientras lo editabas. Lo que escribiste no se ha ' +
      'cambiado; si guardas, se reemplazarán sus cambios.'
  }

  function reintentarSincronizacion() {
    // El botón desaparece al empezar a actualizar: el foco pasa al título para no caer en body.
    tituloRef.current?.focus()
    reintentarResincronizacion()
  }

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

        <EstadoConexion
          desconectado={desconectado}
          vistaActualizada={vistaActualizada}
          errorResincronizacion={errorResincronizacion}
          onReintentar={reintentarSincronizacion}
        />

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

        {/* Pedidos nuevos de otros empleados: región propia (no se mezcla con la de
            resultados ni con los mensajes de confirmación), siempre montada y sin role. */}
        <p
          aria-live="polite"
          aria-atomic="true"
          data-anuncio-pedidos-remotos
          className="sr-only"
        >
          {anuncioRemoto}
        </p>

        {/* Versión visible del mismo anuncio (mismo texto, misma agrupación y misma duración).
            Oculta a las tecnologías de apoyo: las anuncia la región anterior. Sin role,
            sin aria-live, sin foco ni controles. Se muestra mientras haya texto, aunque la
            lista no esté visible; el hook solo genera anuncios tras la primera sincronización. */}
        {anuncioRemoto && (
          <p
            aria-hidden="true"
            data-aviso-pedidos-remotos
            className="mb-4 break-words rounded-md border border-carni-carbon/30 bg-white px-3 py-2 text-sm font-medium text-carni-carbon"
          >
            {anuncioRemoto}
          </p>
        )}

        {avisoRemoto && (
          <p
            role="status"
            data-aviso-remoto
            className="mb-4 rounded-md border border-carni-carbon/30 bg-white px-3 py-2 text-sm font-medium text-carni-carbon"
          >
            {avisoRemoto}
          </p>
        )}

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
          avisoRemoto={avisoEdicion}
          edicionBloqueada={edicionBloqueada}
        />
      )}
    </div>
  )
}
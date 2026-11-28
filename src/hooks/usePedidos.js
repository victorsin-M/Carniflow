import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from './useAuth.js'
import {
  createPedido,
  getPedidos,
  marcarPedidoPreparado,
  obtenerNegocioDelEmpleado,
  suscribirPedidos,
  updatePedido,
} from '../services/pedidosService.js'
import {
  FILTRO_TODOS,
  FILTRO_ZONA_TODAS,
  esClaveZonaValida,
  esFiltroEstadoValido,
  filtrarPedidos,
  limitarConsulta,
  zonasDisponibles,
} from '../utils/filtrosPedido.js'

// Lista vacía compartida (sin sesión, cargando por primera vez o con error):
// misma referencia en cada render para que pedidosFiltrados no se recalcule.
const SIN_PEDIDOS = Object.freeze([])

// Espera para agrupar solicitudes de resincronización (antirrebote).
export const ESPERA_RESINCRONIZACION_MS = 300
// Esperas (crecientes) antes de cada reintento de una resincronización fallida. Hay
// un reintento por elemento: tras el fallo inicial y 3 reintentos fallidos se
// rinde y se expone errorResincronizacion.
export const ESPERAS_REINTENTO_MS = Object.freeze([1000, 2000, 4000])
// Máximo de anuncios de pedidos remotos que se conservan sin descartar.
export const MAX_ANUNCIOS_REMOTOS = 20

const SIN_ANUNCIOS = Object.freeze([])

// Estado compartido por las consultas y las operaciones de UNA sesión (se crea de
// nuevo en cada inicio o cierre de sesión, aunque sea el mismo usuario). Vive en un
// ref: no provoca renders.
//   registro: cambios (eventos y resultados locales) hechos mientras hay alguna
//             consulta en vuelo, para reaplicarlos sobre su respuesta.
//   seq / aplicada: número de la última consulta iniciada y de la última cuya
//             respuesta se aplicó; una respuesta anterior a la aplicada se descarta.
//   aplazados: ids con eventos aplazados (o con la versión local conservada) por
//             tener una operación en curso; se reconcilian al terminar.
function nuevoSincro() {
  return {
    n: 0,
    registro: [],
    consultas: 0,
    seq: 0,
    aplicada: 0,
    aplazados: new Set(),
    anunciados: new Set(),
    locales: new Set(),
    secuenciaAnuncio: 0,
  }
}

function abrirConsulta(s) {
  s.seq += 1
  s.consultas += 1
  return { seq: s.seq, desde: s.n }
}

// Cierra una consulta: devuelve si su respuesta ya es antigua y los cambios que
// ocurrieron después de iniciarla.
function cerrarConsulta(s, consulta) {
  s.consultas -= 1
  const posteriores = s.registro.filter((c) => c.n > consulta.desde).map((c) => c.pedido)
  if (s.consultas <= 0) s.registro = []
  return { obsoleta: consulta.seq < s.aplicada, posteriores }
}

function anotarCambio(s, pedido) {
  if (s.consultas <= 0) return
  s.n += 1
  s.registro.push({ n: s.n, pedido })
}

// Respuesta de una consulta + versión local de los pedidos con una operación en
// curso (no se pisan) + cambios posteriores al inicio de la consulta.
function combinar(respuesta, locales, bloqueados, posteriores) {
  let lista = respuesta
  for (const id of bloqueados) {
    const local = locales.find((p) => p.id === id)
    if (local) lista = upsertPedido(lista, local)
  }
  return posteriores.reduce(upsertPedido, lista)
}

// Reemplaza el pedido con el mismo id en su posición o, si no existe, lo inserta
// según fechaHora (más reciente primero) sin reordenar el resto de la lista.
function upsertPedido(lista, pedido) {
  const indice = lista.findIndex((p) => p.id === pedido.id)
  if (indice >= 0) return lista.map((p, i) => (i === indice ? pedido : p))
  const instante = Date.parse(pedido.fechaHora)
  const destino = lista.findIndex((p) => Date.parse(p.fechaHora) < instante)
  const posicion = destino === -1 ? lista.length : destino
  return [...lista.slice(0, posicion), pedido, ...lista.slice(posicion)]
}

const MENSAJE_RESINCRONIZACION =
  'No se pudo actualizar la lista de pedidos. Los datos pueden no estar al día.'

export const MENSAJE_CREACION_NO_DISPONIBLE =
  'No se puede registrar el pedido en este momento. Actualiza la lista e intenta de nuevo.'

// Mensajes de edición propios del hook (validaciones locales antes de llamar
// al servidor). Los errores del servidor ya llegan traducidos por el servicio.
export const MENSAJES_EDICION_HOOK = {
  noDisponible:
    'No se puede modificar el pedido en este momento. Actualiza la lista e intenta de nuevo.',
  pedidoNoEncontrado: 'Este pedido ya no está disponible. Revisa la lista de pedidos.',
  pedidoNoEditable: 'Este pedido ya no está pendiente y no se puede editar.',
  enCurso: 'Ya se están guardando los cambios de este pedido. Espera a que termine.',
  operacionEnCurso:
    'Este pedido se está marcando como preparado. Espera a que termine antes de editarlo.',
  sesionCambiada:
    'La sesión cambió mientras se guardaban los cambios. Revisa la lista de pedidos.',
  sinConfirmacion:
    'El servidor no confirmó los cambios del pedido. Revisa el pedido antes de volver a intentarlo.',
}

// Mensajes de "marcar preparado" propios del hook (validaciones locales antes de
// llamar al servidor). Los errores del servidor ya llegan traducidos por el servicio.
export const MENSAJES_PREPARADO_HOOK = {
  noDisponible:
    'No se puede marcar el pedido como preparado en este momento. Actualiza la lista e intenta de nuevo.',
  pedidoNoEncontrado: 'Este pedido ya no está disponible. Revisa la lista de pedidos.',
  yaPreparado: 'Este pedido ya está preparado.',
  enCurso: 'Ya se está marcando este pedido como preparado. Espera a que termine.',
  operacionEnCurso:
    'Se están guardando cambios de este pedido. Espera a que termine antes de marcarlo como preparado.',
  sesionCambiada:
    'La sesión cambió mientras se marcaba el pedido como preparado. Revisa la lista de pedidos.',
  sinConfirmacion:
    'El servidor no confirmó que el pedido se marcara como preparado. Revisa la lista de pedidos antes de volver a intentarlo.',
}

/**
 * Hook central de pedidos.
 * Implementado: carga inicial y desconectado (6.1), creación (6.3), edición y marcar
 * preparado (6.4), filtros por estado y por zona y búsqueda por nombre o folio (6.2),
 * y sincronización Realtime (6.5): suscripción, resincronización silenciosa con
 * reintentos, eventos aplazados y cola de anuncios de pedidos nuevos remotos.
 *
 * Garantías:
 *   - Sin sesión no se consulta nada y no se devuelven datos.
 *   - El resultado queda ligado a la sesión que lo pidió (generación de sesión, que
 *     cambia en cada cierre e inicio de sesión, aunque sea el mismo usuario): las
 *     respuestas tardías de una sesión anterior se descartan.
 *   - Los eventos Realtime y resultados locales que llegan mientras hay una consulta
 *     (recarga o resincronización) en vuelo se reaplican sobre su respuesta, y una
 *     respuesta no pisa un pedido con una operación en curso ni a otra consulta posterior.
 *   - El negocio_id es interno: no se expone a los componentes.
 */
export function usePedidos() {
  const { empleado, sesionActiva } = useAuth()
  const idUsuario = sesionActiva ? (empleado?.id ?? null) : null

  // Generación de sesión: cambia en cada cierre e inicio de sesión (también al volver
  // a entrar con el mismo usuario). Se actualiza durante el render, solo cuando la
  // identidad cambia, para que nada de la sesión anterior se vea ni un render.
  const [identidad, setIdentidad] = useState({ usuario: idUsuario, generacion: 0 })
  let generacion = identidad.generacion
  if (identidad.usuario !== idUsuario) {
    generacion += 1
    setIdentidad({ usuario: idUsuario, generacion })
  }

  const [intento, setIntento] = useState(0)
  // { usuario, generacion, intento, negocioId, pedidos, errorCarga, sinNegocio }
  const [resultado, setResultado] = useState(null)

  // Generación vigente y estado compartido de la sesión, para las funciones
  // asíncronas: una operación compara la generación con la que empezó.
  const generacionVigente = useRef(generacion)
  const sincro = useRef(nuevoSincro())
  useEffect(() => {
    generacionVigente.current = generacion
    sincro.current = nuevoSincro()
  }, [generacion])

  // Candado compartido por pedido entre editar y marcar preparado:
  // id → 'editar' | 'marcar'. Evita envíos duplicados y que ambas operaciones
  // se ejecuten a la vez sobre el mismo pedido.
  const operacionesEnCurso = useRef(new Map())
  // Puente entre las operaciones locales y la suscripción vigente (o null).
  const control = useRef(null)

  // Carga inicial y recargas. Es una consulta más para el registro de cambios: los
  // eventos Realtime y los resultados locales que llegan mientras está en vuelo se
  // reaplican sobre su respuesta, y la respuesta no pisa pedidos con operación en curso.
  useEffect(() => {
    if (!idUsuario) return undefined

    let vigente = true
    const s = sincro.current
    const consulta = abrirConsulta(s)
    let cerrada = false
    const cerrar = () => {
      if (cerrada) return { obsoleta: false, posteriores: [] }
      cerrada = true
      return cerrarConsulta(s, consulta)
    }
    const guardar = (datos) => {
      if (vigente) setResultado({ usuario: idUsuario, generacion, intento, ...datos })
    }

    async function cargar() {
      const negocio = await obtenerNegocioDelEmpleado()
      if (!vigente) return

      if (negocio.error) {
        cerrar()
        guardar({ negocioId: null, pedidos: [], errorCarga: negocio.error, sinNegocio: false })
        return
      }
      if (!negocio.data) {
        cerrar()
        guardar({ negocioId: null, pedidos: [], errorCarga: null, sinNegocio: true })
        return
      }

      const negocioId = negocio.data
      const lista = await getPedidos(negocioId)
      if (!vigente) return

      const { obsoleta, posteriores } = cerrar()
      if (lista.error) {
        guardar({ negocioId, pedidos: [], errorCarga: lista.error, sinNegocio: false })
        return
      }

      if (!obsoleta) s.aplicada = consulta.seq
      const bloqueados = [...operacionesEnCurso.current.keys()]
      bloqueados.forEach((id) => s.aplazados.add(id))
      setResultado((previo) => {
        const mismo = previo && previo.generacion === generacion && previo.negocioId === negocioId
        // Una consulta posterior ya se aplicó: se conserva su lista y solo se
        // marca esta recarga como terminada.
        if (obsoleta && mismo) return { ...previo, intento, errorCarga: null, sinNegocio: false }
        return {
          usuario: idUsuario,
          generacion,
          intento,
          negocioId,
          pedidos: combinar(lista.data, mismo ? previo.pedidos : SIN_PEDIDOS, bloqueados, posteriores),
          errorCarga: null,
          sinNegocio: false,
        }
      })
      control.current?.recargaTerminada(obsoleta ? 0 : posteriores.length)
    }

    cargar()
    return () => {
      vigente = false
      cerrar()
    }
  }, [idUsuario, intento, generacion])

  const recargar = useCallback(() => setIntento((n) => n + 1), [])

  // Usuario vigente, para los filtros de la vista.
  const usuarioVigente = useRef(idUsuario)
  useEffect(() => {
    usuarioVigente.current = idUsuario
  }, [idUsuario])

  // Filtro por estado: '' (Todos), 'pendiente' o 'preparado'. Es solo de la vista:
  // cambiarlo no consulta Supabase y no afecta a las operaciones, que siempre
  // trabajan sobre la lista completa.
  //
  // El filtro queda ligado al usuario que lo eligió, igual que la lista. Si cambia
  // la identidad (otro usuario, cierre de sesión), filtroEstado vale Todos en ese
  // mismo render, sin actualizar estado durante el render. Así nunca se aplica el
  // filtro de una sesión a otra, aunque el hook siga montado.
  const [filtro, setFiltro] = useState(() => ({ usuario: idUsuario, valor: FILTRO_TODOS }))
  const filtroEstado = filtro.usuario === idUsuario ? filtro.valor : FILTRO_TODOS

  // Búsqueda por nombre del cliente o folio. Mismo patrón que el filtro: es solo de
  // la vista, no consulta Supabase y queda ligada al usuario (otro usuario o un
  // cierre de sesión ven '' en ese mismo render). Se guarda el texto tal como se
  // escribió; la normalización (mayúsculas, tildes, espacios) solo se aplica al
  // comparar, dentro de filtrarPorBusqueda.
  const [busqueda, setBusqueda] = useState(() => ({ usuario: idUsuario, valor: '' }))
  const textoBusqueda = busqueda.usuario === idUsuario ? busqueda.valor : ''

  // Filtro por zona. Mismo patrón: solo de la vista, ligado al usuario ('' = Todas en
  // el mismo render si cambia la identidad). Se guarda la clave y la etiqueta con la
  // que se eligió, para poder mostrar la zona aunque ya no tenga pedidos.
  const [zona, setZona] = useState(() => ({ usuario: idUsuario, clave: FILTRO_ZONA_TODAS, etiqueta: '' }))
  const zonaVigente = zona.usuario === idUsuario ? zona : null
  const filtroZona = zonaVigente?.clave ?? FILTRO_ZONA_TODAS
  // Zonas del render anterior, para tomar la etiqueta al elegir una (solo se lee en
  // el manejador del evento).
  const zonasRef = useRef([])

  // Tras un cambio de identidad se descarta el filtro guardado. Sin esto, cerrar
  // sesión y volver a entrar con el mismo usuario recuperaría el filtro anterior.
  // Las recargas del mismo usuario no cambian idUsuario y conservan el filtro.
  // La corrección no depende de este efecto (filtroEstado ya vale Todos en el render
  // del cambio); solo limpia el valor guardado. Cuesta un render extra al cambiar
  // de identidad. No se puede hacer en el render (sin actualizar estado ahí) ni
  // con un ref (no se leen durante el render).
  // La búsqueda y la zona se limpian en este mismo efecto, por el mismo motivo. La regla
  // react-hooks/set-state-in-effect solo marca el primer setState del efecto, así que
  // una sola excepción cubre los tres.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- limpieza tras cambio de identidad
    setFiltro((previo) =>
      previo.usuario === idUsuario ? previo : { usuario: idUsuario, valor: FILTRO_TODOS },
    )
    setBusqueda((previo) =>
      previo.usuario === idUsuario ? previo : { usuario: idUsuario, valor: '' },
    )
    setZona((previo) =>
      previo.usuario === idUsuario
        ? previo
        : { usuario: idUsuario, clave: FILTRO_ZONA_TODAS, etiqueta: '' },
    )
  }, [idUsuario])

  // Función estable; los valores no válidos se ignoran y el filtro no cambia.
  // Se llama desde manejadores de eventos, cuando usuarioVigente ya está al día.
  // Si se usara antes de que se actualice, el filtro quedaría asociado al usuario
  // anterior y se descartaría: nunca se aplica a otra sesión.
  const setFiltroEstado = useCallback((valor) => {
    if (!esFiltroEstadoValido(valor)) return
    const usuario = usuarioVigente.current
    setFiltro({ usuario, valor })
  }, [])

  // Función estable. limitarConsulta recorta a 50 unidades UTF-16 sin partir un
  // emoji y convierte cualquier valor no textual en '' (búsqueda vacía). Si el
  // texto no cambia se conserva el mismo estado, así que la vista no se recalcula.
  const setTextoBusqueda = useCallback((valor) => {
    const usuario = usuarioVigente.current
    const texto = limitarConsulta(valor)
    setBusqueda((previo) =>
      previo.usuario === usuario && previo.valor === texto ? previo : { usuario, valor: texto },
    )
  }, [])

  // Función estable. Solo acepta claves válidas de zonasDisponibles ('' = Todas,
  // 'tienda' o 'zona:...'); cualquier otro valor se ignora y no cambia ningún filtro.
  // La etiqueta se toma de las zonas actuales; si la clave no está entre ellas, queda
  // vacía y la interfaz usa la clave como respaldo.
  const setFiltroZona = useCallback((clave) => {
    if (!esClaveZonaValida(clave)) return
    const usuario = usuarioVigente.current
    const etiqueta = zonasRef.current.find((z) => z.clave === clave)?.etiqueta ?? ''
    setZona((previo) =>
      previo.usuario === usuario && previo.clave === clave && previo.etiqueta === etiqueta
        ? previo
        : { usuario, clave, etiqueta },
    )
  }, [])

  // Solo se usan datos del usuario actual; cualquier otro resultado se ignora.
  const actual =
    idUsuario && resultado?.usuario === idUsuario && resultado.generacion === generacion
      ? resultado
      : null
  const cargando = Boolean(idUsuario) && (!actual || actual.intento !== intento)
  const negocioId = actual?.negocioId ?? null
  const puedeCrear = Boolean(
    idUsuario && actual && !cargando && !actual.errorCarga && !actual.sinNegocio && negocioId,
  )

  // Lista completa, en el orden del servidor y de las operaciones locales.
  const pedidos = actual?.pedidos ?? SIN_PEDIDOS
  // Zonas presentes en la lista completa (no en la vista), una por clave.
  const zonas = useMemo(() => zonasDisponibles(pedidos), [pedidos])
  useEffect(() => {
    zonasRef.current = zonas
  }, [zonas])
  // Etiqueta de la zona elegida: la actual si sigue disponible (grafía del pedido
  // más reciente) o la guardada al elegirla si ya no tiene pedidos. '' con Todas.
  const etiquetaZona =
    filtroZona === FILTRO_ZONA_TODAS
      ? ''
      : (zonas.find((z) => z.clave === filtroZona)?.etiqueta ?? zonaVigente?.etiqueta ?? '')

  // ---------------------------------------------------------------------------
  // Realtime (6.5). Todo el estado propio de una suscripción (consulta en vuelo,
  // antirrebote, reintentos, creaciones en curso) vive dentro del efecto; el que
  // comparten las consultas y las operaciones de la sesión (registro de cambios,
  // aplazados, anuncios ya hechos) vive en `sincro`. Ambos son de una sola sesión:
  // al cerrar sesión o cambiar de usuario se descartan, aunque el usuario sea el mismo.
  // ---------------------------------------------------------------------------
  const negocioSuscrito = actual && !actual.errorCarga && !actual.sinNegocio ? negocioId : null
  const claveSesion =
    idUsuario && negocioSuscrito ? `${generacion}|${idUsuario}|${negocioSuscrito}` : null

  // Estado de conexión y de la vista, ligado a la sesión (clave): otra sesión ve el
  // estado inicial en ese mismo render. vista: 'pendiente' (falta sincronizar o hay
  // algo pendiente), 'actualizada' o 'error' (reintentos agotados).
  const [conexion, setConexion] = useState({
    clave: null,
    desconectado: false,
    vista: 'pendiente',
    errorSync: null,
  })
  const conexionActual = conexion.clave === claveSesion ? conexion : null
  // Pedidos nuevos creados por otras sesiones, pendientes de anunciar (los últimos
  // MAX_ANUNCIOS_REMOTOS). secuencia crece con cada anuncio y un mismo id se anuncia
  // una sola vez por sesión.
  // omitidos: anuncios que salieron de la cola por el límite antes de consumirse (son
  // siempre más antiguos que los de la lista); así la interfaz puede decir el total real.
  const [anuncios, setAnuncios] = useState({ clave: null, lista: SIN_ANUNCIOS, omitidos: 0 })

  // Espejo de la lista para decidir si un id es conocido dentro de los callbacks.
  const listaRef = useRef(SIN_PEDIDOS)
  useEffect(() => {
    listaRef.current = pedidos
  }, [pedidos])

  // `ctl` es el control de la suscripción con la que empezó la operación (o null).
  const liberarOperacion = useCallback((id, ctl) => {
    operacionesEnCurso.current.delete(id)
    ctl?.alTerminarOperacion(id)
  }, [])

  useEffect(() => {
    if (!claveSesion) return undefined

    const negocio = negocioSuscrito
    const sesion = generacion
    const s = sincro.current
    let vigente = true
    let enVuelo = false
    let pendiente = false
    let temporizador = null
    let temporizadorReintento = null
    // Reintentos ya programados del ciclo actual y resultado visible.
    let intentos = 0
    let agotado = false
    let errorSync = null
    let conectado = false
    // Detección complementaria: el aviso de desconexión es la suma de la pérdida del
    // canal Realtime (canalCaido, la señal original) y de que el navegador indique
    // que no hay red (navegadorSinRed, `navigator.onLine === false`). Sin `navigator`
    // se asume que hay red.
    let canalCaido = false
    let navegadorSinRed = typeof navigator !== 'undefined' && navigator.onLine === false
    let sincronizada = false
    let primeraSincronizacion = false
    // INSERT remoto llegado mientras se guardaba un pedido local, que podría ser ese
    // mismo: se retiene hasta que termina la creación.
    const dudosos = new Map()
    let creacionesEnCurso = 0

    const actualizarConexion = (parcial) =>
      setConexion((previo) => {
        const base =
          previo.clave === claveSesion
            ? previo
            : { clave: claveSesion, desconectado: false, vista: 'pendiente', errorSync: null }
        const igual = Object.keys(parcial).every((k) => base[k] === parcial[k])
        return igual && base === previo ? previo : { ...base, ...parcial }
      })

    const hayPendiente = () =>
      enVuelo ||
      pendiente ||
      temporizador !== null ||
      temporizadorReintento !== null ||
      s.aplazados.size > 0

    // Publica el estado de la vista: actualizada solo con canal conectado, navegador
    // con red, última sincronización correcta y nada pendiente (consulta en vuelo,
    // solicitud agrupada, antirrebote, reintento programado o eventos aplazados).
    // `desconectado` combina el canal y el navegador.
    function refrescar(parcial = {}) {
      const vista = agotado
        ? 'error'
        : conectado && !navegadorSinRed && sincronizada && !hayPendiente()
          ? 'actualizada'
          : 'pendiente'
      actualizarConexion({
        vista,
        errorSync,
        desconectado: canalCaido || navegadorSinRed,
        ...parcial,
      })
    }

    const aplicar = (pedido) =>
      setResultado((previo) =>
        previo && previo.generacion === sesion && previo.negocioId === negocio
          ? { ...previo, pedidos: upsertPedido(previo.pedidos, pedido) }
          : previo,
      )

    function anunciar(pedido) {
      if (s.anunciados.has(pedido.id) || s.locales.has(pedido.id)) return
      s.anunciados.add(pedido.id)
      s.secuenciaAnuncio += 1
      const secuencia = s.secuenciaAnuncio
      setAnuncios((previo) => {
        const base = previo.clave === claveSesion ? previo : { lista: SIN_ANUNCIOS, omitidos: 0 }
        const lista = [...base.lista, { secuencia, pedido }]
        const exceso = Math.max(0, lista.length - MAX_ANUNCIOS_REMOTOS)
        return {
          clave: claveSesion,
          lista: exceso > 0 ? lista.slice(exceso) : lista,
          omitidos: base.omitidos + exceso,
        }
      })
    }

    async function resincronizar() {
      enVuelo = true
      pendiente = false
      const consulta = abrirConsulta(s)
      refrescar()
      let respuesta
      try {
        respuesta = await getPedidos(negocio)
      } catch {
        respuesta = { data: null, error: MENSAJE_RESINCRONIZACION }
      }
      enVuelo = false
      const { obsoleta, posteriores } = cerrarConsulta(s, consulta)
      if (!vigente) return

      // Otra consulta posterior (una recarga) ya se aplicó: esta respuesta es
      // antigua y no se usa, ni para aplicarla ni para reintentar.
      if (obsoleta) {
        if (pendiente) solicitar(true)
        else refrescar()
        return
      }

      if (respuesta.error || !Array.isArray(respuesta.data)) {
        // La lista actual se conserva; solo se informa de que la vista puede estar vieja.
        sincronizada = false
        // Sin red en el navegador el fallo es esperable: no consume reintentos ni
        // muestra el error final; queda pendiente para cuando vuelva la red.
        if (navegadorSinRed) {
          pendiente = true
          refrescar()
          return
        }
        if (pendiente) {
          solicitar(true)
          return
        }
        if (intentos < ESPERAS_REINTENTO_MS.length) {
          const espera = ESPERAS_REINTENTO_MS[intentos]
          intentos += 1
          temporizadorReintento = setTimeout(() => {
            temporizadorReintento = null
            solicitar(true, true)
          }, espera)
          refrescar()
        } else {
          agotado = true
          errorSync = respuesta.error || MENSAJE_RESINCRONIZACION
          refrescar()
        }
        return
      }

      // Los pedidos con una operación local en curso conservan su versión local (la
      // operación decide su resultado) y se reconcilian al terminar. Un cambio
      // posterior al inicio de la consulta puede ser más nuevo que la respuesta: se
      // reaplica encima y se programa otra consulta para converger.
      s.aplicada = consulta.seq
      const bloqueados = [...operacionesEnCurso.current.keys()]
      bloqueados.forEach((id) => s.aplazados.add(id))
      setResultado((previo) =>
        previo && previo.generacion === sesion && previo.negocioId === negocio
          ? {
              ...previo,
              pedidos: combinar(respuesta.data, previo.pedidos, bloqueados, posteriores),
            }
          : previo,
      )
      if (posteriores.length > 0) pendiente = true
      sincronizada = true
      primeraSincronizacion = true
      intentos = 0
      agotado = false
      errorSync = null
      if (pendiente) solicitar(true)
      else refrescar()
    }

    // Agrupa solicitudes: una consulta en vuelo como máximo y, si llegan más mientras
    // tanto, una sola posterior. Sin consulta en vuelo, espera el antirrebote salvo
    // que sea inmediata (conexión o reconexión). Una solicitud que no es un reintento
    // inicia un ciclo nuevo de reintentos; si ya hay un reintento programado, este
    // la cubre (salvo que sea inmediata: entonces lo sustituye).
    function solicitar(inmediata = false, reintento = false) {
      if (!vigente) return
      // Sin red en el navegador no se consulta ni se reintenta: la solicitud queda
      // pendiente y se atiende al volver la red (alVolverRed).
      if (navegadorSinRed) {
        pendiente = true
        refrescar()
        return
      }
      if (!reintento) {
        if (temporizadorReintento !== null) {
          if (!inmediata) return
          clearTimeout(temporizadorReintento)
          temporizadorReintento = null
        }
        intentos = 0
        agotado = false
      }
      if (enVuelo) {
        pendiente = true
        refrescar()
        return
      }
      if (inmediata) {
        clearTimeout(temporizador)
        temporizador = null
        resincronizar()
        return
      }
      if (temporizador !== null) return
      temporizador = setTimeout(() => {
        temporizador = null
        resincronizar()
      }, ESPERA_RESINCRONIZACION_MS)
      refrescar()
    }

    function recibir(tipo, pedido) {
      if (!vigente) return
      // Un pedido con una operación local en curso no se toca: se aplaza y, al
      // terminar la operación, se resincroniza.
      if (operacionesEnCurso.current.has(pedido.id)) {
        s.aplazados.add(pedido.id)
        refrescar()
        return
      }
      const conocido = listaRef.current.some((p) => p.id === pedido.id)
      if (tipo === 'UPDATE' && !conocido) {
        solicitar()
        return
      }
      anotarCambio(s, pedido)
      aplicar(pedido)
      if (tipo === 'INSERT' && !conocido && primeraSincronizacion) {
        if (creacionesEnCurso > 0) dudosos.set(pedido.id, pedido)
        else anunciar(pedido)
      }
    }

    control.current = {
      alTerminarOperacion(id) {
        if (!vigente) return
        if (s.aplazados.delete(id)) solicitar()
        refrescar()
      },
      // Una recarga completa terminó bien; `cambios` son los cambios posteriores a su
      // inicio que se reaplicaron sobre su respuesta (y piden otra consulta).
      recargaTerminada(cambios) {
        if (!vigente) return
        clearTimeout(temporizadorReintento)
        temporizadorReintento = null
        intentos = 0
        agotado = false
        errorSync = null
        sincronizada = true
        primeraSincronizacion = true
        if (cambios > 0) pendiente = true
        if (pendiente) solicitar(true)
        else refrescar()
      },
      // "Reintentar" tras agotar los reintentos: nueva resincronización inmediata,
      // sin `cargando` (la lista sigue visible) y con un ciclo de reintentos nuevo.
      reintentar() {
        if (!vigente) return
        errorSync = null
        solicitar(true)
      },
      inicioCreacion() {
        creacionesEnCurso += 1
      },
      finCreacion(id) {
        if (!vigente) return
        creacionesEnCurso = Math.max(0, creacionesEnCurso - 1)
        if (id) {
          s.locales.add(id)
          dudosos.delete(id)
        }
        if (creacionesEnCurso === 0) {
          dudosos.forEach((p) => anunciar(p))
          dudosos.clear()
        }
      },
    }

    // El navegador indica que perdió la red: aviso inmediato, sin esperar al canal.
    // Se cancelan el antirrebote y el reintento programados, que quedan como una
    // solicitud pendiente. Una consulta en vuelo puede terminar (ver resincronizar).
    function alPerderRed() {
      if (!vigente) return
      navegadorSinRed = true
      if (temporizador !== null || temporizadorReintento !== null) pendiente = true
      clearTimeout(temporizador)
      temporizador = null
      clearTimeout(temporizadorReintento)
      temporizadorReintento = null
      refrescar()
    }

    // El navegador indica que volvió la red: se quita la marca y se pide una
    // resincronización silenciosa agrupada (con antirrebote, para que coincida con la
    // del canal si este también se reconecta). Esto no da la conexión por recuperada:
    // eso exige canal conectado y la resincronización terminada bien (refrescar).
    function alVolverRed() {
      if (!vigente) return
      navegadorSinRed = false
      solicitar()
      refrescar()
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('offline', alPerderRed)
      window.addEventListener('online', alVolverRed)
    }
    // Aviso inicial si el navegador ya no tiene red al empezar la suscripción.
    if (navegadorSinRed) refrescar()

    let cancelar
    try {
      cancelar = suscribirPedidos(negocio, {
        onInsert: (pedido) => recibir('INSERT', pedido),
        onUpdate: (pedido) => recibir('UPDATE', pedido),
        onEstado: (estado) => {
          if (!vigente) return
          if (estado?.estado === 'conectado') {
            conectado = true
            canalCaido = false
            refrescar()
            solicitar(true)
          } else if (estado?.estado === 'desconectado') {
            conectado = false
            canalCaido = true
            refrescar()
          }
        },
      })
    } catch {
      cancelar = undefined
    }

    return () => {
      vigente = false
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', alPerderRed)
        window.removeEventListener('online', alVolverRed)
      }
      clearTimeout(temporizador)
      clearTimeout(temporizadorReintento)
      control.current = null
      try {
        Promise.resolve(cancelar?.()).catch(() => {})
      } catch {
        // cancelar no debería lanzar; la limpieza nunca debe romper el desmontaje.
      }
    }
  }, [claveSesion, idUsuario, negocioSuscrito, generacion])

  const descartarAnunciosHasta = useCallback((secuencia) => {
    setAnuncios((previo) => {
      const resto = previo.lista.filter((a) => a.secuencia > secuencia)
      // Los omitidos son más antiguos que toda la lista: quedan cubiertos cuando se
      // descarta al menos hasta el primer anuncio que se conserva.
      const cubreOmitidos =
        previo.omitidos > 0 &&
        (previo.lista.length === 0 || secuencia >= previo.lista[0].secuencia)
      const omitidos = cubreOmitidos ? 0 : previo.omitidos
      if (resto.length === previo.lista.length && omitidos === previo.omitidos) return previo
      return { ...previo, lista: resto, omitidos }
    })
  }, [])

  // Nueva resincronización a petición (botón "Reintentar" tras agotar los reintentos
  // automáticos). Sin suscripción vigente no hay nada que resincronizar: recarga.
  const reintentarResincronizacion = useCallback(() => {
    if (control.current) control.current.reintentar()
    else recargar()
  }, [recargar])

  const desconectado = conexionActual?.desconectado ?? false
  const vistaActualizada =
    Boolean(conexionActual) && !desconectado && !cargando && conexionActual.vista === 'actualizada'
  const errorResincronizacion = conexionActual?.errorSync ?? null
  const pedidosRemotosNuevos = anuncios.clave === claveSesion ? anuncios.lista : SIN_ANUNCIOS
  const anunciosOmitidos = anuncios.clave === claveSesion ? anuncios.omitidos : 0

  // Vista filtrada: subsecuencia de pedidos en el mismo orden (zona, estado y búsqueda
  // en cualquier orden dan lo mismo). Sin filtros activos es la misma lista.
  const pedidosFiltrados = useMemo(
    () => filtrarPedidos(pedidos, { zona: filtroZona, estado: filtroEstado, busqueda: textoBusqueda }),
    [pedidos, filtroZona, filtroEstado, textoBusqueda],
  )

  /**
   * Registra un pedido mediante crear_pedido y lo agrega al inicio de la lista
   * sin recargar la página.
   * @returns {Promise<{ ok: true, pedido: object } | { ok: false, error: string }>}
   */
  const crearPedido = useCallback(
    async (datos) => {
      if (!puedeCrear) return { ok: false, error: MENSAJE_CREACION_NO_DISPONIBLE }

      const sesion = generacion
      const s = sincro.current
      const ctl = control.current
      ctl?.inicioCreacion()
      let respuesta
      try {
        respuesta = await createPedido(negocioId, datos)
      } finally {
        ctl?.finCreacion(respuesta?.data?.id)
      }

      // La sesión cambió o se cerró: no se toca la lista, el registro ni se recarga
      // (aunque sea el mismo usuario). Un éxito se marca con `sesionCambiada` y sin
      // pedido: pudo guardarse en el servidor, pero no es una creación de la sesión
      // actual y la interfaz no debe presentarla como propia ni como fallida.
      if (generacionVigente.current !== sesion) {
        return respuesta.error
          ? { ok: false, error: respuesta.error }
          : { ok: true, sesionCambiada: true }
      }

      if (respuesta.error) {
        // Si el pedido pudo haberse guardado (p. ej. se perdió la respuesta),
        // se recarga la lista para que el empleado lo compruebe antes de reintentar.
        if (respuesta.incierto) recargar()
        return { ok: false, error: respuesta.error }
      }

      const nuevo = respuesta.data
      anotarCambio(s, nuevo)
      setResultado((previo) =>
        previo && previo.generacion === sesion && previo.negocioId === negocioId
          ? { ...previo, pedidos: [nuevo, ...previo.pedidos.filter((p) => p.id !== nuevo.id)] }
          : previo,
      )
      return { ok: true, pedido: nuevo }
    },
    [puedeCrear, generacion, negocioId, recargar],
  )

  /**
   * Modifica un pedido pendiente mediante editar_pedido y lo reemplaza en la
   * lista local, en la misma posición, sin recargar la página.
   *
   * - No llama al servidor si la lista no está disponible, si el pedido no está
   *   en la lista, si ya no está pendiente o si ya hay una edición en curso.
   * - Si la sesión cambió durante la operación, no modifica la lista.
   * - Si el resultado es incierto o el servidor indica que la lista está
   *   desactualizada, recarga la lista para que el empleado la revise.
   *
   * @returns {Promise<
   *   | { ok: true, pedido: object }
   *   | { ok: false, error: string, incierto?: boolean, desactualizado?: boolean }
   * >}
   */
  const editarPedido = useCallback(
    async (id, datos) => {
      if (!puedeCrear) return { ok: false, error: MENSAJES_EDICION_HOOK.noDisponible }

      const local = actual.pedidos.find((p) => p.id === id)
      if (!local) return { ok: false, error: MENSAJES_EDICION_HOOK.pedidoNoEncontrado }
      if (local.estado !== 'pendiente') {
        return { ok: false, error: MENSAJES_EDICION_HOOK.pedidoNoEditable }
      }
      const enCurso = operacionesEnCurso.current.get(id)
      if (enCurso) {
        return {
          ok: false,
          error:
            enCurso === 'editar'
              ? MENSAJES_EDICION_HOOK.enCurso
              : MENSAJES_EDICION_HOOK.operacionEnCurso,
        }
      }

      const sesion = generacion
      const s = sincro.current
      const ctl = control.current
      operacionesEnCurso.current.set(id, 'editar')
      let respuesta
      try {
        respuesta = await updatePedido(id, datos)
      } catch {
        // El servicio no lanza; si ocurriera, el resultado es incierto.
        respuesta = { error: MENSAJES_EDICION_HOOK.sinConfirmacion, incierto: true }
      } finally {
        liberarOperacion(id, ctl)
      }

      // La sesión cambió o se cerró: no se toca el estado del nuevo usuario.
      if (generacionVigente.current !== sesion) {
        return { ok: false, error: MENSAJES_EDICION_HOOK.sesionCambiada }
      }

      if (respuesta.error) {
        if (respuesta.incierto || respuesta.desactualizado) recargar()
        return {
          ok: false,
          error: respuesta.error,
          incierto: Boolean(respuesta.incierto),
          desactualizado: Boolean(respuesta.desactualizado),
        }
      }

      const actualizado = respuesta.data
      // Defensa adicional: nunca se acepta un pedido de otra carnicería.
      if (!actualizado || actualizado.id !== id || actualizado.negocioId !== negocioId) {
        recargar()
        return { ok: false, error: MENSAJES_EDICION_HOOK.sinConfirmacion, incierto: true }
      }

      anotarCambio(s, actualizado)
      setResultado((previo) =>
        previo && previo.generacion === sesion && previo.negocioId === negocioId
          ? { ...previo, pedidos: previo.pedidos.map((p) => (p.id === id ? actualizado : p)) }
          : previo,
      )
      return { ok: true, pedido: actualizado }
    },
    [puedeCrear, actual, generacion, negocioId, recargar, liberarOperacion],
  )

  /**
   * Marca un pedido pendiente como preparado mediante marcar_pedido_preparado y
   * lo reemplaza en la lista local, en la misma posición, sin recargar la página.
   *
   * - No llama al servidor si la lista no está disponible, si el pedido no está
   *   en la lista, si ya no está pendiente o si hay otra operación en curso
   *   sobre ese pedido (otro marcado o una edición).
   * - Si la sesión cambió durante la operación, no modifica la lista.
   * - Si el resultado es incierto o el servidor indica que la lista está
   *   desactualizada, recarga la lista para que el empleado la revise.
   *
   * @returns {Promise<
   *   | { ok: true, pedido: object }
   *   | { ok: false, error: string, incierto?: boolean, desactualizado?: boolean }
   * >}
   */
  const marcarPreparado = useCallback(
    async (id) => {
      if (!puedeCrear) return { ok: false, error: MENSAJES_PREPARADO_HOOK.noDisponible }

      const local = actual.pedidos.find((p) => p.id === id)
      if (!local) return { ok: false, error: MENSAJES_PREPARADO_HOOK.pedidoNoEncontrado }
      if (local.estado !== 'pendiente') {
        return { ok: false, error: MENSAJES_PREPARADO_HOOK.yaPreparado }
      }
      const enCurso = operacionesEnCurso.current.get(id)
      if (enCurso) {
        return {
          ok: false,
          error:
            enCurso === 'marcar'
              ? MENSAJES_PREPARADO_HOOK.enCurso
              : MENSAJES_PREPARADO_HOOK.operacionEnCurso,
        }
      }

      const sesion = generacion
      const s = sincro.current
      const ctl = control.current
      operacionesEnCurso.current.set(id, 'marcar')
      let respuesta
      try {
        respuesta = await marcarPedidoPreparado(id)
      } catch {
        // El servicio no lanza; si ocurriera, el resultado es incierto.
        respuesta = { error: MENSAJES_PREPARADO_HOOK.sinConfirmacion, incierto: true }
      } finally {
        liberarOperacion(id, ctl)
      }

      // La sesión cambió o se cerró: no se toca el estado del nuevo usuario.
      if (generacionVigente.current !== sesion) {
        return { ok: false, error: MENSAJES_PREPARADO_HOOK.sesionCambiada }
      }

      if (respuesta.error) {
        if (respuesta.incierto || respuesta.desactualizado) recargar()
        return {
          ok: false,
          error: respuesta.error,
          incierto: Boolean(respuesta.incierto),
          desactualizado: Boolean(respuesta.desactualizado),
        }
      }

      const preparado = respuesta.data
      // Defensa adicional: solo se acepta el mismo pedido, de esta carnicería y
      // ya en estado 'preparado'.
      if (
        !preparado ||
        preparado.id !== id ||
        preparado.negocioId !== negocioId ||
        preparado.estado !== 'preparado'
      ) {
        recargar()
        return { ok: false, error: MENSAJES_PREPARADO_HOOK.sinConfirmacion, incierto: true }
      }

      anotarCambio(s, preparado)
      setResultado((previo) =>
        previo && previo.generacion === sesion && previo.negocioId === negocioId
          ? { ...previo, pedidos: previo.pedidos.map((p) => (p.id === id ? preparado : p)) }
          : previo,
      )
      return { ok: true, pedido: preparado }
    },
    [puedeCrear, actual, generacion, negocioId, recargar, liberarOperacion],
  )

  return {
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
    errorCarga: actual?.errorCarga ?? null,
    sinNegocio: actual?.sinNegocio ?? false,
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
  }
}

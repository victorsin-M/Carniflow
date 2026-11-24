import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from './useAuth.js'
import {
  createPedido,
  getPedidos,
  marcarPedidoPreparado,
  obtenerNegocioDelEmpleado,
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
 * Implementado: carga inicial (6.1, parcial), creación (6.3), edición y marcar
 * preparado (6.4), filtros por estado y por zona y búsqueda por nombre o folio (6.2).
 * Pendiente: Realtime (6.5).
 *
 * Garantías:
 *   - Sin sesión no se consulta nada y no se devuelven datos.
 *   - El resultado queda ligado al usuario que lo pidió: si la sesión se cierra
 *     o cambia de usuario, las respuestas tardías se descartan.
 *   - El negocio_id es interno: no se expone a los componentes.
 */
export function usePedidos() {
  const { empleado, sesionActiva } = useAuth()
  const idUsuario = sesionActiva ? (empleado?.id ?? null) : null

  const [intento, setIntento] = useState(0)
  // { usuario, intento, negocioId, pedidos, errorCarga, sinNegocio }
  const [resultado, setResultado] = useState(null)

  useEffect(() => {
    if (!idUsuario) return undefined

    let vigente = true
    const guardar = (datos) => {
      if (vigente) setResultado({ usuario: idUsuario, intento, ...datos })
    }

    async function cargar() {
      const negocio = await obtenerNegocioDelEmpleado()
      if (!vigente) return

      if (negocio.error) {
        guardar({ negocioId: null, pedidos: [], errorCarga: negocio.error, sinNegocio: false })
        return
      }
      if (!negocio.data) {
        guardar({ negocioId: null, pedidos: [], errorCarga: null, sinNegocio: true })
        return
      }

      const lista = await getPedidos(negocio.data)
      guardar({
        negocioId: negocio.data,
        pedidos: lista.error ? [] : lista.data,
        errorCarga: lista.error,
        sinNegocio: false,
      })
    }

    cargar()
    return () => {
      vigente = false
    }
  }, [idUsuario, intento])

  const recargar = useCallback(() => setIntento((n) => n + 1), [])

  // Usuario vigente, para detectar si la sesión cambió durante una operación.
  const usuarioVigente = useRef(idUsuario)
  useEffect(() => {
    usuarioVigente.current = idUsuario
  }, [idUsuario])

  // Candado compartido por pedido entre editar y marcar preparado:
  // id → 'editar' | 'marcar'. Evita envíos duplicados y que ambas operaciones
  // se ejecuten a la vez sobre el mismo pedido.
  const operacionesEnCurso = useRef(new Map())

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
  const actual = idUsuario && resultado?.usuario === idUsuario ? resultado : null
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

      const usuario = idUsuario
      const respuesta = await createPedido(negocioId, datos)

      if (respuesta.error) {
        // Si el pedido pudo haberse guardado (p. ej. se perdió la respuesta),
        // se recarga la lista para que el empleado lo compruebe antes de reintentar.
        if (respuesta.incierto) recargar()
        return { ok: false, error: respuesta.error }
      }

      const nuevo = respuesta.data
      setResultado((previo) =>
        previo && previo.usuario === usuario && previo.negocioId === negocioId
          ? { ...previo, pedidos: [nuevo, ...previo.pedidos.filter((p) => p.id !== nuevo.id)] }
          : previo,
      )
      return { ok: true, pedido: nuevo }
    },
    [puedeCrear, idUsuario, negocioId, recargar],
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

      const usuario = idUsuario
      operacionesEnCurso.current.set(id, 'editar')
      let respuesta
      try {
        respuesta = await updatePedido(id, datos)
      } catch {
        // El servicio no lanza; si ocurriera, el resultado es incierto.
        respuesta = { error: MENSAJES_EDICION_HOOK.sinConfirmacion, incierto: true }
      } finally {
        operacionesEnCurso.current.delete(id)
      }

      // La sesión cambió o se cerró: no se toca el estado del nuevo usuario.
      if (usuarioVigente.current !== usuario) {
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

      setResultado((previo) =>
        previo && previo.usuario === usuario && previo.negocioId === negocioId
          ? { ...previo, pedidos: previo.pedidos.map((p) => (p.id === id ? actualizado : p)) }
          : previo,
      )
      return { ok: true, pedido: actualizado }
    },
    [puedeCrear, actual, idUsuario, negocioId, recargar],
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

      const usuario = idUsuario
      operacionesEnCurso.current.set(id, 'marcar')
      let respuesta
      try {
        respuesta = await marcarPedidoPreparado(id)
      } catch {
        // El servicio no lanza; si ocurriera, el resultado es incierto.
        respuesta = { error: MENSAJES_PREPARADO_HOOK.sinConfirmacion, incierto: true }
      } finally {
        operacionesEnCurso.current.delete(id)
      }

      // La sesión cambió o se cerró: no se toca el estado del nuevo usuario.
      if (usuarioVigente.current !== usuario) {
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

      setResultado((previo) =>
        previo && previo.usuario === usuario && previo.negocioId === negocioId
          ? { ...previo, pedidos: previo.pedidos.map((p) => (p.id === id ? preparado : p)) }
          : previo,
      )
      return { ok: true, pedido: preparado }
    },
    [puedeCrear, actual, idUsuario, negocioId, recargar],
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
  }
}
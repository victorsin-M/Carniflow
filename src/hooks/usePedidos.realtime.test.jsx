import { StrictMode } from 'react'
import { act, configure, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Se simulan la sesión y el servicio: sin red ni Supabase real. Los eventos Realtime
// se generan invocando los manejadores que el hook entrega a suscribirPedidos.
const simulado = vi.hoisted(() => ({
  auth: { empleado: null, sesionActiva: false },
  obtenerNegocioDelEmpleado: vi.fn(),
  getPedidos: vi.fn(),
  createPedido: vi.fn(),
  updatePedido: vi.fn(),
  marcarPedidoPreparado: vi.fn(),
  suscribirPedidos: vi.fn(),
}))

vi.mock('./useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../services/pedidosService.js', () => ({
  obtenerNegocioDelEmpleado: simulado.obtenerNegocioDelEmpleado,
  getPedidos: simulado.getPedidos,
  createPedido: simulado.createPedido,
  updatePedido: simulado.updatePedido,
  marcarPedidoPreparado: simulado.marcarPedidoPreparado,
  suscribirPedidos: simulado.suscribirPedidos,
}))

import { filtrarPedidos } from '../utils/filtrosPedido.js'
import {
  ESPERA_RESINCRONIZACION_MS,
  ESPERAS_REINTENTO_MS,
  MAX_ANUNCIOS_REMOTOS,
  usePedidos,
} from './usePedidos.js'

const NEGOCIO = 'negocio-de-la-membresia'

const pedido = (id, folio, extra = {}) => ({
  id,
  negocioId: NEGOCIO,
  folio,
  fechaHora: `2026-11-13T${String(10 + folio).padStart(2, '0')}:00:00Z`,
  cliente: { nombre: `Cliente ${folio}`, telefono: '' },
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
  productos: '1 kg',
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...extra,
})

const P1 = pedido('p1', 1)
const P2 = pedido('p2', 2)
const P3 = pedido('p3', 3)
const P4 = pedido('p4', 4)
const LISTA = [P3, P2, P1]
const ids = (lista) => lista.map((p) => p.id)

const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

// Suscripciones creadas por el hook, en orden.
let suscripciones

const iniciarSesion = (id = 'usuario-1') => {
  simulado.auth = { empleado: { id }, sesionActiva: true }
}

async function montarListo(lista = LISTA, opciones = {}) {
  iniciarSesion()
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
  simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
  const vista = renderHook(() => usePedidos(), opciones)
  await waitFor(() => expect(vista.result.current.cargando).toBe(false))
  return vista
}

const ultima = () => suscripciones[suscripciones.length - 1]
const vaciar = () => act(async () => { await Promise.resolve() })
const evento = (fn) => act(async () => { fn() })

// Simula la conexión del canal y espera a que termine la resincronización.
async function conectar(reconexion = false) {
  await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion }))
  await vaciar()
}

function usarTemporizadoresFalsos() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
}
const avanzar = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

// Los waitFor de este archivo esperan cargas simuladas; con la suite completa en
// paralelo (pruebas de propiedad pesadas) el límite predeterminado de 1 s es justo.
configure({ asyncUtilTimeout: 5000 })

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: null, sesionActiva: false }
  suscripciones = []
  simulado.suscribirPedidos.mockImplementation((negocioId, m) => {
    const s = { negocioId, m, cancelar: vi.fn(() => Promise.resolve()) }
    suscripciones.push(s)
    return s.cancelar
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('suscripción', () => {
  it('se suscribe una vez al negocio del empleado tras cargar la lista', async () => {
    await montarListo()
    expect(suscripciones).toHaveLength(1)
    expect(suscripciones[0].negocioId).toBe(NEGOCIO)
  })

  it('no se suscribe sin sesión ni cuando la carga falla', async () => {
    renderHook(() => usePedidos())
    expect(simulado.suscribirPedidos).not.toHaveBeenCalled()

    iniciarSesion()
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'Error de carga' })
    const vista = renderHook(() => usePedidos())
    await waitFor(() => expect(vista.result.current.errorCarga).toBe('Error de carga'))
    expect(simulado.suscribirPedidos).not.toHaveBeenCalled()
  })

  it('al desmontar cancela una vez y ya no aplica eventos', async () => {
    const vista = await montarListo()
    const s = ultima()
    vista.unmount()
    expect(s.cancelar).toHaveBeenCalledTimes(1)
    expect(() => s.m.onInsert(P4)).not.toThrow()
  })

  it('bajo StrictMode queda una sola suscripción activa', async () => {
    const vista = await montarListo(LISTA, { wrapper: StrictMode })
    const activas = () => suscripciones.filter((s) => s.cancelar.mock.calls.length === 0)
    expect(activas()).toHaveLength(1)
    vista.unmount()
    expect(activas()).toHaveLength(0)
  })
})

describe('desconectado y vista resincronizada', () => {
  it('sigue la conexión: false inicial, true al desconectar y false al reconectar', async () => {
    const { result } = await montarListo()
    expect(result.current.desconectado).toBe(false)
    expect(result.current.vistaActualizada).toBe(false)

    await evento(() => ultima().m.onEstado({ estado: 'desconectado', motivo: 'error' }))
    expect(result.current.desconectado).toBe(true)

    await conectar(true)
    expect(result.current.desconectado).toBe(false)
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('conexión recuperada no es vista actualizada hasta que la resincronización termine', async () => {
    const { result } = await montarListo()
    await conectar()
    await evento(() => ultima().m.onEstado({ estado: 'desconectado', motivo: 'cerrado' }))

    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    expect(result.current.desconectado).toBe(false)
    expect(result.current.vistaActualizada).toBe(false)

    await act(async () => d.resolver({ data: LISTA, error: null }))
    expect(result.current.vistaActualizada).toBe(true)
  })
})

describe('resincronización silenciosa', () => {
  it('al conectar y reconectar consulta sin activar cargando ni vaciar la lista', async () => {
    const { result } = await montarListo()
    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)

    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
    expect(simulado.getPedidos).toHaveBeenLastCalledWith(NEGOCIO)
    expect(result.current.cargando).toBe(false)
    expect(result.current.pedidos).toEqual(LISTA)

    await act(async () => d.resolver({ data: [P4, ...LISTA], error: null }))
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
    expect(result.current.cargando).toBe(false)
  })

  it('si falla reintenta con espera creciente y, agotados los reintentos, conserva la lista y expone el error', async () => {
    const { result } = await montarListo()
    usarTemporizadoresFalsos()
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'Sin red' })
    await conectar()

    // Fallo inicial: aún no hay error visible, hay un reintento programado.
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
    expect(result.current.errorResincronizacion).toBeNull()
    expect(result.current.vistaActualizada).toBe(false)

    for (const [i, espera] of ESPERAS_REINTENTO_MS.entries()) {
      await avanzar(espera - 1)
      expect(simulado.getPedidos).toHaveBeenCalledTimes(2 + i)
      await avanzar(1)
      expect(simulado.getPedidos).toHaveBeenCalledTimes(3 + i)
    }

    expect(result.current.pedidos).toEqual(LISTA)
    expect(result.current.errorCarga).toBeNull()
    expect(result.current.vistaActualizada).toBe(false)
    expect(result.current.errorResincronizacion).toBe('Sin red')

    // Sin más reintentos aunque pase el tiempo.
    await avanzar(60000)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2 + ESPERAS_REINTENTO_MS.length)

    // La siguiente reconexión lo intenta de nuevo y un éxito limpia el error.
    simulado.getPedidos.mockResolvedValue({ data: LISTA, error: null })
    await conectar(true)
    expect(result.current.errorResincronizacion).toBeNull()
    expect(result.current.vistaActualizada).toBe(true)
  })

  it.each(['desmontar', 'cerrar sesión'])('un reintento programado se cancela al %s', async (accion) => {
    const vista = await montarListo()
    usarTemporizadoresFalsos()
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'Sin red' })
    await conectar()
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)

    if (accion === 'desmontar') vista.unmount()
    else {
      simulado.auth = { empleado: null, sesionActiva: false }
      vista.rerender()
    }
    await avanzar(ESPERAS_REINTENTO_MS[0] * 10)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
  })

  it('dos peticiones durante una consulta en vuelo producen una sola consulta posterior', async () => {
    await montarListo()
    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: false }))
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)

    await act(async () => d.resolver({ data: LISTA, error: null }))
    await vaciar()
    expect(simulado.getPedidos).toHaveBeenCalledTimes(3)
  })

  it('una respuesta antigua no pisa un evento más reciente', async () => {
    const { result } = await montarListo()
    const d1 = diferida()
    const d2 = diferida()
    simulado.getPedidos.mockReturnValueOnce(d1.promesa).mockReturnValueOnce(d2.promesa)
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: false }))

    await evento(() => ultima().m.onInsert(P4))
    await act(async () => d1.resolver({ data: LISTA, error: null }))
    // La respuesta no traía P4: se reaplica el evento y se pide otra consulta.
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(3)
    expect(result.current.vistaActualizada).toBe(false)

    await act(async () => d2.resolver({ data: [P4, ...LISTA], error: null }))
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
    expect(result.current.vistaActualizada).toBe(true)
  })
})

describe('eventos INSERT y UPDATE', () => {
  it('INSERT nuevo se coloca por fechaHora y uno existente se reemplaza en su sitio', async () => {
    const { result } = await montarListo([P3, P1])
    await evento(() => ultima().m.onInsert(P2))
    expect(ids(result.current.pedidos)).toEqual(['p3', 'p2', 'p1'])

    await evento(() => ultima().m.onInsert(P4))
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])

    const editado = { ...P2, productos: '5 kg' }
    await evento(() => ultima().m.onInsert(editado))
    expect(result.current.pedidos[2]).toEqual(editado)
    expect(result.current.pedidos).toHaveLength(4)
  })

  it('UPDATE conocido reemplaza en su posición sin consultar', async () => {
    const { result } = await montarListo()
    const preparado = { ...P2, estado: 'preparado' }
    await evento(() => ultima().m.onUpdate(preparado))
    expect(result.current.pedidos).toEqual([P3, preparado, P1])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('UPDATE desconocido agrupa varias peticiones en una consulta tras el antirrebote', async () => {
    const { result } = await montarListo()
    usarTemporizadoresFalsos()
    simulado.getPedidos.mockResolvedValue({ data: [P4, ...LISTA], error: null })

    await evento(() => ultima().m.onUpdate({ ...P4, estado: 'preparado' }))
    await evento(() => ultima().m.onUpdate({ ...P4, productos: '2 kg' }))
    expect(result.current.pedidos).toEqual(LISTA)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)

    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
  })
})

describe('operación local en curso', () => {
  it('el evento del pedido se aplaza y se reconcilia al terminar la edición', async () => {
    const { result } = await montarListo()
    usarTemporizadoresFalsos()
    const d = diferida()
    simulado.updatePedido.mockReturnValueOnce(d.promesa)

    let promesa
    await evento(() => { promesa = result.current.editarPedido('p2', {}) })
    await evento(() => ultima().m.onUpdate({ ...P2, productos: 'remoto' }))
    expect(result.current.pedidos[1]).toEqual(P2)

    const local = { ...P2, productos: 'local' }
    simulado.getPedidos.mockResolvedValue({ data: [P3, { ...P2, productos: 'servidor' }, P1], error: null })
    await act(async () => {
      d.resolver(exito(local))
      await promesa
    })
    expect(result.current.pedidos[1]).toEqual(local)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)

    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
    expect(result.current.pedidos[1].productos).toBe('servidor')
  })

  it('sin evento aplazado la operación no provoca consultas', async () => {
    const { result } = await montarListo()
    usarTemporizadoresFalsos()
    simulado.marcarPedidoPreparado.mockResolvedValue(exito({ ...P2, estado: 'preparado' }))
    await act(async () => {
      await result.current.marcarPreparado('p2')
    })
    await avanzar(ESPERA_RESINCRONIZACION_MS * 2)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })
})

describe('creación local y evento remoto del mismo pedido', () => {
  const crear = (result) => {
    let promesa
    return {
      iniciar: () => evento(() => { promesa = result.current.crearPedido({}) }),
      terminar: (d) => act(async () => { d.resolver(exito(P4)); await promesa }),
    }
  }

  it('INSERT antes de la respuesta local deja una sola copia y no se anuncia', async () => {
    const { result } = await montarListo()
    await conectar()
    const d = diferida()
    simulado.createPedido.mockReturnValueOnce(d.promesa)
    const c = crear(result)

    await c.iniciar()
    await evento(() => ultima().m.onInsert(P4))
    await c.terminar(d)
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
    expect(result.current.pedidosRemotosNuevos).toEqual([])
  })

  it('INSERT después de la respuesta local deja una sola copia y no se anuncia', async () => {
    const { result } = await montarListo()
    await conectar()
    const d = diferida()
    simulado.createPedido.mockReturnValueOnce(d.promesa)
    const c = crear(result)

    await c.iniciar()
    await c.terminar(d)
    await evento(() => ultima().m.onInsert(P4))
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
    expect(result.current.pedidosRemotosNuevos).toEqual([])
  })

  it('un pedido remoto distinto llegado durante la creación se anuncia al terminar', async () => {
    const { result } = await montarListo()
    await conectar()
    const d = diferida()
    simulado.createPedido.mockReturnValueOnce(d.promesa)
    const c = crear(result)
    const P5 = pedido('p5', 5)

    await c.iniciar()
    await evento(() => ultima().m.onInsert(P5))
    expect(result.current.pedidosRemotosNuevos).toEqual([])
    await c.terminar(d)
    expect(result.current.pedidosRemotosNuevos).toEqual([{ secuencia: 1, pedido: P5 }])
  })
})

describe('anuncio de pedidos nuevos remotos', () => {
  it('anuncia un INSERT remoto una sola vez y no los UPDATE', async () => {
    const { result } = await montarListo()
    await conectar()
    expect(result.current.pedidosRemotosNuevos).toEqual([])

    await evento(() => ultima().m.onInsert(P4))
    expect(result.current.pedidosRemotosNuevos).toEqual([{ secuencia: 1, pedido: P4 }])

    await evento(() => ultima().m.onInsert(P4))
    await evento(() => ultima().m.onUpdate({ ...P4, estado: 'preparado' }))
    expect(result.current.pedidosRemotosNuevos).toHaveLength(1)

    const P5 = pedido('p5', 5)
    await evento(() => ultima().m.onInsert(P5))
    expect(result.current.pedidosRemotosNuevos).toEqual([
      { secuencia: 1, pedido: P4 },
      { secuencia: 2, pedido: P5 },
    ])
  })

  it('no anuncia antes de la primera sincronización ni lo que llega por resincronización', async () => {
    const { result } = await montarListo()
    await evento(() => ultima().m.onInsert(P4))
    expect(result.current.pedidosRemotosNuevos).toEqual([])

    const P5 = pedido('p5', 5)
    simulado.getPedidos.mockResolvedValue({ data: [P5, P4, ...LISTA], error: null })
    await conectar()
    expect(ids(result.current.pedidos)).toContain('p5')
    expect(result.current.pedidosRemotosNuevos).toEqual([])
  })
})

describe('cambio de sesión', () => {
  it('cancela la suscripción, reinicia el estado e ignora eventos y respuestas de la sesión anterior', async () => {
    const vista = await montarListo()
    const { result } = vista
    const primera = ultima()
    await conectar()
    await evento(() => primera.m.onEstado({ estado: 'desconectado', motivo: 'error' }))
    expect(result.current.desconectado).toBe(true)

    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await evento(() => primera.m.onEstado({ estado: 'conectado', reconexion: true }))
    await evento(() => primera.m.onEstado({ estado: 'desconectado', motivo: 'error' }))

    iniciarSesion('usuario-2')
    simulado.getPedidos.mockResolvedValue({ data: [P1], error: null })
    vista.rerender()
    await waitFor(() => expect(suscripciones).toHaveLength(2))
    await waitFor(() => expect(result.current.pedidos).toEqual([P1]))

    expect(primera.cancelar).toHaveBeenCalledTimes(1)
    expect(suscripciones[1].negocioId).toBe(NEGOCIO)
    expect(result.current.desconectado).toBe(false)

    await evento(() => primera.m.onInsert(P4))
    await evento(() => primera.m.onEstado({ estado: 'desconectado', motivo: 'error' }))
    await act(async () => d.resolver({ data: [P4, P3], error: null }))
    expect(result.current.pedidos).toEqual([P1])
    expect(result.current.desconectado).toBe(false)
  })
})

describe('aislamiento entre sesiones del mismo usuario', () => {
  // Cierra sesión y vuelve a entrar con el mismo usuario; la nueva sesión carga [P1].
  function reabrirSesion(vista) {
    simulado.auth = { empleado: null, sesionActiva: false }
    vista.rerender()
    iniciarSesion()
    simulado.getPedidos.mockResolvedValue({ data: [P1], error: null })
    vista.rerender()
  }

  it('una resincronización en vuelo de la sesión anterior no toca la lista ni anuncia', async () => {
    const vista = await montarListo()
    const { result } = vista
    await conectar()
    const primera = ultima()
    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await evento(() => primera.m.onEstado({ estado: 'conectado', reconexion: true }))

    reabrirSesion(vista)
    // La lista de la sesión anterior no se ve mientras carga la nueva.
    expect(result.current.cargando).toBe(true)
    expect(result.current.pedidos).toEqual([])
    await waitFor(() => expect(result.current.pedidos).toEqual([P1]))
    await conectar()

    await act(async () => d.resolver({ data: [P4, P3], error: null }))
    await evento(() => primera.m.onInsert(P4))
    expect(result.current.pedidos).toEqual([P1])
    expect(result.current.pedidosRemotosNuevos).toEqual([])
  })

  it('una creación en vuelo de la sesión anterior no entra en la lista nueva', async () => {
    const vista = await montarListo()
    const { result } = vista
    const d = diferida()
    simulado.createPedido.mockReturnValueOnce(d.promesa)
    let promesa
    await evento(() => { promesa = result.current.crearPedido({}) })

    reabrirSesion(vista)
    await waitFor(() => expect(result.current.pedidos).toEqual([P1]))
    await act(async () => {
      d.resolver(exito(P4))
      await promesa
    })
    expect(ids(result.current.pedidos)).toEqual(['p1'])
  })

  it('una edición en vuelo de la sesión anterior no modifica la lista nueva ni la recarga', async () => {
    const vista = await montarListo()
    const { result } = vista
    const d = diferida()
    simulado.updatePedido.mockReturnValueOnce(d.promesa)
    let promesa
    await evento(() => { promesa = result.current.editarPedido('p2', {}) })

    reabrirSesion(vista)
    await waitFor(() => expect(result.current.pedidos).toEqual([P1]))
    const consultas = simulado.getPedidos.mock.calls.length
    await act(async () => {
      d.resolver({ data: null, error: 'Desactualizado', incierto: false, desactualizado: true })
      await promesa
    })
    expect(result.current.pedidos).toEqual([P1])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(consultas)
  })
})

describe('eventos durante recargar()', () => {
  it('los INSERT y UPDATE recibidos mientras recarga se reaplican sobre su respuesta', async () => {
    const { result } = await montarListo()
    await conectar()
    const dRecarga = diferida()
    const dSync = diferida()
    simulado.getPedidos.mockReturnValueOnce(dRecarga.promesa).mockReturnValueOnce(dSync.promesa)
    await evento(() => result.current.recargar())
    await waitFor(() => expect(simulado.getPedidos).toHaveBeenCalledTimes(3))
    expect(result.current.cargando).toBe(true)

    const editado = { ...P2, productos: 'remoto' }
    await evento(() => ultima().m.onInsert(P4))
    await evento(() => ultima().m.onUpdate(editado))
    await act(async () => dRecarga.resolver({ data: LISTA, error: null }))

    expect(result.current.cargando).toBe(false)
    expect(result.current.pedidos).toEqual([P4, P3, editado, P1])
    // Hay otra consulta en vuelo para converger.
    expect(result.current.vistaActualizada).toBe(false)
    await act(async () => dSync.resolver({ data: [P4, P3, editado, P1], error: null }))
    expect(result.current.vistaActualizada).toBe(true)
  })
})

describe('vistaActualizada con trabajo pendiente', () => {
  it('es false con una solicitud en antirrebote y vuelve a true al sincronizar', async () => {
    const { result } = await montarListo()
    await conectar()
    expect(result.current.vistaActualizada).toBe(true)
    usarTemporizadoresFalsos()
    simulado.getPedidos.mockResolvedValue({ data: [P4, ...LISTA], error: null })

    await evento(() => ultima().m.onUpdate({ ...P4, estado: 'preparado' }))
    expect(result.current.vistaActualizada).toBe(false)
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('es false mientras una recarga está en vuelo y true cuando termina bien', async () => {
    const { result } = await montarListo()
    await conectar()
    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await evento(() => result.current.recargar())
    await waitFor(() => expect(simulado.getPedidos).toHaveBeenCalledTimes(3))
    expect(result.current.vistaActualizada).toBe(false)

    await act(async () => d.resolver({ data: LISTA, error: null }))
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('es false con eventos aplazados por una operación en curso hasta reconciliar', async () => {
    const { result } = await montarListo()
    await conectar()
    usarTemporizadoresFalsos()
    const d = diferida()
    simulado.updatePedido.mockReturnValueOnce(d.promesa)
    let promesa
    await evento(() => { promesa = result.current.editarPedido('p2', {}) })
    expect(result.current.vistaActualizada).toBe(true)

    await evento(() => ultima().m.onUpdate({ ...P2, productos: 'remoto' }))
    expect(result.current.vistaActualizada).toBe(false)
    await act(async () => {
      d.resolver(exito({ ...P2, productos: 'local' }))
      await promesa
    })
    expect(result.current.vistaActualizada).toBe(false)
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(result.current.vistaActualizada).toBe(true)
  })
})

describe('respuestas antiguas y operaciones en curso', () => {
  const servidor = { ...P2, productos: 'servidor' }

  it('una resincronización no pisa un pedido en edición y se reconcilia al terminar', async () => {
    const { result } = await montarListo()
    await conectar()
    usarTemporizadoresFalsos()
    const d = diferida()
    simulado.updatePedido.mockReturnValueOnce(d.promesa)
    let promesa
    await evento(() => { promesa = result.current.editarPedido('p2', {}) })

    simulado.getPedidos.mockResolvedValue({ data: [P3, servidor, P1], error: null })
    await conectar(true)
    expect(result.current.pedidos[1]).toEqual(P2)
    expect(result.current.vistaActualizada).toBe(false)

    const local = { ...P2, productos: 'local' }
    await act(async () => {
      d.resolver(exito(local))
      await promesa
    })
    expect(result.current.pedidos[1]).toEqual(local)
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(result.current.pedidos[1]).toEqual(servidor)
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('una recarga no pisa un pedido que se está marcando como preparado', async () => {
    const { result } = await montarListo()
    await conectar()
    const d = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(d.promesa)
    let promesa
    await evento(() => { promesa = result.current.marcarPreparado('p2') })

    simulado.getPedidos.mockResolvedValue({ data: [P3, servidor, P1], error: null })
    await evento(() => result.current.recargar())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.pedidos[1]).toEqual(P2)
    usarTemporizadoresFalsos()

    const preparado = { ...P2, estado: 'preparado' }
    await act(async () => {
      d.resolver(exito(preparado))
      await promesa
    })
    expect(result.current.pedidos[1]).toEqual(preparado)
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(result.current.pedidos[1]).toEqual(servidor)
  })

  it('con consultas fuera de orden (A empieza, B empieza, B responde, A responde) no se aplica A sobre B', async () => {
    const { result } = await montarListo()
    await conectar()
    const dA = diferida()
    const dB = diferida()
    simulado.getPedidos.mockReturnValueOnce(dA.promesa).mockReturnValueOnce(dB.promesa)
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    await evento(() => result.current.recargar())
    await waitFor(() => expect(simulado.getPedidos).toHaveBeenCalledTimes(4))

    await act(async () => dB.resolver({ data: [P4, ...LISTA], error: null }))
    expect(result.current.cargando).toBe(false)
    await act(async () => dA.resolver({ data: LISTA, error: null }))
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
  })
})

describe('anuncios de varios pedidos remotos', () => {
  it('no pierde INSERT seguidos, no duplica por id y descartarAnunciosHasta retira los leídos', async () => {
    const { result } = await montarListo()
    await conectar()
    const P5 = pedido('p5', 5)
    const P6 = pedido('p6', 6)

    await evento(() => {
      const { m } = ultima()
      m.onInsert(P4)
      m.onInsert(P5)
      m.onInsert(P5)
      m.onInsert(P6)
    })
    expect(result.current.pedidosRemotosNuevos).toEqual([
      { secuencia: 1, pedido: P4 },
      { secuencia: 2, pedido: P5 },
      { secuencia: 3, pedido: P6 },
    ])

    await evento(() => result.current.descartarAnunciosHasta(2))
    expect(result.current.pedidosRemotosNuevos).toEqual([{ secuencia: 3, pedido: P6 }])
    const referencia = result.current.pedidosRemotosNuevos
    await evento(() => result.current.descartarAnunciosHasta(2))
    expect(result.current.pedidosRemotosNuevos).toBe(referencia)
  })

  it('conserva solo los últimos anuncios y se reinicia al cambiar de sesión', async () => {
    const vista = await montarListo()
    const { result } = vista
    await conectar()
    const total = MAX_ANUNCIOS_REMOTOS + 5

    await evento(() => {
      for (let i = 1; i <= total; i += 1) {
        ultima().m.onInsert(pedido(`x${i}`, 4 + i, { fechaHora: '2026-11-14T10:00:00Z' }))
      }
    })
    const anuncios = result.current.pedidosRemotosNuevos
    expect(anuncios).toHaveLength(MAX_ANUNCIOS_REMOTOS)
    expect(anuncios[0].secuencia).toBe(6)
    expect(anuncios[anuncios.length - 1].secuencia).toBe(total)

    simulado.auth = { empleado: null, sesionActiva: false }
    vista.rerender()
    iniciarSesion()
    vista.rerender()
    expect(result.current.pedidosRemotosNuevos).toEqual([])
  })
})

describe('Propiedad 18: filtros preservados al recibir eventos Realtime', () => {
  /**
   * **Validates: Requirements 10.3**
   */
  const BASE = [
    pedido('p1', 1, { cliente: { nombre: 'Ana', telefono: '' } }),
    pedido('p2', 2, { tipoEntrega: 'domicilio', entrega: { direccion: 'Calle 1', zona: 'Norte' } }),
    pedido('p3', 3, { estado: 'preparado' }),
    pedido('p4', 4, { tipoEntrega: 'domicilio', entrega: { direccion: 'Calle 2', zona: 'Sur' }, estado: 'preparado' }),
  ]

  const eventoArb = fc.record({
    tipo: fc.constantFrom('INSERT', 'UPDATE'),
    n: fc.integer({ min: 1, max: 8 }),
    estado: fc.constantFrom('pendiente', 'preparado'),
    nombre: fc.constantFrom('Ana', 'Beto', 'Cliente 2'),
    zona: fc.constantFrom('', 'Norte', 'Sur', 'Centro'),
  })

  it('tras cualquier evento los filtros no cambian y la vista es filtrarPedidos sobre la lista nueva', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          estado: fc.constantFrom('', 'pendiente', 'preparado'),
          busqueda: fc.constantFrom('', 'ana', 'cliente', '2'),
          zona: fc.nat({ max: 3 }),
        }),
        fc.array(eventoArb, { minLength: 1, maxLength: 6 }),
        async (filtros, eventos) => {
          const vista = await montarListo(BASE)
          const { result } = vista
          const claves = ['', ...result.current.zonas.map((z) => z.clave)]
          const claveZona = claves[filtros.zona % claves.length]

          await act(async () => {
            result.current.setFiltroEstado(filtros.estado)
            result.current.setTextoBusqueda(filtros.busqueda)
            result.current.setFiltroZona(claveZona)
          })
          const antes = {
            estado: result.current.filtroEstado,
            busqueda: result.current.textoBusqueda,
            zona: result.current.filtroZona,
          }

          for (const e of eventos) {
            const p = pedido(`p${e.n}`, e.n, {
              estado: e.estado,
              cliente: { nombre: e.nombre, telefono: '' },
              tipoEntrega: e.zona ? 'domicilio' : 'tienda',
              entrega: { direccion: e.zona ? 'Calle' : '', zona: e.zona },
            })
            const s = ultima()
            await act(async () => (e.tipo === 'INSERT' ? s.m.onInsert(p) : s.m.onUpdate(p)))
          }

          const h = result.current
          expect({ estado: h.filtroEstado, busqueda: h.textoBusqueda, zona: h.filtroZona }).toEqual(antes)
          expect(h.pedidosFiltrados).toEqual(
            filtrarPedidos(h.pedidos, { zona: antes.zona, estado: antes.estado, busqueda: antes.busqueda }),
          )
          vista.unmount()
        },
      ),
      { numRuns: 100 },
    )
  }, 120000)
})

describe('anuncios omitidos por el límite de la cola', () => {
  const insertar = (n) =>
    evento(() => {
      for (let i = 1; i <= n; i += 1) {
        ultima().m.onInsert(pedido(`x${i}`, 4 + i, { fechaHora: '2026-11-14T10:00:00Z' }))
      }
    })

  it('cuenta los anuncios que salen de la cola y los limpia al descartar hasta el último', async () => {
    const { result } = await montarListo()
    await conectar()
    expect(result.current.anunciosOmitidos).toBe(0)

    await insertar(MAX_ANUNCIOS_REMOTOS + 5)
    expect(result.current.pedidosRemotosNuevos).toHaveLength(MAX_ANUNCIOS_REMOTOS)
    expect(result.current.anunciosOmitidos).toBe(5)

    await evento(() => result.current.descartarAnunciosHasta(MAX_ANUNCIOS_REMOTOS + 5))
    expect(result.current.pedidosRemotosNuevos).toEqual([])
    expect(result.current.anunciosOmitidos).toBe(0)
  })

  it('un descarte que no llega al primer anuncio conservado no borra los omitidos', async () => {
    const { result } = await montarListo()
    await conectar()
    await insertar(MAX_ANUNCIOS_REMOTOS + 5)

    // Los omitidos son más antiguos que toda la cola: solo se cubren al llegar al primero.
    await evento(() => result.current.descartarAnunciosHasta(3))
    expect(result.current.anunciosOmitidos).toBe(5)
    await evento(() => result.current.descartarAnunciosHasta(6))
    expect(result.current.anunciosOmitidos).toBe(0)
    expect(result.current.pedidosRemotosNuevos).toHaveLength(MAX_ANUNCIOS_REMOTOS - 1)
  })

  it('no cambia de referencia sin cambios y se reinicia al cambiar de sesión', async () => {
    const vista = await montarListo()
    const { result } = vista
    await conectar()
    await insertar(MAX_ANUNCIOS_REMOTOS + 2)
    const cola = result.current.pedidosRemotosNuevos
    await evento(() => result.current.descartarAnunciosHasta(1))
    expect(result.current.pedidosRemotosNuevos).toBe(cola)

    simulado.auth = { empleado: null, sesionActiva: false }
    vista.rerender()
    iniciarSesion()
    vista.rerender()
    expect(result.current.anunciosOmitidos).toBe(0)
  })
})

describe('reintentarResincronizacion', () => {
  async function conErrorAgotado() {
    const vista = await montarListo()
    usarTemporizadoresFalsos()
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'Sin red' })
    await conectar()
    for (const espera of ESPERAS_REINTENTO_MS) await avanzar(espera)
    expect(vista.result.current.errorResincronizacion).toBe('Sin red')
    return vista
  }

  it('vuelve a consultar sin activar cargando ni vaciar la lista y un éxito limpia el error', async () => {
    const { result } = await conErrorAgotado()
    const llamadas = simulado.getPedidos.mock.calls.length
    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)

    await evento(() => result.current.reintentarResincronizacion())
    expect(simulado.getPedidos).toHaveBeenCalledTimes(llamadas + 1)
    expect(result.current.errorResincronizacion).toBeNull()
    expect(result.current.cargando).toBe(false)
    expect(result.current.pedidos).toEqual(LISTA)
    expect(result.current.vistaActualizada).toBe(false)

    await act(async () => d.resolver({ data: [P4, ...LISTA], error: null }))
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
    expect(result.current.vistaActualizada).toBe(true)
    expect(result.current.cargando).toBe(false)
  })

  it('si vuelve a fallar, inicia un ciclo nuevo de reintentos y de nuevo expone el error', async () => {
    const { result } = await conErrorAgotado()
    const llamadas = simulado.getPedidos.mock.calls.length

    await evento(() => result.current.reintentarResincronizacion())
    expect(simulado.getPedidos).toHaveBeenCalledTimes(llamadas + 1)
    for (const espera of ESPERAS_REINTENTO_MS) await avanzar(espera)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(llamadas + 1 + ESPERAS_REINTENTO_MS.length)
    expect(result.current.errorResincronizacion).toBe('Sin red')
    expect(result.current.pedidos).toEqual(LISTA)
  })

  it('es estable entre renders', async () => {
    const { result, rerender } = await montarListo()
    const primera = result.current.reintentarResincronizacion
    rerender()
    expect(result.current.reintentarResincronizacion).toBe(primera)
  })
})

describe('crearPedido con la sesión cambiada', () => {
  const DATOS = { clienteNombre: 'Ana' }
  const creado = pedido('nuevo', 9)

  async function crearYCambiarSesion(cambiar) {
    const vista = await montarListo()
    await conectar()
    const d = diferida()
    simulado.createPedido.mockReturnValueOnce(d.promesa)
    let promesa
    act(() => {
      promesa = vista.result.current.crearPedido(DATOS)
    })
    await cambiar(vista)
    let respuesta
    await act(async () => {
      d.resolver(exito(creado))
      respuesta = await promesa
    })
    return { vista, respuesta }
  }

  it.each([
    [
      'otro usuario',
      async (vista) => {
        simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro', error: null })
        simulado.getPedidos.mockResolvedValue({ data: [P1], error: null })
        iniciarSesion('usuario-2')
        vista.rerender()
        await waitFor(() => expect(vista.result.current.pedidos).toEqual([P1]))
      },
    ],
    [
      'el mismo usuario que vuelve a entrar',
      async (vista) => {
        simulado.auth = { empleado: null, sesionActiva: false }
        vista.rerender()
        iniciarSesion('usuario-1')
        vista.rerender()
        await waitFor(() => expect(vista.result.current.cargando).toBe(false))
      },
    ],
  ])('%s: devuelve ok con sesionCambiada, sin pedido, y no toca la lista ni anuncia', async (_, cambiar) => {
    const { vista, respuesta } = await crearYCambiarSesion(cambiar)
    expect(respuesta).toEqual({ ok: true, sesionCambiada: true })
    expect(ids(vista.result.current.pedidos)).not.toContain('nuevo')
    expect(vista.result.current.pedidosRemotosNuevos).toEqual([])
  })

  it('si el servidor falla, sigue devolviendo el error (no hubo creación)', async () => {
    const vista = await montarListo()
    const d = diferida()
    simulado.createPedido.mockReturnValueOnce(d.promesa)
    let promesa
    act(() => {
      promesa = vista.result.current.crearPedido(DATOS)
    })
    simulado.auth = { empleado: null, sesionActiva: false }
    vista.rerender()
    let respuesta
    await act(async () => {
      d.resolver({ data: null, error: 'Fallo', incierto: false })
      respuesta = await promesa
    })
    expect(respuesta).toEqual({ ok: false, error: 'Fallo' })
  })

  it('sin cambio de sesión sigue devolviendo el pedido creado', async () => {
    const vista = await montarListo()
    simulado.createPedido.mockResolvedValueOnce(exito(creado))
    let respuesta
    await act(async () => {
      respuesta = await vista.result.current.crearPedido(DATOS)
    })
    expect(respuesta).toEqual({ ok: true, pedido: creado })
  })
})

describe('detección complementaria por el navegador (online/offline)', () => {
  // navigator.onLine se controla con un espía; los eventos se lanzan en window.
  let enLinea
  let espiaRed

  const ponerRed = (valor) => {
    enLinea = valor
  }
  const perderRed = () => {
    enLinea = false
    return evento(() => window.dispatchEvent(new Event('offline')))
  }
  const volverRed = () => {
    enLinea = true
    return evento(() => window.dispatchEvent(new Event('online')))
  }
  const caerCanal = () => evento(() => ultima().m.onEstado({ estado: 'desconectado', motivo: 'error' }))
  const consultas = () => simulado.getPedidos.mock.calls.length

  beforeEach(() => {
    enLinea = true
    espiaRed = vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => enLinea)
  })

  afterEach(() => {
    espiaRed.mockRestore()
  })

  it('iniciando sin red avisa de inmediato y no resincroniza, ni al conectar el canal, hasta online', async () => {
    ponerRed(false)
    const { result } = await montarListo()
    expect(result.current.desconectado).toBe(true)
    expect(result.current.vistaActualizada).toBe(false)

    // Un canal conectado no quita el aviso mientras el navegador siga sin red.
    usarTemporizadoresFalsos()
    await conectar()
    await avanzar(ESPERA_RESINCRONIZACION_MS * 2)
    expect(consultas()).toBe(1)
    expect(result.current.desconectado).toBe(true)
    expect(result.current.vistaActualizada).toBe(false)

    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await volverRed()
    expect(result.current.desconectado).toBe(false)
    expect(result.current.vistaActualizada).toBe(false)
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(consultas()).toBe(2)
    expect(result.current.vistaActualizada).toBe(false)

    await act(async () => d.resolver({ data: [P4, ...LISTA], error: null }))
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('offline avisa de inmediato conservando lista y filtros; online resincroniza y solo entonces la vista se actualiza', async () => {
    const { result } = await montarListo()
    await conectar()
    expect(result.current.vistaActualizada).toBe(true)
    await evento(() => result.current.setFiltroEstado('pendiente'))
    await evento(() => result.current.setTextoBusqueda('Cliente'))
    usarTemporizadoresFalsos()

    await perderRed()
    expect(result.current.desconectado).toBe(true)
    expect(result.current.vistaActualizada).toBe(false)
    expect(result.current.pedidos).toEqual(LISTA)
    expect(result.current.filtroEstado).toBe('pendiente')
    expect(result.current.textoBusqueda).toBe('Cliente')

    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await volverRed()
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(consultas()).toBe(3)
    expect(result.current.desconectado).toBe(false)
    expect(result.current.vistaActualizada).toBe(false)

    await act(async () => d.resolver({ data: [P4, ...LISTA], error: null }))
    expect(result.current.vistaActualizada).toBe(true)
    expect(result.current.filtroEstado).toBe('pendiente')
    expect(result.current.textoBusqueda).toBe('Cliente')
  })

  it('con el canal desconectado, online no quita el aviso ni confirma; solo la reconexión del canal lo hace', async () => {
    const { result } = await montarListo()
    await conectar()
    await caerCanal()
    await perderRed()
    usarTemporizadoresFalsos()

    await volverRed()
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(consultas()).toBe(3)
    expect(result.current.desconectado).toBe(true)
    expect(result.current.vistaActualizada).toBe(false)

    await conectar(true)
    expect(result.current.desconectado).toBe(false)
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('una consulta en curso al perder la red aplica su respuesta correcta, sin dar la vista por actualizada', async () => {
    const { result } = await montarListo()
    await conectar()
    usarTemporizadoresFalsos()
    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    await perderRed()

    await act(async () => d.resolver({ data: [P4, ...LISTA], error: null }))
    expect(ids(result.current.pedidos)).toEqual(['p4', 'p3', 'p2', 'p1'])
    expect(result.current.desconectado).toBe(true)
    expect(result.current.vistaActualizada).toBe(false)
    expect(consultas()).toBe(3)
  })

  it('si la consulta en curso falla sin red, no consume reintentos ni muestra error y queda pendiente para online', async () => {
    const { result } = await montarListo()
    await conectar()
    usarTemporizadoresFalsos()
    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    await perderRed()

    await act(async () => d.resolver({ data: [], error: 'Sin red' }))
    await avanzar(ESPERAS_REINTENTO_MS.reduce((a, b) => a + b, 0) * 2)
    expect(consultas()).toBe(3)
    expect(result.current.errorResincronizacion).toBeNull()
    expect(result.current.pedidos).toEqual(LISTA)

    await volverRed()
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(consultas()).toBe(4)
    expect(result.current.errorResincronizacion).toBeNull()
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('no hace reintentos mientras no hay red: cancela el programado y lo sustituye un ciclo nuevo al volver', async () => {
    const { result } = await montarListo()
    usarTemporizadoresFalsos()
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'Sin red' })
    await conectar()
    expect(consultas()).toBe(2)

    await perderRed()
    await avanzar(ESPERAS_REINTENTO_MS.reduce((a, b) => a + b, 0) * 2)
    expect(consultas()).toBe(2)
    expect(result.current.errorResincronizacion).toBeNull()
    expect(result.current.desconectado).toBe(true)

    simulado.getPedidos.mockResolvedValue({ data: LISTA, error: null })
    await volverRed()
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(consultas()).toBe(3)
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('con cambios rápidos offline/online/offline no hay consultas simultáneas y el estado final sigue al último evento', async () => {
    const { result } = await montarListo()
    await conectar()
    usarTemporizadoresFalsos()
    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    expect(consultas()).toBe(3)

    await perderRed()
    await volverRed()
    await perderRed()
    await avanzar(ESPERA_RESINCRONIZACION_MS * 2)
    expect(consultas()).toBe(3)
    expect(result.current.desconectado).toBe(true)

    await act(async () => d.resolver({ data: LISTA, error: null }))
    expect(consultas()).toBe(3)
    expect(result.current.vistaActualizada).toBe(false)

    await volverRed()
    expect(result.current.vistaActualizada).toBe(false)
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(consultas()).toBe(4)
    expect(result.current.desconectado).toBe(false)
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('online y reconexión del canal a la vez hacen una sola consulta', async () => {
    const { result } = await montarListo()
    await conectar()
    await caerCanal()
    await perderRed()
    usarTemporizadoresFalsos()

    await evento(() => {
      enLinea = true
      window.dispatchEvent(new Event('online'))
      ultima().m.onEstado({ estado: 'conectado', reconexion: true })
    })
    await avanzar(ESPERA_RESINCRONIZACION_MS * 2)
    expect(consultas()).toBe(3)
    expect(result.current.desconectado).toBe(false)
    expect(result.current.vistaActualizada).toBe(true)
  })

  it('la reconexión del canal durante la consulta lanzada por online pide una sola consulta agrupada posterior', async () => {
    const { result } = await montarListo()
    await conectar()
    await caerCanal()
    await perderRed()
    usarTemporizadoresFalsos()

    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await volverRed()
    await avanzar(ESPERA_RESINCRONIZACION_MS)
    expect(consultas()).toBe(3)

    // La reconexión llega con la consulta en vuelo: no se pierde, queda agrupada.
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    await evento(() => ultima().m.onEstado({ estado: 'conectado', reconexion: true }))
    expect(consultas()).toBe(3)
    expect(result.current.vistaActualizada).toBe(false)

    await act(async () => d.resolver({ data: LISTA, error: null }))
    expect(consultas()).toBe(4)
    expect(result.current.vistaActualizada).toBe(true)
  })

  describe('limpieza', () => {
    const tipos = ['offline', 'online']
    const registrados = (espia) => espia.mock.calls.filter(([t]) => tipos.includes(t))

    it.each(['desmontar', 'cambiar de sesión'])(
      'al %s quita los listeners y los eventos de la sesión anterior no tienen efecto',
      async (accion) => {
        const alta = vi.spyOn(window, 'addEventListener')
        const baja = vi.spyOn(window, 'removeEventListener')
        try {
          const vista = await montarListo()
          await conectar()
          const anteriores = registrados(alta).map(([t, f]) => [t, f])
          expect(anteriores.map(([t]) => t).sort()).toEqual(['offline', 'online'])

          if (accion === 'desmontar') vista.unmount()
          else {
            iniciarSesion('usuario-2')
            simulado.getPedidos.mockResolvedValue({ data: [P1], error: null })
            vista.rerender()
            await waitFor(() => expect(suscripciones).toHaveLength(2))
            await waitFor(() => expect(vista.result.current.pedidos).toEqual([P1]))
          }
          const quitados = registrados(baja).map(([t, f]) => [t, f])
          for (const par of anteriores) expect(quitados).toContainEqual(par)

          // Manejadores de la sesión anterior invocados a destiempo: sin efecto.
          const antes = consultas()
          await evento(() => {
            for (const [, f] of anteriores) f(new Event('x'))
          })
          expect(consultas()).toBe(antes)
          if (accion === 'cambiar de sesión') {
            expect(vista.result.current.desconectado).toBe(false)
          } else {
            await volverRed()
            await perderRed()
            expect(consultas()).toBe(antes)
          }
        } finally {
          alta.mockRestore()
          baja.mockRestore()
        }
      },
    )
  })
})

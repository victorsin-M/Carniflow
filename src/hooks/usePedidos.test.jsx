import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Se simulan la sesión y el servicio: sin red ni Supabase real.
const simulado = vi.hoisted(() => ({
  auth: { empleado: null, sesionActiva: false },
  obtenerNegocioDelEmpleado: vi.fn(),
  getPedidos: vi.fn(),
  createPedido: vi.fn(),
  updatePedido: vi.fn(),
  marcarPedidoPreparado: vi.fn(),
}))

vi.mock('./useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../services/pedidosService.js', () => ({
  suscribirPedidos: vi.fn(() => () => Promise.resolve()),
  obtenerNegocioDelEmpleado: simulado.obtenerNegocioDelEmpleado,
  getPedidos: simulado.getPedidos,
  createPedido: simulado.createPedido,
  updatePedido: simulado.updatePedido,
  marcarPedidoPreparado: simulado.marcarPedidoPreparado,
}))

import { usePedidos } from './usePedidos.js'

const NEGOCIO_A = 'negocio-a'
const NEGOCIO_B = 'negocio-b'
const PEDIDO_A = { id: 'p1', negocioId: NEGOCIO_A, folio: 1, estado: 'pendiente' }
const PEDIDO_B = { id: 'p2', negocioId: NEGOCIO_B, folio: 1, estado: 'pendiente' }

const iniciarSesion = (id) => {
  simulado.auth = { empleado: { id }, sesionActiva: true }
}
const cerrarSesion = () => {
  simulado.auth = { empleado: null, sesionActiva: false }
}

/** Promesa controlable para simular respuestas lentas. */
function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

beforeEach(() => {
  vi.clearAllMocks()
  cerrarSesion()
})

describe('usePedidos — carga inicial (tarea 6.1)', () => {
  it('sin sesión no consulta nada y no devuelve datos', () => {
    const { result } = renderHook(() => usePedidos())

    expect(result.current).toMatchObject({
      pedidos: [],
      cargando: false,
      errorCarga: null,
      sinNegocio: false,
    })
    expect(simulado.obtenerNegocioDelEmpleado).not.toHaveBeenCalled()
    expect(simulado.getPedidos).not.toHaveBeenCalled()
  })

  it('con sesión obtiene la carnicería vía RLS y carga sus pedidos', async () => {
    iniciarSesion('usuario-1')
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO_A, error: null })
    simulado.getPedidos.mockResolvedValue({ data: [PEDIDO_A], error: null })

    const { result } = renderHook(() => usePedidos())
    expect(result.current.cargando).toBe(true)

    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.pedidos).toEqual([PEDIDO_A])
    expect(result.current.errorCarga).toBeNull()
    expect(simulado.getPedidos).toHaveBeenCalledWith(NEGOCIO_A)
  })

  it('no expone el identificador interno de la carnicería', async () => {
    iniciarSesion('usuario-1')
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO_A, error: null })
    simulado.getPedidos.mockResolvedValue({ data: [], error: null })

    const { result } = renderHook(() => usePedidos())
    await waitFor(() => expect(result.current.cargando).toBe(false))

    expect(Object.keys(result.current).sort()).toEqual(
      [
        'anunciosOmitidos',
        'cargando',
        'crearPedido',
        'descartarAnunciosHasta',
        'desconectado',
        'editarPedido',
        'errorCarga',
        'errorResincronizacion',
        'etiquetaZona',
        'filtroEstado',
        'filtroZona',
        'marcarPreparado',
        'pedidos',
        'pedidosFiltrados',
        'pedidosRemotosNuevos',
        'recargar',
        'reintentarResincronizacion',
        'setFiltroEstado',
        'setFiltroZona',
        'setTextoBusqueda',
        'sinNegocio',
        'textoBusqueda',
        'vistaActualizada',
        'zonas',
      ],
    )
    expect(JSON.stringify(result.current)).not.toContain(NEGOCIO_A)
  })

  it('usuario sin carnicería: sinNegocio y no consulta pedidos', async () => {
    iniciarSesion('usuario-1')
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: null, error: null })

    const { result } = renderHook(() => usePedidos())
    await waitFor(() => expect(result.current.cargando).toBe(false))

    expect(result.current.sinNegocio).toBe(true)
    expect(result.current.pedidos).toEqual([])
    expect(result.current.errorCarga).toBeNull()
    expect(simulado.getPedidos).not.toHaveBeenCalled()
  })

  it('error al obtener la carnicería: errorCarga y no consulta pedidos', async () => {
    iniciarSesion('usuario-1')
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: null, error: 'Error de prueba' })

    const { result } = renderHook(() => usePedidos())
    await waitFor(() => expect(result.current.cargando).toBe(false))

    expect(result.current.errorCarga).toBe('Error de prueba')
    expect(result.current.sinNegocio).toBe(false)
    expect(simulado.getPedidos).not.toHaveBeenCalled()
  })

  it('error al cargar pedidos: errorCarga y lista vacía', async () => {
    iniciarSesion('usuario-1')
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO_A, error: null })
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'Sin conexión' })

    const { result } = renderHook(() => usePedidos())
    await waitFor(() => expect(result.current.cargando).toBe(false))

    expect(result.current.errorCarga).toBe('Sin conexión')
    expect(result.current.pedidos).toEqual([])
  })

  it('si la sesión se cierra durante la carga, descarta la respuesta tardía', async () => {
    iniciarSesion('usuario-1')
    const lenta = diferida()
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO_A, error: null })
    simulado.getPedidos.mockReturnValue(lenta.promesa)

    const { result, rerender } = renderHook(() => usePedidos())
    await waitFor(() => expect(simulado.getPedidos).toHaveBeenCalled())

    cerrarSesion()
    rerender()
    await act(async () => lenta.resolver({ data: [PEDIDO_A], error: null }))

    expect(result.current.pedidos).toEqual([])
    expect(result.current.cargando).toBe(false)
  })

  it('al cambiar de usuario nunca muestra pedidos de la cuenta anterior', async () => {
    iniciarSesion('usuario-a')
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO_A, error: null })
    simulado.getPedidos.mockResolvedValue({ data: [PEDIDO_A], error: null })

    const { result, rerender } = renderHook(() => usePedidos())
    await waitFor(() => expect(result.current.pedidos).toEqual([PEDIDO_A]))

    const lenta = diferida()
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO_B, error: null })
    simulado.getPedidos.mockReturnValue(lenta.promesa)
    iniciarSesion('usuario-b')
    rerender()

    // Mientras carga el nuevo usuario: nada de la cuenta anterior.
    expect(result.current.pedidos).toEqual([])
    expect(result.current.cargando).toBe(true)

    await act(async () => lenta.resolver({ data: [PEDIDO_B], error: null }))
    expect(result.current.pedidos).toEqual([PEDIDO_B])
  })

  it('recargar vuelve a consultar y limpia el error si ahora tiene éxito', async () => {
    iniciarSesion('usuario-1')
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO_A, error: null })
    simulado.getPedidos.mockResolvedValueOnce({ data: [], error: 'Sin conexión' })

    const { result } = renderHook(() => usePedidos())
    await waitFor(() => expect(result.current.errorCarga).toBe('Sin conexión'))

    simulado.getPedidos.mockResolvedValueOnce({ data: [PEDIDO_A], error: null })
    act(() => result.current.recargar())
    expect(result.current.cargando).toBe(true)

    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.errorCarga).toBeNull()
    expect(result.current.pedidos).toEqual([PEDIDO_A])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
  })
})
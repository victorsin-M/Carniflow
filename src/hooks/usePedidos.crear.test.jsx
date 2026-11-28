import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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

import { MENSAJE_CREACION_NO_DISPONIBLE, usePedidos } from './usePedidos.js'

const NEGOCIO = 'negocio-de-la-membresia'
const EXISTENTE = { id: 'p1', negocioId: NEGOCIO, folio: 1, estado: 'pendiente' }
const NUEVO = { id: 'p2', negocioId: NEGOCIO, folio: 2, estado: 'pendiente' }
const DATOS = { clienteNombre: 'Ana', tipoEntrega: 'tienda', productos: '1 kg', formaPago: 'Efectivo' }

const iniciarSesion = (id = 'usuario-1') => {
  simulado.auth = { empleado: { id }, sesionActiva: true }
}

async function montarListo() {
  iniciarSesion()
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
  simulado.getPedidos.mockResolvedValue({ data: [EXISTENTE], error: null })
  const vista = renderHook(() => usePedidos())
  await waitFor(() => expect(vista.result.current.cargando).toBe(false))
  return vista
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: null, sesionActiva: false }
})

describe('usePedidos.crearPedido (tarea 6.3)', () => {
  it('usa la carnicería obtenida vía RLS y antepone el pedido creado sin recargar', async () => {
    const { result } = await montarListo()
    simulado.createPedido.mockResolvedValue({ data: NUEVO, error: null, incierto: false })

    let respuesta
    await act(async () => {
      respuesta = await result.current.crearPedido(DATOS)
    })

    expect(simulado.createPedido).toHaveBeenCalledWith(NEGOCIO, DATOS)
    expect(respuesta).toEqual({ ok: true, pedido: NUEVO })
    expect(result.current.pedidos).toEqual([NUEVO, EXISTENTE])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('si falla, devuelve el error y no cambia la lista', async () => {
    const { result } = await montarListo()
    simulado.createPedido.mockResolvedValue({ data: null, error: 'Mensaje seguro', incierto: false })

    let respuesta
    await act(async () => {
      respuesta = await result.current.crearPedido(DATOS)
    })

    expect(respuesta).toEqual({ ok: false, error: 'Mensaje seguro' })
    expect(result.current.pedidos).toEqual([EXISTENTE])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('si el resultado es incierto, recarga la lista para comprobar si se guardó', async () => {
    const { result } = await montarListo()
    simulado.createPedido.mockResolvedValue({ data: null, error: 'Sin confirmación', incierto: true })
    simulado.getPedidos.mockResolvedValue({ data: [NUEVO, EXISTENTE], error: null })

    await act(async () => {
      await result.current.crearPedido(DATOS)
    })

    await waitFor(() => expect(result.current.pedidos).toEqual([NUEVO, EXISTENTE]))
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
  })

  it('no duplica un pedido que ya está en la lista', async () => {
    const { result } = await montarListo()
    simulado.createPedido.mockResolvedValue({ data: EXISTENTE, error: null, incierto: false })

    await act(async () => {
      await result.current.crearPedido(DATOS)
    })
    expect(result.current.pedidos).toEqual([EXISTENTE])
  })

  it.each([
    ['sin carnicería', { data: null, error: null }, null],
    ['con error de carga', { data: null, error: 'Error' }, null],
    ['con error al cargar pedidos', { data: NEGOCIO, error: null }, { data: [], error: 'Error' }],
  ])('%s no llama al servidor', async (_caso, negocio, lista) => {
    iniciarSesion()
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue(negocio)
    if (lista) simulado.getPedidos.mockResolvedValue(lista)
    const { result } = renderHook(() => usePedidos())
    await waitFor(() => expect(result.current.cargando).toBe(false))

    let respuesta
    await act(async () => {
      respuesta = await result.current.crearPedido(DATOS)
    })
    expect(respuesta).toEqual({ ok: false, error: MENSAJE_CREACION_NO_DISPONIBLE })
    expect(simulado.createPedido).not.toHaveBeenCalled()
  })

  it('sin sesión no llama al servidor', async () => {
    const { result } = renderHook(() => usePedidos())
    let respuesta
    await act(async () => {
      respuesta = await result.current.crearPedido(DATOS)
    })
    expect(respuesta.ok).toBe(false)
    expect(simulado.createPedido).not.toHaveBeenCalled()
  })

  it('si cambia de usuario mientras guarda, el pedido no aparece en la lista del nuevo usuario', async () => {
    const { result, rerender } = await montarListo()
    let responder
    simulado.createPedido.mockReturnValue(new Promise((r) => (responder = r)))

    let promesa
    act(() => {
      promesa = result.current.crearPedido(DATOS)
    })

    const OTRO = { id: 'x1', negocioId: 'otro', folio: 1, estado: 'pendiente' }
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO], error: null })
    iniciarSesion('usuario-2')
    rerender()
    await waitFor(() => expect(result.current.pedidos).toEqual([OTRO]))

    await act(async () => {
      responder({ data: NUEVO, error: null, incierto: false })
      await promesa
    })
    expect(result.current.pedidos).toEqual([OTRO])
  })
})
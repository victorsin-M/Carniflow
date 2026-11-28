import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// El filtro de estado se reinicia al cambiar la identidad del usuario aunque el
// hook siga montado (sin depender del key de PedidosPage). renderHook conserva la
// misma instancia del hook entre rerenders: aquí no se desmonta nada.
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

const pedido = (id, folio, negocioId, extra = {}) => ({
  id,
  negocioId,
  folio,
  fechaHora: `2026-11-13T1${folio % 10}:00:00Z`,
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

// Cada usuario tiene su carnicería y sus pedidos (pendientes y preparados).
const DATOS = {
  'usuario-1': {
    negocio: 'negocio-1',
    pedidos: [
      pedido('a3', 3, 'negocio-1'),
      pedido('a2', 2, 'negocio-1', { estado: 'preparado' }),
      pedido('a1', 1, 'negocio-1'),
    ],
  },
  'usuario-2': {
    negocio: 'negocio-2',
    pedidos: [
      pedido('b2', 2, 'negocio-2', { estado: 'preparado' }),
      pedido('b1', 1, 'negocio-2'),
    ],
  },
}
const ids = (lista) => lista.map((p) => p.id)

// Registro de cada render: qué usuario veía el hook y qué filtro aplicaba.
const renders = []

function iniciarSesion(id) {
  simulado.auth = { empleado: { id }, sesionActiva: true }
}
function cerrarSesion() {
  simulado.auth = { empleado: null, sesionActiva: false }
}

async function montar(usuario = 'usuario-1') {
  iniciarSesion(usuario)
  const vista = renderHook(() => {
    const valor = usePedidos()
    renders.push({
      usuario: simulado.auth.sesionActiva ? simulado.auth.empleado.id : null,
      filtroEstado: valor.filtroEstado,
      ids: ids(valor.pedidosFiltrados),
    })
    return valor
  })
  await waitFor(() => expect(vista.result.current.cargando).toBe(false))
  return vista
}

async function cambiarA(vista, usuario) {
  if (usuario) iniciarSesion(usuario)
  else cerrarSesion()
  vista.rerender()
  if (usuario) await waitFor(() => expect(vista.result.current.cargando).toBe(false))
}

function filtrar(result, valor) {
  act(() => result.current.setFiltroEstado(valor))
}

/** Renders desde `desde` (índice) en adelante. */
const rendersDesde = (desde) => renders.slice(desde)

beforeEach(() => {
  vi.clearAllMocks()
  renders.length = 0
  cerrarSesion()
  // Las respuestas dependen del usuario de la sesión en el momento de la consulta.
  simulado.obtenerNegocioDelEmpleado.mockImplementation(async () => ({
    data: DATOS[simulado.auth.empleado?.id]?.negocio ?? null,
    error: null,
  }))
  simulado.getPedidos.mockImplementation(async (negocio) => ({
    data: Object.values(DATOS).find((d) => d.negocio === negocio)?.pedidos ?? [],
    error: null,
  }))
})

describe('Cambio de usuario con el hook montado', () => {
  it('A → B: el filtro vuelve a Todos y la vista solo muestra pedidos de B', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'preparado')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['a2'])

    await cambiarA(vista, 'usuario-2')
    expect(vista.result.current.filtroEstado).toBe('')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['b2', 'b1'])
  })

  it('ningún render de B aplica el filtro de A, ni siquiera el primero tras el cambio', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'preparado')
    const desde = renders.length

    iniciarSesion('usuario-2')
    vista.rerender()
    // El render del propio cambio ya vale Todos (sin esperar a ningún efecto).
    expect(renders[desde]).toEqual({ usuario: 'usuario-2', filtroEstado: '', ids: [] })
    await waitFor(() => expect(vista.result.current.cargando).toBe(false))

    const deB = rendersDesde(desde)
    expect(deB.length).toBeGreaterThan(1)
    expect(deB.every((r) => r.usuario === 'usuario-2' && r.filtroEstado === '')).toBe(true)
    expect(deB.some((r) => r.ids.some((id) => id.startsWith('a')))).toBe(false)
  })

  it('A → B → A: al volver a A el filtro no reaparece', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'pendiente')
    await cambiarA(vista, 'usuario-2')
    const desde = renders.length

    await cambiarA(vista, 'usuario-1')
    expect(vista.result.current.filtroEstado).toBe('')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['a3', 'a2', 'a1'])
    expect(rendersDesde(desde).every((r) => r.filtroEstado === '')).toBe(true)
  })

  it('B puede elegir su propio filtro y lo conserva en sus recargas', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'preparado')
    await cambiarA(vista, 'usuario-2')

    filtrar(vista.result, 'pendiente')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['b1'])

    act(() => vista.result.current.recargar())
    await waitFor(() => expect(vista.result.current.cargando).toBe(false))
    expect(vista.result.current.filtroEstado).toBe('pendiente')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['b1'])
  })

  it('setFiltroEstado sigue siendo la misma función después de cambiar de usuario', async () => {
    const vista = await montar('usuario-1')
    const inicial = vista.result.current.setFiltroEstado
    await cambiarA(vista, 'usuario-2')
    await cambiarA(vista, null)
    await cambiarA(vista, 'usuario-1')
    expect(vista.result.current.setFiltroEstado).toBe(inicial)
  })
})

describe('Cierre de sesión y nuevo inicio de sesión con el hook montado', () => {
  it('al cerrar sesión el filtro vale Todos y no queda ningún pedido', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'preparado')
    const desde = renders.length

    await cambiarA(vista, null)
    expect(vista.result.current.filtroEstado).toBe('')
    expect(vista.result.current.pedidos).toEqual([])
    expect(vista.result.current.pedidosFiltrados).toEqual([])
    expect(rendersDesde(desde).every((r) => r.usuario === null && r.filtroEstado === '')).toBe(true)
  })

  it('cerrar sesión y volver a entrar con el MISMO usuario no recupera el filtro anterior', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'preparado')
    await cambiarA(vista, null)
    const desde = renders.length

    await cambiarA(vista, 'usuario-1')
    expect(vista.result.current.filtroEstado).toBe('')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['a3', 'a2', 'a1'])
    expect(rendersDesde(desde).every((r) => r.filtroEstado === '')).toBe(true)
  })

  it('cerrar sesión y entrar con OTRO usuario empieza en Todos', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'pendiente')
    await cambiarA(vista, null)
    await cambiarA(vista, 'usuario-2')
    expect(vista.result.current.filtroEstado).toBe('')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['b2', 'b1'])
  })

  it('un filtro elegido sin sesión no se aplica al iniciar sesión', async () => {
    const { result, rerender } = renderHook(() => usePedidos())
    filtrar(result, 'preparado')
    expect(result.current.pedidosFiltrados).toEqual([])

    iniciarSesion('usuario-1')
    rerender()
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.filtroEstado).toBe('')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a3', 'a2', 'a1'])
  })
})

describe('El mismo usuario conserva el filtro', () => {
  it('un objeto empleado nuevo con el mismo id (p. ej. renovación del token) no reinicia el filtro ni recarga', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'preparado')

    iniciarSesion('usuario-1')
    vista.rerender()
    expect(vista.result.current.filtroEstado).toBe('preparado')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['a2'])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('las recargas normales del mismo usuario conservan el filtro', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'pendiente')
    for (let i = 0; i < 2; i += 1) {
      act(() => vista.result.current.recargar())
      expect(vista.result.current.filtroEstado).toBe('pendiente')
      await waitFor(() => expect(vista.result.current.cargando).toBe(false))
      expect(vista.result.current.filtroEstado).toBe('pendiente')
    }
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['a3', 'a1'])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(3)
  })

  it('cambiar de filtro varias veces con el mismo usuario sigue funcionando tras el ajuste', async () => {
    const vista = await montar('usuario-1')
    filtrar(vista.result, 'preparado')
    filtrar(vista.result, 'pendiente')
    filtrar(vista.result, 'no-válido')
    expect(vista.result.current.filtroEstado).toBe('pendiente')
    filtrar(vista.result, '')
    expect(vista.result.current.pedidosFiltrados).toBe(vista.result.current.pedidos)
  })
})
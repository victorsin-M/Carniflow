import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Se simulan la sesión y los datos: sin Supabase ni red.
const simulado = vi.hoisted(() => ({
  logout: vi.fn(),
  recargar: vi.fn(),
  crearPedido: vi.fn(),
  editarPedido: vi.fn(),
  setFiltroEstado: vi.fn(),
  setTextoBusqueda: vi.fn(),
  setFiltroZona: vi.fn(),
  pedidos: { pedidos: [], cargando: false, errorCarga: null, sinNegocio: false },
}))

vi.mock('../../hooks/useAuth.js', () => ({
  useAuth: () => ({ logout: simulado.logout, empleado: { id: 'usuario-interno-1' } }),
}))
vi.mock('../../hooks/usePedidos.js', () => ({
  usePedidos: () => ({
    ...simulado.pedidos,
    // Sin filtro activo (Todos): la vista es la lista completa.
    pedidosFiltrados: simulado.pedidos.pedidos,
    filtroEstado: '',
    setFiltroEstado: simulado.setFiltroEstado,
    textoBusqueda: '',
    setTextoBusqueda: simulado.setTextoBusqueda,
    filtroZona: '',
    setFiltroZona: simulado.setFiltroZona,
    etiquetaZona: '',
    zonas: [],
    recargar: simulado.recargar,
    crearPedido: simulado.crearPedido,
    editarPedido: simulado.editarPedido,
    // Realtime: sin conexión perdida, sin errores y sin anuncios pendientes.
    desconectado: false,
    vistaActualizada: false,
    errorResincronizacion: null,
    pedidosRemotosNuevos: [],
    anunciosOmitidos: 0,
    descartarAnunciosHasta: vi.fn(),
    reintentarResincronizacion: vi.fn(),
  }),
}))

import PedidosPage from './PedidosPage.jsx'

const PEDIDO = {
  id: 'p1',
  negocioId: 'negocio-interno-1',
  folio: 1,
  fechaHora: '2026-11-11T15:30:00Z',
  cliente: { nombre: 'Ana López', telefono: '' },
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
  productos: '1 kg chorizo',
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
}

const datos = (cambios) => {
  simulado.pedidos = { pedidos: [], cargando: false, errorCarga: null, sinNegocio: false, ...cambios }
}

beforeEach(() => {
  vi.clearAllMocks()
  datos({})
})

describe('PedidosPage (versión mínima, solo lectura)', () => {
  it('mientras carga muestra un indicador y no la tabla', () => {
    datos({ cargando: true })
    render(<PedidosPage />)

    expect(screen.getByRole('status')).toHaveTextContent('Cargando pedidos')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('muestra los pedidos del negocio en la tabla', () => {
    datos({ pedidos: [PEDIDO] })
    render(<PedidosPage />)

    expect(screen.getByRole('heading', { name: 'Pedidos' })).toBeInTheDocument()
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByText('Ana López')).toBeInTheDocument()
    expect(screen.getByText('Tienda')).toBeInTheDocument()
  })

  it('sin pedidos muestra el mensaje informativo', () => {
    render(<PedidosPage />)
    expect(screen.getByRole('status')).toHaveTextContent('No hay pedidos registrados.')
  })

  it('error de carga: muestra el mensaje y permite reintentar', () => {
    datos({ errorCarga: 'No se pudieron cargar los pedidos. Verifica tu conexión a internet.' })
    render(<PedidosPage />)

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudieron cargar los pedidos')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(simulado.recargar).toHaveBeenCalledTimes(1)
  })

  it('cuenta sin carnicería: lo explica y no muestra la tabla', () => {
    datos({ sinNegocio: true })
    render(<PedidosPage />)

    expect(screen.getByRole('status')).toHaveTextContent(
      'Tu cuenta no está asociada a ninguna carnicería',
    )
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('no muestra identificadores internos del usuario ni de la carnicería', () => {
    datos({ pedidos: [PEDIDO] })
    const { container } = render(<PedidosPage />)

    expect(container).not.toHaveTextContent('usuario-interno-1')
    expect(container).not.toHaveTextContent('negocio-interno-1')
  })

  it('ofrece cerrar sesión, nuevo pedido, editar, marcar preparado, la búsqueda y los filtros de estado y zona; sin otros selectores', () => {
    datos({ pedidos: [PEDIDO] })
    render(<PedidosPage />)

    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Cerrar sesión',
      'Nuevo pedido',
      'Editar',
      'Marcar preparado',
    ])
    // La búsqueda es un campo de tipo search (rol searchbox, no textbox) y, sin texto,
    // no muestra el botón "Limpiar búsqueda".
    expect(screen.getByRole('searchbox', { name: 'Buscar pedido' })).toBeInTheDocument()
    // El filtro de estado son botones de opción, no botones ni selectores.
    expect(screen.getByRole('radiogroup', { name: 'Filtrar por estado' })).toBeInTheDocument()
    expect(screen.getAllByRole('radio').map((r) => r.closest('label').textContent)).toEqual([
      '✓Todos',
      'Pendientes',
      'Preparados',
    ])
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    // El único selector es el filtro de zona.
    expect(screen.getAllByRole('combobox')).toEqual([screen.getByRole('combobox', { name: 'Zona de entrega' })])
  })

  it('cerrar sesión llama a logout y deshabilita el botón mientras procesa', async () => {
    let responder
    simulado.logout.mockReturnValue(new Promise((r) => (responder = r)))
    render(<PedidosPage />)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    })
    expect(simulado.logout).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Cerrando sesión…' })).toBeDisabled()

    await act(async () => responder({ ok: true }))
  })

  it('si cerrar sesión falla, muestra el error y reactiva el botón', async () => {
    simulado.logout.mockResolvedValue({
      ok: false,
      error: 'No se pudo cerrar la sesión. Revisa tu conexión e inténtalo de nuevo.',
    })
    render(<PedidosPage />)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    })

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo cerrar la sesión')
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeEnabled()
  })
})
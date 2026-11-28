import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MENSAJES_LISTA } from '../../utils/formatoPedido.js'

// Etapa 4: casos especiales del filtro por estado que no cubren las pruebas anteriores.
// Página, filtro, tabla, fila y hook reales; solo se simulan la sesión y el servicio.
const simulado = vi.hoisted(() => ({
  auth: { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() },
  obtenerNegocioDelEmpleado: vi.fn(),
  getPedidos: vi.fn(),
  createPedido: vi.fn(),
  updatePedido: vi.fn(),
  marcarPedidoPreparado: vi.fn(),
}))

vi.mock('../../hooks/useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../../services/pedidosService.js', () => ({
  suscribirPedidos: vi.fn(() => () => Promise.resolve()),
  obtenerNegocioDelEmpleado: simulado.obtenerNegocioDelEmpleado,
  getPedidos: simulado.getPedidos,
  createPedido: simulado.createPedido,
  updatePedido: simulado.updatePedido,
  marcarPedidoPreparado: simulado.marcarPedidoPreparado,
}))

import PedidosPage from './PedidosPage.jsx'

const NEGOCIO = 'negocio-interno'

const pedido = (id, folio, extra = {}) => ({
  id,
  negocioId: NEGOCIO,
  folio,
  fechaHora: `2026-11-11T1${folio}:00:00Z`,
  cliente: { nombre: `Cliente ${folio}`, telefono: '' },
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
  productos: `Productos ${folio}`,
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...extra,
})

const P4 = pedido('p4', 4)
const P3 = pedido('p3', 3, { estado: 'preparado' })
const P2 = pedido('p2', 2)
const P1 = pedido('p1', 1, { estado: 'preparado' })
const LISTA = [P4, P3, P2, P1]
const preparado = (p) => ({ ...p, estado: 'preparado' })

const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })
const fallo = (error, extra = {}) => ({ data: null, error, incierto: false, desactualizado: false, ...extra })

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

const grupoFiltro = () => screen.queryByRole('radiogroup', { name: 'Filtrar por estado' })
const opcion = (nombre) => screen.getByRole('radio', { name: nombre })
const elegir = (nombre) => fireEvent.click(opcion(nombre))
/** Enfoca la opción y la elige, como al pulsarla con el ratón o el teclado. */
const enfocarYElegir = (nombre) => {
  const radio = opcion(nombre)
  act(() => radio.focus())
  elegir(nombre)
  return radio
}
const folios = () =>
  screen.queryAllByRole('row').slice(1).map((f) => within(f).getAllByRole('cell')[0].textContent)
const fila = (folio) => screen.getByText(`Cliente ${folio}`).closest('tr')
const botonMarcar = (folio) =>
  screen.getByRole('button', { name: `Marcar preparado el pedido #000${folio}` })

async function montar(lista = LISTA) {
  simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
  const vista = render(<PedidosPage />)
  await screen.findByRole('radiogroup', { name: 'Filtrar por estado' })
  return vista
}

async function confirmarMarcado(folio) {
  fireEvent.click(botonMarcar(folio))
  const grupo = screen.getByRole('group', { name: `¿Marcar #000${folio} como preparado?` })
  await act(async () => {
    fireEvent.click(within(grupo).getByRole('button', { name: 'Confirmar' }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
})

describe('Recarga fallida con un filtro activo', () => {
  it('muestra el error sin filtro ni mensajes del filtro; "Reintentar" recupera la vista con el mismo filtro', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(
      fallo('Este pedido ya está preparado.', { desactualizado: true }),
    )
    await montar()
    elegir('Pendientes')
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'No se pudieron cargar los pedidos.' })
    await confirmarMarcado(4)

    await screen.findByText('No se pudieron cargar los pedidos.')
    // Nada sugiere que la carnicería no tenga pedidos o que no haya pendientes.
    expect(grupoFiltro()).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText(MENSAJES_LISTA.sinPendientes)).not.toBeInTheDocument()
    expect(screen.queryByText(MENSAJES_LISTA.sinPedidos)).not.toBeInTheDocument()
    expect(screen.queryByText(/marcado como preparado/)).not.toBeInTheDocument()

    simulado.getPedidos.mockResolvedValue({ data: [preparado(P4), P3, P2, P1], error: null })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    })
    await screen.findByRole('radiogroup', { name: 'Filtrar por estado' })
    expect(opcion('Pendientes')).toBeChecked()
    expect(folios()).toEqual(['#0002'])
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
  })

  it('con Pendientes, un marcado desactualizado recarga y el foco no se pierde: va a "Nuevo pedido"', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(
      fallo('Este pedido ya está preparado.', { desactualizado: true }),
    )
    await montar()
    elegir('Pendientes')
    simulado.getPedidos.mockResolvedValue({ data: [preparado(P4), P3, P2, P1], error: null })
    await confirmarMarcado(4)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toHaveFocus())
    expect(opcion('Pendientes')).toBeChecked()
    expect(folios()).toEqual(['#0002'])
  })
})

describe('Operación que termina mientras su fila está oculta por el filtro', () => {
  it('éxito: el pedido aparece en Preparados, sin botones ni "Marcando…", y el foco se queda en el filtro', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    await montar()
    await confirmarMarcado(4)

    const preparados = enfocarYElegir('Preparados')
    expect(screen.queryByText('Cliente 4')).not.toBeInTheDocument()

    await act(async () => lenta.resolver(exito(preparado(P4))))
    expect(folios()).toEqual(['#0004', '#0003', '#0001'])
    expect(within(fila(4)).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(screen.getByText('Pedido #0004 marcado como preparado.')).toBeInTheDocument()
    expect(preparados).toHaveFocus()
  })

  it('error: alerta sin éxito; al volver a Pendientes la fila tiene sus botones y se puede reintentar', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    await montar()
    await confirmarMarcado(4)

    const preparados = enfocarYElegir('Preparados')
    await act(async () => lenta.resolver(fallo('No tienes permiso para realizar esta acción.')))

    expect(screen.getByRole('alert')).toHaveTextContent('No tienes permiso')
    expect(screen.queryByText(/marcado como preparado/)).not.toBeInTheDocument()
    expect(preparados).toHaveFocus()

    // El bloqueo se liberó al terminar: la fila no queda atascada en "Marcando…".
    elegir('Pendientes')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(within(fila(4)).getByRole('button', { name: 'Editar pedido #0004' })).toBeInTheDocument()

    simulado.marcarPedidoPreparado.mockResolvedValueOnce(exito(preparado(P4)))
    await confirmarMarcado(4)
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Pedido #0004 marcado como preparado.')).toBeInTheDocument()
  })
})

describe('Cambio de filtro durante un marcado en curso', () => {
  it('no libera el bloqueo: el pedido sigue sin "Editar" ni "Marcar preparado" en todas las vistas', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    await montar()
    await confirmarMarcado(4)

    for (const nombre of ['Pendientes', 'Todos']) {
      elegir(nombre)
      const celda = within(fila(4))
      expect(celda.getByRole('group', { name: 'Marcando #0004 como preparado…' })).toBeInTheDocument()
      expect(celda.queryByRole('button', { name: /Editar/ })).not.toBeInTheDocument()
      expect(celda.queryByRole('button', { name: /^Marcar preparado/ })).not.toBeInTheDocument()
      // Los demás pedidos pendientes conservan sus acciones.
      expect(within(fila(2)).getByRole('button', { name: 'Editar pedido #0002' })).toBeInTheDocument()
    }

    await act(async () => lenta.resolver(exito(preparado(P4))))
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(simulado.updatePedido).not.toHaveBeenCalled()
  })
})

describe('Mensajes accesibles al cambiar de filtro', () => {
  it('con resultados en cada vista, cambiar de filtro no añade alertas ni mensajes de estado', async () => {
    await montar()
    for (const nombre of ['Pendientes', 'Preparados', 'Todos']) {
      elegir(nombre)
      expect(screen.queryAllByRole('alert')).toHaveLength(0)
      expect(screen.queryAllByRole('status')).toHaveLength(0)
    }
  })

  it('sin resultados hay exactamente un mensaje de estado de la lista, y es informativo', async () => {
    await montar([P3, P1])
    elegir('Pendientes')
    const estados = screen.getAllByRole('status')
    expect(estados).toHaveLength(1)
    expect(estados[0]).toHaveTextContent(MENSAJES_LISTA.sinPendientes)
    expect(screen.queryAllByRole('alert')).toHaveLength(0)
  })
})
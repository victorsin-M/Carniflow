import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Flujo real página → hook → formulario; solo se simulan la sesión y el servicio.
const simulado = vi.hoisted(() => ({
  logout: vi.fn(),
  obtenerNegocioDelEmpleado: vi.fn(),
  getPedidos: vi.fn(),
  createPedido: vi.fn(),
  updatePedido: vi.fn(),
  marcarPedidoPreparado: vi.fn(),
}))

vi.mock('../../hooks/useAuth.js', () => ({
  useAuth: () => ({ logout: simulado.logout, empleado: { id: 'usuario-1' }, sesionActiva: true }),
}))
vi.mock('../../services/pedidosService.js', () => ({
  suscribirPedidos: vi.fn(() => () => Promise.resolve()),
  obtenerNegocioDelEmpleado: simulado.obtenerNegocioDelEmpleado,
  getPedidos: simulado.getPedidos,
  createPedido: simulado.createPedido,
  updatePedido: simulado.updatePedido,
  marcarPedidoPreparado: simulado.marcarPedidoPreparado,
}))

import PedidosPage from './PedidosPage.jsx'

const NUEVO = {
  id: 'p-nuevo',
  negocioId: 'negocio-interno',
  folio: 12,
  fechaHora: '2026-11-11T16:00:00Z',
  cliente: { nombre: 'Ana López', telefono: '' },
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
  productos: '2 kg arrachera',
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
}

const botonNuevo = () => screen.getByRole('button', { name: 'Nuevo pedido' })

async function montar() {
  render(<PedidosPage />)
  await screen.findByText('No hay pedidos registrados.')
}

async function capturarYGuardar() {
  fireEvent.click(botonNuevo())
  fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del cliente' }), {
    target: { value: 'Ana López' },
  })
  fireEvent.change(screen.getByRole('combobox', { name: 'Tipo de entrega' }), {
    target: { value: 'tienda' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Productos y cantidades' }), {
    target: { value: '2 kg arrachera' },
  })
  fireEvent.change(screen.getByRole('combobox', { name: 'Forma de pago' }), {
    target: { value: 'Efectivo' },
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar pedido' }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'negocio-interno', error: null })
  simulado.getPedidos.mockResolvedValue({ data: [], error: null })
})

describe('PedidosPage — creación de pedidos', () => {
  it('"Nuevo pedido" abre el formulario', async () => {
    await montar()
    fireEvent.click(botonNuevo())
    expect(screen.getByRole('dialog', { name: 'Nuevo pedido' })).toBeInTheDocument()
  })

  it('al guardar: cierra el panel, confirma y muestra el pedido sin recargar la página', async () => {
    simulado.createPedido.mockResolvedValue({ data: NUEVO, error: null, incierto: false })
    await montar()

    await capturarYGuardar()

    expect(simulado.createPedido).toHaveBeenCalledWith(
      'negocio-interno',
      expect.objectContaining({ clienteNombre: 'Ana López', importe: null, tipoEntrega: 'tienda' }),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Pedido #0012 registrado.')).toBeInTheDocument()
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByText('Ana López')).toBeInTheDocument()
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(botonNuevo()).toHaveFocus())
  })

  it('si el guardado falla, el panel sigue abierto con el error y los datos', async () => {
    simulado.createPedido.mockResolvedValue({
      data: null,
      error: 'No tienes permiso para registrar pedidos en esta carnicería.',
      incierto: false,
    })
    await montar()

    await capturarYGuardar()

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('No tienes permiso para registrar pedidos')
    expect(screen.getByRole('textbox', { name: 'Nombre del cliente' })).toHaveValue('Ana López')
    expect(screen.queryByText(/registrado\./)).not.toBeInTheDocument()
  })

  it('cancelar cierra el panel sin llamar al servidor y devuelve el foco', async () => {
    await montar()
    fireEvent.click(botonNuevo())
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(simulado.createPedido).not.toHaveBeenCalled()
    await waitFor(() => expect(botonNuevo()).toHaveFocus())
  })

  it('al abrir otro pedido, el formulario empieza vacío y desaparece la confirmación', async () => {
    simulado.createPedido.mockResolvedValue({ data: NUEVO, error: null, incierto: false })
    await montar()
    await capturarYGuardar()

    fireEvent.click(botonNuevo())
    expect(screen.getByRole('textbox', { name: 'Nombre del cliente' })).toHaveValue('')
    expect(screen.queryByText('Pedido #0012 registrado.')).not.toBeInTheDocument()
  })

  it.each([
    ['cuenta sin carnicería', () =>
      simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: null, error: null }),
      'Tu cuenta no está asociada'],
    ['error de carga', () =>
      simulado.getPedidos.mockResolvedValue({ data: [], error: 'No se pudieron cargar los pedidos.' }),
      'No se pudieron cargar los pedidos.'],
  ])('%s: no ofrece "Nuevo pedido"', async (_caso, preparar, texto) => {
    preparar()
    render(<PedidosPage />)
    await screen.findByText(texto, { exact: false })
    expect(screen.queryByRole('button', { name: 'Nuevo pedido' })).not.toBeInTheDocument()
  })
})
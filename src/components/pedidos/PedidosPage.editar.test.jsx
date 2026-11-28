import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Página, hook y formulario reales; solo se simulan la sesión y el servicio.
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

const P3 = pedido('p3', 3)
const P2 = pedido('p2', 2, { estado: 'preparado' })
const P1 = pedido('p1', 1)
const LISTA = [P3, P2, P1]

const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })
const fallo = (error, extra = {}) => ({ data: null, error, incierto: false, desactualizado: false, ...extra })

const botonEditar = (folio) => screen.getByRole('button', { name: `Editar pedido #000${folio}` })
const productos = () => screen.getByRole('textbox', { name: 'Productos y cantidades' })

async function montar(lista = LISTA) {
  simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
  const vista = render(<PedidosPage />)
  await screen.findByRole('table')
  return vista
}

async function abrirEdicion(folio) {
  fireEvent.click(botonEditar(folio))
  return screen.findByRole('dialog', { name: `Editar pedido #000${folio}` })
}

async function guardarCambios() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
})

describe('Botón "Editar" en la tabla', () => {
  it('aparece solo en los pedidos pendientes, en una columna "Acciones"', async () => {
    await montar()
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toContain('Acciones')
    expect(botonEditar(3)).toBeInTheDocument()
    expect(botonEditar(1)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar pedido #0002' })).not.toBeInTheDocument()

    const filaPreparada = screen.getByText('Cliente 2').closest('tr')
    expect(within(filaPreparada).queryByRole('button')).not.toBeInTheDocument()
  })

  it('abre el formulario con los datos del pedido seleccionado', async () => {
    await montar()
    await abrirEdicion(1)
    expect(screen.getByRole('textbox', { name: 'Nombre del cliente' })).toHaveValue('Cliente 1')
    expect(productos()).toHaveValue('Productos 1')
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeInTheDocument()
  })

  it('cada edición carga los datos de su propio pedido (key por id)', async () => {
    await montar()
    await abrirEdicion(1)
    fireEvent.change(productos(), { target: { value: 'escrito y descartado' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

    await abrirEdicion(3)
    expect(productos()).toHaveValue('Productos 3')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

    await abrirEdicion(1)
    expect(productos()).toHaveValue('Productos 1')
  })
})

describe('Guardar una edición', () => {
  it('usa editarPedido → updatePedido, cierra, confirma con el folio y actualiza la fila sin recargar', async () => {
    const editado = { ...P1, productos: '3 kg arrachera' }
    simulado.updatePedido.mockResolvedValue(exito(editado))
    await montar()
    await abrirEdicion(1)

    fireEvent.change(productos(), { target: { value: '3 kg arrachera' } })
    await guardarCambios()

    expect(simulado.updatePedido).toHaveBeenCalledTimes(1)
    expect(simulado.updatePedido).toHaveBeenCalledWith('p1', expect.objectContaining({ productos: '3 kg arrachera' }))
    expect(simulado.createPedido).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Pedido #0001 actualizado.')).toBeInTheDocument()
    expect(screen.getByText('3 kg arrachera')).toBeInTheDocument()
    expect(screen.queryByText('Productos 1')).not.toBeInTheDocument()
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(botonEditar(1)).toHaveFocus())
  })

  it('conserva el orden de la tabla', async () => {
    simulado.updatePedido.mockResolvedValue(exito({ ...P3, productos: 'nuevo' }))
    await montar()
    await abrirEdicion(3)
    fireEvent.change(productos(), { target: { value: 'nuevo' } })
    await guardarCambios()

    const folios = screen.getAllByRole('row').slice(1).map((f) => within(f).getAllByRole('cell')[0].textContent)
    expect(folios).toEqual(['#0003', '#0002', '#0001'])
  })

  it('si falla, el panel sigue abierto con el error y los datos escritos', async () => {
    simulado.updatePedido.mockResolvedValue(fallo('El nombre del cliente es obligatorio.'))
    await montar()
    await abrirEdicion(1)
    fireEvent.change(productos(), { target: { value: '5 kg arrachera' } })
    await guardarCambios()

    expect(screen.getByRole('dialog', { name: 'Editar pedido #0001' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('El nombre del cliente es obligatorio.')
    expect(productos()).toHaveValue('5 kg arrachera')
    expect(screen.queryByText(/actualizado\./)).not.toBeInTheDocument()
  })
})

describe('Cancelar y foco', () => {
  it('cancelar no guarda y devuelve el foco al botón "Editar" del pedido', async () => {
    await montar()
    await abrirEdicion(1)
    fireEvent.change(productos(), { target: { value: 'no se guarda' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(simulado.updatePedido).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Productos 1')).toBeInTheDocument()
    await waitFor(() => expect(botonEditar(1)).toHaveFocus())
  })

  it('Escape también cancela y devuelve el foco', async () => {
    await montar()
    await abrirEdicion(3)
    fireEvent.keyDown(productos(), { key: 'Escape' })
    await waitFor(() => expect(botonEditar(3)).toHaveFocus())
  })

  it('si el pedido dejó de estar pendiente, el foco va a "Nuevo pedido" tras recargar', async () => {
    simulado.updatePedido.mockResolvedValue(
      fallo('Este pedido ya no está pendiente y no se puede editar.', { desactualizado: true }),
    )
    await montar()
    await abrirEdicion(1)
    simulado.getPedidos.mockResolvedValue({ data: [P3, P2, { ...P1, estado: 'preparado' }], error: null })
    fireEvent.change(productos(), { target: { value: 'otro' } })
    await guardarCambios()

    // El panel sigue abierto durante y después de la recarga.
    expect(screen.getByRole('alert')).toHaveTextContent('ya no está pendiente')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Editar pedido #0001' })).not.toBeInTheDocument())
    expect(productos()).toHaveValue('otro')

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toHaveFocus())
  })

  it('si la lista se está recargando al cerrar, espera y luego enfoca el botón del pedido', async () => {
    let responder
    simulado.updatePedido.mockResolvedValue(fallo('Sin confirmación', { incierto: true }))
    await montar()
    await abrirEdicion(1)
    simulado.getPedidos.mockReturnValue(new Promise((r) => (responder = r)))
    fireEvent.change(productos(), { target: { value: 'otro' } })
    await guardarCambios()

    expect(screen.getByText('Cargando pedidos…')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(document.activeElement).toBe(document.body)

    await act(async () => responder({ data: LISTA, error: null }))
    await waitFor(() => expect(botonEditar(1)).toHaveFocus())
  })

  it('si tras recargar no hay ningún botón disponible, el foco va al título "Pedidos"', async () => {
    simulado.updatePedido.mockResolvedValue(fallo('Ya no disponible', { desactualizado: true }))
    await montar()
    await abrirEdicion(1)
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'No se pudieron cargar los pedidos.' })
    fireEvent.change(productos(), { target: { value: 'otro' } })
    await guardarCambios()

    await screen.findByText('No se pudieron cargar los pedidos.')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Pedidos' })).toHaveFocus())
  })
})

describe('Creación y sesión siguen funcionando', () => {
  it('"Nuevo pedido" abre un formulario vacío y registra con createPedido', async () => {
    const nuevo = pedido('p4', 4)
    simulado.createPedido.mockResolvedValue({ data: nuevo, error: null, incierto: false })
    await montar()
    await abrirEdicion(1)
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

    fireEvent.click(screen.getByRole('button', { name: 'Nuevo pedido' }))
    await screen.findByRole('dialog', { name: 'Nuevo pedido' })
    expect(screen.getByRole('textbox', { name: 'Nombre del cliente' })).toHaveValue('')

    fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del cliente' }), { target: { value: 'Cliente 4' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo de entrega' }), { target: { value: 'tienda' } })
    fireEvent.change(productos(), { target: { value: 'Productos 4' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de pago' }), { target: { value: 'Efectivo' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guardar pedido' }))
    })

    expect(simulado.createPedido).toHaveBeenCalledTimes(1)
    expect(simulado.updatePedido).not.toHaveBeenCalled()
    expect(screen.getByText('Pedido #0004 registrado.')).toBeInTheDocument()
    expect(botonEditar(4)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toHaveFocus())
  })

  it('si cambia el usuario con el panel abierto, el panel se cierra y no queda nada de la cuenta anterior', async () => {
    const { rerender } = await montar()
    await abrirEdicion(1)

    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [pedido('x9', 9, { negocioId: 'otro-negocio' })], error: null })
    simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)

    await screen.findByText('Cliente 9')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Cliente 1')).not.toBeInTheDocument()
    expect(simulado.updatePedido).not.toHaveBeenCalled()
  })
})
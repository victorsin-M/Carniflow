import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Etapa 4.1: aviso de creación con Preparados y foco al cerrar confirmaciones con el filtro.
// Página, filtro, tabla, fila y hook reales; solo se simulan la sesión y el servicio.
// En jsdom fireEvent.click no mueve el foco: hacer clic en una opción con el foco dentro
// de una confirmación reproduce el caso de los navegadores que no enfocan el radio (Safari).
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

const AVISO_5 = 'Pedido #0005 registrado. Está en Pendientes, por eso no aparece con el filtro Preparados.'
const opcion = (nombre) => screen.getByRole('radio', { name: nombre })
const elegir = (nombre) => fireEvent.click(opcion(nombre))
const folios = () =>
  screen.queryAllByRole('row').slice(1).map((f) => within(f).getAllByRole('cell')[0].textContent)
const fila = (folio) => screen.getByText(`Cliente ${folio}`).closest('tr')
const botonMarcar = (folio) =>
  screen.getByRole('button', { name: `Marcar preparado el pedido #000${folio}` })
const confirmacion = (folio) => screen.getByRole('group', { name: `¿Marcar #000${folio} como preparado?` })
const enProceso = (folio) => screen.getByRole('group', { name: `Marcando #000${folio} como preparado…` })

async function montar(lista = LISTA) {
  simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
  const vista = render(<PedidosPage />)
  await screen.findByRole('radiogroup', { name: 'Filtrar por estado' })
  return vista
}

async function crearPedidoNuevo(nuevo) {
  simulado.createPedido.mockResolvedValue({ data: nuevo, error: null, incierto: false })
  fireEvent.click(screen.getByRole('button', { name: 'Nuevo pedido' }))
  await screen.findByRole('dialog', { name: 'Nuevo pedido' })
  fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del cliente' }), { target: { value: nuevo.cliente.nombre } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Tipo de entrega' }), { target: { value: 'tienda' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Productos y cantidades' }), { target: { value: nuevo.productos } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Forma de pago' }), { target: { value: 'Efectivo' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar pedido' }))
  })
}

async function confirmarMarcado(folio) {
  fireEvent.click(botonMarcar(folio))
  await act(async () => {
    fireEvent.click(within(confirmacion(folio)).getByRole('button', { name: 'Confirmar' }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
})

describe('Aviso "Está en Pendientes" al crear con Preparados', () => {
  it('se conserva mientras sigue Preparados (también al pulsar de nuevo la opción ya elegida)', async () => {
    await montar()
    elegir('Preparados')
    await crearPedidoNuevo(pedido('p5', 5))

    expect(screen.getByText(AVISO_5)).toBeInTheDocument()
    elegir('Preparados')
    expect(opcion('Preparados')).toBeChecked()
    expect(screen.getByText(AVISO_5)).toBeInTheDocument()
  })

  it.each(['Pendientes', 'Todos'])('se retira al cambiar a %s, donde el pedido sí aparece', async (nombre) => {
    await montar()
    elegir('Preparados')
    await crearPedidoNuevo(pedido('p5', 5))

    elegir(nombre)
    expect(screen.queryByText(AVISO_5)).not.toBeInTheDocument()
    expect(screen.queryByText(/registrado/)).not.toBeInTheDocument()
    expect(folios()[0]).toBe('#0005')
  })

  it('no reaparece al volver a Preparados', async () => {
    await montar()
    elegir('Preparados')
    await crearPedidoNuevo(pedido('p5', 5))
    elegir('Pendientes')
    elegir('Preparados')
    expect(screen.queryByText(AVISO_5)).not.toBeInTheDocument()
  })
})

describe('Cambiar de filtro conserva los demás mensajes', () => {
  it('el mensaje normal de registro (creado con Pendientes) se conserva', async () => {
    await montar()
    elegir('Pendientes')
    await crearPedidoNuevo(pedido('p5', 5))
    elegir('Preparados')
    expect(screen.getByText('Pedido #0005 registrado.')).toBeInTheDocument()
  })

  it('el mensaje de éxito de un marcado se conserva', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P4)))
    await montar()
    await confirmarMarcado(4)
    elegir('Preparados')
    expect(screen.getByText('Pedido #0004 marcado como preparado.')).toBeInTheDocument()
  })

  it('la alerta de error de un marcado se conserva', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('No tienes permiso para realizar esta acción.'))
    await montar()
    await confirmarMarcado(4)
    elegir('Pendientes')
    expect(screen.getByRole('alert')).toHaveTextContent('No tienes permiso')
  })

  it('la alerta de un marcado incierto se conserva y no hay reintento', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(
      fallo('No se pudo confirmar si el pedido quedó preparado.', { incierto: true }),
    )
    await montar()
    await confirmarMarcado(4)
    await screen.findByRole('radiogroup', { name: 'Filtrar por estado' })
    elegir('Preparados')
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo confirmar')
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
  })

  it('un aviso ya sustituido por otro mensaje no hace que ese otro se borre', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P2)))
    await montar()
    elegir('Preparados')
    await crearPedidoNuevo(pedido('p5', 5))
    expect(screen.getByText(AVISO_5)).toBeInTheDocument()

    // Pasar a Todos retira el aviso; marcar después muestra otro mensaje.
    elegir('Todos')
    await confirmarMarcado(2)
    expect(screen.getByText('Pedido #0002 marcado como preparado.')).toBeInTheDocument()
    elegir('Pendientes')
    expect(screen.getByText('Pedido #0002 marcado como preparado.')).toBeInTheDocument()
  })
})

describe('Foco al cerrar una confirmación cambiando de filtro', () => {
  it('foco en "Cancelar" de la confirmación: tras el cambio va a la opción elegida', async () => {
    await montar()
    fireEvent.click(botonMarcar(4))
    expect(within(confirmacion(4)).getByRole('button', { name: 'Cancelar' })).toHaveFocus()

    elegir('Pendientes')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    await waitFor(() => expect(opcion('Pendientes')).toHaveFocus())
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('foco en "Confirmar" de la confirmación: también va a la opción elegida', async () => {
    await montar()
    fireEvent.click(botonMarcar(2))
    const confirmar = within(confirmacion(2)).getByRole('button', { name: 'Confirmar' })
    act(() => confirmar.focus())

    elegir('Preparados')
    await waitFor(() => expect(opcion('Preparados')).toHaveFocus())
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('si el foco ya está en la opción elegida, se queda ahí', async () => {
    await montar()
    fireEvent.click(botonMarcar(4))
    const preparados = opcion('Preparados')
    act(() => preparados.focus())
    elegir('Preparados')
    await waitFor(() => expect(screen.queryByRole('group')).not.toBeInTheDocument())
    expect(preparados).toHaveFocus()
  })

  it('si el foco está en otro control fuera de la confirmación, no se mueve', async () => {
    await montar()
    fireEvent.click(botonMarcar(4))
    const nuevo = screen.getByRole('button', { name: 'Nuevo pedido' })
    act(() => nuevo.focus())

    elegir('Pendientes')
    await waitFor(() => expect(screen.queryByRole('group')).not.toBeInTheDocument())
    expect(nuevo).toHaveFocus()
  })

  it('sin confirmación abierta, cambiar de filtro no mueve el foco', async () => {
    await montar()
    const editar = screen.getByRole('button', { name: 'Editar pedido #0002' })
    act(() => editar.focus())
    elegir('Pendientes')
    expect(editar).toHaveFocus()
  })
})

describe('Foco con un marcado en curso', () => {
  it('si la fila sigue visible, el foco se queda en la confirmación en proceso y la operación continúa', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    await montar()
    await confirmarMarcado(4)
    expect(enProceso(4)).toContainElement(document.activeElement)

    elegir('Pendientes')
    expect(enProceso(4)).toContainElement(document.activeElement)

    await act(async () => lenta.resolver(exito(preparado(P4))))
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Pedido #0004 marcado como preparado.')).toBeInTheDocument()
  })

  it('si el filtro oculta la fila en proceso, el foco va a la opción elegida y la operación termina igual', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    await montar()
    await confirmarMarcado(4)
    expect(enProceso(4)).toContainElement(document.activeElement)

    elegir('Preparados')
    expect(screen.queryByText('Cliente 4')).not.toBeInTheDocument()
    await waitFor(() => expect(opcion('Preparados')).toHaveFocus())

    await act(async () => lenta.resolver(exito(preparado(P4))))
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(folios()).toEqual(['#0004', '#0003', '#0001'])
    expect(within(fila(4)).queryByRole('button')).not.toBeInTheDocument()
    // El mensaje de éxito no le quita el foco al filtro.
    expect(opcion('Preparados')).toHaveFocus()
  })
})
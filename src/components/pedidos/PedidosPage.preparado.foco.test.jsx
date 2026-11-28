import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatearFolio } from '../../utils/formatoPedido.js'

// Foco y accesibilidad del mensaje de éxito de "Marcar preparado".
// Página, tabla, fila y hook reales; solo se simulan la sesión y el servicio.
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
  fechaHora: '2026-11-11T12:00:00Z',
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
const preparado = (p) => ({ ...p, estado: 'preparado' })

const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })
const fallo = (error, extra = {}) => ({ data: null, error, incierto: false, desactualizado: false, ...extra })

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

const textoExito = (folio) => `Pedido ${formatearFolio(folio)} marcado como preparado.`
const fila = (folio) => screen.getByText(`Cliente ${folio}`).closest('tr')
const botonMarcar = (folio) =>
  screen.getByRole('button', { name: `Marcar preparado el pedido ${formatearFolio(folio)}` })
const confirmacionDe = (folio) =>
  screen.getByRole('group', { name: `¿Marcar ${formatearFolio(folio)} como preparado?` })
const boton = (contenedor, nombre) => within(contenedor).getByRole('button', { name: nombre })
const mensajesDeExito = () => screen.queryAllByText(/marcado como preparado\./)

async function montar(lista = LISTA) {
  simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
  const vista = render(<PedidosPage />)
  await screen.findByRole('table')
  return vista
}

function pedirConfirmacion(folio) {
  fireEvent.click(botonMarcar(folio))
  return confirmacionDe(folio)
}

async function confirmar(folio) {
  const grupo = pedirConfirmacion(folio)
  await act(async () => {
    fireEvent.click(boton(grupo, 'Confirmar'))
  })
}

/** Deja un marcado en curso ("Marcando…") y devuelve la función que lo resuelve. */
async function marcadoEnCurso(objetivo) {
  const lenta = diferida()
  simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
  await confirmar(objetivo.folio)
  return async (respuesta = exito(preparado(objetivo))) => {
    await act(async () => lenta.resolver(respuesta))
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
})

describe('Mensaje de éxito: texto, folio y foco', () => {
  it.each([1, 27, 345, 6789])('folio %i: el mensaje usa el folio real y recibe el foco', async (folio) => {
    const objetivo = pedido(`id-${folio}`, folio)
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(objetivo)))
    await montar([objetivo])
    await confirmar(folio)

    const mensaje = screen.getByText(textoExito(folio))
    expect(mensaje).toHaveTextContent(new RegExp(`^Pedido #${String(folio).padStart(4, '0')} marcado como preparado\\.$`))
    await waitFor(() => expect(mensaje).toHaveFocus())
    expect(mensajesDeExito()).toHaveLength(1)
  })

  it('el mensaje es un único elemento enfocable por programa (tabIndex=-1) con role="status" y sin aria-live adicional', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P1)))
    await montar()
    await confirmar(1)

    const mensaje = screen.getByText(textoExito(1))
    expect(mensaje).toHaveAttribute('role', 'status')
    expect(mensaje).toHaveAttribute('tabindex', '-1')
    expect(mensaje).not.toHaveAttribute('aria-live')
    // No queda fuera del orden de tabulación de forma permanente ni duplica el texto.
    expect(screen.getAllByRole('status').filter((e) => e.textContent.includes('marcado como preparado'))).toHaveLength(1)
    expect(within(mensaje).queryByRole('button')).not.toBeInTheDocument()
  })

  it('el foco llega al mensaje si el empleado había hecho clic fuera de los controles (foco en body)', async () => {
    await montar()
    const resolver = await marcadoEnCurso(P1)
    act(() => document.activeElement.blur())
    expect(document.activeElement).toBe(document.body)

    await resolver()
    await waitFor(() => expect(screen.getByText(textoExito(1))).toHaveFocus())
  })

  it('si la lista se está recargando cuando llega el éxito, espera a que termine y luego enfoca el mensaje', async () => {
    const recarga = diferida()
    await montar()
    const resolver = await marcadoEnCurso(P1)

    // Otro marcado incierto provoca una recarga mientras #0001 sigue en curso.
    simulado.marcarPedidoPreparado.mockResolvedValueOnce(fallo('No se pudo confirmar.', { incierto: true }))
    simulado.getPedidos.mockReturnValue(recarga.promesa)
    await confirmar(3)
    expect(screen.getByText('Cargando pedidos…')).toBeInTheDocument()

    await resolver()
    const mensaje = screen.getByText(textoExito(1))
    expect(mensaje).not.toHaveFocus()

    await act(async () => recarga.resolver({ data: [P3, P2, preparado(P1)], error: null }))
    await waitFor(() => expect(mensaje).toHaveFocus())
    expect(within(fila(1)).getByText('Preparado')).toBeInTheDocument()
  })

  it('con dos marcados simultáneos, el foco va al mensaje cuando termina el que tiene el foco', async () => {
    await montar()
    const resolver1 = await marcadoEnCurso(P1)
    const resolver3 = await marcadoEnCurso(P3)
    // El foco sigue dentro de la confirmación de #0003 (en espera): terminar #0001 no lo mueve.
    const grupo3 = screen.getByRole('group', { name: 'Marcando #0003 como preparado…' })
    expect(grupo3).toContainElement(document.activeElement)
    await resolver1()
    expect(screen.getByText(textoExito(1))).not.toHaveFocus()
    expect(grupo3).toContainElement(document.activeElement)

    await resolver3()
    const mensaje = screen.getByText(textoExito(3))
    await waitFor(() => expect(mensaje).toHaveFocus())
    expect(mensajesDeExito()).toHaveLength(1)
  })
})

describe('El foco no se roba si el empleado está en otro control', () => {
  it.each([
    ['"Nuevo pedido"', () => screen.getByRole('button', { name: 'Nuevo pedido' })],
    ['"Cerrar sesión"', () => screen.getByRole('button', { name: 'Cerrar sesión' })],
    ['"Editar" de otro pedido', () => screen.getByRole('button', { name: 'Editar pedido #0003' })],
    ['"Marcar preparado" de otro pedido', () => botonMarcar(3)],
  ])('foco en %s: el mensaje aparece pero el foco se queda', async (_caso, control) => {
    await montar()
    const resolver = await marcadoEnCurso(P1)
    act(() => control().focus())

    await resolver()
    expect(screen.getByText(textoExito(1))).toBeInTheDocument()
    expect(control()).toHaveFocus()
  })

  it('con el panel "Nuevo pedido" abierto, el foco sigue en el formulario y al cerrarlo vuelve a "Nuevo pedido"', async () => {
    await montar()
    const resolver = await marcadoEnCurso(P1)
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo pedido' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Nuevo pedido' })
    const nombre = within(dialogo).getByRole('textbox', { name: 'Nombre del cliente' })
    expect(nombre).toHaveFocus()

    await resolver()
    expect(screen.getByText(textoExito(1))).toBeInTheDocument()
    expect(nombre).toHaveFocus()

    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toHaveFocus())
  })
})

describe('Cancelar devuelve el foco al botón adecuado', () => {
  it('al abrir la confirmación de otra fila, el foco pasa a su "Cancelar"; al cancelar vuelve a SU botón', async () => {
    await montar()
    pedirConfirmacion(3)
    const segunda = pedirConfirmacion(1)
    expect(boton(segunda, 'Cancelar')).toHaveFocus()

    fireEvent.click(boton(segunda, 'Cancelar'))
    await waitFor(() => expect(botonMarcar(1)).toHaveFocus())
    expect(botonMarcar(3)).not.toHaveFocus()
  })

  it('tras un éxito, abrir otra confirmación quita el mensaje anterior y cancelar no lo vuelve a mostrar', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P1)))
    await montar()
    await confirmar(1)
    expect(screen.getByText(textoExito(1))).toBeInTheDocument()

    fireEvent.click(boton(pedirConfirmacion(3), 'Cancelar'))
    expect(mensajesDeExito()).toHaveLength(0)
    await waitFor(() => expect(botonMarcar(3)).toHaveFocus())
  })

  it('tras un error, la alerta aparece y el foco vuelve a "Marcar preparado" de la misma fila, no al mensaje', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('No tienes permiso para realizar esta acción.'))
    await montar()
    await confirmar(3)

    expect(screen.getByRole('alert')).toHaveTextContent('No tienes permiso')
    expect(mensajesDeExito()).toHaveLength(0)
    await waitFor(() => expect(botonMarcar(3)).toHaveFocus())
  })
})

describe('Cambio de sesión: no quedan mensajes de la cuenta anterior', () => {
  const OTRO = pedido('x9', 9, { negocioId: 'otro-negocio' })

  it('un mensaje de éxito visible desaparece al cambiar de usuario', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P1)))
    const { rerender } = await montar()
    await confirmar(1)
    expect(screen.getByText(textoExito(1))).toBeInTheDocument()

    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO], error: null })
    simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)

    await screen.findByText('Cliente 9')
    expect(mensajesDeExito()).toHaveLength(0)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('un mensaje de éxito visible desaparece al cerrarse la sesión', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P1)))
    const { rerender } = await montar()
    await confirmar(1)

    simulado.auth = { empleado: null, sesionActiva: false, logout: vi.fn() }
    rerender(<PedidosPage />)
    expect(mensajesDeExito()).toHaveLength(0)
    expect(screen.queryByText('Cliente 1')).not.toBeInTheDocument()
  })

  it('un éxito tardío del usuario anterior no aparece ni mueve el foco en la nueva sesión', async () => {
    const { rerender } = await montar()
    const resolver = await marcadoEnCurso(P1)

    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO], error: null })
    simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)
    await screen.findByText('Cliente 9')
    const marcarOtro = botonMarcar(9)
    act(() => marcarOtro.focus())

    await resolver()
    expect(mensajesDeExito()).toHaveLength(0)
    expect(marcarOtro).toHaveFocus()
  })
})
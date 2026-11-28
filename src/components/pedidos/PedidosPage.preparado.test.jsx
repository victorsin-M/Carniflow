import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
const preparado = (p) => ({ ...p, estado: 'preparado' })

const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })
const fallo = (error, extra = {}) => ({ data: null, error, incierto: false, desactualizado: false, ...extra })

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

const fila = (folio) => screen.getByText(`Cliente ${folio}`).closest('tr')
const botonMarcar = (folio) =>
  screen.getByRole('button', { name: `Marcar preparado el pedido #000${folio}` })
const confirmacionDe = (folio) => screen.getByRole('group', { name: `¿Marcar #000${folio} como preparado?` })
const boton = (contenedor, nombre) => within(contenedor).getByRole('button', { name: nombre })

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

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
})

describe('Botón "Marcar preparado"', () => {
  it('aparece solo en pedidos pendientes, con un nombre accesible que incluye el folio', async () => {
    await montar()
    expect(botonMarcar(3)).toHaveTextContent('Marcar preparado')
    expect(botonMarcar(1)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /pedido #0002/ })).not.toBeInTheDocument()
    expect(within(fila(2)).queryByRole('button')).not.toBeInTheDocument()
  })

  it('un pedido preparado no muestra "Editar" ni "Marcar preparado"', async () => {
    await montar([preparado(P1)])
    expect(within(fila(1)).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toBeInTheDocument()
  })
})

describe('Confirmación en la fila', () => {
  it('muestra Confirmar y Cancelar en la misma fila, sin llamar al servicio; el foco va a Cancelar', async () => {
    await montar()
    const grupo = pedirConfirmacion(1)

    expect(fila(1)).toContainElement(grupo)
    expect(boton(grupo, 'Confirmar')).toBeInTheDocument()
    expect(boton(grupo, 'Cancelar')).toHaveFocus()
    // Mientras se confirma, la fila no ofrece "Editar" ni otro "Marcar preparado".
    expect(within(fila(1)).queryByRole('button', { name: /Editar/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Marcar preparado el pedido #0001' })).not.toBeInTheDocument()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('Cancelar cierra la confirmación sin llamar al servicio y devuelve el foco al botón', async () => {
    await montar()
    fireEvent.click(boton(pedirConfirmacion(1), 'Cancelar'))

    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
    expect(within(fila(1)).getByText('Pendiente')).toBeInTheDocument()
    await waitFor(() => expect(botonMarcar(1)).toHaveFocus())
  })

  it('Escape también cancela y devuelve el foco', async () => {
    await montar()
    const grupo = pedirConfirmacion(3)
    fireEvent.keyDown(boton(grupo, 'Cancelar'), { key: 'Escape' })

    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
    await waitFor(() => expect(botonMarcar(3)).toHaveFocus())
  })

  it('solo hay una confirmación visible: abrir otra cierra la anterior', async () => {
    await montar()
    pedirConfirmacion(3)
    pedirConfirmacion(1)
    expect(screen.getAllByRole('group')).toHaveLength(1)
    expect(fila(1)).toContainElement(screen.getByRole('group'))
    expect(botonMarcar(3)).toBeInTheDocument()
  })
})

describe('Confirmar', () => {
  it('llama a marcarPreparado → servicio solo con el id, actualiza la fila sin recargar y enfoca el mensaje', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P1)))
    await montar()
    await confirmar(1)

    expect(simulado.marcarPedidoPreparado.mock.calls).toEqual([['p1']])
    expect(simulado.updatePedido).not.toHaveBeenCalled()
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)

    const mensaje = screen.getByText('Pedido #0001 marcado como preparado.')
    expect(mensaje).toHaveAttribute('role', 'status')
    await waitFor(() => expect(mensaje).toHaveFocus())

    expect(within(fila(1)).getByText('Preparado')).toBeInTheDocument()
    expect(within(fila(1)).queryByRole('button')).not.toBeInTheDocument()
    const folios = screen.getAllByRole('row').slice(1).map((f) => within(f).getAllByRole('cell')[0].textContent)
    expect(folios).toEqual(['#0003', '#0002', '#0001'])
  })

  it('usa el folio real del pedido en el mensaje', async () => {
    const P27 = pedido('p27', 27)
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P27)))
    await montar([P27])
    fireEvent.click(screen.getByRole('button', { name: 'Marcar preparado el pedido #0027' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    })
    expect(screen.getByText('Pedido #0027 marcado como preparado.')).toBeInTheDocument()
  })

  it('mientras procesa muestra "Marcando…" e ignora más clics en Confirmar y Cancelar', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValue(lenta.promesa)
    await montar()
    await confirmar(1)

    const grupo = screen.getByRole('group', { name: 'Marcando #0001 como preparado…' })
    expect(fila(1)).toContainElement(grupo)
    expect(grupo).toHaveAttribute('aria-busy', 'true')
    expect(within(grupo).getByText('Marcando #0001 como preparado…')).toBeInTheDocument()
    const enEspera = boton(grupo, 'Marcando…')
    expect(enEspera).toHaveAttribute('aria-disabled', 'true')
    expect(boton(grupo, 'Cancelar')).toHaveAttribute('aria-disabled', 'true')

    fireEvent.click(enEspera)
    fireEvent.click(boton(grupo, 'Cancelar'))
    fireEvent.keyDown(enEspera, { key: 'Escape' })
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('group')).toBeInTheDocument()

    await act(async () => lenta.resolver(exito(preparado(P1))))
    expect(screen.getByText('Pedido #0001 marcado como preparado.')).toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
  })

  it('un doble clic rápido en Confirmar llama al servicio una sola vez y no muestra error', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P1)))
    await montar()
    const grupo = pedirConfirmacion(1)
    await act(async () => {
      const confirmarBoton = boton(grupo, 'Confirmar')
      fireEvent.click(confirmarBoton)
      fireEvent.click(confirmarBoton)
    })
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('Pedido #0001 marcado como preparado.')).toBeInTheDocument()
  })

  it('no le quita el foco al empleado si está en otra confirmación cuando termina el marcado', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    await montar()
    await confirmar(1)

    const otra = pedirConfirmacion(3)
    expect(boton(otra, 'Cancelar')).toHaveFocus()

    await act(async () => lenta.resolver(exito(preparado(P1))))
    expect(screen.getByText('Pedido #0001 marcado como preparado.')).toBeInTheDocument()
    expect(boton(confirmacionDe(3), 'Cancelar')).toHaveFocus()
    expect(within(fila(1)).getByText('Preparado')).toBeInTheDocument()
  })
})

describe('Errores', () => {
  it('error simple: alerta clara, sin mensaje de éxito, la fila sigue pendiente y el foco vuelve al botón', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('No tienes permiso para realizar esta acción.'))
    await montar()
    await confirmar(1)

    expect(screen.getByRole('alert')).toHaveTextContent('No tienes permiso para realizar esta acción.')
    expect(screen.queryByText(/marcado como preparado/)).not.toBeInTheDocument()
    expect(within(fila(1)).getByText('Pendiente')).toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(botonMarcar(1)).toHaveFocus())
  })

  it('desactualizado: alerta, el hook recarga, no hay reintento y el foco va a "Nuevo pedido"', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(
      fallo('Este pedido ya está preparado.', { desactualizado: true }),
    )
    await montar()
    simulado.getPedidos.mockResolvedValue({ data: [P3, P2, preparado(P1)], error: null })
    await confirmar(1)

    expect(screen.getByRole('alert')).toHaveTextContent('Este pedido ya está preparado.')
    await waitFor(() => expect(within(fila(1)).getByText('Preparado')).toBeInTheDocument())
    expect(within(fila(1)).queryByRole('button')).not.toBeInTheDocument()
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/marcado como preparado\./)).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toHaveFocus())
  })

  it('incierto: alerta sin afirmar el éxito, recarga una vez y no reintenta', async () => {
    const recarga = diferida()
    simulado.marcarPedidoPreparado.mockResolvedValue(
      fallo('No se pudo confirmar si el pedido quedó preparado.', { incierto: true }),
    )
    await montar()
    simulado.getPedidos.mockReturnValue(recarga.promesa)
    await confirmar(1)

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo confirmar')
    expect(screen.getByText('Cargando pedidos…')).toBeInTheDocument()

    // Tras recargar, el pedido sigue pendiente: el empleado decide si vuelve a intentarlo.
    await act(async () => recarga.resolver({ data: LISTA, error: null }))
    await waitFor(() => expect(botonMarcar(1)).toHaveFocus())
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(/marcado como preparado\./)).not.toBeInTheDocument()
  })

  it('una respuesta que no confirma el pedido (otro id) se trata como incierta y recarga', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P3)))
    await montar()
    await confirmar(1)

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText(/marcado como preparado\./)).not.toBeInTheDocument()
    await waitFor(() => expect(simulado.getPedidos).toHaveBeenCalledTimes(2))
    await screen.findByRole('table')
    expect(within(fila(3)).getByText('Pendiente')).toBeInTheDocument()
  })

  it('la alerta se limpia al abrir una nueva confirmación', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('Error simple'))
    await montar()
    await confirmar(1)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    pedirConfirmacion(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('Cambio de sesión', () => {
  const OTRO = pedido('x9', 9, { negocioId: 'otro-negocio' })

  function cambiarDeUsuario(rerender) {
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO], error: null })
    simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)
  }

  it('con la confirmación abierta: se descarta y no se llama al servicio', async () => {
    const { rerender } = await montar()
    pedirConfirmacion(1)
    cambiarDeUsuario(rerender)

    await screen.findByText('Cliente 9')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(screen.queryByText('Cliente 1')).not.toBeInTheDocument()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('mientras se marca: el resultado tardío no se muestra al nuevo usuario', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValue(lenta.promesa)
    const { rerender } = await montar()
    await confirmar(1)
    cambiarDeUsuario(rerender)
    await screen.findByText('Cliente 9')

    await act(async () => lenta.resolver(exito(preparado(P1))))

    expect(screen.queryByText(/marcado como preparado/)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(within(fila(9)).getByText('Pendiente')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Marcar preparado el pedido #0009' })).toBeInTheDocument()
  })

  it('mientras se marca y la sesión se cierra: no se muestra nada al terminar', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValue(lenta.promesa)
    const { rerender } = await montar()
    await confirmar(1)

    simulado.auth = { empleado: null, sesionActiva: false, logout: vi.fn() }
    rerender(<PedidosPage />)
    await act(async () => lenta.resolver(fallo('Error tardío')))

    expect(screen.queryByText('Cliente 1')).not.toBeInTheDocument()
    expect(screen.queryByText('Error tardío')).not.toBeInTheDocument()
    expect(screen.queryByText(/marcado como preparado/)).not.toBeInTheDocument()
  })
})

describe('Compatibilidad con creación, edición y cierre de sesión', () => {
  it('abrir "Nuevo pedido" cierra la confirmación; al cancelar el panel, el foco vuelve a "Nuevo pedido"', async () => {
    await montar()
    pedirConfirmacion(1)
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo pedido' }))

    await screen.findByRole('dialog', { name: 'Nuevo pedido' })
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toHaveFocus())
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('tras cancelar una confirmación, "Editar" sigue abriendo y guardando el pedido', async () => {
    const editado = { ...P1, productos: '3 kg arrachera' }
    simulado.updatePedido.mockResolvedValue(exito(editado))
    await montar()
    fireEvent.click(boton(pedirConfirmacion(1), 'Cancelar'))

    fireEvent.click(screen.getByRole('button', { name: 'Editar pedido #0001' }))
    await screen.findByRole('dialog', { name: 'Editar pedido #0001' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Productos y cantidades' }), {
      target: { value: '3 kg arrachera' },
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    })

    expect(screen.getByText('Pedido #0001 actualizado.')).toBeInTheDocument()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Editar pedido #0001' })).toHaveFocus())
  })

  it('un pedido recién creado puede marcarse como preparado', async () => {
    const nuevo = pedido('p4', 4)
    simulado.createPedido.mockResolvedValue({ data: nuevo, error: null, incierto: false })
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(nuevo)))
    await montar()

    fireEvent.click(screen.getByRole('button', { name: 'Nuevo pedido' }))
    await screen.findByRole('dialog', { name: 'Nuevo pedido' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del cliente' }), { target: { value: 'Cliente 4' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo de entrega' }), { target: { value: 'tienda' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Productos y cantidades' }), { target: { value: 'Productos 4' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de pago' }), { target: { value: 'Efectivo' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guardar pedido' }))
    })
    expect(screen.getByText('Pedido #0004 registrado.')).toBeInTheDocument()

    await confirmar(4)
    expect(simulado.marcarPedidoPreparado.mock.calls).toEqual([['p4']])
    expect(screen.queryByText('Pedido #0004 registrado.')).not.toBeInTheDocument()
    expect(screen.getByText('Pedido #0004 marcado como preparado.')).toBeInTheDocument()
  })

  it('"Cerrar sesión" sigue disponible con una confirmación abierta', async () => {
    simulado.auth.logout.mockResolvedValue({ ok: true })
    await montar()
    pedirConfirmacion(1)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    })
    expect(simulado.auth.logout).toHaveBeenCalledTimes(1)
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })
})
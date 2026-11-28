import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MENSAJES_LISTA } from '../../utils/formatoPedido.js'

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

// Orden de la tabla (más reciente primero), con estados intercalados.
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
const folios = () =>
  screen.queryAllByRole('row').slice(1).map((f) => within(f).getAllByRole('cell')[0].textContent)
const fila = (folio) => screen.getByText(`Cliente ${folio}`).closest('tr')
const botonMarcar = (folio) =>
  screen.getByRole('button', { name: `Marcar preparado el pedido #000${folio}` })
const productos = () => screen.getByRole('textbox', { name: 'Productos y cantidades' })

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

async function crearPedidoNuevo(nuevo) {
  simulado.createPedido.mockResolvedValue({ data: nuevo, error: null, incierto: false })
  fireEvent.click(screen.getByRole('button', { name: 'Nuevo pedido' }))
  await screen.findByRole('dialog', { name: 'Nuevo pedido' })
  fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del cliente' }), { target: { value: nuevo.cliente.nombre } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Tipo de entrega' }), { target: { value: 'tienda' } })
  fireEvent.change(productos(), { target: { value: nuevo.productos } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Forma de pago' }), { target: { value: 'Efectivo' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar pedido' }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
})

describe('Control de filtro por estado', () => {
  it('muestra Todos, Pendientes y Preparados; Todos está seleccionado y se ven todos los pedidos en orden', async () => {
    await montar()
    expect(within(grupoFiltro()).getAllByRole('radio').map((r) => r.closest('label').textContent.replace('✓', ''))).toEqual([
      'Todos',
      'Pendientes',
      'Preparados',
    ])
    expect(opcion('Todos')).toBeChecked()
    expect(opcion('Pendientes')).not.toBeChecked()
    expect(opcion('Preparados')).not.toBeChecked()
    expect(folios()).toEqual(['#0004', '#0003', '#0002', '#0001'])
  })

  it('la opción seleccionada se distingue además del color (marca ✓) y solo ella la tiene', async () => {
    await montar()
    const marcadas = () =>
      within(grupoFiltro()).getAllByRole('radio').filter((r) => r.closest('label').dataset.seleccionada === 'true')

    expect(marcadas()).toEqual([opcion('Todos')])
    expect(opcion('Todos').closest('label')).toHaveTextContent('✓')

    elegir('Preparados')
    expect(marcadas()).toEqual([opcion('Preparados')])
    expect(opcion('Preparados').closest('label')).toHaveTextContent('✓')
    expect(opcion('Todos').closest('label')).not.toHaveTextContent('✓')
  })

  it('son botones de opción nativos con el mismo name (una parada de Tab y flechas del navegador)', async () => {
    await montar()
    const radios = within(grupoFiltro()).getAllByRole('radio')
    expect(radios).toHaveLength(3)
    expect(new Set(radios.map((r) => r.getAttribute('name'))).size).toBe(1)
    radios.forEach((r) => {
      expect(r).toHaveAttribute('type', 'radio')
      expect(r).toBeEnabled()
      expect(r).not.toHaveAttribute('tabindex')
    })
  })

  it('Pendientes y Preparados muestran solo ese estado, en el orden original, sin consultar Supabase', async () => {
    await montar()

    elegir('Pendientes')
    expect(opcion('Pendientes')).toBeChecked()
    expect(folios()).toEqual(['#0004', '#0002'])

    elegir('Preparados')
    expect(folios()).toEqual(['#0003', '#0001'])

    elegir('Todos')
    expect(folios()).toEqual(['#0004', '#0003', '#0002', '#0001'])

    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
    expect(simulado.updatePedido).not.toHaveBeenCalled()
  })

  it('al elegir una opción, el foco se queda en el filtro', async () => {
    await montar()
    const pendientes = opcion('Pendientes')
    act(() => pendientes.focus())
    elegir('Pendientes')
    await waitFor(() => expect(folios()).toEqual(['#0004', '#0002']))
    expect(pendientes).toHaveFocus()
  })
})

describe('Cuándo no se muestra el filtro', () => {
  it('mientras se cargan los pedidos por primera vez', async () => {
    const carga = diferida()
    simulado.getPedidos.mockReturnValue(carga.promesa)
    render(<PedidosPage />)
    expect(screen.getByText('Cargando pedidos…')).toBeInTheDocument()
    expect(grupoFiltro()).not.toBeInTheDocument()

    await act(async () => carga.resolver({ data: LISTA, error: null }))
    expect(grupoFiltro()).toBeInTheDocument()
  })

  it('con error de carga', async () => {
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'No se pudieron cargar los pedidos.' })
    render(<PedidosPage />)
    await screen.findByRole('alert')
    expect(grupoFiltro()).not.toBeInTheDocument()
  })

  it('si la cuenta no tiene carnicería', async () => {
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: null, error: null })
    render(<PedidosPage />)
    await screen.findByText(/no está asociada a ninguna carnicería/)
    expect(grupoFiltro()).not.toBeInTheDocument()
  })

  it('sin sesión', async () => {
    const { rerender } = await montar()
    simulado.auth = { empleado: null, sesionActiva: false, logout: vi.fn() }
    rerender(<PedidosPage />)
    expect(grupoFiltro()).not.toBeInTheDocument()
  })

  // Decisión I (búsqueda, Etapa 3): tras la primera carga, el filtro sigue visible en
  // las recargas para no quitar el foco. Antes esta prueba esperaba que se ocultara.
  it('durante una recarga sigue visible con la opción elegida, y la conserva al volver', async () => {
    const recarga = diferida()
    simulado.marcarPedidoPreparado.mockResolvedValue(
      fallo('Este pedido ya está preparado.', { desactualizado: true }),
    )
    await montar()
    elegir('Pendientes')
    simulado.getPedidos.mockReturnValue(recarga.promesa)
    await confirmarMarcado(4)

    expect(screen.getByText('Cargando pedidos…')).toBeInTheDocument()
    expect(grupoFiltro()).toBeInTheDocument()
    expect(opcion('Pendientes')).toBeChecked()

    await act(async () => recarga.resolver({ data: [preparado(P4), P3, P2, P1], error: null }))
    expect(opcion('Pendientes')).toBeChecked()
    expect(folios()).toEqual(['#0002'])
    expect(screen.getByRole('alert')).toHaveTextContent('Este pedido ya está preparado.')
  })
})

describe('Mensajes cuando el filtro no tiene resultados', () => {
  it('Pendientes sin pedidos pendientes: mensaje informativo, no un error, y el filtro sigue visible', async () => {
    await montar([P3, P1])
    elegir('Pendientes')

    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText(MENSAJES_LISTA.sinPendientes)).toHaveAttribute('role', 'status')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(grupoFiltro()).toBeInTheDocument()
  })

  it('Preparados sin pedidos preparados', async () => {
    await montar([P4, P2])
    elegir('Preparados')
    expect(screen.getByText(MENSAJES_LISTA.sinPreparados)).toHaveAttribute('role', 'status')
    expect(screen.queryByText(MENSAJES_LISTA.sinPedidos)).not.toBeInTheDocument()
  })

  it('sin ningún pedido, con cualquier filtro, se mantiene "No hay pedidos registrados."', async () => {
    await montar([])
    for (const nombre of ['Todos', 'Pendientes', 'Preparados']) {
      elegir(nombre)
      expect(screen.getByText(MENSAJES_LISTA.sinPedidos)).toBeInTheDocument()
      expect(screen.queryByText(MENSAJES_LISTA.sinPendientes)).not.toBeInTheDocument()
      expect(screen.queryByText(MENSAJES_LISTA.sinPreparados)).not.toBeInTheDocument()
    }
  })

  it('al volver a Todos desaparece el mensaje del filtro', async () => {
    await montar([P3, P1])
    elegir('Pendientes')
    elegir('Todos')
    expect(screen.queryByText(MENSAJES_LISTA.sinPendientes)).not.toBeInTheDocument()
    expect(folios()).toEqual(['#0003', '#0001'])
  })
})

describe('Crear, editar y marcar con un filtro activo', () => {
  it('Pendientes: marcar quita la fila de la vista y el foco va al mensaje de éxito', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P4)))
    await montar()
    elegir('Pendientes')
    await confirmarMarcado(4)

    expect(simulado.marcarPedidoPreparado.mock.calls).toEqual([['p4']])
    expect(folios()).toEqual(['#0002'])
    const mensaje = screen.getByText('Pedido #0004 marcado como preparado.')
    await waitFor(() => expect(mensaje).toHaveFocus())

    elegir('Preparados')
    expect(folios()).toEqual(['#0004', '#0003', '#0001'])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('Pendientes: marcar el último pendiente muestra el éxito y "No hay pedidos pendientes."', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P4)))
    await montar([P4, P3])
    elegir('Pendientes')
    await confirmarMarcado(4)

    expect(screen.getByText(MENSAJES_LISTA.sinPendientes)).toBeInTheDocument()
    const mensaje = screen.getByText('Pedido #0004 marcado como preparado.')
    await waitFor(() => expect(mensaje).toHaveFocus())
  })

  it('Pendientes: editar guarda el cambio, la fila sigue visible y el foco vuelve a su botón "Editar"', async () => {
    const editado = { ...P2, productos: '3 kg arrachera' }
    simulado.updatePedido.mockResolvedValue(exito(editado))
    await montar()
    elegir('Pendientes')

    fireEvent.click(screen.getByRole('button', { name: 'Editar pedido #0002' }))
    await screen.findByRole('dialog', { name: 'Editar pedido #0002' })
    fireEvent.change(productos(), { target: { value: '3 kg arrachera' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    })

    expect(screen.getByText('Pedido #0002 actualizado.')).toBeInTheDocument()
    expect(within(fila(2)).getByText('3 kg arrachera')).toBeInTheDocument()
    expect(folios()).toEqual(['#0004', '#0002'])
    expect(opcion('Pendientes')).toBeChecked()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Editar pedido #0002' })).toHaveFocus())
  })

  it('Preparados: crear conserva el filtro y avisa que el pedido está en Pendientes', async () => {
    await montar()
    elegir('Preparados')
    await crearPedidoNuevo(pedido('p5', 5))

    expect(simulado.createPedido).toHaveBeenCalledTimes(1)
    expect(
      screen.getByText('Pedido #0005 registrado. Está en Pendientes, por eso no aparece con el filtro Preparados.'),
    ).toHaveAttribute('role', 'status')
    expect(opcion('Preparados')).toBeChecked()
    expect(folios()).toEqual(['#0003', '#0001'])
    expect(screen.queryByText('Cliente 5')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toHaveFocus())

    elegir('Pendientes')
    expect(folios()).toEqual(['#0005', '#0004', '#0002'])
  })

  it.each([
    ['Pendientes', ['#0005', '#0004', '#0002']],
    ['Todos', ['#0005', '#0004', '#0003', '#0002', '#0001']],
  ])('%s: crear muestra el mensaje normal y el pedido aparece primero', async (nombre, esperados) => {
    await montar()
    elegir(nombre)
    await crearPedidoNuevo(pedido('p5', 5))

    expect(screen.getByText('Pedido #0005 registrado.')).toBeInTheDocument()
    expect(screen.queryByText(/Está en Pendientes/)).not.toBeInTheDocument()
    expect(folios()).toEqual(esperados)
  })
})

describe('Confirmaciones de marcado y cambio de filtro', () => {
  it('cambiar el filtro cierra una confirmación abierta sin llamar al servicio', async () => {
    await montar()
    fireEvent.click(botonMarcar(4))
    expect(screen.getByRole('group', { name: '¿Marcar #0004 como preparado?' })).toBeInTheDocument()

    const pendientes = opcion('Pendientes')
    act(() => pendientes.focus())
    elegir('Pendientes')

    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(botonMarcar(4)).toBeInTheDocument()
    expect(pendientes).toHaveFocus()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()

    elegir('Todos')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
  })

  it('un marcado en curso continúa al cambiar el filtro y su fila no roba el foco al volver a mostrarse', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValue(lenta.promesa)
    await montar()
    await confirmarMarcado(4)
    expect(screen.getByRole('group', { name: 'Marcando #0004 como preparado…' })).toBeInTheDocument()

    // Preparados oculta la fila; Pendientes la vuelve a mostrar, todavía marcándose.
    const preparados = opcion('Preparados')
    act(() => preparados.focus())
    elegir('Preparados')
    expect(screen.queryByText('Cliente 4')).not.toBeInTheDocument()

    const pendientes = opcion('Pendientes')
    act(() => pendientes.focus())
    elegir('Pendientes')
    expect(screen.getByRole('group', { name: 'Marcando #0004 como preparado…' })).toBeInTheDocument()
    expect(pendientes).toHaveFocus()

    await act(async () => lenta.resolver(exito(preparado(P4))))
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Pedido #0004 marcado como preparado.')).toBeInTheDocument()
    expect(folios()).toEqual(['#0002'])
    expect(pendientes).toHaveFocus()
  })

  it('un marcado en curso no se puede volver a confirmar después de cambiar el filtro', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValue(lenta.promesa)
    await montar()
    await confirmarMarcado(4)
    elegir('Pendientes')

    const grupo = screen.getByRole('group', { name: 'Marcando #0004 como preparado…' })
    fireEvent.click(within(grupo).getByRole('button', { name: 'Marcando…' }))
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    await act(async () => lenta.resolver(exito(preparado(P4))))
  })
})

describe('Cambio de sesión', () => {
  const OTRO_PENDIENTE = pedido('x9', 9, { negocioId: 'otro-negocio' })
  const OTRO_PREPARADO = pedido('x8', 8, { negocioId: 'otro-negocio', estado: 'preparado' })

  it('al cambiar de usuario el filtro vuelve a Todos y se ven solo sus pedidos', async () => {
    const { rerender } = await montar()
    elegir('Preparados')
    expect(opcion('Preparados')).toBeChecked()

    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO_PENDIENTE, OTRO_PREPARADO], error: null })
    simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)

    await screen.findByText('Cliente 9')
    expect(opcion('Todos')).toBeChecked()
    expect(opcion('Preparados')).not.toBeChecked()
    expect(folios()).toEqual(['#0009', '#0008'])
    expect(screen.queryByText('Cliente 4')).not.toBeInTheDocument()
  })

  it('al cerrar sesión y volver a entrar el filtro vuelve a Todos', async () => {
    const { rerender } = await montar()
    elegir('Pendientes')

    simulado.auth = { empleado: null, sesionActiva: false, logout: vi.fn() }
    rerender(<PedidosPage />)
    expect(grupoFiltro()).not.toBeInTheDocument()

    simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)
    await screen.findByRole('radiogroup', { name: 'Filtrar por estado' })
    expect(opcion('Todos')).toBeChecked()
    expect(folios()).toEqual(['#0004', '#0003', '#0002', '#0001'])
  })

  it('el aviso de un pedido creado con Preparados no pasa a la nueva sesión', async () => {
    const { rerender } = await montar()
    elegir('Preparados')
    await crearPedidoNuevo(pedido('p5', 5))
    expect(screen.getByText(/Está en Pendientes/)).toBeInTheDocument()

    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO_PENDIENTE], error: null })
    simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)

    await screen.findByText('Cliente 9')
    expect(screen.queryByText(/registrado/)).not.toBeInTheDocument()
    expect(opcion('Todos')).toBeChecked()
  })
})
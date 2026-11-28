import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MENSAJES_LISTA } from '../../utils/formatoPedido.js'

// Filtro por zona en la página. Página, selector, filtros, tabla, fila y hook reales;
// solo se simulan la sesión y el servicio.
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

// zona null = recoger en tienda.
const pedido = (id, folio, nombre, zona, extra = {}) => ({
  id,
  negocioId: NEGOCIO,
  folio,
  fechaHora: `2026-11-11T1${folio}:00:00Z`,
  cliente: { nombre, telefono: '' },
  tipoEntrega: zona === null ? 'tienda' : 'domicilio',
  entrega: { direccion: zona === null ? '' : 'Calle 1', zona: zona ?? '' },
  productos: `Productos ${folio}`,
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...extra,
})

const P6 = pedido('p6', 6, 'Ana López', 'Centro')
const P5 = pedido('p5', 5, 'Ana Ruiz', null, { estado: 'preparado' })
const P4 = pedido('p4', 4, 'Luis Ana', 'céntro', { estado: 'preparado' })
const P3 = pedido('p3', 3, 'Mariana Díaz', 'Norte')
const P2 = pedido('p2', 2, 'José Peña', 'Tienda')
const P1 = pedido('p1', 1, 'Rosa Sin Zona', '')
const LISTA = [P6, P5, P4, P3, P2, P1]
const preparado = (p) => ({ ...p, estado: 'preparado' })
const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })
const fallo = (error, extra = {}) => ({ data: null, error, incierto: false, desactualizado: false, ...extra })

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

const selector = () => screen.queryByRole('combobox', { name: 'Zona de entrega' })
const textosOpciones = () => within(selector()).getAllByRole('option').map((o) => o.textContent)
function elegirZona(texto) {
  const opcion = within(selector()).getAllByRole('option').find((o) => o.textContent === texto)
  fireEvent.change(selector(), { target: { value: opcion.value } })
}
const enfocarSelector = () => act(() => selector().focus())
const buscador = () => screen.getByRole('searchbox', { name: 'Buscar pedido' })
const escribir = (texto) => fireEvent.change(buscador(), { target: { value: texto } })
const elegirEstado = (nombre) => fireEvent.click(screen.getByRole('radio', { name: nombre }))
const folios = () =>
  screen.queryAllByRole('row').slice(1).map((f) => within(f).getAllByRole('cell')[0].textContent)
const filaDe = (nombre) => screen.getByText(nombre).closest('tr')
const botonMarcar = (folio) => screen.getByRole('button', { name: `Marcar preparado el pedido #000${folio}` })

async function montar(lista = LISTA) {
  simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
  const vista = render(<PedidosPage />)
  await screen.findByRole('combobox', { name: 'Zona de entrega' })
  return vista
}

async function confirmarMarcado(folio) {
  fireEvent.click(botonMarcar(folio))
  const grupo = screen.getByRole('group', { name: `¿Marcar #000${folio} como preparado?` })
  await act(async () => {
    fireEvent.click(within(grupo).getByRole('button', { name: 'Confirmar' }))
  })
}

async function crearRecogerEnTienda(nuevo) {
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

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
})

describe('Selector de zona: accesibilidad y opciones', () => {
  it('select nativo con etiqueta visible, "Todas las zonas" al inicio y opciones en orden', async () => {
    await montar()
    expect(selector().tagName).toBe('SELECT')
    expect(screen.getByText('Zona de entrega').tagName).toBe('LABEL')
    expect(selector()).toHaveDisplayValue('Todas las zonas')
    expect(textosOpciones()).toEqual(['Todas las zonas', 'Centro', 'Norte', 'Tienda', 'Recoger en tienda'])
  })

  it('"Recoger en tienda" y una zona escrita "Tienda" son opciones distintas con resultados distintos', async () => {
    await montar()
    elegirZona('Recoger en tienda')
    expect(folios()).toEqual(['#0005'])
    elegirZona('Tienda')
    expect(folios()).toEqual(['#0002'])
  })

  it('orden de tabulación: "Nuevo pedido", búsqueda, estado y zona, sin tabindex propio', async () => {
    await montar()
    const orden = [
      screen.getByRole('button', { name: 'Nuevo pedido' }),
      buscador(),
      screen.getByRole('radio', { name: 'Todos' }),
      selector(),
    ]
    orden.slice(1).forEach((elemento, i) => {
      expect(orden[i].compareDocumentPosition(elemento) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })
    expect(selector()).not.toHaveAttribute('tabindex')
  })
})

describe('Filtrado y combinaciones', () => {
  it('cada zona filtra la tabla; el pedido sin zona solo aparece con "Todas las zonas"; sin consultas', async () => {
    await montar()
    elegirZona('Centro')
    expect(folios()).toEqual(['#0006', '#0004'])
    elegirZona('Norte')
    expect(folios()).toEqual(['#0003'])
    expect(screen.queryByText('Rosa Sin Zona')).not.toBeInTheDocument()
    elegirZona('Todas las zonas')
    expect(folios()).toEqual(['#0006', '#0005', '#0004', '#0003', '#0002', '#0001'])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('combina zona, estado y búsqueda; sin resultados con zona activa muestra el mensaje genérico', async () => {
    await montar()
    elegirZona('Centro')
    elegirEstado('Preparados')
    expect(folios()).toEqual(['#0004'])
    escribir('luis')
    expect(folios()).toEqual(['#0004'])

    escribir('zzz')
    const estados = screen.getAllByRole('status')
    expect(estados).toHaveLength(1)
    expect(estados[0]).toHaveTextContent(MENSAJES_LISTA.sinCoincidencias)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(selector()).toHaveDisplayValue('Centro')

    // Sin zona se mantienen los mensajes aprobados de búsqueda y estado.
    elegirZona('Todas las zonas')
    expect(screen.getByRole('status')).toHaveTextContent(MENSAJES_LISTA.sinPreparadosBusqueda)
  })

  it('el número de resultados se anuncia también al cambiar la zona', async () => {
    await montar()
    elegirZona('Centro')
    await waitFor(
      () => expect(document.querySelector('[data-anuncio-resultados]')).toHaveTextContent('2 pedidos encontrados.'),
      { timeout: 2000 },
    )
  })
})

describe('Zona desaparecida y avisos de pedido oculto', () => {
  it('editar el único pedido de Norte: sigue seleccionada "(sin pedidos)", con mensaje y aviso', async () => {
    simulado.updatePedido.mockResolvedValue(exito({ ...P3, entrega: { ...P3.entrega, zona: 'Sur' } }))
    await montar()
    elegirZona('Norte')

    fireEvent.click(screen.getByRole('button', { name: 'Editar pedido #0003' }))
    await screen.findByRole('dialog', { name: 'Editar pedido #0003' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Zona de entrega' }), { target: { value: 'Sur' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    })

    expect(selector()).toHaveDisplayValue('Norte (sin pedidos)')
    expect(textosOpciones()).toEqual(['Todas las zonas', 'Centro', 'Norte (sin pedidos)', 'Sur', 'Tienda', 'Recoger en tienda'])
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText(MENSAJES_LISTA.sinCoincidencias)).toBeInTheDocument()
    expect(
      screen.getByText('Pedido #0003 actualizado. Ya no coincide con los filtros actuales, por eso no aparece.'),
    ).toBeInTheDocument()

    // Al elegir otra zona, la opción desaparecida y el aviso se retiran.
    elegirZona('Sur')
    expect(textosOpciones()).not.toContain('Norte (sin pedidos)')
    expect(screen.queryByText(/actualizado/)).not.toBeInTheDocument()
    expect(folios()).toEqual(['#0003'])
  })

  it('crear un pedido fuera de la zona: aviso genérico y filtros conservados; uno que coincide: mensaje normal', async () => {
    await montar()
    elegirZona('Centro')
    escribir('a')
    await crearRecogerEnTienda(pedido('p7', 7, 'Ana Torres', null))

    expect(
      screen.getByText('Pedido #0007 registrado. No coincide con los filtros actuales, por eso no aparece.'),
    ).toHaveAttribute('role', 'status')
    expect(selector()).toHaveDisplayValue('Centro')
    expect(buscador()).toHaveValue('a')
    expect(folios()).toEqual(['#0006', '#0004'])

    elegirZona('Recoger en tienda')
    expect(screen.queryByText(/registrado/)).not.toBeInTheDocument()
    expect(folios()).toEqual(['#0007', '#0005'])

    await crearRecogerEnTienda(pedido('p8', 8, 'Ana Gil', null))
    expect(screen.getByText('Pedido #0008 registrado.')).toBeInTheDocument()
  })
})

describe('Confirmaciones y operaciones en curso', () => {
  it('cambiar la zona cierra una confirmación abierta sin llamar al servicio; el foco sigue en el selector', async () => {
    await montar()
    fireEvent.click(botonMarcar(6))
    expect(screen.getByRole('group', { name: '¿Marcar #0006 como preparado?' })).toBeInTheDocument()

    enfocarSelector()
    elegirZona('Centro')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(botonMarcar(6)).toBeInTheDocument()
    expect(selector()).toHaveFocus()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('un marcado en curso continúa al cambiar la zona; su fila vuelve sin controles huérfanos ni robo de foco', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    await montar()
    await confirmarMarcado(3)

    enfocarSelector()
    elegirZona('Centro')
    expect(screen.queryByText('Mariana Díaz')).not.toBeInTheDocument()
    elegirZona('Norte')
    expect(screen.getByRole('group', { name: 'Marcando #0003 como preparado…' })).toBeInTheDocument()
    expect(selector()).toHaveFocus()

    await act(async () => lenta.resolver(exito(preparado(P3))))
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Pedido #0003 marcado como preparado.')).toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(within(filaDe('Mariana Díaz')).queryByRole('button')).not.toBeInTheDocument()
    expect(selector()).toHaveFocus()
  })
})

describe('Recargas y sesión', () => {
  it('durante una recarga el selector sigue visible con su zona y el foco; si falla se oculta y "Reintentar" lo recupera', async () => {
    const recarga = diferida()
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('Este pedido ya está preparado.', { desactualizado: true }))
    await montar()
    elegirZona('Centro')
    simulado.getPedidos.mockReturnValueOnce(recarga.promesa)
    await confirmarMarcado(6)
    enfocarSelector()

    expect(screen.getByText('Cargando pedidos…')).toBeInTheDocument()
    expect(selector()).toHaveDisplayValue('Centro')
    expect(selector()).toHaveFocus()

    await act(async () => recarga.resolver({ data: [], error: 'No se pudieron cargar los pedidos.' }))
    expect(selector()).not.toBeInTheDocument()

    simulado.getPedidos.mockResolvedValueOnce({ data: LISTA, error: null })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    })
    await screen.findByRole('combobox', { name: 'Zona de entrega' })
    expect(selector()).toHaveDisplayValue('Centro')
    expect(folios()).toEqual(['#0006', '#0004'])
  })

  it('al cambiar de usuario el selector vuelve a "Todas las zonas" con las zonas del nuevo usuario', async () => {
    const { rerender } = await montar()
    elegirZona('Centro')

    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [pedido('x9', 9, 'Carlos Sur', 'Sur', { negocioId: 'otro-negocio' })], error: null })
    simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)

    await screen.findByText('Carlos Sur')
    expect(selector()).toHaveDisplayValue('Todas las zonas')
    expect(textosOpciones()).toEqual(['Todas las zonas', 'Sur'])
    expect(folios()).toEqual(['#0009'])
  })
})
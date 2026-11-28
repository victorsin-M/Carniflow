import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MENSAJES_LISTA } from '../../utils/formatoPedido.js'

// Búsqueda en la página. Página, buscador, filtro, tabla, fila y hook reales; solo se
// simulan la sesión y el servicio.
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

const pedido = (id, folio, nombre, extra = {}) => ({
  id,
  negocioId: NEGOCIO,
  folio,
  fechaHora: `2026-11-11T1${folio}:00:00Z`,
  cliente: { nombre, telefono: '' },
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
  productos: `Productos ${folio}`,
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...extra,
})

// Más reciente primero. "ana" coincide con P5, P3 y P1.
const P5 = pedido('p5', 5, 'Ana López')
const P4 = pedido('p4', 4, 'Luis Pérez', { estado: 'preparado' })
const P3 = pedido('p3', 3, 'Mariana Ruiz')
const P2 = pedido('p2', 2, 'José Peña', { estado: 'preparado' })
const P1 = pedido('p1', 1, 'Ana Sofía', { estado: 'preparado' })
const LISTA = [P5, P4, P3, P2, P1]
const preparado = (p) => ({ ...p, estado: 'preparado' })

const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })
const fallo = (error, extra = {}) => ({ data: null, error, incierto: false, desactualizado: false, ...extra })

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

const ESPERA = { timeout: 2000 }
const buscador = () => screen.queryByRole('searchbox', { name: 'Buscar pedido' })
const escribir = (texto) => fireEvent.change(buscador(), { target: { value: texto } })
const botonLimpiar = () => screen.queryByRole('button', { name: 'Limpiar búsqueda' })
const opcion = (nombre) => screen.getByRole('radio', { name: nombre })
const elegir = (nombre) => fireEvent.click(opcion(nombre))
const regionAnuncio = () => document.querySelector('[data-anuncio-resultados]')
const folios = () =>
  screen.queryAllByRole('row').slice(1).map((f) => within(f).getAllByRole('cell')[0].textContent)
const botonMarcar = (folio) =>
  screen.getByRole('button', { name: `Marcar preparado el pedido #000${folio}` })

async function montar(lista = LISTA) {
  simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
  const vista = render(<PedidosPage />)
  await screen.findByRole('searchbox', { name: 'Buscar pedido' })
  return vista
}

/** Enfoca el buscador y escribe, como hace el empleado. */
function enfocarYEscribir(texto) {
  act(() => buscador().focus())
  escribir(texto)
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
  fireEvent.change(screen.getByRole('textbox', { name: 'Productos y cantidades' }), { target: { value: nuevo.productos } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Forma de pago' }), { target: { value: 'Efectivo' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar pedido' }))
  })
}

async function editarNombre(folio, nombre, editado) {
  simulado.updatePedido.mockResolvedValue(exito(editado))
  fireEvent.click(screen.getByRole('button', { name: `Editar pedido #000${folio}` }))
  await screen.findByRole('dialog', { name: `Editar pedido #000${folio}` })
  fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del cliente' }), { target: { value: nombre } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  })
}

/** Espera más que la pausa del anuncio, dentro de act. */
async function esperarPausa(ms = 700) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
})

describe('Buscador: renderizado y accesibilidad', () => {
  it('campo de búsqueda con etiqueta visible, pista, máximo de 50 y región de búsqueda', async () => {
    await montar()
    const campo = buscador()
    expect(campo).toHaveAttribute('type', 'search')
    expect(campo).toHaveAttribute('placeholder', 'Nombre del cliente o folio')
    expect(campo).toHaveAttribute('maxLength', '50')
    expect(campo).toHaveValue('')
    expect(screen.getByText('Buscar pedido').tagName).toBe('LABEL')
    expect(screen.getByRole('search', { name: 'Buscar pedidos' })).toContainElement(campo)
    expect(botonLimpiar()).not.toBeInTheDocument()
    // Cerca del filtro de estado.
    expect(screen.getByRole('radiogroup', { name: 'Filtrar por estado' })).toBeInTheDocument()
  })

  it.each([
    ['en la primera carga', () => simulado.getPedidos.mockReturnValue(new Promise(() => {}))],
    ['con error de carga', () => simulado.getPedidos.mockResolvedValue({ data: [], error: 'No se pudieron cargar los pedidos.' })],
    ['sin carnicería', () => simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: null, error: null })],
  ])('no se muestra %s', async (_caso, preparar) => {
    preparar()
    render(<PedidosPage />)
    await act(async () => {})
    expect(buscador()).not.toBeInTheDocument()
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('no se muestra sin sesión', async () => {
    const { rerender } = await montar()
    simulado.auth = { empleado: null, sesionActiva: false, logout: vi.fn() }
    rerender(<PedidosPage />)
    expect(buscador()).not.toBeInTheDocument()
  })
})

describe('Escribir y limpiar', () => {
  it('filtra mientras se escribe, por nombre y por folio exacto, sin Enter ni consultas', async () => {
    await montar()
    escribir('ana')
    expect(folios()).toEqual(['#0005', '#0003', '#0001'])
    escribir('ANA lópez')
    expect(folios()).toEqual(['#0005'])
    escribir('#0004')
    expect(folios()).toEqual(['#0004'])
    escribir('peña')
    expect(folios()).toEqual(['#0002'])
    escribir('')
    expect(folios()).toEqual(['#0005', '#0004', '#0003', '#0002', '#0001'])

    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    expect(simulado.createPedido).not.toHaveBeenCalled()
    expect(simulado.updatePedido).not.toHaveBeenCalled()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('el campo muestra el texto tal como se escribió y lo limita a 50', async () => {
    await montar()
    escribir('  Ána  ')
    expect(buscador()).toHaveValue('  Ána  ')
    escribir('a'.repeat(80))
    expect(buscador()).toHaveValue('a'.repeat(50))
  })

  it('"Limpiar búsqueda" aparece con texto, limpia, desaparece y deja el foco en el campo', async () => {
    await montar()
    enfocarYEscribir('ana')
    const limpiar = botonLimpiar()
    expect(limpiar).toBeInTheDocument()
    act(() => limpiar.focus())

    fireEvent.click(limpiar)
    expect(buscador()).toHaveValue('')
    expect(botonLimpiar()).not.toBeInTheDocument()
    expect(folios()).toHaveLength(5)
    expect(buscador()).toHaveFocus()
  })

  it('Escape con texto limpia sin mover el foco; sin texto no hace nada', async () => {
    await montar()
    enfocarYEscribir('ana')
    fireEvent.keyDown(buscador(), { key: 'Escape' })
    expect(buscador()).toHaveValue('')
    expect(buscador()).toHaveFocus()
    expect(folios()).toHaveLength(5)

    fireEvent.keyDown(buscador(), { key: 'Escape' })
    expect(buscador()).toHaveValue('')
    expect(buscador()).toHaveFocus()
  })

  it('escribir no le quita el foco al campo', async () => {
    await montar()
    enfocarYEscribir('a')
    escribir('an')
    escribir('ana')
    escribir('zzz')
    expect(buscador()).toHaveFocus()
  })
})

describe('Combinación con Todos / Pendientes / Preparados', () => {
  it('búsqueda y estado se combinan en cualquier orden y se conservan mutuamente', async () => {
    await montar()
    escribir('ana')
    elegir('Pendientes')
    expect(folios()).toEqual(['#0005', '#0003'])
    elegir('Preparados')
    expect(folios()).toEqual(['#0001'])
    expect(buscador()).toHaveValue('ana')

    escribir('luis')
    expect(folios()).toEqual(['#0004'])
    expect(opcion('Preparados')).toBeChecked()
    elegir('Todos')
    expect(folios()).toEqual(['#0004'])
  })
})

describe('Mensajes sin resultados', () => {
  it.each([
    ['búsqueda con Todos', 'zzz', 'Todos', MENSAJES_LISTA.sinCoincidenciasBusqueda],
    ['búsqueda con Pendientes', 'luis', 'Pendientes', MENSAJES_LISTA.sinPendientesBusqueda],
    ['búsqueda con Preparados', 'mariana', 'Preparados', MENSAJES_LISTA.sinPreparadosBusqueda],
  ])('%s: mensaje específico, informativo y único', async (_caso, texto, estado, mensaje) => {
    await montar()
    escribir(texto)
    elegir(estado)
    const estados = screen.getAllByRole('status')
    expect(estados).toHaveLength(1)
    expect(estados[0]).toHaveTextContent(mensaje)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(buscador()).toBeInTheDocument()
  })

  it('solo el estado sin resultados conserva su mensaje propio', async () => {
    await montar([P5, P3])
    elegir('Preparados')
    expect(screen.getByRole('status')).toHaveTextContent(MENSAJES_LISTA.sinPreparados)
  })

  it('sin ningún pedido se muestra "No hay pedidos registrados." aunque haya búsqueda y estado', async () => {
    await montar([])
    escribir('ana')
    elegir('Pendientes')
    expect(screen.getByRole('status')).toHaveTextContent(MENSAJES_LISTA.sinPedidos)
  })

  it('solo espacios o "#" no cuentan como búsqueda: se ve la lista completa', async () => {
    await montar()
    escribir('   ')
    expect(folios()).toHaveLength(5)
    escribir('#')
    expect(folios()).toHaveLength(5)
    expect(screen.queryByText(MENSAJES_LISTA.sinCoincidenciasBusqueda)).not.toBeInTheDocument()
  })
})

describe('Anuncio del número de resultados', () => {
  it('región aria-live polite atómica, sin role, vacía al cargar', async () => {
    await montar()
    const region = regionAnuncio()
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveAttribute('aria-atomic', 'true')
    expect(region).not.toHaveAttribute('role')
    await esperarPausa()
    expect(region).toHaveTextContent('')
  })

  it('anuncia tras una pausa, no en cada tecla, y una sola vez por ráfaga', async () => {
    await montar()
    const region = regionAnuncio()
    const vistos = []
    const observador = new MutationObserver(() => vistos.push(region.textContent))
    observador.observe(region, { childList: true, characterData: true, subtree: true })

    escribir('a')
    escribir('an')
    escribir('ana')
    expect(region).toHaveTextContent('')
    await waitFor(() => expect(region).toHaveTextContent('3 pedidos encontrados.'), ESPERA)
    await esperarPausa()
    observador.disconnect()
    expect([...new Set(vistos)]).toEqual(['3 pedidos encontrados.'])
  })

  it('singular, cambio de filtro y sin repetir si el número no cambia', async () => {
    await montar()
    const region = regionAnuncio()
    escribir('lopez')
    await waitFor(() => expect(region).toHaveTextContent('1 pedido encontrado.'), ESPERA)

    elegir('Pendientes')
    await esperarPausa()
    expect(region).toHaveTextContent('1 pedido encontrado.')

    const vistos = []
    const observador = new MutationObserver(() => vistos.push(region.textContent))
    observador.observe(region, { childList: true, characterData: true, subtree: true })
    escribir('ana lopez')
    await esperarPausa()
    observador.disconnect()
    expect(vistos).toEqual([])
  })

  it('con 0 resultados la región queda vacía: lo dice solo el mensaje de la lista', async () => {
    await montar()
    const region = regionAnuncio()
    escribir('ana')
    await waitFor(() => expect(region).toHaveTextContent('3 pedidos encontrados.'), ESPERA)
    escribir('zzz')
    await waitFor(() => expect(region).toHaveTextContent(''), ESPERA)
    expect(region.textContent).toBe('')
    expect(screen.getByRole('status')).toHaveTextContent(MENSAJES_LISTA.sinCoincidenciasBusqueda)
  })

  it('crear, editar o marcar no generan anuncio de resultados (tienen su mensaje)', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P5)))
    await montar()
    const region = regionAnuncio()
    escribir('ana')
    await waitFor(() => expect(region).toHaveTextContent('3 pedidos encontrados.'), ESPERA)

    await crearPedidoNuevo(pedido('p6', 6, 'Ana Torres'))
    await confirmarMarcado(5)
    await esperarPausa()
    expect(region).toHaveTextContent('3 pedidos encontrados.')
    expect(screen.getByText('Pedido #0005 marcado como preparado.')).toBeInTheDocument()
  })
})

describe('Confirmaciones y operaciones en curso', () => {
  it('escribir cierra una confirmación abierta sin llamar al servicio; el foco sigue en el campo', async () => {
    await montar()
    fireEvent.click(botonMarcar(5))
    expect(screen.getByRole('group', { name: '¿Marcar #0005 como preparado?' })).toBeInTheDocument()

    enfocarYEscribir('ana')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(botonMarcar(5)).toBeInTheDocument()
    expect(buscador()).toHaveFocus()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('limpiar la búsqueda también cierra la confirmación abierta', async () => {
    await montar()
    escribir('ana')
    fireEvent.click(botonMarcar(3))
    fireEvent.click(botonLimpiar())
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(buscador()).toHaveFocus()
  })

  it('un marcado en curso continúa si la búsqueda oculta su fila; no roba el foco y no queda huérfano', async () => {
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    await montar()
    await confirmarMarcado(3)

    enfocarYEscribir('lopez')
    expect(folios()).toEqual(['#0005'])

    // Volver a mostrar la fila mientras se procesa: aparece "Marcando…" y no roba el foco.
    escribir('mariana')
    expect(screen.getByRole('group', { name: 'Marcando #0003 como preparado…' })).toBeInTheDocument()
    expect(buscador()).toHaveFocus()
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: 'Marcando…' }))

    escribir('lopez')
    await act(async () => lenta.resolver(exito(preparado(P3))))
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Pedido #0003 marcado como preparado.')).toBeInTheDocument()
    expect(buscador()).toHaveFocus()

    escribir('mariana')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(screen.getByText('Mariana Ruiz').closest('tr')).toHaveTextContent('Preparado')
    expect(within(screen.getByText('Mariana Ruiz').closest('tr')).queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('Crear un pedido oculto por la búsqueda o el filtro', () => {
  it('búsqueda que no coincide: se conserva y el aviso explica por qué no aparece', async () => {
    await montar()
    escribir('ana')
    await crearPedidoNuevo(pedido('p6', 6, 'Pedro Díaz'))

    expect(
      screen.getByText('Pedido #0006 registrado. No coincide con la búsqueda actual, por eso no aparece.'),
    ).toHaveAttribute('role', 'status')
    expect(buscador()).toHaveValue('ana')
    expect(folios()).toEqual(['#0005', '#0003', '#0001'])

    // Cambiar la búsqueda retira el aviso; el pedido está en la lista completa.
    escribir('')
    expect(screen.queryByText(/registrado/)).not.toBeInTheDocument()
    expect(folios()[0]).toBe('#0006')
  })

  it('búsqueda y Preparados: el aviso menciona ambos y se conservan los dos', async () => {
    await montar()
    escribir('ana')
    elegir('Preparados')
    await crearPedidoNuevo(pedido('p6', 6, 'Pedro Díaz'))

    expect(
      screen.getByText('Pedido #0006 registrado. Está en Pendientes y no coincide con la búsqueda actual, por eso no aparece.'),
    ).toBeInTheDocument()
    expect(buscador()).toHaveValue('ana')
    expect(opcion('Preparados')).toBeChecked()

    elegir('Todos')
    expect(screen.queryByText(/registrado/)).not.toBeInTheDocument()
  })

  it('búsqueda que coincide: mensaje normal y el pedido aparece primero', async () => {
    await montar()
    escribir('ana')
    await crearPedidoNuevo(pedido('p6', 6, 'Ana Torres'))
    expect(screen.getByText('Pedido #0006 registrado.')).toBeInTheDocument()
    expect(folios()).toEqual(['#0006', '#0005', '#0003', '#0001'])
  })

  it('el aviso de Preparados sin búsqueda conserva su texto aprobado', async () => {
    await montar()
    elegir('Preparados')
    await crearPedidoNuevo(pedido('p6', 6, 'Pedro Díaz'))
    expect(
      screen.getByText('Pedido #0006 registrado. Está en Pendientes, por eso no aparece con el filtro Preparados.'),
    ).toBeInTheDocument()
  })
})

describe('Editar o marcar cambia las coincidencias', () => {
  it('editar el nombre para que ya no coincida: la fila sale, hay aviso y el foco va a "Nuevo pedido"', async () => {
    await montar()
    escribir('ana')
    await editarNombre(3, 'Marta Ruiz', { ...P3, cliente: { ...P3.cliente, nombre: 'Marta Ruiz' } })

    expect(folios()).toEqual(['#0005', '#0001'])
    expect(
      screen.getByText('Pedido #0003 actualizado. Ya no coincide con la búsqueda actual, por eso no aparece.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toHaveFocus())
    expect(buscador()).toHaveValue('ana')

    escribir('marta')
    expect(screen.queryByText(/actualizado/)).not.toBeInTheDocument()
  })

  it('editar sin dejar de coincidir: mensaje normal y el foco vuelve a su "Editar"', async () => {
    await montar()
    escribir('ana')
    await editarNombre(3, 'Mariana Ruiz Gil', { ...P3, cliente: { ...P3.cliente, nombre: 'Mariana Ruiz Gil' } })
    expect(screen.getByText('Pedido #0003 actualizado.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Editar pedido #0003' })).toHaveFocus())
  })

  it('marcar con búsqueda y Pendientes: la fila sale sin controles huérfanos y el foco va al mensaje', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P5)))
    await montar()
    escribir('ana')
    elegir('Pendientes')
    await confirmarMarcado(5)

    expect(folios()).toEqual(['#0003'])
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    const mensaje = screen.getByText('Pedido #0005 marcado como preparado.')
    await waitFor(() => expect(mensaje).toHaveFocus())
  })
})

describe('Recargas', () => {
  it('durante una recarga el buscador sigue visible, con su texto y el foco', async () => {
    const lenta = diferida()
    const recarga = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    await montar()
    await confirmarMarcado(5)
    enfocarYEscribir('ana')

    simulado.getPedidos.mockReturnValueOnce(recarga.promesa)
    await act(async () => lenta.resolver(fallo('Este pedido ya está preparado.', { desactualizado: true })))

    expect(screen.getByText('Cargando pedidos…')).toBeInTheDocument()
    expect(buscador()).toHaveValue('ana')
    expect(buscador()).toHaveFocus()
    expect(screen.getByRole('radiogroup', { name: 'Filtrar por estado' })).toBeInTheDocument()

    // Se puede seguir escribiendo durante la recarga.
    escribir('ana lopez')
    await act(async () => recarga.resolver({ data: [preparado(P5), P4, P3, P2, P1], error: null }))
    expect(buscador()).toHaveFocus()
    expect(buscador()).toHaveValue('ana lopez')
    expect(folios()).toEqual(['#0005'])
  })

  it('si la recarga falla se ocultan; "Reintentar" los recupera con el mismo texto', async () => {
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('Ya preparado.', { desactualizado: true }))
    await montar()
    escribir('ana')
    simulado.getPedidos.mockResolvedValueOnce({ data: [], error: 'No se pudieron cargar los pedidos.' })
    await confirmarMarcado(5)

    await screen.findByText('No se pudieron cargar los pedidos.')
    expect(buscador()).not.toBeInTheDocument()
    expect(screen.queryByText(MENSAJES_LISTA.sinCoincidenciasBusqueda)).not.toBeInTheDocument()

    simulado.getPedidos.mockResolvedValueOnce({ data: LISTA, error: null })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    })
    await screen.findByRole('searchbox', { name: 'Buscar pedido' })
    expect(buscador()).toHaveValue('ana')
    expect(folios()).toEqual(['#0005', '#0003', '#0001'])
  })
})

describe('Cambio de sesión', () => {
  const OTRO = pedido('x9', 9, 'Ana Gómez', { negocioId: 'otro-negocio' })

  it('al cambiar de usuario el buscador queda vacío y solo se ven sus pedidos', async () => {
    const { rerender } = await montar()
    escribir('lopez')
    expect(folios()).toEqual(['#0005'])

    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO], error: null })
    simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)

    await screen.findByText('Ana Gómez')
    expect(buscador()).toHaveValue('')
    expect(botonLimpiar()).not.toBeInTheDocument()
    expect(folios()).toEqual(['#0009'])
  })

  it('al cerrar sesión y volver a entrar el buscador queda vacío y no hay anuncios ni avisos antiguos', async () => {
    const { rerender } = await montar()
    escribir('ana')
    await crearPedidoNuevo(pedido('p6', 6, 'Pedro Díaz'))
    expect(screen.getByText(/No coincide con la búsqueda actual/)).toBeInTheDocument()

    simulado.auth = { empleado: null, sesionActiva: false, logout: vi.fn() }
    rerender(<PedidosPage />)
    simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
    rerender(<PedidosPage />)

    await screen.findByRole('searchbox', { name: 'Buscar pedido' })
    expect(buscador()).toHaveValue('')
    expect(screen.queryByText(/registrado/)).not.toBeInTheDocument()
    await esperarPausa()
    expect(regionAnuncio()).toHaveTextContent('')
  })
})
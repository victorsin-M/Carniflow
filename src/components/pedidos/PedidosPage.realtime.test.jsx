import '@testing-library/jest-dom/vitest'
import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ESPERAS_REINTENTO_MS } from '../../hooks/usePedidos.js'
import {
  PAUSA_ANUNCIO_REMOTOS_MS,
  PAUSA_ANUNCIO_RESULTADOS_MS,
  PAUSA_CONEXION_RECUPERADA_MS,
  PAUSA_LIMPIAR_ANUNCIO_MS,
} from '../../utils/formatoPedido.js'

// Realtime en la página: estado de la conexión, anuncios de pedidos remotos, foco y
// formularios abiertos ante cambios remotos, y crear con la sesión cambiada. Página,
// tabla, fila, formulario y hook reales; solo se simulan la sesión y el servicio. Los
// eventos Realtime se generan llamando a los manejadores que el hook entrega a
// suscribirPedidos.
const simulado = vi.hoisted(() => ({
  auth: { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() },
  obtenerNegocioDelEmpleado: vi.fn(),
  getPedidos: vi.fn(),
  createPedido: vi.fn(),
  updatePedido: vi.fn(),
  marcarPedidoPreparado: vi.fn(),
  suscribirPedidos: vi.fn(),
}))

vi.mock('../../hooks/useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../../services/pedidosService.js', () => ({
  suscribirPedidos: simulado.suscribirPedidos,
  obtenerNegocioDelEmpleado: simulado.obtenerNegocioDelEmpleado,
  getPedidos: simulado.getPedidos,
  createPedido: simulado.createPedido,
  updatePedido: simulado.updatePedido,
  marcarPedidoPreparado: simulado.marcarPedidoPreparado,
}))

import PedidosPage from './PedidosPage.jsx'

const NEGOCIO = 'negocio-interno'
const TEXTO_SIN_CONEXION = 'Sin conexión en tiempo real. Los datos pueden no estar actualizados.'
const TEXTO_ACTUALIZANDO = 'Actualizando la lista de pedidos…'
const TEXTO_RECUPERADA = 'Conexión recuperada. La lista está actualizada.'

const pedido = (id, folio, extra = {}) => ({
  id,
  negocioId: NEGOCIO,
  folio,
  fechaHora: `2026-11-11T${String(10 + (folio % 10)).padStart(2, '0')}:${String(folio % 60).padStart(2, '0')}:00Z`,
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

const P1 = pedido('p1', 1)
const P2 = pedido('p2', 2)
const P3 = pedido('p3', 3)
const P4 = pedido('p4', 4)
const P5 = pedido('p5', 5)
const P6 = pedido('p6', 6)
const LISTA = [P3, P2, P1]
const preparado = (p) => ({ ...p, estado: 'preparado' })

const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

let suscripciones
const manejadores = () => suscripciones[suscripciones.length - 1].m
const evento = (fn) =>
  act(async () => {
    fn()
  })
const conectar = async (reconexion = false) => {
  await evento(() => manejadores().onEstado({ estado: 'conectado', reconexion }))
  await act(async () => {
    await Promise.resolve()
  })
}
const desconectar = () =>
  evento(() => manejadores().onEstado({ estado: 'desconectado', motivo: 'error' }))

const usarTemporizadoresFalsos = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const avanzar = (ms) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

const regionRemota = () => document.querySelector('[data-anuncio-pedidos-remotos]')
const regionResultados = () => document.querySelector('[data-anuncio-resultados]')
const estadoConexion = () => document.querySelector('[data-estado-conexion]')
const avisoPedidosRemotos = () => document.querySelector('[data-aviso-pedidos-remotos]')
const avisoRemoto = () => document.querySelector('[data-aviso-remoto]')
const fila = (id) => document.querySelector(`tr[data-pedido-id="${id}"]`)
const titulo = () => screen.getByRole('heading', { name: 'Pedidos', level: 1 })
const botonEditar = (folio) => screen.getByRole('button', { name: `Editar pedido #000${folio}` })
const botonMarcar = (folio) =>
  screen.getByRole('button', { name: `Marcar preparado el pedido #000${folio}` })
const grupoConfirmacion = (folio) => screen.queryByRole('group', { name: `¿Marcar #000${folio} como preparado?` })
const productos = () => screen.getByRole('textbox', { name: 'Productos y cantidades' })
const enfocar = (elemento) => act(() => elemento.focus())

async function montar(lista = LISTA, opciones = {}) {
  simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
  const vista = render(<PedidosPage />, opciones)
  await screen.findByRole('table')
  await waitFor(() => expect(suscripciones.length).toBeGreaterThan(0))
  return vista
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
  suscripciones = []
  simulado.suscribirPedidos.mockImplementation((negocioId, m) => {
    suscripciones.push({ negocioId, m })
    return () => Promise.resolve()
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('estado de la conexión', () => {
  it('sin problemas no muestra ningún aviso, tampoco en la primera conexión', async () => {
    await montar()
    await conectar()
    expect(estadoConexion()).toBeNull()
    expect(screen.queryByText(TEXTO_ACTUALIZANDO)).not.toBeInTheDocument()
    expect(screen.queryByText(TEXTO_RECUPERADA)).not.toBeInTheDocument()
    expect(screen.queryByText(TEXTO_SIN_CONEXION)).not.toBeInTheDocument()
  })

  it('al perder la conexión muestra el aviso exacto en una región polite, sin alerta y sin bloquear el trabajo', async () => {
    await montar()
    await conectar()
    await desconectar()

    const aviso = screen.getByText(TEXTO_SIN_CONEXION)
    expect(aviso.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // La lista sigue visible y se puede seguir trabajando.
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nuevo pedido' })).toBeEnabled()
    fireEvent.click(botonEditar(1))
    expect(await screen.findByRole('dialog', { name: 'Editar pedido #0001' })).toBeInTheDocument()
  })

  it('distingue conexión perdida, resincronización y conexión recuperada, sin ocultar la lista', async () => {
    await montar()
    await conectar()
    await desconectar()
    expect(screen.getByText(TEXTO_SIN_CONEXION)).toBeInTheDocument()

    usarTemporizadoresFalsos()
    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await evento(() => manejadores().onEstado({ estado: 'conectado', reconexion: true }))

    expect(screen.queryByText(TEXTO_SIN_CONEXION)).not.toBeInTheDocument()
    expect(screen.getByText(TEXTO_ACTUALIZANDO)).toBeInTheDocument()
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.queryByText('Cargando pedidos…')).not.toBeInTheDocument()

    await act(async () => d.resolver({ data: [P4, ...LISTA], error: null }))
    expect(screen.queryByText(TEXTO_ACTUALIZANDO)).not.toBeInTheDocument()
    expect(screen.getByText(TEXTO_RECUPERADA)).toBeInTheDocument()
    expect(fila('p4')).toBeInTheDocument()

    // Discreta: se retira sola y no reaparece con otros cambios.
    await avanzar(PAUSA_CONEXION_RECUPERADA_MS)
    expect(screen.queryByText(TEXTO_RECUPERADA)).not.toBeInTheDocument()
    await evento(() => manejadores().onUpdate({ ...P1, productos: 'otros' }))
    expect(estadoConexion()).toBeNull()
  })

  it('tras agotar los reintentos muestra una alerta con "Reintentar" que resincroniza sin vaciar la lista', async () => {
    await montar()
    usarTemporizadoresFalsos()
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'Sin red' })
    await conectar()
    for (const espera of ESPERAS_REINTENTO_MS) await avanzar(espera)

    const alerta = screen.getByRole('alert')
    expect(alerta).toHaveTextContent('Sin red')
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(fila('p1')).toBeInTheDocument()

    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await act(async () => {
      fireEvent.click(within(alerta).getByRole('button', { name: 'Reintentar' }))
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText(TEXTO_ACTUALIZANDO)).toBeInTheDocument()
    expect(screen.queryByText('Cargando pedidos…')).not.toBeInTheDocument()
    expect(fila('p1')).toBeInTheDocument()
    // El botón desaparece: el foco no cae en body.
    expect(titulo()).toHaveFocus()

    await act(async () => d.resolver({ data: LISTA, error: null }))
    expect(screen.getByText(TEXTO_RECUPERADA)).toBeInTheDocument()
  })

  it('si el reintento vuelve a fallar, la alerta vuelve a aparecer y la lista se conserva', async () => {
    await montar()
    usarTemporizadoresFalsos()
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'Sin red' })
    await conectar()
    for (const espera of ESPERAS_REINTENTO_MS) await avanzar(espera)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    })
    for (const espera of ESPERAS_REINTENTO_MS) await avanzar(espera)
    expect(screen.getByRole('alert')).toHaveTextContent('Sin red')
    expect(fila('p3')).toBeInTheDocument()
  })
})

describe('anuncio de pedidos nuevos de otros empleados', () => {
  async function montarConectado(lista = LISTA, opciones) {
    const vista = await montar(lista, opciones)
    await conectar()
    usarTemporizadoresFalsos()
    return vista
  }

  it('anuncia un pedido con su folio y cliente en una región polite propia', async () => {
    await montarConectado()
    expect(regionRemota()).toHaveAttribute('aria-live', 'polite')
    expect(regionRemota()).toHaveAttribute('aria-atomic', 'true')
    expect(regionRemota()).not.toBe(regionResultados())

    await evento(() => manejadores().onInsert(P4))
    expect(regionRemota().textContent).toBe('')
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('Nuevo pedido #0004 de Cliente 4.')
    expect(fila('p4')).toBeInTheDocument()
  })

  it('agrupa los pedidos que llegan casi a la vez en un solo anuncio con sus folios', async () => {
    await montarConectado()
    await evento(() => manejadores().onInsert(P4))
    await avanzar(200)
    await evento(() => manejadores().onInsert(P6))
    await avanzar(200)
    await evento(() => manejadores().onInsert(P5))
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS - 100)
    expect(regionRemota().textContent).toBe('')

    await avanzar(100)
    expect(regionRemota().textContent).toBe('3 pedidos nuevos: #0004, #0005 y #0006.')
  })

  it('con más de tres pedidos dice solo cuántos son', async () => {
    await montarConectado()
    await evento(() => {
      for (let n = 4; n <= 8; n += 1) manejadores().onInsert(pedido(`p${n}`, n))
    })
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('5 pedidos nuevos.')
  })

  it('si la cola del hook se desborda, el anuncio dice el total real', async () => {
    await montarConectado()
    await evento(() => {
      for (let n = 4; n < 29; n += 1) manejadores().onInsert(pedido(`p${n}`, n))
    })
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('25 pedidos nuevos.')
  })

  it('descarta lo anunciado: ni eventos repetidos ni nuevos renders lo vuelven a anunciar', async () => {
    await montarConectado()
    await evento(() => manejadores().onInsert(P4))
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('Nuevo pedido #0004 de Cliente 4.')

    // Mismo pedido otra vez, una actualización y un cambio de búsqueda (nuevo render).
    await evento(() => {
      manejadores().onInsert(P4)
      manejadores().onUpdate({ ...P4, productos: 'cambiado' })
    })
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar pedido' }), {
      target: { value: 'Cliente' },
    })
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('Nuevo pedido #0004 de Cliente 4.')

    // La región se vacía sola y no se vuelve a llenar con lo ya anunciado.
    await avanzar(PAUSA_LIMPIAR_ANUNCIO_MS)
    expect(regionRemota().textContent).toBe('')
    await evento(() => manejadores().onInsert(P4))
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS * 2)
    expect(regionRemota().textContent).toBe('')
  })

  it('un texto idéntico en una tanda posterior se anuncia otra vez (la región se vacía entre tandas)', async () => {
    await montarConectado()
    const tanda = (desde) =>
      evento(() => {
        for (let n = desde; n < desde + 4; n += 1) manejadores().onInsert(pedido(`p${n}`, n))
      })
    await tanda(10)
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('4 pedidos nuevos.')
    await avanzar(PAUSA_LIMPIAR_ANUNCIO_MS)
    expect(regionRemota().textContent).toBe('')
    await tanda(20)
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('4 pedidos nuevos.')
  })

  it('no anuncia pedidos recibidos antes de la primera sincronización ni los duplica bajo StrictMode', async () => {
    simulado.getPedidos.mockResolvedValue({ data: LISTA, error: null })
    render(<PedidosPage />, { wrapper: StrictMode })
    await screen.findByRole('table')
    await waitFor(() => expect(suscripciones.length).toBeGreaterThan(0))
    // Antes de la primera conexión el INSERT se aplica pero no se anuncia.
    await evento(() => manejadores().onInsert(P4))
    await conectar()
    usarTemporizadoresFalsos()
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('')
    expect(avisoPedidosRemotos()).toBeNull()

    await evento(() => manejadores().onInsert(P5))
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('Nuevo pedido #0005 de Cliente 5.')
  })

  it('no anuncia el pedido que se creó en esta sesión, aunque su INSERT llegue antes de terminar de guardar', async () => {
    await montarConectado()
    const d = diferida()
    simulado.createPedido.mockReturnValueOnce(d.promesa)
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo pedido' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del cliente' }), { target: { value: 'Ana' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo de entrega' }), { target: { value: 'tienda' } })
    fireEvent.change(productos(), { target: { value: '2 kg' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de pago' }), { target: { value: 'Efectivo' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guardar pedido' }))
    })

    await evento(() => manejadores().onInsert(P4))
    await act(async () => d.resolver(exito(P4)))
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS * 2)
    expect(regionRemota().textContent).toBe('')
    expect(avisoPedidosRemotos()).toBeNull()
    expect(screen.getByText('Pedido #0004 registrado.')).toBeInTheDocument()
  })

  it('no interfiere con el anuncio de resultados ni con los mensajes de confirmación', async () => {
    await montarConectado()
    // Mensaje de confirmación existente (marcar preparado desde esta sesión).
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P1)))
    fireEvent.click(botonMarcar(1))
    await act(async () => {
      fireEvent.click(within(grupoConfirmacion(1)).getByRole('button', { name: 'Confirmar' }))
    })
    const mensaje = screen.getByText('Pedido #0001 marcado como preparado.')

    await evento(() => manejadores().onInsert(P4))
    await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
    expect(regionRemota().textContent).toBe('Nuevo pedido #0004 de Cliente 4.')
    expect(mensaje).toHaveTextContent('Pedido #0001 marcado como preparado.')
    // El anuncio remoto no está en ningún elemento con role="status".
    screen.getAllByRole('status').forEach((e) => expect(e).not.toHaveTextContent('Nuevo pedido #0004'))

    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar pedido' }), {
      target: { value: 'Cliente 2' },
    })
    await avanzar(PAUSA_ANUNCIO_RESULTADOS_MS)
    expect(regionResultados().textContent).toBe('1 pedido encontrado.')
    expect(regionRemota().textContent).toBe('Nuevo pedido #0004 de Cliente 4.')
  })

  describe('aviso visible', () => {
    it('muestra el mismo texto, oculto a lectores, sin role ni aria-live y después de los filtros', async () => {
      await montarConectado()
      expect(avisoPedidosRemotos()).toBeNull()
      await evento(() => manejadores().onInsert(P4))
      expect(avisoPedidosRemotos()).toBeNull()
      await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)

      const aviso = avisoPedidosRemotos()
      expect(aviso).toHaveTextContent(/^Nuevo pedido #0004 de Cliente 4\.$/)
      expect(aviso.textContent).toBe(regionRemota().textContent)
      expect(aviso).toHaveAttribute('aria-hidden', 'true')
      expect(aviso).not.toHaveAttribute('role')
      expect(aviso).not.toHaveAttribute('aria-live')
      expect(aviso).not.toHaveAttribute('tabindex')
      expect(aviso.querySelector('button, a, input')).toBeNull()

      const siguiente = Node.DOCUMENT_POSITION_FOLLOWING
      const grupoZona = screen.getByRole('radio', { name: 'Todos' })
      expect(grupoZona.compareDocumentPosition(aviso) & siguiente).toBeTruthy()
      expect(
        screen.getByRole('searchbox', { name: 'Buscar pedido' }).compareDocumentPosition(aviso) &
          siguiente,
      ).toBeTruthy()
      expect(aviso.compareDocumentPosition(screen.getByRole('table')) & siguiente).toBeTruthy()
    })

    it('no duplica: hay un solo aviso visible y la región sr-only es la única región viva con ese texto', async () => {
      await montarConectado()
      await evento(() => manejadores().onInsert(P4))
      await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)

      expect(document.querySelectorAll('[data-aviso-pedidos-remotos]')).toHaveLength(1)
      const texto = 'Nuevo pedido #0004 de Cliente 4.'
      const regionesVivas = [...document.querySelectorAll('[aria-live]')].filter(
        (e) => e.textContent === texto,
      )
      expect(regionesVivas).toEqual([regionRemota()])
    })

    it('dura PAUSA_LIMPIAR_ANUNCIO_MS y desaparece junto con la región', async () => {
      await montarConectado()
      await evento(() => manejadores().onInsert(P4))
      await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
      expect(avisoPedidosRemotos()).not.toBeNull()

      await avanzar(PAUSA_LIMPIAR_ANUNCIO_MS - 1)
      expect(avisoPedidosRemotos()).not.toBeNull()
      await avanzar(1)
      expect(avisoPedidosRemotos()).toBeNull()
      expect(regionRemota().textContent).toBe('')
    })

    it('agrupa varios pedidos de la ventana de 500 ms en un único aviso', async () => {
      await montarConectado()
      await evento(() => manejadores().onInsert(P4))
      await avanzar(200)
      await evento(() => manejadores().onInsert(P5))
      await avanzar(200)
      await evento(() => manejadores().onInsert(P6))
      await avanzar(PAUSA_ANUNCIO_REMOTOS_MS - 100)
      expect(avisoPedidosRemotos()).toBeNull()
      await avanzar(100)

      expect(document.querySelectorAll('[data-aviso-pedidos-remotos]')).toHaveLength(1)
      expect(avisoPedidosRemotos()).toHaveTextContent(
        /^3 pedidos nuevos: #0004, #0005 y #0006\.$/,
      )
    })

    it('no mueve el foco al aparecer', async () => {
      await montarConectado()
      const busqueda = screen.getByRole('searchbox', { name: 'Buscar pedido' })
      await enfocar(busqueda)
      await evento(() => manejadores().onInsert(P4))
      await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
      expect(avisoPedidosRemotos()).not.toBeNull()
      expect(busqueda).toHaveFocus()
    })

    it('se limpia al entrar otro usuario y al volver a entrar el mismo, sin reanunciar', async () => {
      const vista = await montarConectado()
      await evento(() => manejadores().onInsert(P4))
      await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
      expect(avisoPedidosRemotos()).not.toBeNull()

      // Otro usuario.
      simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
      vista.rerender(<PedidosPage />)
      await avanzar(0)
      expect(avisoPedidosRemotos()).toBeNull()
      expect(regionRemota().textContent).toBe('')

      // Mismo usuario que sale y vuelve a entrar.
      simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
      vista.rerender(<PedidosPage />)
      await avanzar(0)
      await avanzar(0)
      await conectar()
      await evento(() => manejadores().onInsert(P5))
      await avanzar(PAUSA_ANUNCIO_REMOTOS_MS)
      expect(avisoPedidosRemotos()).not.toBeNull()

      simulado.auth = { empleado: null, sesionActiva: false, logout: vi.fn() }
      vista.rerender(<PedidosPage />)
      await avanzar(0)
      expect(avisoPedidosRemotos()).toBeNull()
      simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
      vista.rerender(<PedidosPage />)
      await avanzar(PAUSA_ANUNCIO_REMOTOS_MS * 2)
      expect(avisoPedidosRemotos()).toBeNull()
      expect(regionRemota().textContent).toBe('')
    })
  })
})

describe('foco ante cambios remotos', () => {
  const filtrar = (nombre) => fireEvent.click(screen.getByRole('radio', { name: nombre }))

  it('si el pedido enfocado sale de la lista filtrada, el foco pasa a la fila siguiente y se avisa', async () => {
    await montar()
    filtrar('Pendientes')
    await enfocar(botonEditar(3))

    await evento(() => manejadores().onUpdate(preparado(P3)))
    expect(fila('p3')).not.toBeInTheDocument()
    expect(fila('p2')).toHaveFocus()
    expect(avisoRemoto()).toHaveTextContent(
      'Pedido #0003 fue marcado como preparado por otro empleado. Ya no aparece con los filtros actuales.',
    )
    expect(avisoRemoto()).toHaveAttribute('role', 'status')
  })

  it('si era la última fila, el foco pasa a la anterior; si era la única, al título', async () => {
    await montar()
    filtrar('Pendientes')
    await enfocar(botonEditar(1))
    await evento(() => manejadores().onUpdate(preparado(P1)))
    expect(fila('p2')).toHaveFocus()
  })

  it('si era la única fila, el foco pasa al título y no a body', async () => {
    await montar([P1])
    filtrar('Pendientes')
    await enfocar(botonEditar(1))
    await evento(() => manejadores().onUpdate(preparado(P1)))
    expect(titulo()).toHaveFocus()
    expect(document.activeElement).not.toBe(document.body)
  })

  it('si el pedido sigue visible y solo cambian sus datos, conserva el foco y no avisa', async () => {
    await montar()
    const boton = botonEditar(3)
    await enfocar(boton)
    await evento(() => manejadores().onUpdate({ ...P3, productos: 'nuevos productos' }))
    expect(screen.getByText('nuevos productos')).toBeInTheDocument()
    expect(botonEditar(3)).toBe(boton)
    expect(boton).toHaveFocus()
    expect(avisoRemoto()).toBeNull()
  })

  it('si sigue visible pero pasa a preparado (pierde sus botones), el foco pasa a su fila', async () => {
    await montar()
    await enfocar(botonEditar(2))
    await evento(() => manejadores().onUpdate(preparado(P2)))
    expect(fila('p2')).toHaveFocus()
    expect(avisoRemoto()).toHaveTextContent('Pedido #0002 fue marcado como preparado por otro empleado.')
    expect(avisoRemoto()).not.toHaveTextContent('filtros')
  })

  it('no mueve el foco si el empleado lo había quitado a propósito ni si está escribiendo en la búsqueda', async () => {
    await montar()
    filtrar('Pendientes')
    await enfocar(botonEditar(3))
    act(() => document.activeElement.blur())
    await evento(() => manejadores().onUpdate(preparado(P3)))
    expect(document.activeElement).toBe(document.body)
    expect(avisoRemoto()).toBeNull()

    const busqueda = screen.getByRole('searchbox', { name: 'Buscar pedido' })
    await enfocar(busqueda)
    await evento(() => manejadores().onUpdate(preparado(P2)))
    expect(busqueda).toHaveFocus()
  })
})

describe('confirmación "Marcar preparado" abierta ante cambios remotos', () => {
  it('si el pedido pasa a preparado, cierra la confirmación con un aviso y lleva el foco a su fila', async () => {
    await montar()
    fireEvent.click(botonMarcar(1))
    expect(grupoConfirmacion(1)).toBeInTheDocument()

    await evento(() => manejadores().onUpdate(preparado(P1)))
    expect(grupoConfirmacion(1)).not.toBeInTheDocument()
    expect(avisoRemoto()).toHaveTextContent(
      'Pedido #0001 fue marcado como preparado por otro empleado. Se cerró la confirmación.',
    )
    expect(screen.getAllByText(/fue marcado como preparado por otro empleado/)).toHaveLength(1)
    expect(fila('p1')).toHaveFocus()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('si además la fila sale de la lista filtrada, el foco pasa a la fila siguiente', async () => {
    await montar()
    fireEvent.click(screen.getByRole('radio', { name: 'Pendientes' }))
    fireEvent.click(botonMarcar(3))
    await evento(() => manejadores().onUpdate(preparado(P3)))

    expect(fila('p3')).not.toBeInTheDocument()
    expect(fila('p2')).toHaveFocus()
    expect(avisoRemoto()).toHaveTextContent(
      'Pedido #0003 fue marcado como preparado por otro empleado. Ya no aparece con los filtros actuales. Se cerró la confirmación.',
    )
  })

  it('si el foco está en otro control, igualmente cierra la confirmación y avisa; no reaparece después', async () => {
    await montar()
    fireEvent.click(botonMarcar(1))
    const busqueda = screen.getByRole('searchbox', { name: 'Buscar pedido' })
    await enfocar(busqueda)

    // El pedido pasa a preparado y luego vuelve a pendiente: la confirmación no debe resucitar.
    await evento(() => manejadores().onUpdate(preparado(P1)))
    expect(avisoRemoto()).toHaveTextContent(
      'Pedido #0001 fue marcado como preparado por otro empleado. Se cerró la confirmación.',
    )
    expect(busqueda).toHaveFocus()
    await evento(() => manejadores().onUpdate(P1))
    expect(grupoConfirmacion(1)).not.toBeInTheDocument()
    expect(botonMarcar(1)).toBeInTheDocument()
  })

  it('si el pedido sigue visible y pendiente y solo cambian sus datos, la confirmación sigue abierta', async () => {
    await montar()
    fireEvent.click(botonMarcar(1))
    const cancelar = within(grupoConfirmacion(1)).getByRole('button', { name: 'Cancelar' })
    expect(cancelar).toHaveFocus()

    await evento(() => manejadores().onUpdate({ ...P1, productos: 'otros' }))
    expect(grupoConfirmacion(1)).toBeInTheDocument()
    expect(cancelar).toHaveFocus()
    expect(avisoRemoto()).toBeNull()
  })

  it('si el pedido se está marcando desde esta sesión, el evento remoto no cierra nada y el marcado termina', async () => {
    await montar()
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    fireEvent.click(botonMarcar(1))
    await act(async () => {
      fireEvent.click(within(grupoConfirmacion(1)).getByRole('button', { name: 'Confirmar' }))
    })

    await evento(() => manejadores().onUpdate(preparado(P1)))
    expect(screen.getByText('Marcando #0001 como preparado…')).toBeInTheDocument()
    expect(avisoRemoto()).toBeNull()

    await act(async () => lenta.resolver(exito(preparado(P1))))
    expect(screen.getByText('Pedido #0001 marcado como preparado.')).toBeInTheDocument()
    expect(avisoRemoto()).toBeNull()
  })
})

describe('edición abierta ante cambios remotos', () => {
  async function abrirEdicion(folio) {
    fireEvent.click(botonEditar(folio))
    return screen.findByRole('dialog', { name: `Editar pedido #000${folio}` })
  }

  it('si otro empleado lo marca como preparado, no deja guardar y conserva lo escrito hasta cerrar', async () => {
    await montar()
    const dialogo = await abrirEdicion(1)
    fireEvent.change(productos(), { target: { value: 'texto escrito' } })

    await evento(() => manejadores().onUpdate(preparado(P1)))
    const alerta = within(dialogo).getByRole('alert')
    expect(alerta).toHaveTextContent(/^Este pedido fue marcado como preparado por otro empleado\./)

    const guardar = within(dialogo).getByRole('button', { name: 'Guardar cambios' })
    expect(guardar).toHaveAttribute('aria-disabled', 'true')
    await act(async () => {
      fireEvent.click(guardar)
    })
    expect(simulado.updatePedido).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(productos()).toHaveValue('texto escrito')
    // El intento de guardar no produce ningún error nuevo: sigue el aviso, única alerta.
    expect(within(dialogo).getAllByRole('alert')).toHaveLength(1)
    expect(within(dialogo).getByRole('alert')).toHaveTextContent(/^Este pedido fue marcado como preparado/)

    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText(/actualizado\./)).not.toBeInTheDocument()
  })

  it('si cambian sus datos, avisa sin sobrescribir lo escrito y permite guardar', async () => {
    await montar()
    const dialogo = await abrirEdicion(1)
    fireEvent.change(productos(), { target: { value: 'texto escrito' } })

    await evento(() => manejadores().onUpdate({ ...P1, productos: 'cambio remoto' }))
    const aviso = within(dialogo).getByRole('status')
    expect(aviso).toHaveTextContent(/^Otro empleado modificó este pedido mientras lo editabas\./)
    expect(within(dialogo).queryByRole('alert')).not.toBeInTheDocument()
    expect(productos()).toHaveValue('texto escrito')

    simulado.updatePedido.mockResolvedValue(exito({ ...P1, productos: 'texto escrito' }))
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole('button', { name: 'Guardar cambios' }))
    })
    expect(simulado.updatePedido).toHaveBeenCalledWith('p1', expect.objectContaining({ productos: 'texto escrito' }))
  })

  it('sin cambios remotos no muestra ningún aviso', async () => {
    await montar()
    const dialogo = await abrirEdicion(1)
    await evento(() => manejadores().onUpdate({ ...P3, productos: 'otro pedido' }))
    expect(dialogo.querySelector('[data-aviso-remoto-edicion]')).toBeNull()
  })
})

describe('crear con la sesión cambiada', () => {
  async function guardarNuevoEnCurso() {
    const d = diferida()
    simulado.createPedido.mockReturnValueOnce(d.promesa)
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo pedido' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del cliente' }), { target: { value: 'Ana' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo de entrega' }), { target: { value: 'tienda' } })
    fireEvent.change(productos(), { target: { value: '2 kg' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Forma de pago' }), { target: { value: 'Efectivo' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guardar pedido' }))
    })
    return d
  }

  function sinMensajesDeCreacion() {
    expect(screen.queryByText(/registrado\./)).not.toBeInTheDocument()
    expect(screen.queryByText(/por eso no aparece/)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  }

  it('otro usuario: la sesión nueva no muestra mensaje, foco ni aviso de la creación anterior', async () => {
    const vista = await montar()
    const d = await guardarNuevoEnCurso()

    simulado.auth = { empleado: { id: 'usuario-2' }, sesionActiva: true, logout: vi.fn() }
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    const AJENO = { ...pedido('x1', 7), negocioId: 'otro-negocio' }
    simulado.getPedidos.mockResolvedValue({ data: [AJENO], error: null })
    vista.rerender(<PedidosPage />)
    await waitFor(() => expect(screen.getByText('Cliente 7')).toBeInTheDocument())

    await act(async () => d.resolver(exito({ ...P4, negocioId: NEGOCIO })))
    sinMensajesDeCreacion()
    expect(screen.queryByText('Cliente 4')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(document.body)
  })

  it('el mismo usuario que vuelve a entrar con la página montada tampoco lo toma como creación propia ni como fallo', async () => {
    const vista = await montar()
    const d = await guardarNuevoEnCurso()

    simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: false, logout: vi.fn() }
    vista.rerender(<PedidosPage />)
    simulado.auth = { empleado: { id: 'usuario-1' }, sesionActiva: true, logout: vi.fn() }
    vista.rerender(<PedidosPage />)
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())

    await act(async () => d.resolver(exito(P4)))
    sinMensajesDeCreacion()
    expect(screen.queryByText('Cliente 4')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(document.body)
  })
})

describe('estado de la conexión con la red del navegador', () => {
  let enLinea
  let espiaRed
  const perderRed = () => {
    enLinea = false
    return evento(() => window.dispatchEvent(new Event('offline')))
  }
  const volverRed = () => {
    enLinea = true
    return evento(() => window.dispatchEvent(new Event('online')))
  }

  beforeEach(() => {
    enLinea = true
    espiaRed = vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => enLinea)
  })

  afterEach(() => {
    espiaRed.mockRestore()
  })

  it('offline muestra el aviso en la región polite sin esperar al canal; online actualiza y solo entonces confirma', async () => {
    await montar()
    await conectar()
    usarTemporizadoresFalsos()

    await perderRed()
    const aviso = screen.getByText(TEXTO_SIN_CONEXION)
    expect(aviso.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    const d = diferida()
    simulado.getPedidos.mockReturnValueOnce(d.promesa)
    await volverRed()
    expect(screen.queryByText(TEXTO_SIN_CONEXION)).not.toBeInTheDocument()
    expect(screen.getByText(TEXTO_ACTUALIZANDO)).toBeInTheDocument()
    expect(screen.queryByText(TEXTO_RECUPERADA)).not.toBeInTheDocument()

    await avanzar(300)
    expect(screen.getByText(TEXTO_ACTUALIZANDO)).toBeInTheDocument()
    expect(screen.queryByText(TEXTO_RECUPERADA)).not.toBeInTheDocument()

    await act(async () => d.resolver({ data: [P4, ...LISTA], error: null }))
    expect(screen.queryByText(TEXTO_ACTUALIZANDO)).not.toBeInTheDocument()
    expect(screen.getByText(TEXTO_RECUPERADA)).toBeInTheDocument()
    expect(fila('p4')).toBeInTheDocument()
  })

  it('con el canal desconectado, online no da la conexión por recuperada hasta que el canal se reconecte', async () => {
    await montar()
    await conectar()
    await desconectar()
    await perderRed()
    usarTemporizadoresFalsos()

    await volverRed()
    await avanzar(300)
    expect(screen.getByText(TEXTO_SIN_CONEXION)).toBeInTheDocument()
    expect(screen.queryByText(TEXTO_RECUPERADA)).not.toBeInTheDocument()

    await conectar(true)
    expect(screen.queryByText(TEXTO_SIN_CONEXION)).not.toBeInTheDocument()
    expect(screen.getByText(TEXTO_RECUPERADA)).toBeInTheDocument()
  })
})

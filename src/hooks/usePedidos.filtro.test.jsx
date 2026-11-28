import { act, render, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { filtrarPorEstado } from '../utils/filtrosPedido.js'

// Se simulan la sesión y el servicio: sin red ni Supabase real.
const simulado = vi.hoisted(() => ({
  auth: { empleado: null, sesionActiva: false },
  obtenerNegocioDelEmpleado: vi.fn(),
  getPedidos: vi.fn(),
  createPedido: vi.fn(),
  updatePedido: vi.fn(),
  marcarPedidoPreparado: vi.fn(),
}))

vi.mock('./useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../services/pedidosService.js', () => ({
  suscribirPedidos: vi.fn(() => () => Promise.resolve()),
  obtenerNegocioDelEmpleado: simulado.obtenerNegocioDelEmpleado,
  getPedidos: simulado.getPedidos,
  createPedido: simulado.createPedido,
  updatePedido: simulado.updatePedido,
  marcarPedidoPreparado: simulado.marcarPedidoPreparado,
}))

import { useAuth } from './useAuth.js'
import { MENSAJES_PREPARADO_HOOK, usePedidos } from './usePedidos.js'

const NEGOCIO = 'negocio-de-la-membresia'

const pedido = (id, folio, extra = {}) => ({
  id,
  negocioId: NEGOCIO,
  folio,
  fechaHora: `2026-11-13T1${folio % 10}:00:00Z`,
  cliente: { nombre: `Cliente ${folio}`, telefono: '' },
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
  productos: '1 kg',
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...extra,
})

// Orden de la tabla (más reciente primero), con estados intercalados.
const P5 = pedido('p5', 5)
const P4 = pedido('p4', 4, { estado: 'preparado' })
const P3 = pedido('p3', 3)
const P2 = pedido('p2', 2, { estado: 'preparado' })
const P1 = pedido('p1', 1)
const LISTA = [P5, P4, P3, P2, P1]
const ids = (lista) => lista.map((p) => p.id)

const preparado = (p) => ({ ...p, estado: 'preparado' })
const DATOS = { clienteNombre: 'Ana', clienteTelefono: '', tipoEntrega: 'tienda', direccion: '', zona: '', productos: '2 kg', importe: null, formaPago: 'Efectivo', observaciones: '' }

const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })
const fallo = (error, extra = {}) => ({ data: null, error, incierto: false, desactualizado: false, ...extra })

const iniciarSesion = (id = 'usuario-1') => {
  simulado.auth = { empleado: { id }, sesionActiva: true }
}

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

async function montarListo(lista = LISTA) {
  iniciarSesion()
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
  simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
  const vista = renderHook(() => usePedidos())
  await waitFor(() => expect(vista.result.current.cargando).toBe(false))
  return vista
}

function filtrar(result, valor) {
  act(() => result.current.setFiltroEstado(valor))
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: null, sesionActiva: false }
})

describe('Filtro por estado: valor inicial y selección', () => {
  it('empieza en Todos (""): pedidosFiltrados es la misma lista que pedidos', async () => {
    const { result } = await montarListo()
    expect(result.current.filtroEstado).toBe('')
    expect(result.current.pedidos).toEqual(LISTA)
    expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
  })

  it('Pendientes y Preparados muestran solo ese estado, en el orden original', async () => {
    const { result } = await montarListo()

    filtrar(result, 'pendiente')
    expect(result.current.filtroEstado).toBe('pendiente')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p5', 'p3', 'p1'])

    filtrar(result, 'preparado')
    expect(result.current.filtroEstado).toBe('preparado')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p4', 'p2'])

    filtrar(result, '')
    expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
  })

  it('pedidos sigue siendo la lista completa y en su orden con cualquier filtro', async () => {
    const { result } = await montarListo()
    for (const valor of ['pendiente', 'preparado', '']) {
      filtrar(result, valor)
      expect(result.current.pedidos).toEqual(LISTA)
      expect(ids(result.current.pedidos)).toEqual(['p5', 'p4', 'p3', 'p2', 'p1'])
    }
  })

  it('pedidosFiltrados devuelve los mismos objetos de pedido que pedidos', async () => {
    const { result } = await montarListo()
    filtrar(result, 'preparado')
    expect(result.current.pedidosFiltrados[0]).toBe(result.current.pedidos[1])
    expect(result.current.pedidosFiltrados[1]).toBe(result.current.pedidos[3])
  })

  it('cambiar el filtro no consulta Supabase ni llama a ningún servicio', async () => {
    const { result } = await montarListo()
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    expect(simulado.obtenerNegocioDelEmpleado).toHaveBeenCalledTimes(1)

    for (const valor of ['pendiente', 'preparado', '', 'pendiente']) filtrar(result, valor)

    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    expect(simulado.obtenerNegocioDelEmpleado).toHaveBeenCalledTimes(1)
    expect(simulado.createPedido).not.toHaveBeenCalled()
    expect(simulado.updatePedido).not.toHaveBeenCalled()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
    expect(result.current.cargando).toBe(false)
  })
})

describe('setFiltroEstado: función estable y valores inválidos', () => {
  it('es la misma función entre renders, al cambiar el filtro y al cambiar la lista', async () => {
    const { result, rerender } = await montarListo()
    const inicial = result.current.setFiltroEstado

    rerender()
    filtrar(result, 'pendiente')
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P3)))
    await act(async () => {
      await result.current.marcarPreparado('p3')
    })
    act(() => result.current.recargar())
    await waitFor(() => expect(result.current.cargando).toBe(false))

    expect(result.current.setFiltroEstado).toBe(inicial)
  })

  it.each([
    undefined,
    null,
    'todos',
    'Pendiente',
    'PREPARADO',
    'pendientes',
    ' pendiente',
    0,
    false,
    {},
    ['preparado'],
  ])('ignora %j: el filtro anterior se conserva', async (invalido) => {
    const { result } = await montarListo()
    filtrar(result, 'preparado')
    filtrar(result, invalido)
    expect(result.current.filtroEstado).toBe('preparado')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p4', 'p2'])
  })

  it('un valor inválido desde Todos deja Todos', async () => {
    const { result } = await montarListo()
    filtrar(result, 'Preparados')
    expect(result.current.filtroEstado).toBe('')
    expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
  })

  it('pedidosFiltrados conserva la misma referencia si no cambian pedidos ni filtro (useMemo)', async () => {
    const { result, rerender } = await montarListo()
    filtrar(result, 'pendiente')
    const antes = result.current.pedidosFiltrados
    rerender()
    filtrar(result, 'pendiente')
    filtrar(result, 'inválido')
    expect(result.current.pedidosFiltrados).toBe(antes)
  })
})

describe('pedidosFiltrados se actualiza con las operaciones', () => {
  it('crear con Pendientes: el pedido nuevo aparece primero en la vista filtrada', async () => {
    const { result } = await montarListo()
    filtrar(result, 'pendiente')
    const nuevo = pedido('p6', 6)
    simulado.createPedido.mockResolvedValue({ data: nuevo, error: null, incierto: false })

    await act(async () => {
      await result.current.crearPedido(DATOS)
    })
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p6', 'p5', 'p3', 'p1'])
    expect(ids(result.current.pedidos)).toEqual(['p6', 'p5', 'p4', 'p3', 'p2', 'p1'])
    expect(result.current.filtroEstado).toBe('pendiente')
  })

  it('crear con Preparados: el pedido se agrega a la lista completa pero no a la vista y el filtro se conserva', async () => {
    const { result } = await montarListo()
    filtrar(result, 'preparado')
    const nuevo = pedido('p6', 6)
    simulado.createPedido.mockResolvedValue({ data: nuevo, error: null, incierto: false })

    let respuesta
    await act(async () => {
      respuesta = await result.current.crearPedido(DATOS)
    })
    expect(respuesta).toEqual({ ok: true, pedido: nuevo })
    expect(result.current.pedidos[0]).toEqual(nuevo)
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p4', 'p2'])
    expect(result.current.filtroEstado).toBe('preparado')
  })

  it('editar con Pendientes: el pedido cambia en su misma posición de la vista', async () => {
    const { result } = await montarListo()
    filtrar(result, 'pendiente')
    const editado = { ...P3, productos: '3 kg arrachera' }
    simulado.updatePedido.mockResolvedValue(exito(editado))

    await act(async () => {
      await result.current.editarPedido('p3', DATOS)
    })
    expect(result.current.pedidosFiltrados).toEqual([P5, editado, P1])
  })

  it('marcar con Pendientes: el pedido sale de la vista; con Preparados aparece en su posición original', async () => {
    const { result } = await montarListo()
    filtrar(result, 'pendiente')
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P3)))

    await act(async () => {
      await result.current.marcarPreparado('p3')
    })
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p5', 'p1'])

    filtrar(result, 'preparado')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p4', 'p3', 'p2'])
    expect(ids(result.current.pedidos)).toEqual(['p5', 'p4', 'p3', 'p2', 'p1'])
  })
})

describe('Las operaciones usan la lista completa, no la vista filtrada', () => {
  it('con Preparados se puede editar un pedido pendiente que no está en la vista', async () => {
    const { result } = await montarListo()
    filtrar(result, 'preparado')
    const editado = { ...P1, productos: 'otro' }
    simulado.updatePedido.mockResolvedValue(exito(editado))

    let respuesta
    await act(async () => {
      respuesta = await result.current.editarPedido('p1', DATOS)
    })
    expect(respuesta).toEqual({ ok: true, pedido: editado })
    expect(result.current.pedidos[4]).toEqual(editado)
  })

  it('con Preparados se puede marcar un pedido pendiente que no está en la vista; entonces aparece', async () => {
    const { result } = await montarListo()
    filtrar(result, 'preparado')
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P5)))

    let respuesta
    await act(async () => {
      respuesta = await result.current.marcarPreparado('p5')
    })
    expect(respuesta.ok).toBe(true)
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p5', 'p4', 'p2'])
  })

  it('con Pendientes, un pedido ya preparado (fuera de la vista) sigue rechazándose sin llamar al servidor', async () => {
    const { result } = await montarListo()
    filtrar(result, 'pendiente')
    let respuesta
    await act(async () => {
      respuesta = await result.current.marcarPreparado('p4')
    })
    expect(respuesta).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.yaPreparado })
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('cambiar el filtro durante un marcado no libera el candado; la operación termina y se aplica', async () => {
    const { result } = await montarListo()
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)

    let primera
    act(() => {
      primera = result.current.marcarPreparado('p3')
    })
    filtrar(result, 'preparado')
    filtrar(result, 'pendiente')

    let segunda
    await act(async () => {
      segunda = await result.current.marcarPreparado('p3')
    })
    expect(segunda).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.enCurso })
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)

    await act(async () => {
      lenta.resolver(exito(preparado(P3)))
      await primera
    })
    expect(await primera).toEqual({ ok: true, pedido: preparado(P3) })
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p5', 'p1'])
  })
})

describe('Recargas del mismo usuario', () => {
  it('recargar conserva el filtro y la vista refleja los datos nuevos', async () => {
    const { result } = await montarListo()
    filtrar(result, 'preparado')
    simulado.getPedidos.mockResolvedValue({ data: [P5, P4, preparado(P3), P2, P1], error: null })

    act(() => result.current.recargar())
    expect(result.current.filtroEstado).toBe('preparado')
    await waitFor(() => expect(result.current.cargando).toBe(false))

    expect(result.current.filtroEstado).toBe('preparado')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p4', 'p3', 'p2'])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
  })

  it('mientras recarga, el filtro se mantiene y la vista se calcula sobre la lista anterior', async () => {
    const { result } = await montarListo()
    filtrar(result, 'pendiente')
    const recarga = diferida()
    simulado.getPedidos.mockReturnValue(recarga.promesa)

    act(() => result.current.recargar())
    expect(result.current.cargando).toBe(true)
    expect(result.current.filtroEstado).toBe('pendiente')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p5', 'p3', 'p1'])

    await act(async () => recarga.resolver({ data: [P1], error: null }))
    expect(result.current.filtroEstado).toBe('pendiente')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p1'])
  })

  it('una recarga provocada por un marcado desactualizado conserva el filtro', async () => {
    const { result } = await montarListo()
    filtrar(result, 'pendiente')
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('Este pedido ya está preparado.', { desactualizado: true }))
    simulado.getPedidos.mockResolvedValue({ data: [P5, P4, preparado(P3), P2, P1], error: null })

    await act(async () => {
      await result.current.marcarPreparado('p3')
    })
    await waitFor(() => expect(simulado.getPedidos).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.filtroEstado).toBe('pendiente')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['p5', 'p1'])
  })

  it('si la recarga falla, el filtro se conserva y la vista queda vacía', async () => {
    const { result } = await montarListo()
    filtrar(result, 'preparado')
    simulado.getPedidos.mockResolvedValue({ data: [], error: 'No se pudieron cargar los pedidos.' })

    act(() => result.current.recargar())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.errorCarga).toBe('No se pudieron cargar los pedidos.')
    expect(result.current.filtroEstado).toBe('preparado')
    expect(result.current.pedidosFiltrados).toEqual([])
  })
})

describe('Sesión', () => {
  it('sin sesión: pedidos y pedidosFiltrados vacíos, filtro en Todos y sin consultas', () => {
    const { result } = renderHook(() => usePedidos())
    expect(result.current.pedidos).toEqual([])
    expect(result.current.pedidosFiltrados).toEqual([])
    expect(result.current.filtroEstado).toBe('')
    expect(simulado.getPedidos).not.toHaveBeenCalled()
  })

  it('sin sesión, la lista vacía es la misma referencia en cada render', () => {
    const { result, rerender } = renderHook(() => usePedidos())
    const antes = result.current.pedidosFiltrados
    rerender()
    expect(result.current.pedidos).toBe(result.current.pedidosFiltrados)
    expect(result.current.pedidosFiltrados).toBe(antes)
  })

  it('cada montaje empieza en Todos aunque el anterior tuviera otro filtro', async () => {
    const primero = await montarListo()
    filtrar(primero.result, 'preparado')
    primero.unmount()

    const segundo = await montarListo()
    expect(segundo.result.current.filtroEstado).toBe('')
    expect(segundo.result.current.pedidosFiltrados).toEqual(LISTA)
  })

  // Reproduce el patrón de PedidosPage: el contenido (y su usePedidos) se monta con
  // key = id del usuario, así que un cambio de usuario lo vuelve a montar.
  describe('con el contenido montado con key por usuario (como PedidosPage)', () => {
    const vistas = []
    function Contenido() {
      vistas.push(usePedidos())
      return null
    }
    function Pagina() {
      const { empleado } = useAuth()
      return <Contenido key={empleado?.id ?? 'sin-sesion'} />
    }
    const ultima = () => vistas[vistas.length - 1]

    beforeEach(() => {
      vistas.length = 0
    })

    it('al cambiar de usuario el filtro vuelve a Todos y solo se ven pedidos del nuevo usuario', async () => {
      iniciarSesion('usuario-1')
      simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
      simulado.getPedidos.mockResolvedValue({ data: LISTA, error: null })
      const { rerender } = render(<Pagina />)
      await waitFor(() => expect(ultima().cargando).toBe(false))
      act(() => ultima().setFiltroEstado('preparado'))
      expect(ids(ultima().pedidosFiltrados)).toEqual(['p4', 'p2'])

      const OTRO = pedido('x1', 1, { negocioId: 'otro-negocio' })
      simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
      simulado.getPedidos.mockResolvedValue({ data: [OTRO], error: null })
      iniciarSesion('usuario-2')
      rerender(<Pagina />)

      expect(ultima().filtroEstado).toBe('')
      expect(ultima().pedidosFiltrados).toEqual([])
      await waitFor(() => expect(ultima().cargando).toBe(false))
      expect(ultima().filtroEstado).toBe('')
      expect(ultima().pedidosFiltrados).toEqual([OTRO])
    })

    it('al cerrar y volver a iniciar sesión el filtro vuelve a Todos', async () => {
      iniciarSesion('usuario-1')
      simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
      simulado.getPedidos.mockResolvedValue({ data: LISTA, error: null })
      const { rerender } = render(<Pagina />)
      await waitFor(() => expect(ultima().cargando).toBe(false))
      act(() => ultima().setFiltroEstado('pendiente'))

      simulado.auth = { empleado: null, sesionActiva: false }
      rerender(<Pagina />)
      expect(ultima().filtroEstado).toBe('')
      expect(ultima().pedidos).toEqual([])

      iniciarSesion('usuario-1')
      rerender(<Pagina />)
      await waitFor(() => expect(ultima().cargando).toBe(false))
      expect(ultima().filtroEstado).toBe('')
      expect(ultima().pedidosFiltrados).toEqual(LISTA)
    })
  })
})

describe('Propiedad: la vista es siempre filtrarPorEstado(pedidos, último filtro válido)', () => {
  it('para listas y secuencias de filtros arbitrarias (100 casos)', async () => {
    const lista = fc
      .uniqueArray(fc.integer({ min: 1, max: 9999 }), { maxLength: 12 })
      .chain((folios) =>
        fc.tuple(
          fc.constant(folios),
          fc.array(fc.constantFrom('pendiente', 'preparado'), { minLength: folios.length, maxLength: folios.length }),
        ),
      )
      .map(([folios, estados]) => folios.map((f, i) => pedido(`id-${f}`, f, { estado: estados[i] })))
    const valor = fc.oneof(
      fc.constantFrom('', 'pendiente', 'preparado'),
      fc.constantFrom(undefined, null, 'Pendiente', 'todos', 'preparados', 0),
    )

    await fc.assert(
      fc.asyncProperty(lista, fc.array(valor, { maxLength: 6 }), async (pedidos, secuencia) => {
        vi.clearAllMocks()
        const { result, unmount } = await montarListo(pedidos)

        let esperado = ''
        for (const v of secuencia) {
          filtrar(result, v)
          if (['', 'pendiente', 'preparado'].includes(v)) esperado = v
          expect(result.current.filtroEstado).toBe(esperado)
          expect(result.current.pedidosFiltrados).toEqual(filtrarPorEstado(pedidos, esperado))
          expect(result.current.pedidos).toEqual(pedidos)
        }
        expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
        unmount()
      }),
      { numRuns: 100 },
    )
  }, 60_000)
})
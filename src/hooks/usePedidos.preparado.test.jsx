import { act, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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

import { MENSAJES_EDICION_HOOK, MENSAJES_PREPARADO_HOOK, usePedidos } from './usePedidos.js'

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

const P3 = pedido('p3', 3)
const P2 = pedido('p2', 2)
const P1 = pedido('p1', 1)
const YA_PREPARADO = pedido('p0', 0, { estado: 'preparado' })
const LISTA = [P3, P2, P1, YA_PREPARADO]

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

async function marcar(result, id = 'p2') {
  let respuesta
  await act(async () => {
    respuesta = await result.current.marcarPreparado(id)
  })
  return respuesta
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: null, sesionActiva: false }
})

describe('marcarPreparado — éxito', () => {
  it('llama al servicio solo con el id y reemplaza el pedido en su misma posición, sin recargar', async () => {
    const { result } = await montarListo()
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P2)))

    const respuesta = await marcar(result)

    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(simulado.marcarPedidoPreparado.mock.calls[0]).toEqual(['p2'])
    expect(respuesta).toEqual({ ok: true, pedido: preparado(P2) })
    expect(result.current.pedidos).toEqual([P3, preparado(P2), P1, YA_PREPARADO])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    expect(simulado.updatePedido).not.toHaveBeenCalled()
  })
})

describe('marcarPreparado — validaciones locales (no llama al servidor)', () => {
  it('pedido que no está en la lista', async () => {
    const { result } = await montarListo()
    expect(await marcar(result, 'no-existe')).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.pedidoNoEncontrado })
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('pedido que ya está preparado', async () => {
    const { result } = await montarListo()
    expect(await marcar(result, 'p0')).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.yaPreparado })
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it.each([
    ['sin carnicería', { data: null, error: null }, null],
    ['con error de carga', { data: null, error: 'Error' }, null],
    ['con error al cargar pedidos', { data: NEGOCIO, error: null }, { data: [], error: 'Error' }],
  ])('%s', async (_caso, negocio, lista) => {
    iniciarSesion()
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue(negocio)
    if (lista) simulado.getPedidos.mockResolvedValue(lista)
    const { result } = renderHook(() => usePedidos())
    await waitFor(() => expect(result.current.cargando).toBe(false))

    expect(await marcar(result)).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.noDisponible })
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })

  it('sin sesión', async () => {
    const { result } = renderHook(() => usePedidos())
    expect((await marcar(result)).ok).toBe(false)
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
  })
})

describe('marcarPreparado — errores del servidor', () => {
  it('error simple: devuelve el mensaje, no cambia la lista y no recarga', async () => {
    const { result } = await montarListo()
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('No tienes permiso para realizar esta acción.'))

    expect(await marcar(result)).toEqual({
      ok: false,
      error: 'No tienes permiso para realizar esta acción.',
      incierto: false,
      desactualizado: false,
    })
    expect(result.current.pedidos).toEqual(LISTA)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('desactualizado (CF002, otro empleado ya lo marcó): informa y recarga la lista', async () => {
    const { result } = await montarListo()
    const actualizada = [P3, preparado(P2), P1, YA_PREPARADO]
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('Este pedido ya está preparado.', { desactualizado: true }))
    simulado.getPedidos.mockResolvedValue({ data: actualizada, error: null })

    expect(await marcar(result)).toMatchObject({ ok: false, desactualizado: true, incierto: false })
    await waitFor(() => expect(result.current.pedidos).toEqual(actualizada))
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
  })

  it('desactualizado (CF001, ya no disponible): recarga la lista', async () => {
    const { result } = await montarListo()
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('Este pedido ya no está disponible.', { desactualizado: true }))
    simulado.getPedidos.mockResolvedValue({ data: [P3, P1, YA_PREPARADO], error: null })

    await marcar(result)
    await waitFor(() => expect(result.current.pedidos.map((p) => p.id)).toEqual(['p3', 'p1', 'p0']))
  })

  it('incierto (se perdió la respuesta): informa y recarga para comprobar el estado real', async () => {
    const { result } = await montarListo()
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('No se pudo confirmar.', { incierto: true }))
    simulado.getPedidos.mockResolvedValue({ data: [P3, preparado(P2), P1, YA_PREPARADO], error: null })

    expect(await marcar(result)).toMatchObject({ ok: false, incierto: true, desactualizado: false })
    await waitFor(() => expect(result.current.pedidos).toContainEqual(preparado(P2)))
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['otra carnicería', { ...preparado(P2), negocioId: 'otro-negocio' }],
    ['otro id', preparado(P1)],
    ['sin quedar preparado', P2],
    ['respuesta vacía', null],
  ])('un pedido devuelto con %s nunca se aplica y se recarga', async (_caso, data) => {
    const { result } = await montarListo()
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(data))

    expect(await marcar(result)).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.sinConfirmacion, incierto: true })
    expect(result.current.pedidos).toEqual(LISTA)
    await waitFor(() => expect(simulado.getPedidos).toHaveBeenCalledTimes(2))
  })

  it('si el servicio lanzara una excepción, responde con error incierto y libera el pedido', async () => {
    const { result } = await montarListo()
    simulado.marcarPedidoPreparado.mockRejectedValueOnce(new Error('inesperado'))

    expect(await marcar(result)).toMatchObject({ ok: false, incierto: true })

    await waitFor(() => expect(result.current.cargando).toBe(false))
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P2)))
    expect((await marcar(result)).ok).toBe(true)
  })
})

describe('marcarPreparado — operaciones duplicadas', () => {
  it('mientras se marca un pedido, rechaza un segundo marcado del mismo sin llamar al servidor', async () => {
    const { result } = await montarListo()
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)

    let primera
    let segunda
    await act(async () => {
      primera = result.current.marcarPreparado('p2')
      segunda = await result.current.marcarPreparado('p2')
    })

    expect(segunda).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.enCurso })
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)

    await act(async () => {
      lenta.resolver(exito(preparado(P2)))
      await primera
    })
    expect(await primera).toEqual({ ok: true, pedido: preparado(P2) })
  })

  it('pedidos distintos pueden marcarse a la vez', async () => {
    const { result } = await montarListo()
    simulado.marcarPedidoPreparado.mockImplementation(async (id) => exito(preparado(id === 'p2' ? P2 : P1)))

    let respuestas
    await act(async () => {
      respuestas = await Promise.all([result.current.marcarPreparado('p2'), result.current.marcarPreparado('p1')])
    })

    expect(respuestas.map((r) => r.ok)).toEqual([true, true])
    expect(result.current.pedidos).toEqual([P3, preparado(P2), preparado(P1), YA_PREPARADO])
  })

  it('el pedido se libera también cuando el marcado falla', async () => {
    const { result } = await montarListo()
    simulado.marcarPedidoPreparado.mockResolvedValueOnce(fallo('Error simple'))
    expect((await marcar(result)).ok).toBe(false)

    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P2)))
    expect((await marcar(result)).ok).toBe(true)
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(2)
  })
})

describe('Candado compartido entre editar y marcar', () => {
  it('mientras se edita un pedido, no se puede marcar como preparado', async () => {
    const { result } = await montarListo()
    const lenta = diferida()
    simulado.updatePedido.mockReturnValueOnce(lenta.promesa)

    let edicion
    let marcado
    await act(async () => {
      edicion = result.current.editarPedido('p2', DATOS)
      marcado = await result.current.marcarPreparado('p2')
    })

    expect(marcado).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.operacionEnCurso })
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()

    const editado = { ...P2, productos: '2 kg' }
    await act(async () => {
      lenta.resolver(exito(editado))
      await edicion
    })
    expect(await edicion).toEqual({ ok: true, pedido: editado })

    // Al terminar la edición, el pedido ya puede marcarse.
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(editado)))
    expect((await marcar(result)).ok).toBe(true)
  })

  it('mientras se marca un pedido, no se puede editar', async () => {
    const { result } = await montarListo()
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)

    let marcado
    let edicion
    await act(async () => {
      marcado = result.current.marcarPreparado('p2')
      edicion = await result.current.editarPedido('p2', DATOS)
    })

    expect(edicion).toEqual({ ok: false, error: MENSAJES_EDICION_HOOK.operacionEnCurso })
    expect(simulado.updatePedido).not.toHaveBeenCalled()

    await act(async () => {
      lenta.resolver(exito(preparado(P2)))
      await marcado
    })
    expect(result.current.pedidos[1]).toEqual(preparado(P2))
  })

  it('el candado es por pedido: editar uno y marcar otro a la vez sí está permitido', async () => {
    const { result } = await montarListo()
    simulado.updatePedido.mockResolvedValue(exito({ ...P3, productos: 'otro' }))
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(P2)))

    let respuestas
    await act(async () => {
      respuestas = await Promise.all([
        result.current.editarPedido('p3', DATOS),
        result.current.marcarPreparado('p2'),
      ])
    })
    expect(respuestas.map((r) => r.ok)).toEqual([true, true])
    expect(result.current.pedidos).toEqual([{ ...P3, productos: 'otro' }, preparado(P2), P1, YA_PREPARADO])
  })

  it('una edición repetida conserva su mensaje propio de edición en curso', async () => {
    const { result } = await montarListo()
    const lenta = diferida()
    simulado.updatePedido.mockReturnValueOnce(lenta.promesa)

    let primera
    let segunda
    await act(async () => {
      primera = result.current.editarPedido('p2', DATOS)
      segunda = await result.current.editarPedido('p2', DATOS)
    })
    expect(segunda).toEqual({ ok: false, error: MENSAJES_EDICION_HOOK.enCurso })
    await act(async () => {
      lenta.resolver(exito(P2))
      await primera
    })
  })
})

describe('marcarPreparado — sesión cambiada durante la operación', () => {
  it('si cambia de usuario, no modifica la lista del nuevo usuario', async () => {
    const { result, rerender } = await montarListo()
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValue(lenta.promesa)

    let promesa
    act(() => {
      promesa = result.current.marcarPreparado('p2')
    })

    const OTRO = pedido('x1', 1, { negocioId: 'otro-negocio' })
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO], error: null })
    iniciarSesion('usuario-2')
    rerender()
    await waitFor(() => expect(result.current.pedidos).toEqual([OTRO]))

    let respuesta
    await act(async () => {
      lenta.resolver(exito(preparado(P2)))
      respuesta = await promesa
    })

    expect(respuesta).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.sesionCambiada })
    expect(result.current.pedidos).toEqual([OTRO])
  })

  it('si la sesión se cierra, no aplica el cambio ni devuelve éxito', async () => {
    const { result, rerender } = await montarListo()
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValue(lenta.promesa)

    let promesa
    act(() => {
      promesa = result.current.marcarPreparado('p2')
    })
    simulado.auth = { empleado: null, sesionActiva: false }
    rerender()

    let respuesta
    await act(async () => {
      lenta.resolver(exito(preparado(P2)))
      respuesta = await promesa
    })

    expect(respuesta).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.sesionCambiada })
    expect(result.current.pedidos).toEqual([])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('un resultado desactualizado tras cambiar de usuario no provoca una recarga extra', async () => {
    const { result, rerender } = await montarListo()
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValue(lenta.promesa)

    let promesa
    act(() => {
      promesa = result.current.marcarPreparado('p2')
    })

    const OTRO = pedido('x1', 1, { negocioId: 'otro-negocio' })
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO], error: null })
    iniciarSesion('usuario-2')
    rerender()
    await waitFor(() => expect(result.current.pedidos).toEqual([OTRO]))
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)

    let respuesta
    await act(async () => {
      lenta.resolver(fallo('Este pedido ya está preparado.', { desactualizado: true }))
      respuesta = await promesa
    })

    expect(respuesta).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.sesionCambiada })
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
  })
})

describe('Propiedad 10: transición pendiente → preparado (Requisito 6.2)', () => {
  // Alcance (tarea 12.3): la propiedad se verifica en el hook con el servicio
  // simulado. No prueba la RPC real ni la base de datos.
  it('marcar un pedido pendiente solo cambia su estado y conserva el orden y los demás pedidos', async () => {
    const lista = fc
      .uniqueArray(fc.integer({ min: 1, max: 9999 }), { minLength: 1, maxLength: 8 })
      .chain((folios) =>
        fc.tuple(
          fc.constant(folios),
          fc.array(fc.constantFrom('pendiente', 'preparado'), { minLength: folios.length, maxLength: folios.length }),
        ),
      )
      .map(([folios, estados]) => folios.map((f, i) => pedido(`id-${f}`, f, { estado: estados[i] })))
      .filter((pedidos) => pedidos.some((p) => p.estado === 'pendiente'))

    await fc.assert(
      fc.asyncProperty(lista, fc.nat(), async (pedidos, indice) => {
        vi.clearAllMocks()
        const pendientes = pedidos.filter((p) => p.estado === 'pendiente')
        const objetivo = pendientes[indice % pendientes.length]
        const { result, unmount } = await montarListo(pedidos)
        simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(objetivo)))

        const respuesta = await marcar(result, objetivo.id)

        expect(respuesta.ok).toBe(true)
        // El cliente solo envía el id; nunca el estado.
        expect(simulado.marcarPedidoPreparado.mock.calls).toEqual([[objetivo.id]])
        const final = result.current.pedidos
        expect(final.map((p) => p.id)).toEqual(pedidos.map((p) => p.id))
        final.forEach((p, i) => {
          expect(p).toEqual(pedidos[i].id === objetivo.id ? preparado(objetivo) : pedidos[i])
        })
        unmount()
      }),
      { numRuns: 100 },
    )
  }, 60_000)
})
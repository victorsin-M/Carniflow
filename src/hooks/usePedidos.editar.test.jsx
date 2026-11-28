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

import { MENSAJES_EDICION_HOOK, usePedidos } from './usePedidos.js'

const NEGOCIO = 'negocio-de-la-membresia'

const pedido = (id, folio, extra = {}) => ({
  id,
  negocioId: NEGOCIO,
  folio,
  fechaHora: `2026-11-11T1${folio}:00:00Z`,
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
const PREPARADO = pedido('p0', 0, { estado: 'preparado' })
const LISTA = [P3, P2, P1, PREPARADO]

const DATOS = {
  clienteNombre: 'Ana López',
  clienteTelefono: '',
  tipoEntrega: 'tienda',
  direccion: '',
  zona: '',
  productos: '2 kg arrachera',
  importe: 350,
  formaPago: 'Tarjeta',
  observaciones: '',
}

const P2_EDITADO = { ...P2, cliente: { nombre: 'Ana López', telefono: '' }, productos: '2 kg arrachera', importe: 350, formaPago: 'Tarjeta' }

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

async function editar(result, id = 'p2', datos = DATOS) {
  let respuesta
  await act(async () => {
    respuesta = await result.current.editarPedido(id, datos)
  })
  return respuesta
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.auth = { empleado: null, sesionActiva: false }
})

describe('editarPedido — éxito', () => {
  it('llama a updatePedido y reemplaza el pedido en su misma posición, sin recargar', async () => {
    const { result } = await montarListo()
    simulado.updatePedido.mockResolvedValue(exito(P2_EDITADO))

    const respuesta = await editar(result)

    expect(simulado.updatePedido).toHaveBeenCalledTimes(1)
    expect(simulado.updatePedido).toHaveBeenCalledWith('p2', DATOS)
    expect(respuesta).toEqual({ ok: true, pedido: P2_EDITADO })
    expect(result.current.pedidos).toEqual([P3, P2_EDITADO, P1, PREPARADO])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('no pasa el negocio al servicio: solo el id del pedido y los datos', async () => {
    const { result } = await montarListo()
    simulado.updatePedido.mockResolvedValue(exito(P2_EDITADO))

    await editar(result)

    expect(simulado.updatePedido.mock.calls[0]).toEqual(['p2', DATOS])
    expect(JSON.stringify(simulado.updatePedido.mock.calls[0])).not.toContain(NEGOCIO)
  })
})

describe('editarPedido — validaciones locales (no llama al servidor)', () => {
  it('pedido que no está en la lista', async () => {
    const { result } = await montarListo()
    expect(await editar(result, 'no-existe')).toEqual({
      ok: false,
      error: MENSAJES_EDICION_HOOK.pedidoNoEncontrado,
    })
    expect(simulado.updatePedido).not.toHaveBeenCalled()
  })

  it('pedido ya preparado', async () => {
    const { result } = await montarListo()
    expect(await editar(result, 'p0')).toEqual({
      ok: false,
      error: MENSAJES_EDICION_HOOK.pedidoNoEditable,
    })
    expect(simulado.updatePedido).not.toHaveBeenCalled()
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

    expect(await editar(result)).toEqual({ ok: false, error: MENSAJES_EDICION_HOOK.noDisponible })
    expect(simulado.updatePedido).not.toHaveBeenCalled()
  })

  it('sin sesión', async () => {
    const { result } = renderHook(() => usePedidos())
    expect((await editar(result)).ok).toBe(false)
    expect(simulado.updatePedido).not.toHaveBeenCalled()
  })
})

describe('editarPedido — errores del servidor', () => {
  it('error simple: devuelve el mensaje, no cambia la lista y no recarga', async () => {
    const { result } = await montarListo()
    simulado.updatePedido.mockResolvedValue(fallo('El nombre del cliente es obligatorio.'))

    expect(await editar(result)).toEqual({
      ok: false,
      error: 'El nombre del cliente es obligatorio.',
      incierto: false,
      desactualizado: false,
    })
    expect(result.current.pedidos).toEqual(LISTA)
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('desactualizado (CF001 / CF002): informa y recarga la lista de forma segura', async () => {
    const { result } = await montarListo()
    const actualizada = [P3, { ...P2, estado: 'preparado' }, P1, PREPARADO]
    simulado.updatePedido.mockResolvedValue(
      fallo('Este pedido ya no está pendiente y no se puede editar.', { desactualizado: true }),
    )
    simulado.getPedidos.mockResolvedValue({ data: actualizada, error: null })

    const respuesta = await editar(result)

    expect(respuesta).toMatchObject({ ok: false, desactualizado: true, incierto: false })
    await waitFor(() => expect(result.current.pedidos).toEqual(actualizada))
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
  })

  it('incierto (se perdió la respuesta): informa y recarga para que el empleado compruebe', async () => {
    const { result } = await montarListo()
    simulado.updatePedido.mockResolvedValue(
      fallo('No se pudo confirmar si los cambios se guardaron.', { incierto: true }),
    )
    simulado.getPedidos.mockResolvedValue({ data: [P3, P2_EDITADO, P1, PREPARADO], error: null })

    const respuesta = await editar(result)

    expect(respuesta).toMatchObject({ ok: false, incierto: true, desactualizado: false })
    await waitFor(() => expect(result.current.pedidos).toContainEqual(P2_EDITADO))
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
  })

  it('un pedido devuelto de otra carnicería nunca se aplica', async () => {
    const { result } = await montarListo()
    simulado.updatePedido.mockResolvedValue(exito({ ...P2_EDITADO, negocioId: 'otro-negocio' }))

    const respuesta = await editar(result)

    expect(respuesta).toEqual({
      ok: false,
      error: MENSAJES_EDICION_HOOK.sinConfirmacion,
      incierto: true,
    })
    expect(result.current.pedidos).not.toContainEqual(expect.objectContaining({ negocioId: 'otro-negocio' }))
    await waitFor(() => expect(simulado.getPedidos).toHaveBeenCalledTimes(2))
  })

  it('si el servicio lanzara una excepción, responde con error incierto y libera el pedido', async () => {
    const { result } = await montarListo()
    simulado.updatePedido.mockRejectedValueOnce(new Error('inesperado'))

    expect(await editar(result)).toMatchObject({ ok: false, incierto: true })

    await waitFor(() => expect(result.current.cargando).toBe(false))
    simulado.updatePedido.mockResolvedValue(exito(P2_EDITADO))
    expect((await editar(result)).ok).toBe(true)
  })
})

describe('editarPedido — ediciones duplicadas', () => {
  it('mientras una edición del mismo pedido está en curso, rechaza la segunda sin llamar al servidor', async () => {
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
    expect(simulado.updatePedido).toHaveBeenCalledTimes(1)

    await act(async () => {
      lenta.resolver(exito(P2_EDITADO))
      await primera
    })
    expect(await primera).toEqual({ ok: true, pedido: P2_EDITADO })

    // Al terminar, el pedido vuelve a poder editarse.
    simulado.updatePedido.mockResolvedValue(exito(P2_EDITADO))
    expect((await editar(result)).ok).toBe(true)
    expect(simulado.updatePedido).toHaveBeenCalledTimes(2)
  })

  it('ediciones de pedidos distintos pueden ocurrir a la vez', async () => {
    const { result } = await montarListo()
    const P1_EDITADO = { ...P1, productos: 'otro' }
    simulado.updatePedido.mockImplementation(async (id) => exito(id === 'p2' ? P2_EDITADO : P1_EDITADO))

    let respuestas
    await act(async () => {
      respuestas = await Promise.all([
        result.current.editarPedido('p2', DATOS),
        result.current.editarPedido('p1', DATOS),
      ])
    })

    expect(respuestas.map((r) => r.ok)).toEqual([true, true])
    expect(result.current.pedidos).toEqual([P3, P2_EDITADO, P1_EDITADO, PREPARADO])
  })

  it('el pedido se libera también cuando la edición falla', async () => {
    const { result } = await montarListo()
    simulado.updatePedido.mockResolvedValueOnce(fallo('Error de datos'))
    expect((await editar(result)).ok).toBe(false)

    simulado.updatePedido.mockResolvedValue(exito(P2_EDITADO))
    expect((await editar(result)).ok).toBe(true)
  })
})

describe('editarPedido — sesión cambiada durante la operación', () => {
  it('si cambia de usuario, no modifica la lista del nuevo usuario', async () => {
    const { result, rerender } = await montarListo()
    const lenta = diferida()
    simulado.updatePedido.mockReturnValue(lenta.promesa)

    let promesa
    act(() => {
      promesa = result.current.editarPedido('p2', DATOS)
    })

    const OTRO = pedido('x1', 1, { negocioId: 'otro-negocio' })
    simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'otro-negocio', error: null })
    simulado.getPedidos.mockResolvedValue({ data: [OTRO], error: null })
    iniciarSesion('usuario-2')
    rerender()
    await waitFor(() => expect(result.current.pedidos).toEqual([OTRO]))

    let respuesta
    await act(async () => {
      lenta.resolver(exito(P2_EDITADO))
      respuesta = await promesa
    })

    expect(respuesta).toEqual({ ok: false, error: MENSAJES_EDICION_HOOK.sesionCambiada })
    expect(result.current.pedidos).toEqual([OTRO])
  })

  it('si la sesión se cierra, no aplica el cambio ni devuelve éxito', async () => {
    const { result, rerender } = await montarListo()
    const lenta = diferida()
    simulado.updatePedido.mockReturnValue(lenta.promesa)

    let promesa
    act(() => {
      promesa = result.current.editarPedido('p2', DATOS)
    })

    simulado.auth = { empleado: null, sesionActiva: false }
    rerender()

    let respuesta
    await act(async () => {
      lenta.resolver(exito(P2_EDITADO))
      respuesta = await promesa
    })

    expect(respuesta).toEqual({ ok: false, error: MENSAJES_EDICION_HOOK.sesionCambiada })
    expect(result.current.pedidos).toEqual([])
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('un resultado desactualizado tras cambiar de usuario no provoca una recarga extra', async () => {
    const { result, rerender } = await montarListo()
    const lenta = diferida()
    simulado.updatePedido.mockReturnValue(lenta.promesa)

    let promesa
    act(() => {
      promesa = result.current.editarPedido('p2', DATOS)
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
      lenta.resolver(fallo('Ya no está pendiente', { desactualizado: true }))
      respuesta = await promesa
    })

    expect(respuesta).toEqual({ ok: false, error: MENSAJES_EDICION_HOOK.sesionCambiada })
    expect(simulado.getPedidos).toHaveBeenCalledTimes(2)
    expect(result.current.pedidos).toEqual([OTRO])
  })})

describe('Propiedad: la edición solo reemplaza el pedido editado y conserva el orden', () => {
  it('para cualquier lista y cualquier pedido pendiente editado', async () => {
    const lista = fc
      .uniqueArray(fc.integer({ min: 1, max: 9999 }), { minLength: 1, maxLength: 8 })
      .map((folios) => folios.map((f) => pedido(`id-${f}`, f)))

    await fc.assert(
      fc.asyncProperty(lista, fc.nat(), async (pedidos, indice) => {
        vi.clearAllMocks()
        const objetivo = pedidos[indice % pedidos.length]
        const editado = { ...objetivo, productos: `editado ${objetivo.folio}` }
        const { result, unmount } = await montarListo(pedidos)
        simulado.updatePedido.mockResolvedValue(exito(editado))

        await editar(result, objetivo.id)

        const final = result.current.pedidos
        expect(final.map((p) => p.id)).toEqual(pedidos.map((p) => p.id))
        final.forEach((p, i) => {
          expect(p).toEqual(pedidos[i].id === objetivo.id ? editado : pedidos[i])
        })
        unmount()
      }),
      { numRuns: 100 },
    )
  }, 60_000)
})
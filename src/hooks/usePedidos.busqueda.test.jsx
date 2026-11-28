import { act, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { filtrarPorBusqueda, filtrarPorEstado, limitarConsulta } from '../utils/filtrosPedido.js'

// Búsqueda en usePedidos. Se simulan la sesión y el servicio: sin red ni Supabase.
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

import { MENSAJES_PREPARADO_HOOK, usePedidos } from './usePedidos.js'

const pedido = (id, folio, nombre, negocioId, extra = {}) => ({
  id,
  negocioId,
  folio,
  fechaHora: `2026-11-13T1${folio % 10}:00:00Z`,
  cliente: { nombre, telefono: '' },
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
  productos: '1 kg',
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...extra,
})

// Cada usuario tiene su carnicería y sus pedidos (más reciente primero).
const A5 = pedido('a5', 5, 'Ana López', 'negocio-1')
const A4 = pedido('a4', 4, 'Luis Pérez', 'negocio-1', { estado: 'preparado' })
const A3 = pedido('a3', 3, 'Mariana Ruiz', 'negocio-1')
const A2 = pedido('a2', 2, 'Ana Sofía Peña', 'negocio-1', { estado: 'preparado' })
const A1 = pedido('a1', 1, 'José Pena', 'negocio-1')
const LISTA_A = [A5, A4, A3, A2, A1]
const B2 = pedido('b2', 2, 'Ana Gómez', 'negocio-2')
const B1 = pedido('b1', 1, 'Carlos Ruiz', 'negocio-2', { estado: 'preparado' })
const LISTA_B = [B2, B1]

const DATOS = {
  'usuario-1': { negocio: 'negocio-1', pedidos: LISTA_A },
  'usuario-2': { negocio: 'negocio-2', pedidos: LISTA_B },
}
const ids = (lista) => lista.map((p) => p.id)
const preparado = (p) => ({ ...p, estado: 'preparado' })
const FORM = { clienteNombre: 'X', clienteTelefono: '', tipoEntrega: 'tienda', direccion: '', zona: '', productos: '1 kg', importe: null, formaPago: 'Efectivo', observaciones: '' }

const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })
const fallo = (error, extra = {}) => ({ data: null, error, incierto: false, desactualizado: false, ...extra })

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

// Registro de cada render: usuario, búsqueda y vista.
const renders = []

function iniciarSesion(id) {
  simulado.auth = { empleado: { id }, sesionActiva: true }
}
function cerrarSesion() {
  simulado.auth = { empleado: null, sesionActiva: false }
}

async function montar(usuario = 'usuario-1') {
  iniciarSesion(usuario)
  const vista = renderHook(() => {
    const valor = usePedidos()
    renders.push({
      usuario: simulado.auth.sesionActiva ? simulado.auth.empleado.id : null,
      textoBusqueda: valor.textoBusqueda,
      ids: ids(valor.pedidosFiltrados),
    })
    return valor
  })
  await waitFor(() => expect(vista.result.current.cargando).toBe(false))
  return vista
}

async function cambiarA(vista, usuario) {
  if (usuario) iniciarSesion(usuario)
  else cerrarSesion()
  vista.rerender()
  if (usuario) await waitFor(() => expect(vista.result.current.cargando).toBe(false))
}

const buscar = (result, valor) => act(() => result.current.setTextoBusqueda(valor))
const filtrar = (result, valor) => act(() => result.current.setFiltroEstado(valor))

beforeEach(() => {
  vi.clearAllMocks()
  renders.length = 0
  cerrarSesion()
  // Las respuestas dependen del usuario de la sesión en el momento de la consulta.
  simulado.obtenerNegocioDelEmpleado.mockImplementation(async () => ({
    data: DATOS[simulado.auth.empleado?.id]?.negocio ?? null,
    error: null,
  }))
  simulado.getPedidos.mockImplementation(async (negocio) => ({
    data: Object.values(DATOS).find((d) => d.negocio === negocio)?.pedidos ?? [],
    error: null,
  }))
})

describe('Estado inicial y setter', () => {
  it('empieza vacía: pedidosFiltrados es la misma lista que pedidos', async () => {
    const { result } = await montar()
    expect(result.current.textoBusqueda).toBe('')
    expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
  })

  it('sin sesión: búsqueda vacía, listas vacías y sin consultas', () => {
    const { result } = renderHook(() => usePedidos())
    expect(result.current.textoBusqueda).toBe('')
    expect(result.current.pedidosFiltrados).toEqual([])
    expect(simulado.getPedidos).not.toHaveBeenCalled()
  })

  it('setTextoBusqueda es la misma función tras renders, búsquedas, operaciones, recargas y cambios de sesión', async () => {
    const vista = await montar()
    const inicial = vista.result.current.setTextoBusqueda

    vista.rerender()
    buscar(vista.result, 'ana')
    filtrar(vista.result, 'pendiente')
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(A5)))
    await act(async () => {
      await vista.result.current.marcarPreparado('a5')
    })
    act(() => vista.result.current.recargar())
    await waitFor(() => expect(vista.result.current.cargando).toBe(false))
    await cambiarA(vista, 'usuario-2')
    await cambiarA(vista, null)
    await cambiarA(vista, 'usuario-1')

    expect(vista.result.current.setTextoBusqueda).toBe(inicial)
  })

  it('el texto se guarda tal como se escribió (sin normalizar), y la vista sí normaliza', async () => {
    const { result } = await montar()
    buscar(result, '  ÁNA   lópez ')
    expect(result.current.textoBusqueda).toBe('  ÁNA   lópez ')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a5'])
  })

  it('volver a escribir el mismo texto conserva el estado: la vista no se recalcula', async () => {
    const { result } = await montar()
    buscar(result, 'ana')
    const vista = result.current.pedidosFiltrados
    // React puede volver a llamar al componente una vez antes de descartar la
    // actualización; lo importante es que el estado y la vista no cambian.
    buscar(result, 'ana')
    buscar(result, 'ana')
    expect(result.current.textoBusqueda).toBe('ana')
    expect(result.current.pedidosFiltrados).toBe(vista)
  })
})

describe('Validación con limitarConsulta', () => {
  it.each([undefined, null, 7, true, {}, ['ana'], () => 'ana'])(
    'un valor no textual (%j) deja la búsqueda vacía y la vista completa',
    async (valor) => {
      const { result } = await montar()
      buscar(result, 'ana')
      buscar(result, valor)
      expect(result.current.textoBusqueda).toBe('')
      expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
    },
  )

  it('más de 50 caracteres se recorta a 50 unidades UTF-16', async () => {
    const { result } = await montar()
    buscar(result, 'a'.repeat(80))
    expect(result.current.textoBusqueda).toBe('a'.repeat(50))
    expect(result.current.textoBusqueda).toHaveLength(50)
  })

  it('el recorte no parte un emoji en el límite', async () => {
    const { result } = await montar()
    buscar(result, `${'a'.repeat(49)}\u{1F969}b`)
    expect(result.current.textoBusqueda).toBe('a'.repeat(49))
  })

  it('hasta 50 caracteres se conserva igual, incluidos los espacios', async () => {
    const { result } = await montar()
    const texto = ` ${'b'.repeat(48)} `
    buscar(result, texto)
    expect(result.current.textoBusqueda).toBe(texto)
  })

  it('solo espacios o "#" se guardan, pero no filtran: la vista es la misma lista', async () => {
    const { result } = await montar()
    for (const texto of ['   ', '#', ' # ']) {
      buscar(result, texto)
      expect(result.current.textoBusqueda).toBe(texto)
      expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
    }
  })
})

describe('Vista combinada', () => {
  it('por nombre, por folio y sin resultados, conservando el orden y los objetos', async () => {
    const { result } = await montar()

    buscar(result, 'ana')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a5', 'a3', 'a2'])
    expect(result.current.pedidosFiltrados[1]).toBe(result.current.pedidos[2])

    buscar(result, '#0004')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a4'])

    buscar(result, 'peña')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a2'])

    buscar(result, 'zzz')
    expect(result.current.pedidosFiltrados).toEqual([])
    expect(result.current.pedidos).toEqual(LISTA_A)
  })

  it('búsqueda y estado se combinan, en el orden en que se elijan', async () => {
    const primero = await montar()
    buscar(primero.result, 'ana')
    filtrar(primero.result, 'pendiente')
    expect(ids(primero.result.current.pedidosFiltrados)).toEqual(['a5', 'a3'])
    primero.unmount()

    const segundo = await montar()
    filtrar(segundo.result, 'pendiente')
    buscar(segundo.result, 'ana')
    expect(ids(segundo.result.current.pedidosFiltrados)).toEqual(['a5', 'a3'])

    filtrar(segundo.result, 'preparado')
    expect(ids(segundo.result.current.pedidosFiltrados)).toEqual(['a2'])
    expect(segundo.result.current.textoBusqueda).toBe('ana')
  })

  it('pedidos sigue siendo la lista completa en su orden con cualquier búsqueda y estado', async () => {
    const { result } = await montar()
    for (const [texto, estado] of [['ana', 'pendiente'], ['7', 'preparado'], ['', ''], ['zzz', 'pendiente']]) {
      buscar(result, texto)
      filtrar(result, estado)
      expect(result.current.pedidos).toEqual(LISTA_A)
    }
  })

  it('con búsqueda vacía y Todos la vista es la misma referencia, también tras volver a vaciarla', async () => {
    const { result } = await montar()
    buscar(result, 'ana')
    filtrar(result, 'preparado')
    buscar(result, '')
    filtrar(result, '')
    expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
  })

  it('pedidosFiltrados conserva su referencia mientras no cambian pedidos, estado ni búsqueda', async () => {
    const { result, rerender } = await montar()
    buscar(result, 'ana')
    const antes = result.current.pedidosFiltrados
    rerender()
    buscar(result, 'ana')
    filtrar(result, 'no-válido')
    expect(result.current.pedidosFiltrados).toBe(antes)
  })

  it('escribir y cambiar la búsqueda no consulta Supabase ni llama a ningún servicio', async () => {
    const { result } = await montar()
    for (const texto of ['a', 'an', 'ana', 'ana l', '#5', '', 'zzz', 'x'.repeat(70), null]) buscar(result, texto)

    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    expect(simulado.obtenerNegocioDelEmpleado).toHaveBeenCalledTimes(1)
    expect(simulado.createPedido).not.toHaveBeenCalled()
    expect(simulado.updatePedido).not.toHaveBeenCalled()
    expect(simulado.marcarPedidoPreparado).not.toHaveBeenCalled()
    expect(result.current.cargando).toBe(false)
  })
})

describe('Operaciones con una búsqueda activa', () => {
  it('crear un pedido que coincide: aparece primero en la vista', async () => {
    const { result } = await montar()
    buscar(result, 'ana')
    const nuevo = pedido('a6', 6, 'Ana Torres', 'negocio-1')
    simulado.createPedido.mockResolvedValue({ data: nuevo, error: null, incierto: false })

    await act(async () => {
      await result.current.crearPedido(FORM)
    })
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a6', 'a5', 'a3', 'a2'])
    expect(result.current.textoBusqueda).toBe('ana')
  })

  it('crear un pedido que no coincide: está en la lista completa pero no en la vista', async () => {
    const { result } = await montar()
    buscar(result, 'ana')
    const nuevo = pedido('a6', 6, 'Pedro Díaz', 'negocio-1')
    simulado.createPedido.mockResolvedValue({ data: nuevo, error: null, incierto: false })

    let respuesta
    await act(async () => {
      respuesta = await result.current.crearPedido(FORM)
    })
    expect(respuesta).toEqual({ ok: true, pedido: nuevo })
    expect(result.current.pedidos[0]).toEqual(nuevo)
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a5', 'a3', 'a2'])
    expect(result.current.textoBusqueda).toBe('ana')
  })

  it('editar el nombre puede sacar el pedido de la vista o meterlo, en su misma posición', async () => {
    const { result } = await montar()
    buscar(result, 'ana')

    simulado.updatePedido.mockResolvedValueOnce(exito({ ...A3, cliente: { ...A3.cliente, nombre: 'Marta Ruiz' } }))
    await act(async () => {
      await result.current.editarPedido('a3', FORM)
    })
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a5', 'a2'])

    // Un pedido fuera de la vista se puede editar: las operaciones usan la lista completa.
    simulado.updatePedido.mockResolvedValueOnce(exito({ ...A1, cliente: { ...A1.cliente, nombre: 'Ana Pena' } }))
    let respuesta
    await act(async () => {
      respuesta = await result.current.editarPedido('a1', FORM)
    })
    expect(respuesta.ok).toBe(true)
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a5', 'a2', 'a1'])
    expect(ids(result.current.pedidos)).toEqual(['a5', 'a4', 'a3', 'a2', 'a1'])
  })

  it('marcar con búsqueda y Pendientes: el pedido sale de la vista; con Preparados aparece', async () => {
    const { result } = await montar()
    buscar(result, 'ana')
    filtrar(result, 'pendiente')
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(A5)))

    await act(async () => {
      await result.current.marcarPreparado('a5')
    })
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a3'])
    filtrar(result, 'preparado')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a5', 'a2'])
  })

  it('un pedido fuera de la vista se puede marcar, y uno ya preparado se sigue rechazando sin llamar al servidor', async () => {
    const { result } = await montar()
    buscar(result, 'zzz')
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(A1)))

    let respuesta
    await act(async () => {
      respuesta = await result.current.marcarPreparado('a1')
    })
    expect(respuesta.ok).toBe(true)

    await act(async () => {
      respuesta = await result.current.marcarPreparado('a4')
    })
    expect(respuesta).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.yaPreparado })
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
  })

  it('cambiar la búsqueda durante un marcado no libera el candado; la operación termina y se aplica', async () => {
    const { result } = await montar()
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)

    let primera
    act(() => {
      primera = result.current.marcarPreparado('a3')
    })
    buscar(result, 'zzz')
    buscar(result, 'mariana')

    let segunda
    await act(async () => {
      segunda = await result.current.marcarPreparado('a3')
    })
    expect(segunda).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.enCurso })

    await act(async () => {
      lenta.resolver(exito(preparado(A3)))
      await primera
    })
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(result.current.pedidosFiltrados).toEqual([preparado(A3)])
  })
})

describe('Recargas del mismo usuario', () => {
  it('la búsqueda se conserva durante y después de una recarga, y la vista usa los datos nuevos', async () => {
    const { result } = await montar()
    buscar(result, 'ana')
    filtrar(result, 'pendiente')
    const recarga = diferida()
    simulado.getPedidos.mockReturnValueOnce(recarga.promesa)

    act(() => result.current.recargar())
    expect(result.current.cargando).toBe(true)
    expect(result.current.textoBusqueda).toBe('ana')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a5', 'a3'])

    await act(async () => recarga.resolver({ data: [preparado(A5), A4, A3, A2, A1], error: null }))
    expect(result.current.textoBusqueda).toBe('ana')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a3'])
  })

  it('una recarga fallida conserva la búsqueda y la vista queda vacía', async () => {
    const { result } = await montar()
    buscar(result, 'ana')
    simulado.getPedidos.mockResolvedValueOnce({ data: [], error: 'No se pudieron cargar los pedidos.' })
    act(() => result.current.recargar())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.errorCarga).toBe('No se pudieron cargar los pedidos.')
    expect(result.current.textoBusqueda).toBe('ana')
    expect(result.current.pedidosFiltrados).toEqual([])
  })

  it('la recarga provocada por un marcado desactualizado conserva la búsqueda', async () => {
    const { result } = await montar()
    buscar(result, 'mariana')
    simulado.marcarPedidoPreparado.mockResolvedValue(fallo('Este pedido ya está preparado.', { desactualizado: true }))
    simulado.getPedidos.mockResolvedValueOnce({ data: [A5, A4, preparado(A3), A2, A1], error: null })

    await act(async () => {
      await result.current.marcarPreparado('a3')
    })
    await waitFor(() => expect(simulado.getPedidos).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.textoBusqueda).toBe('mariana')
    expect(result.current.pedidosFiltrados).toEqual([preparado(A3)])
  })

  it('un objeto empleado nuevo con el mismo id (renovación del token) no reinicia la búsqueda ni recarga', async () => {
    const vista = await montar()
    buscar(vista.result, 'ana')
    iniciarSesion('usuario-1')
    vista.rerender()
    expect(vista.result.current.textoBusqueda).toBe('ana')
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })
})

describe('Cambio de usuario y cierre de sesión con el hook montado', () => {
  it('A → B: la búsqueda vuelve a vacía y la vista solo muestra pedidos de B', async () => {
    const vista = await montar('usuario-1')
    buscar(vista.result, 'ana')
    filtrar(vista.result, 'pendiente')

    await cambiarA(vista, 'usuario-2')
    expect(vista.result.current.textoBusqueda).toBe('')
    expect(vista.result.current.filtroEstado).toBe('')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['b2', 'b1'])
  })

  it('ningún render de B aplica la búsqueda de A, ni siquiera el primero tras el cambio', async () => {
    const vista = await montar('usuario-1')
    buscar(vista.result, 'ruiz')
    const desde = renders.length

    iniciarSesion('usuario-2')
    vista.rerender()
    expect(renders[desde]).toEqual({ usuario: 'usuario-2', textoBusqueda: '', ids: [] })
    await waitFor(() => expect(vista.result.current.cargando).toBe(false))

    const deB = renders.slice(desde)
    expect(deB.every((r) => r.usuario === 'usuario-2' && r.textoBusqueda === '')).toBe(true)
    // Con la búsqueda "ruiz" de A, B vería solo b1; nunca debe verse esa vista.
    expect(deB.some((r) => r.ids.length === 1)).toBe(false)
    expect(deB.some((r) => r.ids.some((id) => id.startsWith('a')))).toBe(false)
  })

  it('A → B → A: al volver a A la búsqueda no reaparece', async () => {
    const vista = await montar('usuario-1')
    buscar(vista.result, 'ana')
    await cambiarA(vista, 'usuario-2')
    const desde = renders.length
    await cambiarA(vista, 'usuario-1')
    expect(vista.result.current.textoBusqueda).toBe('')
    expect(vista.result.current.pedidosFiltrados).toBe(vista.result.current.pedidos)
    expect(renders.slice(desde).every((r) => r.textoBusqueda === '')).toBe(true)
  })

  it('cerrar sesión deja la búsqueda vacía en todos los renders y sin pedidos', async () => {
    const vista = await montar('usuario-1')
    buscar(vista.result, 'ana')
    const desde = renders.length
    await cambiarA(vista, null)
    expect(vista.result.current.textoBusqueda).toBe('')
    expect(vista.result.current.pedidosFiltrados).toEqual([])
    expect(renders.slice(desde).every((r) => r.usuario === null && r.textoBusqueda === '')).toBe(true)
  })

  it('cerrar sesión y volver a entrar con el MISMO usuario no recupera la búsqueda', async () => {
    const vista = await montar('usuario-1')
    buscar(vista.result, 'ana')
    await cambiarA(vista, null)
    const desde = renders.length
    await cambiarA(vista, 'usuario-1')
    expect(vista.result.current.textoBusqueda).toBe('')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['a5', 'a4', 'a3', 'a2', 'a1'])
    expect(renders.slice(desde).every((r) => r.textoBusqueda === '')).toBe(true)
  })

  it('una búsqueda escrita sin sesión no se aplica al iniciar sesión', async () => {
    const { result, rerender } = renderHook(() => usePedidos())
    buscar(result, 'ana')
    iniciarSesion('usuario-1')
    rerender()
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.textoBusqueda).toBe('')
    expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
  })

  it('B puede escribir su propia búsqueda y se conserva en sus recargas', async () => {
    const vista = await montar('usuario-1')
    buscar(vista.result, 'ana')
    await cambiarA(vista, 'usuario-2')
    buscar(vista.result, 'carlos')
    act(() => vista.result.current.recargar())
    await waitFor(() => expect(vista.result.current.cargando).toBe(false))
    expect(vista.result.current.textoBusqueda).toBe('carlos')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['b1'])
  })
})

describe('Propiedad: la vista es filtrarPorBusqueda(filtrarPorEstado(pedidos, estado), limitarConsulta(texto))', () => {
  it('para listas y secuencias arbitrarias de búsquedas y estados (100 casos)', async () => {
    const PALABRAS = ['Ana', 'López', 'Peña', 'Pena', 'José', 'María', 'Ruiz', 'Sofía']
    const lista = fc
      .uniqueArray(fc.integer({ min: 1, max: 999 }), { maxLength: 10 })
      .chain((folios) =>
        fc.tuple(
          fc.constant(folios),
          fc.array(fc.array(fc.constantFrom(...PALABRAS), { minLength: 1, maxLength: 3 }), { minLength: folios.length, maxLength: folios.length }),
          fc.array(fc.constantFrom('pendiente', 'preparado'), { minLength: folios.length, maxLength: folios.length }),
        ),
      )
      .map(([folios, nombres, estados]) =>
        folios.map((f, i) => pedido(`id-${f}`, f, nombres[i].join(' '), 'negocio-1', { estado: estados[i] })),
      )
    const accion = fc.oneof(
      fc.record({ tipo: fc.constant('buscar'), valor: fc.oneof(fc.constantFrom('', 'ana', 'PEÑA', 'pena', '#7', '07', 'ruiz ana', '  ', '#'), fc.string({ maxLength: 60 }), fc.constantFrom(null, 7)) }),
      fc.record({ tipo: fc.constant('estado'), valor: fc.constantFrom('', 'pendiente', 'preparado', 'inválido') }),
    )

    await fc.assert(
      fc.asyncProperty(lista, fc.array(accion, { maxLength: 6 }), async (pedidos, acciones) => {
        vi.clearAllMocks()
        simulado.getPedidos.mockResolvedValue({ data: pedidos, error: null })
        iniciarSesion('usuario-1')
        const { result, unmount } = renderHook(() => usePedidos())
        await waitFor(() => expect(result.current.cargando).toBe(false))

        let texto = ''
        let estado = ''
        for (const a of acciones) {
          if (a.tipo === 'buscar') {
            buscar(result, a.valor)
            texto = limitarConsulta(a.valor)
          } else {
            filtrar(result, a.valor)
            if (['', 'pendiente', 'preparado'].includes(a.valor)) estado = a.valor
          }
          expect(result.current.textoBusqueda).toBe(texto)
          expect(result.current.pedidosFiltrados).toEqual(filtrarPorBusqueda(filtrarPorEstado(pedidos, estado), texto))
          expect(result.current.pedidos).toEqual(pedidos)
        }
        expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
        unmount()
      }),
      { numRuns: 100 },
    )
  }, 90_000)
})
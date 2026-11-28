import { act, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ZONA_TIENDA, esClaveZonaValida, filtrarPedidos, limitarConsulta, opcionesDeZona } from '../utils/filtrosPedido.js'

// Filtro por zona en usePedidos. Se simulan la sesión y el servicio: sin red ni Supabase.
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

const pedido = (id, folio, nombre, zona, negocioId, extra = {}) => ({
  id,
  negocioId,
  folio,
  fechaHora: `2026-11-13T1${folio % 10}:00:00Z`,
  cliente: { nombre, telefono: '' },
  tipoEntrega: zona === null ? 'tienda' : 'domicilio',
  entrega: { direccion: zona === null ? '' : 'Calle 1', zona: zona ?? '' },
  productos: '1 kg',
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...extra,
})

// Más reciente primero. zona null = recoger en tienda.
const A6 = pedido('a6', 6, 'Ana López', 'Centro', 'negocio-1')
const A5 = pedido('a5', 5, 'Ana Ruiz', null, 'negocio-1', { estado: 'preparado' })
const A4 = pedido('a4', 4, 'Luis Ana', 'céntro', 'negocio-1', { estado: 'preparado' })
const A3 = pedido('a3', 3, 'Mariana Díaz', 'Norte', 'negocio-1')
const A2 = pedido('a2', 2, 'José Peña', 'Tienda', 'negocio-1')
const A1 = pedido('a1', 1, 'Ana Sin Zona', '', 'negocio-1')
const LISTA_A = [A6, A5, A4, A3, A2, A1]
const B2 = pedido('b2', 2, 'Ana Gómez', 'Centro', 'negocio-2')
const B1 = pedido('b1', 1, 'Carlos', 'Sur', 'negocio-2', { estado: 'preparado' })
const LISTA_B = [B2, B1]

const ZONAS_A = [
  { clave: 'zona:centro', etiqueta: 'Centro' },
  { clave: 'zona:norte', etiqueta: 'Norte' },
  { clave: 'zona:tienda', etiqueta: 'Tienda' },
  { clave: ZONA_TIENDA, etiqueta: 'Tienda' },
]

const DATOS = {
  'usuario-1': { negocio: 'negocio-1', pedidos: LISTA_A },
  'usuario-2': { negocio: 'negocio-2', pedidos: LISTA_B },
}
const ids = (lista) => lista.map((p) => p.id)
const preparado = (p) => ({ ...p, estado: 'preparado' })
const FORM = { clienteNombre: 'X', clienteTelefono: '', tipoEntrega: 'domicilio', direccion: 'C', zona: 'Sur', productos: '1 kg', importe: null, formaPago: 'Efectivo', observaciones: '' }
const exito = (data) => ({ data, error: null, incierto: false, desactualizado: false })

function diferida() {
  let resolver
  const promesa = new Promise((r) => (resolver = r))
  return { promesa, resolver }
}

const renders = []
const iniciarSesion = (id) => {
  simulado.auth = { empleado: { id }, sesionActiva: true }
}
const cerrarSesion = () => {
  simulado.auth = { empleado: null, sesionActiva: false }
}

async function montar(usuario = 'usuario-1') {
  iniciarSesion(usuario)
  const vista = renderHook(() => {
    const valor = usePedidos()
    renders.push({
      usuario: simulado.auth.sesionActiva ? simulado.auth.empleado.id : null,
      filtroZona: valor.filtroZona,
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

const zona = (result, clave) => act(() => result.current.setFiltroZona(clave))

beforeEach(() => {
  vi.clearAllMocks()
  renders.length = 0
  cerrarSesion()
  simulado.obtenerNegocioDelEmpleado.mockImplementation(async () => ({
    data: DATOS[simulado.auth.empleado?.id]?.negocio ?? null,
    error: null,
  }))
  simulado.getPedidos.mockImplementation(async (negocio) => ({
    data: Object.values(DATOS).find((d) => d.negocio === negocio)?.pedidos ?? [],
    error: null,
  }))
})

describe('Estado inicial, zonas y selección', () => {
  it('empieza en Todas: sin etiqueta, zonas de la lista completa y la vista es la misma lista', async () => {
    const { result } = await montar()
    expect(result.current.filtroZona).toBe('')
    expect(result.current.etiquetaZona).toBe('')
    expect(result.current.zonas).toEqual(ZONAS_A)
    expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
  })

  it('cada zona filtra la lista en su orden y con las mismas referencias, sin consultas', async () => {
    const { result } = await montar()

    zona(result, 'zona:centro')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a6', 'a4'])
    expect(result.current.pedidosFiltrados[1]).toBe(result.current.pedidos[2])
    expect(result.current.etiquetaZona).toBe('Centro')

    zona(result, ZONA_TIENDA)
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a5'])
    zona(result, 'zona:tienda')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a2'])
    expect(result.current.etiquetaZona).toBe('Tienda')

    zona(result, '')
    expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
    expect(result.current.etiquetaZona).toBe('')
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
  })

  it('zona, estado y búsqueda se combinan y no se pisan entre sí', async () => {
    const { result } = await montar()
    zona(result, 'zona:centro')
    act(() => result.current.setFiltroEstado('preparado'))
    act(() => result.current.setTextoBusqueda('ana'))
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a4'])

    zona(result, '')
    expect(result.current.filtroEstado).toBe('preparado')
    expect(result.current.textoBusqueda).toBe('ana')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a5', 'a4'])
    // Estado y búsqueda solos siguen igual que antes de la zona.
    act(() => result.current.setFiltroEstado(''))
    // "ana" también encuentra a "Mariana" (búsqueda parcial aprobada).
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a6', 'a5', 'a4', 'a3', 'a1'])
  })

  it.each(['Centro', 'zona:Centro', 'zona:', 'centro', 'Tienda', null, undefined, 7, {}])(
    'ignora la clave inválida %j sin cambiar ningún filtro',
    async (invalida) => {
      const { result } = await montar()
      zona(result, 'zona:centro')
      act(() => result.current.setTextoBusqueda('ana'))
      const vista = result.current.pedidosFiltrados
      zona(result, invalida)
      expect(result.current.filtroZona).toBe('zona:centro')
      expect(result.current.textoBusqueda).toBe('ana')
      expect(result.current.pedidosFiltrados).toBe(vista)
    },
  )

  it('setFiltroZona es la misma función tras renders, operaciones, recargas y cambios de sesión', async () => {
    const vista = await montar()
    const inicial = vista.result.current.setFiltroZona
    zona(vista.result, 'zona:norte')
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(A3)))
    await act(async () => {
      await vista.result.current.marcarPreparado('a3')
    })
    act(() => vista.result.current.recargar())
    await waitFor(() => expect(vista.result.current.cargando).toBe(false))
    await cambiarA(vista, 'usuario-2')
    await cambiarA(vista, null)
    await cambiarA(vista, 'usuario-1')
    expect(vista.result.current.setFiltroZona).toBe(inicial)
  })

  it('zonas conserva su referencia mientras no cambian los pedidos; un pedido nuevo puede añadir zona o cambiar la etiqueta', async () => {
    const { result, rerender } = await montar()
    const antes = result.current.zonas
    rerender()
    zona(result, 'zona:centro')
    act(() => result.current.setFiltroEstado('pendiente'))
    expect(result.current.zonas).toBe(antes)

    // El más reciente de Centro pasa a escribirse "CENTRO": la etiqueta lo sigue.
    simulado.createPedido.mockResolvedValueOnce({ data: pedido('a7', 7, 'Pedro', 'CENTRO', 'negocio-1'), error: null, incierto: false })
    await act(async () => {
      await result.current.crearPedido(FORM)
    })
    expect(result.current.etiquetaZona).toBe('CENTRO')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a7', 'a6'])

    simulado.createPedido.mockResolvedValueOnce({ data: pedido('a8', 8, 'Rosa', 'Sur', 'negocio-1'), error: null, incierto: false })
    await act(async () => {
      await result.current.crearPedido(FORM)
    })
    expect(result.current.zonas.map((z) => z.etiqueta)).toEqual(['CENTRO', 'Norte', 'Sur', 'Tienda', 'Tienda'])
    expect(result.current.filtroZona).toBe('zona:centro')
  })
})

describe('Zona desaparecida', () => {
  it('editar el único pedido de la zona: el filtro y su etiqueta se conservan con 0 resultados', async () => {
    const { result } = await montar()
    zona(result, 'zona:norte')
    simulado.updatePedido.mockResolvedValue(exito({ ...A3, entrega: { ...A3.entrega, zona: 'Sur' } }))
    await act(async () => {
      await result.current.editarPedido('a3', FORM)
    })

    expect(result.current.zonas.some((z) => z.clave === 'zona:norte')).toBe(false)
    expect(result.current.filtroZona).toBe('zona:norte')
    expect(result.current.etiquetaZona).toBe('Norte')
    expect(result.current.pedidosFiltrados).toEqual([])
    // Lo mínimo para la interfaz: con filtroZona y etiquetaZona se reconstruye la opción.
    const opciones = opcionesDeZona(result.current.zonas, { clave: result.current.filtroZona, etiqueta: result.current.etiquetaZona })
    expect(opciones).toContainEqual({ clave: 'zona:norte', etiqueta: 'Norte', sinPedidos: true })
  })

  it('una recarga sin pedidos de la zona también la conserva; volver a tenerlos la muestra de nuevo', async () => {
    const { result } = await montar()
    zona(result, 'zona:norte')
    simulado.getPedidos.mockResolvedValueOnce({ data: [A6, A5], error: null })
    act(() => result.current.recargar())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.filtroZona).toBe('zona:norte')
    expect(result.current.etiquetaZona).toBe('Norte')
    expect(result.current.pedidosFiltrados).toEqual([])

    simulado.getPedidos.mockResolvedValueOnce({ data: LISTA_A, error: null })
    act(() => result.current.recargar())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a3'])
  })

  it('una clave válida sin pedidos al elegirla filtra a 0 y queda sin etiqueta guardada', async () => {
    const { result } = await montar()
    zona(result, 'zona:sur')
    expect(result.current.filtroZona).toBe('zona:sur')
    expect(result.current.etiquetaZona).toBe('')
    expect(result.current.pedidosFiltrados).toEqual([])
  })
})

describe('Operaciones y recargas con una zona activa', () => {
  it('las operaciones usan la lista completa: se marca o edita un pedido fuera de la vista', async () => {
    const { result } = await montar()
    zona(result, 'zona:norte')
    simulado.marcarPedidoPreparado.mockResolvedValue(exito(preparado(A6)))
    let respuesta
    await act(async () => {
      respuesta = await result.current.marcarPreparado('a6')
    })
    expect(respuesta.ok).toBe(true)
    await act(async () => {
      respuesta = await result.current.marcarPreparado('a5')
    })
    expect(respuesta).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.yaPreparado })
    expect(simulado.marcarPedidoPreparado).toHaveBeenCalledTimes(1)
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a3'])
  })

  it('cambiar la zona durante un marcado no libera el candado; la operación se aplica', async () => {
    const { result } = await montar()
    const lenta = diferida()
    simulado.marcarPedidoPreparado.mockReturnValueOnce(lenta.promesa)
    let primera
    act(() => {
      primera = result.current.marcarPreparado('a3')
    })
    zona(result, 'zona:centro')
    zona(result, 'zona:norte')
    let segunda
    await act(async () => {
      segunda = await result.current.marcarPreparado('a3')
    })
    expect(segunda).toEqual({ ok: false, error: MENSAJES_PREPARADO_HOOK.enCurso })
    await act(async () => {
      lenta.resolver(exito(preparado(A3)))
      await primera
    })
    expect(result.current.pedidosFiltrados).toEqual([preparado(A3)])
  })

  it('la zona se conserva durante y después de una recarga, también si falla', async () => {
    const { result } = await montar()
    zona(result, 'zona:centro')
    const recarga = diferida()
    simulado.getPedidos.mockReturnValueOnce(recarga.promesa)
    act(() => result.current.recargar())
    expect(result.current.filtroZona).toBe('zona:centro')
    expect(ids(result.current.pedidosFiltrados)).toEqual(['a6', 'a4'])
    await act(async () => recarga.resolver({ data: LISTA_A, error: null }))
    expect(result.current.filtroZona).toBe('zona:centro')

    simulado.getPedidos.mockResolvedValueOnce({ data: [], error: 'No se pudieron cargar los pedidos.' })
    act(() => result.current.recargar())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.filtroZona).toBe('zona:centro')
    expect(result.current.pedidosFiltrados).toEqual([])
  })
})

describe('Cambio de usuario y cierre de sesión con el hook montado', () => {
  it('A → B: la zona vuelve a Todas desde el primer render y solo se ven pedidos de B', async () => {
    const vista = await montar('usuario-1')
    zona(vista.result, 'zona:centro')
    const desde = renders.length

    iniciarSesion('usuario-2')
    vista.rerender()
    expect(renders[desde]).toEqual({ usuario: 'usuario-2', filtroZona: '', ids: [] })
    await waitFor(() => expect(vista.result.current.cargando).toBe(false))

    const deB = renders.slice(desde)
    // Con la zona Centro de A, B vería solo b2: nunca debe verse esa vista.
    expect(deB.every((r) => r.filtroZona === '' && !r.ids.some((id) => id.startsWith('a')))).toBe(true)
    expect(deB.some((r) => r.ids.length === 1)).toBe(false)
    expect(vista.result.current.etiquetaZona).toBe('')
    expect(ids(vista.result.current.pedidosFiltrados)).toEqual(['b2', 'b1'])
  })

  it('A → B → A y cerrar sesión y volver a entrar con el mismo usuario no recuperan la zona', async () => {
    const vista = await montar('usuario-1')
    zona(vista.result, 'zona:norte')
    await cambiarA(vista, 'usuario-2')
    await cambiarA(vista, 'usuario-1')
    expect(vista.result.current.filtroZona).toBe('')

    zona(vista.result, 'zona:norte')
    await cambiarA(vista, null)
    expect(vista.result.current.filtroZona).toBe('')
    const desde = renders.length
    await cambiarA(vista, 'usuario-1')
    expect(vista.result.current.filtroZona).toBe('')
    expect(vista.result.current.pedidosFiltrados).toBe(vista.result.current.pedidos)
    expect(renders.slice(desde).every((r) => r.filtroZona === '')).toBe(true)
  })

  it('una zona elegida sin sesión no se aplica al iniciar sesión', async () => {
    const { result, rerender } = renderHook(() => usePedidos())
    zona(result, 'zona:centro')
    iniciarSesion('usuario-1')
    rerender()
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.filtroZona).toBe('')
    expect(result.current.pedidosFiltrados).toBe(result.current.pedidos)
  })
})

describe('Propiedad: la vista es filtrarPedidos(pedidos, { zona, estado, búsqueda vigentes })', () => {
  it('para secuencias arbitrarias de zona, estado y búsqueda (100 casos)', async () => {
    const accion = fc.oneof(
      fc.record({ tipo: fc.constant('zona'), valor: fc.constantFrom('', ZONA_TIENDA, 'zona:centro', 'zona:norte', 'zona:tienda', 'zona:sur', 'Centro', null) }),
      fc.record({ tipo: fc.constant('estado'), valor: fc.constantFrom('', 'pendiente', 'preparado', 'x') }),
      fc.record({ tipo: fc.constant('busqueda'), valor: fc.constantFrom('', 'ana', '#3', 'peña', 'zzz') }),
    )
    iniciarSesion('usuario-1')
    const { result, unmount } = renderHook(() => usePedidos())
    await waitFor(() => expect(result.current.cargando).toBe(false))

    await fc.assert(
      fc.asyncProperty(fc.array(accion, { maxLength: 8 }), async (acciones) => {
        act(() => {
          result.current.setFiltroZona('')
          result.current.setFiltroEstado('')
          result.current.setTextoBusqueda('')
        })
        let estado = { zona: '', estado: '', busqueda: '' }
        for (const a of acciones) {
          if (a.tipo === 'zona') {
            act(() => result.current.setFiltroZona(a.valor))
            if (esClaveZonaValida(a.valor)) estado = { ...estado, zona: a.valor }
          } else if (a.tipo === 'estado') {
            act(() => result.current.setFiltroEstado(a.valor))
            if (['', 'pendiente', 'preparado'].includes(a.valor)) estado = { ...estado, estado: a.valor }
          } else {
            act(() => result.current.setTextoBusqueda(a.valor))
            estado = { ...estado, busqueda: limitarConsulta(a.valor) }
          }
          expect(result.current.filtroZona).toBe(estado.zona)
          expect(result.current.pedidosFiltrados).toEqual(filtrarPedidos(LISTA_A, estado))
          expect(result.current.pedidos).toEqual(LISTA_A)
        }
      }),
      { numRuns: 100 },
    )
    expect(simulado.getPedidos).toHaveBeenCalledTimes(1)
    unmount()
  }, 60_000)
})
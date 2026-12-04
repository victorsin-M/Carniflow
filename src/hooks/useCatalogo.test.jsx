import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const simulado = vi.hoisted(() => ({
  auth: { empleado: null, sesionActiva: false },
  obtenerRolPropio: vi.fn(),
  obtenerCatalogo: vi.fn(),
  obtenerHistorial: vi.fn(),
  crearProducto: vi.fn(),
  editarProducto: vi.fn(),
  cambiarPrecio: vi.fn(),
  cambiarEstado: vi.fn(),
  crearCategoria: vi.fn(),
  renombrarCategoria: vi.fn(),
}))

vi.mock('./useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../services/catalogoService.js', () => ({
  obtenerRolPropio: simulado.obtenerRolPropio,
  obtenerCatalogo: simulado.obtenerCatalogo,
  obtenerHistorial: simulado.obtenerHistorial,
  crearProducto: simulado.crearProducto,
  editarProducto: simulado.editarProducto,
  cambiarPrecio: simulado.cambiarPrecio,
  cambiarEstado: simulado.cambiarEstado,
  crearCategoria: simulado.crearCategoria,
  renombrarCategoria: simulado.renombrarCategoria,
}))

import {
  MENSAJES_CATALOGO_HOOK,
  TIEMPO_CAMBIO_ESTADO_MS,
  TIEMPO_CARGA_MS,
  useCatalogo,
} from './useCatalogo.js'

const producto = (id, nombre, extra = {}) => ({
  id,
  negocioId: 'n1',
  categoriaId: null,
  nombre,
  sku: null,
  descripcion: '',
  unidadVenta: 'kg',
  precioVigente: '10.00',
  estado: 'activo',
  ...extra,
})
const categoria = (id, nombre) => ({ id, negocioId: 'n1', nombre })
const catalogo = (productos, categorias = []) => ({ data: { productos, categorias }, error: null })
const nombres = (lista) => lista.map((p) => p.nombre)

const iniciarSesion = (id) => {
  simulado.auth = { empleado: { id }, sesionActiva: true }
}
const cerrarSesion = () => {
  simulado.auth = { empleado: null, sesionActiva: false }
}
const rolDe = (rol) => ({ data: { rol, negocioId: 'n1' }, error: null })

function diferido() {
  let resolver
  const promesa = new Promise((resolve) => {
    resolver = resolve
  })
  return { promesa, resolver }
}

const LISTA = [
  producto('p2', 'Bistec', { categoriaId: 'c1' }),
  producto('p1', 'Arrachera', { categoriaId: 'c2' }),
  producto('p3', 'Chorizo', { estado: 'inactivo' }),
]
const CATEGORIAS = [categoria('c1', 'Res'), categoria('c2', 'Cortes')]

// Monta el hook como administrador con el catálogo cargado.
async function montarCargado() {
  iniciarSesion('u1')
  const montaje = renderHook(() => useCatalogo())
  await waitFor(() => expect(montaje.result.current.cargando).toBe(false))
  await waitFor(() => expect(montaje.result.current.esAdministrador).toBe(true))
  return montaje
}

beforeEach(() => {
  vi.resetAllMocks()
  cerrarSesion()
  simulado.obtenerRolPropio.mockResolvedValue(rolDe('administrador'))
  simulado.obtenerCatalogo.mockResolvedValue(catalogo(LISTA, CATEGORIAS))
})

describe('useCatalogo: carga', () => {
  it('sin sesión no llama al servicio ni a las acciones', async () => {
    const { result } = renderHook(() => useCatalogo())
    expect(simulado.obtenerCatalogo).not.toHaveBeenCalled()
    expect(result.current.cargando).toBe(false)
    expect(result.current.productos).toEqual([])
    const r = await act(() => result.current.cambiarEstado('p1', 'inactivo'))
    expect(r.ok).toBe(false)
    expect((await act(() => result.current.obtenerHistorial('p1'))).ok).toBe(false)
    result.current.actualizar()
    expect(simulado.cambiarEstado).not.toHaveBeenCalled()
    expect(simulado.obtenerHistorial).not.toHaveBeenCalled()
    expect(simulado.obtenerCatalogo).not.toHaveBeenCalled()
  })

  it('carga productos y categorías; productosFiltrados va ordenado por nombre', async () => {
    iniciarSesion('u1')
    const { result } = renderHook(() => useCatalogo())
    expect(result.current.cargando).toBe(true)
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(1)
    expect(result.current.productos).toHaveLength(3)
    expect(result.current.categorias).toHaveLength(2)
    expect(nombres(result.current.productosFiltrados)).toEqual(['Arrachera', 'Bistec', 'Chorizo'])
    expect(result.current.errorCarga).toBeNull()
  })

  it('error en la carga inicial: errorCarga y lista vacía', async () => {
    simulado.obtenerCatalogo.mockResolvedValue({ data: null, error: 'No se pudo cargar el catálogo.' })
    iniciarSesion('u1')
    const { result } = renderHook(() => useCatalogo())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.errorCarga).toBe('No se pudo cargar el catálogo.')
    expect(result.current.productos).toEqual([])
  })

  it('error al actualizar conserva la lista previa y un éxito limpia el error', async () => {
    const { result } = await montarCargado()
    simulado.obtenerCatalogo.mockResolvedValueOnce({ data: null, error: 'Falla' })
    await act(async () => result.current.actualizar())
    await waitFor(() => expect(result.current.errorCarga).toBe('Falla'))
    expect(result.current.productos).toHaveLength(3)
    await act(async () => result.current.actualizar())
    await waitFor(() => expect(result.current.errorCarga).toBeNull())
  })
})

describe('useCatalogo: recarga manual', () => {
  it('actualizar no lanza otra consulta mientras hay una en vuelo', async () => {
    const d = diferido()
    simulado.obtenerCatalogo.mockReturnValueOnce(d.promesa)
    iniciarSesion('u1')
    const { result } = renderHook(() => useCatalogo())
    expect(result.current.puedeActualizar).toBe(false)
    act(() => result.current.actualizar())
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(1)
    await act(async () => d.resolver(catalogo(LISTA, CATEGORIAS)))
    expect(result.current.puedeActualizar).toBe(true)
    act(() => result.current.actualizar())
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(2)
    expect(result.current.cargando).toBe(true)
    expect(result.current.productos).toHaveLength(3)
    await waitFor(() => expect(result.current.cargando).toBe(false))
  })

  it('una respuesta antigua no pisa una consulta posterior', async () => {
    const { result } = await montarCargado()
    const lenta = diferido()
    simulado.obtenerCatalogo.mockReturnValueOnce(lenta.promesa)
    act(() => result.current.actualizar())
    // Una operación propia recarga y sustituye a la consulta lenta.
    simulado.cambiarEstado.mockResolvedValue({ data: producto('p1', 'Arrachera', { estado: 'inactivo' }), error: null })
    simulado.obtenerCatalogo.mockResolvedValueOnce(catalogo([producto('p9', 'Nueva')], []))
    await act(() => result.current.cambiarEstado('p1', 'inactivo'))
    await waitFor(() => expect(nombres(result.current.productos)).toEqual(['Nueva']))
    await act(async () => lenta.resolver(catalogo(LISTA, CATEGORIAS)))
    expect(nombres(result.current.productos)).toEqual(['Nueva'])
    expect(result.current.cargando).toBe(false)
  })
})

describe('useCatalogo: operaciones', () => {
  it('éxito: devuelve el producto, aplica el resultado y recarga', async () => {
    const { result } = await montarCargado()
    const editado = producto('p1', 'Arrachera fina', { categoriaId: 'c2' })
    simulado.editarProducto.mockResolvedValue({ data: editado, error: null })
    const nueva = diferido()
    simulado.obtenerCatalogo.mockReturnValueOnce(nueva.promesa)
    let r
    await act(async () => {
      r = await result.current.editarProducto('p1', { nombre: 'Arrachera fina' })
    })
    expect(r).toEqual({ ok: true, producto: editado })
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(2)
    // Antes de que termine la recarga ya se ve el resultado local.
    expect(result.current.productos.find((p) => p.id === 'p1').nombre).toBe('Arrachera fina')
    await act(async () => nueva.resolver(catalogo(LISTA, CATEGORIAS)))
    expect(result.current.productos.find((p) => p.id === 'p1').nombre).toBe('Arrachera')
  })

  it('error no incierto: devuelve el error, no recarga y libera el candado', async () => {
    const { result } = await montarCargado()
    simulado.cambiarPrecio.mockResolvedValue({ data: null, error: 'El precio nuevo es igual al precio vigente.', incierto: false })
    let r
    await act(async () => {
      r = await result.current.cambiarPrecio('p1', '10.00', '')
    })
    expect(r).toEqual({ ok: false, error: 'El precio nuevo es igual al precio vigente.' })
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(1)
    expect(result.current.operacionesEnCurso.size).toBe(0)
  })

  it('resultado incierto: recarga una vez y no reintenta la operación', async () => {
    const { result } = await montarCargado()
    simulado.cambiarEstado.mockResolvedValue({ data: null, error: 'No se pudo confirmar', incierto: true })
    let r
    await act(async () => {
      r = await result.current.cambiarEstado('p1', 'inactivo')
    })
    expect(r).toEqual({ ok: false, error: 'No se pudo confirmar', incierto: true })
    expect(simulado.cambiarEstado).toHaveBeenCalledTimes(1)
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(simulado.cambiarEstado).toHaveBeenCalledTimes(1)
  })

  it('candado por producto: rechaza una segunda operación sobre el mismo id', async () => {
    const { result } = await montarCargado()
    const d = diferido()
    simulado.editarProducto.mockReturnValueOnce(d.promesa)
    let primera
    act(() => {
      primera = result.current.editarProducto('p1', { nombre: 'X' })
    })
    expect(result.current.operacionesEnCurso.has('p1')).toBe(true)

    let segunda
    let tercera
    await act(async () => {
      segunda = await result.current.editarProducto('p1', { nombre: 'Y' })
      tercera = await result.current.cambiarPrecio('p1', '12.00', '')
    })
    expect(segunda.ok).toBe(false)
    expect(tercera.ok).toBe(false)
    expect(simulado.editarProducto).toHaveBeenCalledTimes(1)
    expect(simulado.cambiarPrecio).not.toHaveBeenCalled()

    // Otro producto no queda bloqueado.
    simulado.cambiarEstado.mockResolvedValue({ data: producto('p2', 'Bistec', { estado: 'inactivo' }), error: null })
    let otro
    await act(async () => {
      otro = await result.current.cambiarEstado('p2', 'inactivo')
    })
    expect(otro.ok).toBe(true)

    await act(async () => {
      d.resolver({ data: producto('p1', 'X'), error: null })
      await primera
    })
    expect(result.current.operacionesEnCurso.size).toBe(0)
    simulado.cambiarPrecio.mockResolvedValue({ data: producto('p1', 'X'), error: null })
    let despues
    await act(async () => {
      despues = await result.current.cambiarPrecio('p1', '12.00', '')
    })
    expect(despues.ok).toBe(true)
  })

  it('rechaza un segundo crear mientras otro está en curso', async () => {
    const { result } = await montarCargado()
    const d = diferido()
    simulado.crearProducto.mockReturnValueOnce(d.promesa)
    let primera
    act(() => {
      primera = result.current.crearProducto({ nombre: 'A' })
    })
    expect(result.current.creando).toBe(true)
    let segunda
    await act(async () => {
      segunda = await result.current.crearProducto({ nombre: 'A' })
    })
    expect(segunda.ok).toBe(false)
    expect(simulado.crearProducto).toHaveBeenCalledTimes(1)
    await act(async () => {
      d.resolver({ data: producto('p9', 'A'), error: null })
      await primera
    })
    expect(result.current.creando).toBe(false)
  })

  it('crea y renombra categorías y obtiene el historial', async () => {
    const { result } = await montarCargado()
    simulado.crearCategoria.mockResolvedValue({ data: categoria('c3', 'Aves'), error: null })
    simulado.renombrarCategoria.mockResolvedValue({ data: categoria('c1', 'Res fina'), error: null })
    simulado.obtenerHistorial.mockResolvedValue({ data: [{ id: 'h1' }], error: null })
    let a
    let b
    let c
    await act(async () => {
      a = await result.current.crearCategoria('Aves')
      b = await result.current.renombrarCategoria('c1', 'Res fina')
      c = await result.current.obtenerHistorial('p1')
    })
    expect(a).toEqual({ ok: true, categoria: categoria('c3', 'Aves') })
    expect(b.ok).toBe(true)
    expect(c).toEqual({ ok: true, historial: [{ id: 'h1' }] })
  })

  it('error del historial se devuelve sin lanzar', async () => {
    const { result } = await montarCargado()
    simulado.obtenerHistorial.mockResolvedValue({ data: null, error: 'No tienes permiso para realizar esta acción.' })
    let r
    await act(async () => {
      r = await result.current.obtenerHistorial('p1')
    })
    expect(r).toEqual({ ok: false, error: 'No tienes permiso para realizar esta acción.' })
  })
})

describe('useCatalogo: filtros', () => {
  it('filtra por búsqueda, categoría y estado y los conserva en las recargas', async () => {
    const { result } = await montarCargado()
    act(() => result.current.setFiltroCategoria('c1'))
    expect(nombres(result.current.productosFiltrados)).toEqual(['Bistec'])
    act(() => result.current.setFiltroCategoria(''))
    act(() => result.current.setFiltroEstado('inactivo'))
    expect(nombres(result.current.productosFiltrados)).toEqual(['Chorizo'])
    act(() => result.current.setFiltroEstado(''))
    act(() => result.current.setTextoBusqueda('arrach'))
    expect(nombres(result.current.productosFiltrados)).toEqual(['Arrachera'])

    act(() => result.current.setFiltroCategoria('c2'))
    await act(async () => result.current.actualizar())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.textoBusqueda).toBe('arrach')
    expect(result.current.filtroCategoria).toBe('c2')
  })

  it('si la categoría filtrada ya no existe tras recargar vuelve a Todas', async () => {
    const { result } = await montarCargado()
    act(() => result.current.setFiltroCategoria('c1'))
    simulado.obtenerCatalogo.mockResolvedValueOnce(catalogo(LISTA, [categoria('c2', 'Cortes')]))
    await act(async () => result.current.actualizar())
    await waitFor(() => expect(result.current.filtroCategoria).toBe(''))
  })

  it('los setters son estables', async () => {
    const { result, rerender } = await montarCargado()
    const antes = [result.current.setTextoBusqueda, result.current.setFiltroCategoria, result.current.setFiltroEstado]
    act(() => result.current.setTextoBusqueda('a'))
    rerender()
    expect([result.current.setTextoBusqueda, result.current.setFiltroCategoria, result.current.setFiltroEstado]).toEqual(antes)
  })

  it('el empleado no tiene filtro de estado y ve lo que devuelve el servidor', async () => {
    simulado.obtenerRolPropio.mockResolvedValue(rolDe('empleado'))
    simulado.obtenerCatalogo.mockResolvedValue(catalogo([producto('p1', 'Arrachera'), producto('p2', 'Bistec')], []))
    iniciarSesion('u1')
    const { result } = renderHook(() => useCatalogo())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    await waitFor(() => expect(result.current.rol).toBe('empleado'))
    act(() => result.current.setFiltroEstado('inactivo'))
    expect(result.current.filtroEstado).toBe('')
    expect(result.current.esAdministrador).toBe(false)
    expect(nombres(result.current.productosFiltrados)).toEqual(['Arrachera', 'Bistec'])
  })
})

describe('useCatalogo: cambio de sesión', () => {
  it('otro usuario: descarta catálogo, filtros y operaciones en el mismo render y ignora respuestas tardías', async () => {
    const { result, rerender } = await montarCargado()
    act(() => result.current.setTextoBusqueda('bis'))
    const op = diferido()
    simulado.editarProducto.mockReturnValueOnce(op.promesa)
    let enCurso
    act(() => {
      enCurso = result.current.editarProducto('p1', { nombre: 'Z' })
    })
    const tardia = diferido()
    simulado.obtenerCatalogo.mockReturnValueOnce(tardia.promesa)
    simulado.obtenerCatalogo.mockResolvedValueOnce(catalogo([producto('q1', 'Otro')], []))

    // Consulta de u1 en vuelo.
    act(() => result.current.actualizar())
    iniciarSesion('u2')
    rerender()
    expect(result.current.productos).toEqual([])
    expect(result.current.textoBusqueda).toBe('')
    expect(result.current.operacionesEnCurso.size).toBe(0)
    expect(result.current.esAdministrador).toBe(false)

    await waitFor(() => expect(nombres(result.current.productos)).toEqual(['Otro']))
    await act(async () => tardia.resolver(catalogo(LISTA, CATEGORIAS)))
    let r
    await act(async () => {
      op.resolver({ data: producto('p1', 'Z'), error: null })
      r = await enCurso
    })
    expect(r.ok).toBe(false)
    expect(nombres(result.current.productos)).toEqual(['Otro'])
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(3)
  })

  it('mismo usuario que vuelve a entrar: nueva carga, filtros reiniciados y respuesta anterior ignorada', async () => {
    iniciarSesion('u1')
    const primera = diferido()
    simulado.obtenerCatalogo.mockReturnValueOnce(primera.promesa)
    const { result, rerender } = renderHook(() => useCatalogo())
    act(() => result.current.setTextoBusqueda('bis'))

    cerrarSesion()
    rerender()
    expect(result.current.cargando).toBe(false)
    expect(result.current.productos).toEqual([])

    iniciarSesion('u1')
    simulado.obtenerCatalogo.mockResolvedValueOnce(catalogo([producto('n1', 'Nuevo')], []))
    rerender()
    expect(result.current.textoBusqueda).toBe('')
    await waitFor(() => expect(nombres(result.current.productos)).toEqual(['Nuevo']))
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(2)

    await act(async () => primera.resolver(catalogo(LISTA, CATEGORIAS)))
    expect(nombres(result.current.productos)).toEqual(['Nuevo'])
    expect(result.current.textoBusqueda).toBe('')
  })

  it('cerrar sesión descarta los datos', async () => {
    const { result, rerender } = await montarCargado()
    cerrarSesion()
    rerender()
    expect(result.current.productos).toEqual([])
    expect(result.current.categorias).toEqual([])
    expect(result.current.cargando).toBe(false)
  })
})

describe('useCatalogo: tiempos máximos', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('la carga que pasa de 15 s muestra error, permite reintentar y su respuesta tardía no pisa nada', async () => {
    vi.useFakeTimers()
    const lenta = diferido()
    simulado.obtenerCatalogo.mockReturnValueOnce(lenta.promesa)
    iniciarSesion('u1')
    const { result } = renderHook(() => useCatalogo())
    expect(result.current.cargando).toBe(true)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TIEMPO_CARGA_MS - 1)
    })
    expect(result.current.cargando).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(result.current.cargando).toBe(false)
    expect(result.current.errorCarga).toBe(MENSAJES_CATALOGO_HOOK.cargaLenta)

    // Reintento correcto.
    await act(async () => result.current.actualizar())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.errorCarga).toBeNull()
    expect(result.current.productos).toHaveLength(3)

    // La respuesta tardía de la primera consulta se ignora.
    await act(async () => lenta.resolver(catalogo([producto('x', 'Tardío')], [])))
    expect(nombres(result.current.productos)).not.toContain('Tardío')
    expect(result.current.errorCarga).toBeNull()
  })

  it('una respuesta a tiempo cancela el límite de carga', async () => {
    vi.useFakeTimers()
    iniciarSesion('u1')
    const { result } = renderHook(() => useCatalogo())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.productos).toHaveLength(3)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TIEMPO_CARGA_MS * 2)
    })
    expect(result.current.errorCarga).toBeNull()
    expect(result.current.productos).toHaveLength(3)
  })

  // Monta con temporizadores falsos y lanza un cambio de estado cuya llamada original
  // sigue pendiente; avanza hasta vencer el límite de 10 s.
  async function cambioDeEstadoVencido() {
    vi.useFakeTimers()
    iniciarSesion('u1')
    const montaje = renderHook(() => useCatalogo())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const original = diferido()
    simulado.cambiarEstado.mockReturnValueOnce(original.promesa)
    let resultado
    act(() => {
      resultado = montaje.result.current.cambiarEstado('p1', 'inactivo')
    })
    expect(montaje.result.current.operacionesEnCurso.has('p1')).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TIEMPO_CAMBIO_ESTADO_MS)
    })
    return { ...montaje, original, respuesta: await resultado }
  }

  it('el cambio de estado sin respuesta en 10 s se avisa como no confirmado, recarga y mantiene el candado', async () => {
    const { result, respuesta } = await cambioDeEstadoVencido()
    expect(respuesta).toMatchObject({ ok: false, incierto: true, error: MENSAJES_CATALOGO_HOOK.estadoNoConfirmado })
    // La llamada original sigue pendiente: el producto sigue bloqueado.
    expect(result.current.operacionesEnCurso.has('p1')).toBe(true)
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(2)
  })

  it('con el límite vencido y la llamada original pendiente se rechaza toda operación incompatible', async () => {
    const { result } = await cambioDeEstadoVencido()
    let r
    await act(async () => {
      r = await result.current.cambiarEstado('p1', 'activo')
    })
    expect(r).toEqual({ ok: false, error: MENSAJES_CATALOGO_HOOK.enCurso })
    await act(async () => {
      r = await result.current.editarProducto('p1', { nombre: 'Otro' })
    })
    expect(r).toEqual({ ok: false, error: MENSAJES_CATALOGO_HOOK.enCurso })
    await act(async () => {
      r = await result.current.cambiarPrecio('p1', '20.00', '')
    })
    expect(r).toEqual({ ok: false, error: MENSAJES_CATALOGO_HOOK.enCurso })
    expect(simulado.cambiarEstado).toHaveBeenCalledTimes(1)
    expect(simulado.editarProducto).not.toHaveBeenCalled()
    expect(simulado.cambiarPrecio).not.toHaveBeenCalled()

    // Otro producto no se bloquea.
    simulado.editarProducto.mockResolvedValue({ data: producto('p2', 'Bistec'), error: null })
    await act(async () => {
      r = await result.current.editarProducto('p2', { nombre: 'Bistec' })
    })
    expect(r.ok).toBe(true)
  })

  it('al terminar la llamada original se libera el candado y se recarga', async () => {
    const { result, original } = await cambioDeEstadoVencido()
    const antes = simulado.obtenerCatalogo.mock.calls.length
    await act(async () => {
      original.resolver({ data: producto('p1', 'Arrachera', { estado: 'inactivo' }), error: null })
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.operacionesEnCurso.has('p1')).toBe(false)
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(antes + 1)

    simulado.cambiarEstado.mockResolvedValue({ data: producto('p1', 'Arrachera'), error: null })
    let r
    await act(async () => {
      r = await result.current.cambiarEstado('p1', 'activo')
    })
    expect(r.ok).toBe(true)
  })

  it('si la llamada original termina con rechazo también se libera y se recarga', async () => {
    const { result, original } = await cambioDeEstadoVencido()
    const antes = simulado.obtenerCatalogo.mock.calls.length
    const rechazo = Promise.reject(new Error('red'))
    rechazo.catch(() => {})
    await act(async () => {
      original.resolver(rechazo)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.operacionesEnCurso.has('p1')).toBe(false)
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(antes + 1)
  })

  it('al cambiar de sesión se libera: la sesión nueva puede operar y la respuesta tardía de la anterior no recarga', async () => {
    const { result, rerender, original } = await cambioDeEstadoVencido()
    iniciarSesion('u2')
    rerender()
    expect(result.current.operacionesEnCurso.has('p1')).toBe(false)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const antes = simulado.obtenerCatalogo.mock.calls.length

    simulado.cambiarEstado.mockResolvedValue({ data: producto('p1', 'Arrachera', { estado: 'inactivo' }), error: null })
    let r
    await act(async () => {
      r = await result.current.cambiarEstado('p1', 'inactivo')
    })
    expect(r.ok).toBe(true)
    const trasOperar = simulado.obtenerCatalogo.mock.calls.length
    expect(trasOperar).toBeGreaterThan(antes)

    // La llamada de la sesión anterior termina tarde: no recarga ni toca candados.
    await act(async () => {
      original.resolver({ data: producto('p1', 'Arrachera', { estado: 'inactivo' }), error: null })
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(trasOperar)
    expect(result.current.operacionesEnCurso.has('p1')).toBe(false)
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

// AVISO: estas pruebas usan un Supabase simulado. Verifican columnas pedidas,
// parámetros enviados y clasificación de errores en el cliente. NO verifican la
// seguridad real de PostgreSQL (RLS, privilegios, funciones SECURITY DEFINER):
// eso exige la base real (tareas 4.x).
const simulado = vi.hoisted(() => ({
  supabase: { rpc: vi.fn(), from: vi.fn() },
}))
vi.mock('./supabaseClient.js', () => ({ supabase: simulado.supabase }))

import {
  COLUMNAS_CATEGORIA,
  COLUMNAS_MEMBRESIA,
  COLUMNAS_PRODUCTO,
  MENSAJES_CATALOGO,
  USUARIO_NO_DISPONIBLE,
  cambiarEstado,
  cambiarPrecio,
  clasificarErrorCatalogo,
  crearCategoria,
  crearProducto,
  editarProducto,
  obtenerCatalogo,
  obtenerHistorial,
  obtenerRolPropio,
  renombrarCategoria,
} from './catalogoService.js'

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTRO_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const NEGOCIO = '11111111-1111-4111-8111-111111111111'

const FILA_PRODUCTO = {
  id: ID,
  negocio_id: NEGOCIO,
  categoria_id: null,
  nombre: 'Arrachera',
  sku: 'ARR-1',
  descripcion: '',
  unidad_venta: 'kilogramo',
  precio_vigente: '189.50',
  estado: 'activo',
  creado_en: '2026-01-01T00:00:00+00:00',
  actualizado_en: '2026-01-01T00:00:00+00:00',
}
const FILA_CATEGORIA = { id: ID, negocio_id: NEGOCIO, nombre: 'Res' }

// from(tabla).select(columnas) devuelve un objeto esperable (thenable) y con single().
function simularTablas(respuestas) {
  const selects = []
  simulado.supabase.from.mockImplementation((tabla) => ({
    select: vi.fn((columnas) => {
      selects.push({ tabla, columnas })
      const respuesta = respuestas[tabla]
      return {
        single: () => Promise.resolve(respuesta),
        then: (ok, fallo) => Promise.resolve(respuesta).then(ok, fallo),
      }
    }),
  }))
  return selects
}
const rpcDevuelve = (respuesta) => simulado.supabase.rpc.mockResolvedValue(respuesta)
const parametrosRpc = () => simulado.supabase.rpc.mock.calls[0][1]

beforeEach(() => vi.resetAllMocks())

describe('lecturas', () => {
  it('obtenerRolPropio pide solo rol y negocio_id y devuelve el rol', async () => {
    const selects = simularTablas({ empleados_negocios: { data: { rol: 'administrador', negocio_id: NEGOCIO }, error: null } })
    const r = await obtenerRolPropio()
    expect(selects).toEqual([{ tabla: 'empleados_negocios', columnas: COLUMNAS_MEMBRESIA }])
    expect(COLUMNAS_MEMBRESIA).toBe('rol, negocio_id')
    expect(r).toEqual({ data: { rol: 'administrador', negocioId: NEGOCIO }, error: null })
  })

  it('obtenerRolPropio: PGRST116 es un error, sin rol asumido', async () => {
    simularTablas({ empleados_negocios: { data: null, error: { code: 'PGRST116', message: 'JSON object requested' } } })
    const r = await obtenerRolPropio()
    expect(r.data).toBeNull()
    expect(r.error).toBe(MENSAJES_CATALOGO.sinMembresia)
    expect(r.sinMembresia).toBe(true)
    expect(r.error).not.toMatch(/JSON/)
  })

  it('obtenerRolPropio rechaza un rol desconocido', async () => {
    simularTablas({ empleados_negocios: { data: { rol: 'superusuario', negocio_id: NEGOCIO }, error: null } })
    expect((await obtenerRolPropio()).data).toBeNull()
  })

  it('obtenerCatalogo usa columnas explícitas, precio como texto y no envía filtros', async () => {
    const selects = simularTablas({
      productos: { data: [FILA_PRODUCTO], error: null },
      categorias: { data: [FILA_CATEGORIA], error: null },
    })
    const r = await obtenerCatalogo()
    expect(selects).toEqual([
      { tabla: 'productos', columnas: COLUMNAS_PRODUCTO },
      { tabla: 'categorias', columnas: COLUMNAS_CATEGORIA },
    ])
    expect(COLUMNAS_PRODUCTO).toContain('precio_vigente:precio_vigente::text')
    expect(COLUMNAS_PRODUCTO).not.toContain('*')
    expect(r.error).toBeNull()
    expect(r.data.productos[0]).toMatchObject({ id: ID, unidadVenta: 'kilogramo', precioVigente: '189.50' })
    expect(typeof r.data.productos[0].precioVigente).toBe('string')
    expect(r.data.categorias).toEqual([{ id: ID, negocioId: NEGOCIO, nombre: 'Res' }])
  })

  it('obtenerCatalogo devuelve un mensaje en español si falla la red', async () => {
    simulado.supabase.from.mockImplementation(() => {
      throw new TypeError('Failed to fetch')
    })
    const r = await obtenerCatalogo()
    expect(r).toEqual({ data: null, error: MENSAJES_CATALOGO.lecturaConexion })
  })

  it('obtenerHistorial llama a la RPC con el id y mapea precios como texto y usuario ausente', async () => {
    rpcDevuelve({
      data: [
        {
          id: OTRO_ID,
          producto_id: ID,
          precio_anterior: null,
          precio_nuevo: '10.50',
          motivo: '',
          cambiado_por: null,
          cambiado_en: '2026-01-01T00:00:00+00:00',
          secuencia: 1,
          usuario_nombre: null,
          usuario_correo: null,
        },
      ],
      error: null,
    })
    const r = await obtenerHistorial(ID)
    expect(simulado.supabase.rpc).toHaveBeenCalledWith('historial_precios_producto', { p_producto_id: ID })
    expect(r.data[0]).toMatchObject({ precioAnterior: null, precioNuevo: '10.50', usuario: USUARIO_NO_DISPONIBLE })
  })

  it('obtenerHistorial sin id no llama a la RPC', async () => {
    const r = await obtenerHistorial('')
    expect(r.data).toBeNull()
    expect(simulado.supabase.rpc).not.toHaveBeenCalled()
  })

  it('obtenerHistorial traduce CF102 sin exponer el texto del servidor', async () => {
    rpcDevuelve({ data: null, error: { code: 'CF102', message: 'PERMISO_DENEGADO: se requiere rol administrador' } })
    expect((await obtenerHistorial(ID)).error).toBe(MENSAJES_CATALOGO.CF102)
  })
})

describe('escrituras: parámetros enviados', () => {
  it('crearProducto envía el precio como texto canónico y nunca negocio_id ni rol', async () => {
    rpcDevuelve({ data: FILA_PRODUCTO, error: null })
    const r = await crearProducto({
      nombre: 'Arrachera',
      unidadVenta: 'kilogramo',
      precio: ' 189.5 ',
      categoriaId: '',
      descripcion: undefined,
      sku: '   ',
    })
    expect(r.error).toBeNull()
    expect(simulado.supabase.rpc).toHaveBeenCalledWith('crear_producto', {
      p_nombre: 'Arrachera',
      p_unidad_venta: 'kilogramo',
      p_precio: '189.50',
      p_categoria_id: null,
      p_descripcion: '',
      p_sku: null,
    })
    expect(typeof parametrosRpc().p_precio).toBe('string')
    expect(Object.keys(parametrosRpc()).join()).not.toMatch(/negocio|rol/)
  })

  it('editarProducto envía solo nombre, categoría, descripción y SKU', async () => {
    rpcDevuelve({ data: [FILA_PRODUCTO], error: null })
    const r = await editarProducto(ID, { nombre: 'X', categoriaId: OTRO_ID, descripcion: 'd', sku: 'A-1' })
    expect(r.data.id).toBe(ID)
    expect(simulado.supabase.rpc).toHaveBeenCalledWith('editar_producto', {
      p_producto_id: ID,
      p_nombre: 'X',
      p_categoria_id: OTRO_ID,
      p_descripcion: 'd',
      p_sku: 'A-1',
    })
  })

  it('cambiarPrecio envía texto canónico y el motivo', async () => {
    rpcDevuelve({ data: FILA_PRODUCTO, error: null })
    await cambiarPrecio(ID, '12', 'ajuste')
    expect(simulado.supabase.rpc).toHaveBeenCalledWith('cambiar_precio_producto', {
      p_producto_id: ID,
      p_precio_nuevo: '12.00',
      p_motivo: 'ajuste',
    })
  })

  it.each([
    ['10.005'],
    ['-1'],
    ['Infinity'],
    ['1e3'],
    ['1,000'],
    [''],
    ['0'],
    ['10000000'],
    [12.5],
    [null],
  ])('rechaza localmente el precio %s sin llamar a la RPC', async (precio) => {
    const a = await cambiarPrecio(ID, precio, '')
    const b = await crearProducto({ nombre: 'X', unidadVenta: 'pieza', precio })
    for (const r of [a, b]) {
      expect(r.data).toBeNull()
      expect(typeof r.error).toBe('string')
      expect(r.incierto).toBe(false)
    }
    expect(simulado.supabase.rpc).not.toHaveBeenCalled()
  })

  it('cambiarEstado, crearCategoria y renombrarCategoria llaman a su RPC', async () => {
    rpcDevuelve({ data: { ...FILA_PRODUCTO, estado: 'inactivo' }, error: null })
    expect((await cambiarEstado(ID, 'inactivo')).data.estado).toBe('inactivo')
    expect(simulado.supabase.rpc).toHaveBeenLastCalledWith('cambiar_estado_producto', {
      p_producto_id: ID,
      p_estado: 'inactivo',
    })

    rpcDevuelve({ data: FILA_CATEGORIA, error: null })
    await crearCategoria('Res')
    expect(simulado.supabase.rpc).toHaveBeenLastCalledWith('crear_categoria', { p_nombre: 'Res' })
    await renombrarCategoria(ID, 'Cerdo')
    expect(simulado.supabase.rpc).toHaveBeenLastCalledWith('renombrar_categoria', {
      p_categoria_id: ID,
      p_nombre: 'Cerdo',
    })
  })

  it('las escrituras con id vacío no llaman a la RPC', async () => {
    for (const r of [await editarProducto('', {}), await cambiarEstado('', 'activo'), await renombrarCategoria('', 'x')]) {
      expect(r.data).toBeNull()
    }
    expect(simulado.supabase.rpc).not.toHaveBeenCalled()
  })
})

describe('escrituras: validación de la fila devuelta', () => {
  it.each([
    ['editarProducto', () => editarProducto(ID, { nombre: 'X' })],
    ['cambiarPrecio', () => cambiarPrecio(ID, '5')],
    ['cambiarEstado', () => cambiarEstado(ID, 'activo')],
    ['renombrarCategoria', () => renombrarCategoria(ID, 'X')],
  ])('%s rechaza una fila de otro id como resultado incierto', async (_n, llamar) => {
    rpcDevuelve({ data: [{ ...FILA_PRODUCTO, id: OTRO_ID }], error: null })
    const r = await llamar()
    expect(r).toEqual({ data: null, error: MENSAJES_CATALOGO.sinConfirmacion, incierto: true })
  })

  it('una respuesta vacía es incierta', async () => {
    for (const data of [null, []]) {
      rpcDevuelve({ data, error: null })
      const r = await crearProducto({ nombre: 'X', unidadVenta: 'pieza', precio: '5' })
      expect(r).toEqual({ data: null, error: MENSAJES_CATALOGO.sinConfirmacion, incierto: true })
    }
  })

  it('cambiarEstado rechaza una fila con un estado distinto del pedido', async () => {
    rpcDevuelve({ data: FILA_PRODUCTO, error: null })
    expect((await cambiarEstado(ID, 'inactivo')).incierto).toBe(true)
  })
})

describe('clasificarErrorCatalogo', () => {
  const codigos = Array.from({ length: 18 }, (_, i) => `CF${101 + i}`)

  it.each(codigos)('%s se traduce a su mensaje en español sin texto del servidor', async (code) => {
    const textoServidor = 'TEXTO_TECNICO public.productos violates'
    const { mensaje, incierto } = clasificarErrorCatalogo({ code, message: textoServidor })
    expect(mensaje).toBe(MENSAJES_CATALOGO[code])
    expect(mensaje).not.toMatch(/TEXTO_TECNICO|public\./)
    expect(incierto).toBe(false)

    rpcDevuelve({ data: null, error: { code, message: textoServidor } })
    const r = await cambiarEstado(ID, 'activo')
    expect(r).toEqual({ data: null, error: MENSAJES_CATALOGO[code], incierto: false })
  })

  it('usa los textos de categoría para CF105 y CF106 en contexto categoría', async () => {
    rpcDevuelve({ data: null, error: { code: 'CF105', message: 'x' } })
    expect((await crearCategoria('')).error).toBe(MENSAJES_CATALOGO.CF105_CATEGORIA)
    rpcDevuelve({ data: null, error: { code: 'CF106', message: 'x' } })
    expect((await renombrarCategoria(ID, 'Res')).error).toBe(MENSAJES_CATALOGO.CF106_CATEGORIA)
  })

  it('CF103 y CF104 tienen mensajes propios de recurso no disponible', () => {
    expect(MENSAJES_CATALOGO.CF103).toMatch(/ya no está disponible/)
    expect(MENSAJES_CATALOGO.CF104).toMatch(/ya no está disponible/)
  })

  it('un código desconocido cae en el mensaje genérico', () => {
    for (const error of [{ code: 'CF999', message: 'x' }, { code: '23505', message: 'dup' }, { message: 'raro' }, null, 'texto']) {
      expect(clasificarErrorCatalogo(error)).toEqual({ mensaje: MENSAJES_CATALOGO.generico, incierto: false })
    }
  })

  it('un fallo de red o 5xx sin código es incierto', async () => {
    expect(clasificarErrorCatalogo(new TypeError('Failed to fetch'))).toEqual({
      mensaje: MENSAJES_CATALOGO.incierto,
      incierto: true,
    })
    expect(clasificarErrorCatalogo({ status: 503, message: 'boom' }).incierto).toBe(true)
    expect(clasificarErrorCatalogo({ status: 500, code: 'XX000', message: 'boom' }).incierto).toBe(false)

    simulado.supabase.rpc.mockRejectedValue(new TypeError('Failed to fetch'))
    const r = await crearCategoria('Res')
    expect(r).toEqual({ data: null, error: MENSAJES_CATALOGO.incierto, incierto: true })
  })

  it('sesión vencida y permiso SQL se traducen', () => {
    expect(clasificarErrorCatalogo({ status: 401 }).mensaje).toBe(MENSAJES_CATALOGO.sesion)
    expect(clasificarErrorCatalogo({ code: '42501' }).mensaje).toBe(MENSAJES_CATALOGO.CF102)
  })
})

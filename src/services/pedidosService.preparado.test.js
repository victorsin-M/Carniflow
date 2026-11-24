import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Supabase simulado: solo rpc y from (para comprobar que from NO se usa).
const simulado = vi.hoisted(() => ({
  supabase: { rpc: vi.fn(), from: vi.fn() },
}))
vi.mock('./supabaseClient.js', () => ({ supabase: simulado.supabase }))

import {
  MENSAJES_PREPARADO,
  clasificarErrorPreparado,
  mapearDesdeSQL,
  marcarPedidoPreparado,
} from './pedidosService.js'

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const FILA = {
  id: ID,
  negocio_id: '11111111-1111-4111-8111-111111111111',
  folio: 2,
  fecha_hora: '2026-11-13T16:00:00+00:00',
  cliente_nombre: 'Cliente de prueba',
  cliente_telefono: '',
  tipo_entrega: 'tienda',
  entrega_direccion: '',
  entrega_zona: '',
  productos: '1 kg arrachera',
  importe: null,
  forma_pago: 'Efectivo',
  observaciones: '',
  estado: 'preparado',
}

const rpcDevuelve = (respuesta) => simulado.supabase.rpc.mockResolvedValue(respuesta)
const sinError = (data) => ({ data, error: null, incierto: false, desactualizado: false })
const conError = (error, incierto = false, desactualizado = false) => ({ data: null, error, incierto, desactualizado })

beforeEach(() => vi.clearAllMocks())

describe('marcarPedidoPreparado — llamada a la RPC', () => {
  it('llama únicamente a rpc("marcar_pedido_preparado") con { p_pedido_id } y nada más', async () => {
    rpcDevuelve({ data: FILA, error: null })

    await marcarPedidoPreparado(ID)

    expect(simulado.supabase.rpc).toHaveBeenCalledTimes(1)
    expect(simulado.supabase.rpc).toHaveBeenCalledWith('marcar_pedido_preparado', { p_pedido_id: ID })
    expect(Object.keys(simulado.supabase.rpc.mock.calls[0][1])).toEqual(['p_pedido_id'])
    // Nunca se actualiza la tabla directamente.
    expect(simulado.supabase.from).not.toHaveBeenCalled()
  })

  it.each([null, undefined, ''])('sin id (%s) no llama a la RPC', async (id) => {
    expect(await marcarPedidoPreparado(id)).toEqual(conError(MENSAJES_PREPARADO.sinPedido))
    expect(simulado.supabase.rpc).not.toHaveBeenCalled()
  })
})

describe('marcarPedidoPreparado — respuesta', () => {
  it('éxito: devuelve el pedido con el mapeo existente y estado "preparado"', async () => {
    rpcDevuelve({ data: FILA, error: null })
    const r = await marcarPedidoPreparado(ID)
    expect(r).toEqual(sinError(mapearDesdeSQL(FILA)))
    expect(r.data.estado).toBe('preparado')
  })

  it('acepta la fila también si llega dentro de un arreglo', async () => {
    rpcDevuelve({ data: [FILA], error: null })
    expect((await marcarPedidoPreparado(ID)).data.id).toBe(ID)
  })

  it.each([
    ['respuesta nula', null],
    ['arreglo vacío', []],
    ['objeto sin id', { ...FILA, id: undefined }],
  ])('%s: no confirma y marca el resultado como incierto', async (_caso, data) => {
    rpcDevuelve({ data, error: null })
    expect(await marcarPedidoPreparado(ID)).toEqual(conError(MENSAJES_PREPARADO.sinConfirmacion, true))
  })

  it('una fila con otro id nunca se acepta', async () => {
    rpcDevuelve({ data: { ...FILA, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }, error: null })
    expect(await marcarPedidoPreparado(ID)).toEqual(conError(MENSAJES_PREPARADO.sinConfirmacion, true))
  })

  it('una fila que no quedó "preparado" nunca se acepta', async () => {
    rpcDevuelve({ data: { ...FILA, estado: 'pendiente' }, error: null })
    expect(await marcarPedidoPreparado(ID)).toEqual(conError(MENSAJES_PREPARADO.sinConfirmacion, true))
  })

  it('si la RPC lanza por un fallo de red, no lanza y lo marca como incierto', async () => {
    simulado.supabase.rpc.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(marcarPedidoPreparado(ID)).resolves.toEqual(conError(MENSAJES_PREPARADO.conexion, true))
  })
})

describe('marcarPedidoPreparado — errores de marcar_pedido_preparado y de la Data API', () => {
  it.each([
    ['CF001 pedido inexistente o de otra carnicería',
      { code: 'CF001', message: 'PEDIDO_NO_ENCONTRADO: el pedido no existe o no pertenece a tu carnicería' },
      MENSAJES_PREPARADO.noEncontrado, false, true],
    ['prefijo PEDIDO_NO_ENCONTRADO sin código', { message: 'PEDIDO_NO_ENCONTRADO: x' },
      MENSAJES_PREPARADO.noEncontrado, false, true],
    ['id con formato inválido (22P02)', { code: '22P02', message: 'invalid input syntax for type uuid' },
      MENSAJES_PREPARADO.noEncontrado, false, true],
    ['CF002 pedido ya preparado', { code: 'CF002', message: 'PEDIDO_NO_PENDIENTE: el pedido ya está preparado' },
      MENSAJES_PREPARADO.yaPreparado, false, true],
    ['CF002 pedido cambiado durante la operación',
      { code: 'CF002', message: 'PEDIDO_NO_PENDIENTE: el pedido cambió durante la operación' },
      MENSAJES_PREPARADO.yaPreparado, false, true],
    ['prefijo PEDIDO_NO_PENDIENTE sin código', { message: 'PEDIDO_NO_PENDIENTE: x' },
      MENSAJES_PREPARADO.yaPreparado, false, true],
    ['conflicto de serialización (40001)', { code: '40001', message: 'could not serialize access' },
      MENSAJES_PREPARADO.concurrencia, false, true],
    ['bloqueo mutuo (40P01)', { code: '40P01', message: 'deadlock detected' },
      MENSAJES_PREPARADO.concurrencia, false, true],
    ['sin carnicería (42501 ACCESO_DENEGADO)',
      { code: '42501', message: 'ACCESO_DENEGADO: el empleado no pertenece a ninguna carnicería' },
      MENSAJES_PREPARADO.accesoDenegado, false, false],
    ['sin sesión (42501 NO_AUTENTICADO)', { code: '42501', message: 'NO_AUTENTICADO: se requiere una sesión activa' },
      MENSAJES_PREPARADO.sesion, false, false],
    ['token expirado (PGRST303)', { code: 'PGRST303', message: 'JWT expired' },
      MENSAJES_PREPARADO.sesion, false, false],
    ['sesión inválida (401)', { status: 401, message: 'Unauthorized' },
      MENSAJES_PREPARADO.sesion, false, false],
    ['sin permiso de ejecución (42501)', { code: '42501', message: 'permission denied for function marcar_pedido_preparado' },
      MENSAJES_PREPARADO.permiso, false, false],
    ['función no expuesta (PGRST202)', { code: 'PGRST202', message: 'Could not find the function public.marcar_pedido_preparado' },
      MENSAJES_PREPARADO.configuracion, false, false],
    ['esquema no expuesto (PGRST106)', { code: 'PGRST106', message: 'The schema must be one of the following' },
      MENSAJES_PREPARADO.configuracion, false, false],
    ['error de red en la respuesta', { code: '', status: 0, message: 'TypeError: Failed to fetch' },
      MENSAJES_PREPARADO.conexion, true, false],
    ['5xx sin código', { status: 504, message: 'Gateway Timeout' },
      MENSAJES_PREPARADO.sinConfirmacion, true, false],
    ['22023 inesperado (la función no valida datos)', { code: '22023', message: 'DATOS_INVALIDOS: el nombre del cliente es obligatorio' },
      MENSAJES_PREPARADO.generico, false, false],
    ['23505 inesperado', { code: '23505', message: 'duplicate key' }, MENSAJES_PREPARADO.generico, false, false],
    ['error desconocido', { code: 'XX000', message: 'internal error' }, MENSAJES_PREPARADO.generico, false, false],
  ])('%s', async (_caso, error, mensaje, incierto, desactualizado) => {
    rpcDevuelve({ data: null, error })
    expect(await marcarPedidoPreparado(ID)).toEqual(conError(mensaje, incierto, desactualizado))
  })

  it.each([null, undefined, 'texto'])('error no objeto (%s) → mensaje genérico', (error) => {
    expect(clasificarErrorPreparado(error)).toEqual({
      mensaje: MENSAJES_PREPARADO.generico,
      incierto: false,
      desactualizado: false,
    })
  })
})

describe('Seguridad: ningún mensaje del servidor llega al empleado al marcar preparado', () => {
  const PERMITIDOS = new Set(Object.values(MENSAJES_PREPARADO))

  it('para cualquier error, el mensaje es siempre uno definido por la aplicación', () => {
    const error = fc.record(
      {
        code: fc.oneof(
          fc.constantFrom('CF001', 'CF002', '22P02', '40001', '40P01', '42501', '22023', 'PGRST202', 'PGRST303', '23505', ''),
          fc.string(),
        ),
        message: fc.oneof(
          fc.string(),
          fc.string().map((s) => `PEDIDO_NO_ENCONTRADO: ${s}`),
          fc.string().map((s) => `PEDIDO_NO_PENDIENTE: ${s}`),
          fc.string().map((s) => `ACCESO_DENEGADO: ${s}`),
          fc.string().map((s) => `NO_AUTENTICADO: ${s}`),
          fc.string().map((s) => `DATOS_INVALIDOS: ${s}`),
        ),
        status: fc.oneof(fc.constant(undefined), fc.integer({ min: 0, max: 599 })),
        details: fc.string(),
        hint: fc.string(),
      },
      { requiredKeys: [] },
    )

    fc.assert(
      fc.property(error, (e) => {
        const r = clasificarErrorPreparado(e)
        expect(PERMITIDOS.has(r.mensaje)).toBe(true)
        // Un resultado nunca es a la vez incierto y desactualizado.
        expect(r.incierto && r.desactualizado).toBe(false)
      }),
      { numRuns: 200 },
    )
  })

  it('marcarPedidoPreparado nunca devuelve el texto crudo del error', async () => {
    const crudo = 'PEDIDO_NO_ENCONTRADO: detalle interno de public.pedidos y negocio 1234'
    rpcDevuelve({ data: null, error: { code: 'CF001', message: crudo } })
    const r = await marcarPedidoPreparado(ID)
    expect(r.error).not.toContain('public.pedidos')
    expect(r.error).not.toContain('1234')
    expect(PERMITIDOS.has(r.error)).toBe(true)
  })
})
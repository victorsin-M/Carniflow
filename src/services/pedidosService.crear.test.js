import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Supabase simulado: solo rpc y from (para comprobar que from NO se usa al crear).
const simulado = vi.hoisted(() => ({
  supabase: { rpc: vi.fn(), from: vi.fn() },
}))
vi.mock('./supabaseClient.js', () => ({ supabase: simulado.supabase }))

import {
  MENSAJES_GUARDADO,
  clasificarErrorGuardado,
  createPedido,
  mapearDesdeSQL,
} from './pedidosService.js'
import { MENSAJES_VALIDACION } from '../utils/validacionPedido.js'

const NEGOCIO = '11111111-1111-4111-8111-111111111111'

const DATOS = {
  clienteNombre: 'Ana López',
  clienteTelefono: '5550001111',
  tipoEntrega: 'domicilio',
  direccion: 'Calle 1 #23',
  zona: 'Centro',
  productos: '2 kg arrachera',
  importe: 1500.5,
  formaPago: 'Efectivo',
  observaciones: 'Sin grasa',
}

const FILA = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  negocio_id: NEGOCIO,
  folio: 12,
  fecha_hora: '2026-11-11T16:00:00+00:00',
  cliente_nombre: 'Ana López',
  cliente_telefono: '5550001111',
  tipo_entrega: 'domicilio',
  entrega_direccion: 'Calle 1 #23',
  entrega_zona: 'Centro',
  productos: '2 kg arrachera',
  importe: 1500.5,
  forma_pago: 'Efectivo',
  observaciones: 'Sin grasa',
  estado: 'pendiente',
}

const rpcDevuelve = (respuesta) => simulado.supabase.rpc.mockResolvedValue(respuesta)

beforeEach(() => vi.clearAllMocks())

describe('createPedido', () => {
  it('llama únicamente a rpc("crear_pedido") con los parámetros exactos de la función SQL', async () => {
    rpcDevuelve({ data: FILA, error: null })

    await createPedido(NEGOCIO, DATOS)

    expect(simulado.supabase.rpc).toHaveBeenCalledTimes(1)
    expect(simulado.supabase.rpc).toHaveBeenCalledWith('crear_pedido', {
      p_negocio_id: NEGOCIO,
      p_cliente_nombre: 'Ana López',
      p_cliente_telefono: '5550001111',
      p_tipo_entrega: 'domicilio',
      p_entrega_dir: 'Calle 1 #23',
      p_entrega_zona: 'Centro',
      p_productos: '2 kg arrachera',
      p_importe: 1500.5,
      p_forma_pago: 'Efectivo',
      p_observaciones: 'Sin grasa',
    })
    // Nunca se inserta directamente en la tabla pedidos.
    expect(simulado.supabase.from).not.toHaveBeenCalled()
  })

  it('el importe pendiente se envía como null', async () => {
    rpcDevuelve({ data: { ...FILA, importe: null }, error: null })
    await createPedido(NEGOCIO, { ...DATOS, importe: null })
    expect(simulado.supabase.rpc.mock.calls[0][1].p_importe).toBeNull()
  })

  it('devuelve el pedido creado (folio y fecha del servidor) en formato camelCase', async () => {
    rpcDevuelve({ data: FILA, error: null })
    expect(await createPedido(NEGOCIO, DATOS)).toEqual({
      data: mapearDesdeSQL(FILA),
      error: null,
      incierto: false,
    })
  })

  it('acepta la fila también si llega dentro de un arreglo', async () => {
    rpcDevuelve({ data: [FILA], error: null })
    expect((await createPedido(NEGOCIO, DATOS)).data.folio).toBe(12)
  })

  it('sin carnicería no llama a la RPC', async () => {
    expect(await createPedido(null, DATOS)).toEqual({
      data: null,
      error: MENSAJES_GUARDADO.sinNegocio,
      incierto: false,
    })
    expect(simulado.supabase.rpc).not.toHaveBeenCalled()
  })

  it('respuesta vacía: no confirma y marca el resultado como incierto', async () => {
    rpcDevuelve({ data: null, error: null })
    expect(await createPedido(NEGOCIO, DATOS)).toEqual({
      data: null,
      error: MENSAJES_GUARDADO.sinConfirmacion,
      incierto: true,
    })
  })

  it('una fila de otra carnicería nunca se acepta', async () => {
    rpcDevuelve({ data: { ...FILA, negocio_id: 'otro-negocio' }, error: null })
    const r = await createPedido(NEGOCIO, DATOS)
    expect(r.data).toBeNull()
    expect(r.error).toBe(MENSAJES_GUARDADO.sinConfirmacion)
  })

  it('si la RPC lanza por un fallo de red, no lanza y lo marca como incierto', async () => {
    simulado.supabase.rpc.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(createPedido(NEGOCIO, DATOS)).resolves.toEqual({
      data: null,
      error: MENSAJES_GUARDADO.conexion,
      incierto: true,
    })
  })
})

describe('clasificarErrorGuardado — errores conocidos de crear_pedido', () => {
  const datos = (texto) => ({ code: '22023', message: `DATOS_INVALIDOS: ${texto}` })

  it.each([
    [datos('el nombre del cliente es obligatorio'), MENSAJES_VALIDACION.clienteNombre, false],
    [datos('el tipo de entrega debe ser domicilio o tienda'), MENSAJES_VALIDACION.tipoEntrega, false],
    [datos('la dirección es obligatoria para pedidos a domicilio'), MENSAJES_VALIDACION.direccion, false],
    [datos('la zona es obligatoria para pedidos a domicilio'), MENSAJES_VALIDACION.zona, false],
    [datos('los productos y cantidades son obligatorios'), MENSAJES_VALIDACION.productos, false],
    [datos('la forma de pago es obligatoria'), MENSAJES_VALIDACION.formaPago, false],
    [datos('el importe debe ser mayor que cero o quedar vacío'), MENSAJES_VALIDACION.importe, false],
    [datos('algo nuevo que la app no conoce'), MENSAJES_GUARDADO.datos, false],
    [
      { code: '42501', message: 'ACCESO_DENEGADO: el empleado no pertenece al negocio indicado' },
      MENSAJES_GUARDADO.accesoDenegado,
      false,
    ],
    [{ code: '42501', message: 'NO_AUTENTICADO: se requiere una sesión activa' }, MENSAJES_GUARDADO.sesion, false],
    [{ code: 'PGRST303', message: 'JWT expired' }, MENSAJES_GUARDADO.sesion, false],
    [{ code: '42501', message: 'permission denied for function crear_pedido' }, MENSAJES_GUARDADO.permiso, false],
    [{ code: 'PGRST202', message: 'Could not find the function public.crear_pedido' }, MENSAJES_GUARDADO.configuracion, false],
    [{ code: 'P0002', message: 'NEGOCIO_NO_ENCONTRADO: el negocio indicado no existe' }, MENSAJES_GUARDADO.configuracion, false],
    [{ code: '23505', message: 'duplicate key value violates unique constraint' }, MENSAJES_GUARDADO.folio, false],
    [{ code: '23514', message: 'new row violates check constraint "pedidos_importe_check"' }, MENSAJES_GUARDADO.datos, false],
    [{ code: '', message: 'TypeError: Failed to fetch' }, MENSAJES_GUARDADO.conexion, true],
    [{ status: 504, message: 'Gateway Timeout' }, MENSAJES_GUARDADO.sinConfirmacion, true],
    [{ code: 'XX000', message: 'internal error' }, MENSAJES_GUARDADO.generico, false],
    [null, MENSAJES_GUARDADO.generico, false],
  ])('%o', (error, mensaje, incierto) => {
    expect(clasificarErrorGuardado(error)).toEqual({ mensaje, incierto })
  })
})

describe('Seguridad: ningún mensaje del servidor llega al empleado', () => {
  const PERMITIDOS = new Set([...Object.values(MENSAJES_GUARDADO), ...Object.values(MENSAJES_VALIDACION)])

  it('para cualquier error, el mensaje es siempre uno definido por la aplicación', () => {
    const error = fc.record(
      {
        code: fc.oneof(
          fc.constantFrom('22023', '42501', 'P0002', 'PGRST202', 'PGRST303', '23505', '23514', ''),
          fc.string(),
        ),
        message: fc.oneof(
          fc.string(),
          fc.string().map((s) => `DATOS_INVALIDOS: ${s}`),
          fc.string().map((s) => `ACCESO_DENEGADO: ${s}`),
        ),
        status: fc.oneof(fc.constant(undefined), fc.integer({ min: 0, max: 599 })),
        details: fc.string(),
        hint: fc.string(),
      },
      { requiredKeys: [] },
    )

    fc.assert(
      fc.property(error, (e) => {
        expect(PERMITIDOS.has(clasificarErrorGuardado(e).mensaje)).toBe(true)
      }),
      { numRuns: 200 },
    )
  })

  it('createPedido nunca devuelve el texto crudo del error', async () => {
    const crudo = 'DATOS_INVALIDOS: detalle interno tabla public.pedidos columna x'
    rpcDevuelve({ data: null, error: { code: '22023', message: crudo } })
    const r = await createPedido(NEGOCIO, DATOS)
    expect(r.error).not.toContain('public.pedidos')
    expect(PERMITIDOS.has(r.error)).toBe(true)
  })
})
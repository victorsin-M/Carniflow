import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Supabase simulado: solo rpc y from (para comprobar que from NO se usa al editar).
const simulado = vi.hoisted(() => ({
  supabase: { rpc: vi.fn(), from: vi.fn() },
}))
vi.mock('./supabaseClient.js', () => ({ supabase: simulado.supabase }))

import {
  MENSAJES_EDICION,
  clasificarErrorEdicion,
  mapearDesdeSQL,
  updatePedido,
} from './pedidosService.js'
import { MENSAJES_VALIDACION } from '../utils/validacionPedido.js'

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const DATOS = {
  clienteNombre: '  Ana López ',
  clienteTelefono: '5550001111',
  tipoEntrega: 'domicilio',
  direccion: 'Calle 2 #45',
  zona: 'Norte',
  productos: '3 kg arrachera',
  importe: 1800.5,
  formaPago: 'Tarjeta',
  observaciones: 'Cambio de dirección',
}

const FILA = {
  id: ID,
  negocio_id: '11111111-1111-4111-8111-111111111111',
  folio: 1,
  fecha_hora: '2026-11-11T16:00:00+00:00',
  cliente_nombre: 'Ana López',
  cliente_telefono: '5550001111',
  tipo_entrega: 'domicilio',
  entrega_direccion: 'Calle 2 #45',
  entrega_zona: 'Norte',
  productos: '3 kg arrachera',
  importe: 1800.5,
  forma_pago: 'Tarjeta',
  observaciones: 'Cambio de dirección',
  estado: 'pendiente',
}

// Parámetros exactos de public.editar_pedido (migración 003).
const PARAMETROS_RPC = [
  'p_pedido_id',
  'p_cliente_nombre',
  'p_cliente_telefono',
  'p_tipo_entrega',
  'p_entrega_dir',
  'p_entrega_zona',
  'p_productos',
  'p_importe',
  'p_forma_pago',
  'p_observaciones',
].sort()

const rpcDevuelve = (respuesta) => simulado.supabase.rpc.mockResolvedValue(respuesta)

beforeEach(() => vi.clearAllMocks())

describe('updatePedido — llamada a la RPC', () => {
  it('llama únicamente a rpc("editar_pedido") con los parámetros exactos de la función SQL', async () => {
    rpcDevuelve({ data: FILA, error: null })

    await updatePedido(ID, DATOS)

    expect(simulado.supabase.rpc).toHaveBeenCalledTimes(1)
    expect(simulado.supabase.rpc).toHaveBeenCalledWith('editar_pedido', {
      p_pedido_id: ID,
      p_cliente_nombre: 'Ana López',
      p_cliente_telefono: '5550001111',
      p_tipo_entrega: 'domicilio',
      p_entrega_dir: 'Calle 2 #45',
      p_entrega_zona: 'Norte',
      p_productos: '3 kg arrachera',
      p_importe: 1800.5,
      p_forma_pago: 'Tarjeta',
      p_observaciones: 'Cambio de dirección',
    })
    // Nunca se actualiza la tabla directamente.
    expect(simulado.supabase.from).not.toHaveBeenCalled()
  })

  it('no envía negocio_id, folio, fecha_hora ni estado aunque vengan en los datos', async () => {
    rpcDevuelve({ data: FILA, error: null })

    await updatePedido(ID, {
      ...DATOS,
      negocioId: 'otro-negocio',
      negocio_id: 'otro-negocio',
      folio: 999,
      fechaHora: '2000-01-01T00:00:00Z',
      estado: 'preparado',
      id: 'otro-id',
    })

    const enviados = simulado.supabase.rpc.mock.calls[0][1]
    expect(Object.keys(enviados).sort()).toEqual(PARAMETROS_RPC)
    expect(enviados.p_pedido_id).toBe(ID)
  })

  it('el importe pendiente se envía como null', async () => {
    rpcDevuelve({ data: { ...FILA, importe: null }, error: null })
    await updatePedido(ID, { ...DATOS, importe: null })
    expect(simulado.supabase.rpc.mock.calls[0][1].p_importe).toBeNull()
  })

  it('sin id no llama a la RPC', async () => {
    expect(await updatePedido(null, DATOS)).toEqual({
      data: null,
      error: MENSAJES_EDICION.sinPedido,
      incierto: false,
      desactualizado: false,
    })
    expect(simulado.supabase.rpc).not.toHaveBeenCalled()
  })
})

describe('updatePedido — respuesta', () => {
  it('devuelve el pedido actualizado con el mapeo existente', async () => {
    rpcDevuelve({ data: FILA, error: null })
    expect(await updatePedido(ID, DATOS)).toEqual({
      data: mapearDesdeSQL(FILA),
      error: null,
      incierto: false,
      desactualizado: false,
    })
  })

  it('acepta la fila también si llega dentro de un arreglo', async () => {
    rpcDevuelve({ data: [FILA], error: null })
    expect((await updatePedido(ID, DATOS)).data.id).toBe(ID)
  })

  it('respuesta vacía: no confirma y marca el resultado como incierto', async () => {
    rpcDevuelve({ data: null, error: null })
    expect(await updatePedido(ID, DATOS)).toEqual({
      data: null,
      error: MENSAJES_EDICION.sinConfirmacion,
      incierto: true,
      desactualizado: false,
    })
  })

  it('una fila con otro id nunca se acepta', async () => {
    rpcDevuelve({ data: { ...FILA, id: 'otro-id' }, error: null })
    const r = await updatePedido(ID, DATOS)
    expect(r.data).toBeNull()
    expect(r.error).toBe(MENSAJES_EDICION.sinConfirmacion)
  })

  it('si la RPC lanza por un fallo de red, no lanza y lo marca como incierto', async () => {
    simulado.supabase.rpc.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(updatePedido(ID, DATOS)).resolves.toEqual({
      data: null,
      error: MENSAJES_EDICION.conexion,
      incierto: true,
      desactualizado: false,
    })
  })
})

describe('updatePedido — errores de editar_pedido', () => {
  const datos = (texto) => ({ code: '22023', message: `DATOS_INVALIDOS: ${texto}` })

  it.each([
    [
      'CF001 pedido inexistente o de otra carnicería',
      { code: 'CF001', message: 'PEDIDO_NO_ENCONTRADO: el pedido no existe o no pertenece a tu carnicería' },
      MENSAJES_EDICION.noEncontrado, false, true,
    ],
    [
      'CF002 pedido ya no pendiente',
      { code: 'CF002', message: 'PEDIDO_NO_EDITABLE: solo se pueden editar pedidos pendientes' },
      MENSAJES_EDICION.noEditable, false, true,
    ],
    [
      'CF002 pedido cambiado durante la edición',
      { code: 'CF002', message: 'PEDIDO_NO_EDITABLE: el pedido cambió durante la edición' },
      MENSAJES_EDICION.noEditable, false, true,
    ],
    ['id con formato inválido (22P02)', { code: '22P02', message: 'invalid input syntax for type uuid' },
      MENSAJES_EDICION.noEncontrado, false, true],
    ['nombre vacío', datos('el nombre del cliente es obligatorio'), MENSAJES_VALIDACION.clienteNombre, false, false],
    ['tipo de entrega', datos('el tipo de entrega debe ser domicilio o tienda'), MENSAJES_VALIDACION.tipoEntrega, false, false],
    ['dirección', datos('la dirección es obligatoria para pedidos a domicilio'), MENSAJES_VALIDACION.direccion, false, false],
    ['zona', datos('la zona es obligatoria para pedidos a domicilio'), MENSAJES_VALIDACION.zona, false, false],
    ['productos', datos('los productos y cantidades son obligatorios'), MENSAJES_VALIDACION.productos, false, false],
    ['forma de pago', datos('la forma de pago debe ser Efectivo, Tarjeta o Transferencia'), MENSAJES_VALIDACION.formaPago, false, false],
    ['importe fuera de rango', datos('el importe debe ser mayor que cero y como máximo 9999999.99, o quedar vacío'), MENSAJES_VALIDACION.importe, false, false],
    ['importe con 3 decimales', datos('el importe admite como máximo 2 decimales'), MENSAJES_VALIDACION.importeFormato, false, false],
    ['dato no reconocido', datos('algo nuevo'), MENSAJES_EDICION.datos, false, false],
    ['sin carnicería', { code: '42501', message: 'ACCESO_DENEGADO: el empleado no pertenece a ninguna carnicería' },
      MENSAJES_EDICION.accesoDenegado, false, false],
    ['sin sesión', { code: '42501', message: 'NO_AUTENTICADO: se requiere una sesión activa' }, MENSAJES_EDICION.sesion, false, false],
    ['token expirado', { code: 'PGRST303', message: 'JWT expired' }, MENSAJES_EDICION.sesion, false, false],
    ['sin permiso de ejecución', { code: '42501', message: 'permission denied for function editar_pedido' },
      MENSAJES_EDICION.permiso, false, false],
    ['función no expuesta', { code: 'PGRST202', message: 'Could not find the function public.editar_pedido' },
      MENSAJES_EDICION.configuracion, false, false],
    ['5xx sin código', { status: 504, message: 'Gateway Timeout' }, MENSAJES_EDICION.sinConfirmacion, true, false],
    ['error desconocido', { code: 'XX000', message: 'internal error' }, MENSAJES_EDICION.generico, false, false],
  ])('%s', async (_caso, error, mensaje, incierto, desactualizado) => {
    rpcDevuelve({ data: null, error })
    expect(await updatePedido(ID, DATOS)).toEqual({ data: null, error: mensaje, incierto, desactualizado })
  })

  it('un 23505 no se presenta como error de folio al editar', () => {
    expect(clasificarErrorEdicion({ code: '23505', message: 'duplicate key' }).mensaje).toBe(
      MENSAJES_EDICION.generico,
    )
  })
})

describe('Seguridad: ningún mensaje del servidor llega al empleado al editar', () => {
  const PERMITIDOS = new Set([
    ...Object.values(MENSAJES_EDICION),
    ...Object.values(MENSAJES_VALIDACION),
  ])

  it('para cualquier error, el mensaje es siempre uno definido por la aplicación', () => {
    const error = fc.record(
      {
        code: fc.oneof(
          fc.constantFrom('CF001', 'CF002', '22023', '22P02', '42501', 'P0002', 'PGRST202', 'PGRST303', '23505', ''),
          fc.string(),
        ),
        message: fc.oneof(
          fc.string(),
          fc.string().map((s) => `DATOS_INVALIDOS: ${s}`),
          fc.string().map((s) => `PEDIDO_NO_ENCONTRADO: ${s}`),
          fc.string().map((s) => `PEDIDO_NO_EDITABLE: ${s}`),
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
        expect(PERMITIDOS.has(clasificarErrorEdicion(e).mensaje)).toBe(true)
      }),
      { numRuns: 200 },
    )
  })

  it('updatePedido nunca devuelve el texto crudo del error', async () => {
    const crudo = 'PEDIDO_NO_ENCONTRADO: detalle interno de public.pedidos y negocio 1234'
    rpcDevuelve({ data: null, error: { code: 'CF001', message: crudo } })
    const r = await updatePedido(ID, DATOS)
    expect(r.error).not.toContain('public.pedidos')
    expect(r.error).not.toContain('1234')
    expect(PERMITIDOS.has(r.error)).toBe(true)
  })
})
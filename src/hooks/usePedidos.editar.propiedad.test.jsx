import { act, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Propiedad 13: inmutabilidad de metadatos al editar (Requisito 7.4).
// Hook y servicio reales (updatePedido, mapearDesdeSQL); solo se simulan la sesión, la
// carga de la lista y el cliente de Supabase. La RPC `editar_pedido` se simula con la
// semántica de la función SQL: solo escribe los 9 campos de datos que recibe y devuelve
// la fila completa; id, folio, fecha_hora, estado y negocio_id no son parámetros.
const simulado = vi.hoisted(() => ({
  auth: { empleado: { id: 'usuario-1' }, sesionActiva: true },
  obtenerNegocioDelEmpleado: vi.fn(),
  getPedidos: vi.fn(),
  rpc: vi.fn(),
}))

vi.mock('./useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../services/supabaseClient.js', () => ({ supabase: { rpc: simulado.rpc } }))
vi.mock('../services/pedidosService.js', async (importarOriginal) => ({
  ...(await importarOriginal()),
  obtenerNegocioDelEmpleado: simulado.obtenerNegocioDelEmpleado,
  getPedidos: simulado.getPedidos,
  suscribirPedidos: () => () => Promise.resolve(),
}))

import { usePedidos } from './usePedidos.js'

const NEGOCIO = '11111111-1111-4111-8111-111111111111'
const MIN = Date.UTC(2020, 0, 1)
const MAX = Date.UTC(2035, 0, 1)

const PARAMETROS_PERMITIDOS = [
  'p_cliente_nombre',
  'p_cliente_telefono',
  'p_entrega_dir',
  'p_entrega_zona',
  'p_forma_pago',
  'p_importe',
  'p_observaciones',
  'p_pedido_id',
  'p_productos',
  'p_tipo_entrega',
]

const aFila = (p) => ({
  id: p.id,
  negocio_id: NEGOCIO,
  folio: p.folio,
  fecha_hora: p.fechaHora,
  cliente_nombre: p.cliente.nombre,
  cliente_telefono: p.cliente.telefono,
  tipo_entrega: p.tipoEntrega,
  entrega_direccion: p.entrega.direccion,
  entrega_zona: p.entrega.zona,
  productos: p.productos,
  importe: p.importe,
  forma_pago: p.formaPago,
  observaciones: p.observaciones,
  estado: p.estado,
})

// Generadores: pedidos pendientes (solo esos se pueden editar) y datos de edición
// arbitrarios que además intentan colar los metadatos como claves extra.
const pedidoArb = fc.record({
  id: fc.uuid(),
  negocioId: fc.constant(NEGOCIO),
  folio: fc.integer({ min: 1, max: 9_999_999 }),
  fechaHora: fc.integer({ min: MIN, max: MAX }).map((ms) => new Date(ms).toISOString()),
  cliente: fc.record({ nombre: fc.string({ minLength: 1, maxLength: 30 }), telefono: fc.string({ maxLength: 15 }) }),
  tipoEntrega: fc.constantFrom('domicilio', 'tienda'),
  entrega: fc.record({ direccion: fc.string({ maxLength: 30 }), zona: fc.string({ maxLength: 20 }) }),
  productos: fc.string({ minLength: 1, maxLength: 40 }),
  importe: fc.oneof(fc.constant(null), fc.double({ min: 0.01, max: 1_000_000, noNaN: true, noDefaultInfinity: true })),
  formaPago: fc.constantFrom('Efectivo', 'Tarjeta', 'Transferencia'),
  observaciones: fc.string({ maxLength: 40 }),
  estado: fc.constant('pendiente'),
})

const listaArb = fc.uniqueArray(pedidoArb, { minLength: 1, maxLength: 4, selector: (p) => p.id })

const datosArb = fc
  .tuple(
    fc.record({
      clienteNombre: fc.string({ minLength: 1, maxLength: 40 }),
      clienteTelefono: fc.string({ maxLength: 15 }),
      tipoEntrega: fc.constantFrom('domicilio', 'tienda'),
      direccion: fc.string({ maxLength: 40 }),
      zona: fc.string({ maxLength: 20 }),
      productos: fc.string({ minLength: 1, maxLength: 60 }),
      importe: fc.oneof(fc.constant(null), fc.double({ min: 0.01, max: 1_000_000, noNaN: true, noDefaultInfinity: true })),
      formaPago: fc.constantFrom('Efectivo', 'Tarjeta', 'Transferencia'),
      observaciones: fc.string({ maxLength: 60 }),
    }),
    fc.record({
      id: fc.string(),
      folio: fc.integer(),
      fechaHora: fc.string(),
      estado: fc.constantFrom('pendiente', 'preparado', 'cancelado'),
      negocioId: fc.string(),
      negocio_id: fc.string(),
      p_estado: fc.string(),
    }),
  )
  .map(([datos, extras]) => ({ ...extras, ...datos }))

beforeEach(() => {
  vi.clearAllMocks()
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: NEGOCIO, error: null })
})

describe('Propiedad 13: inmutabilidad de metadatos al editar', () => {
  /**
   * **Validates: Requirements 7.4**
   */
  it('para pedidos y datos de edición arbitrarios, id, folio, fechaHora, estado y negocioId no cambian (100 casos)', async () => {
    await fc.assert(
      fc.asyncProperty(listaArb, fc.nat(), datosArb, async (lista, indice, datos) => {
        vi.clearAllMocks()
        const objetivo = lista[indice % lista.length]
        const filas = new Map(lista.map((p) => [p.id, aFila(p)]))
        simulado.getPedidos.mockResolvedValue({ data: lista, error: null })
        simulado.rpc.mockImplementation(async (nombre, params) => {
          if (nombre !== 'editar_pedido') return { data: null, error: { message: 'rpc inesperada' } }
          const actual = filas.get(params.p_pedido_id)
          const nueva = {
            ...actual,
            cliente_nombre: params.p_cliente_nombre,
            cliente_telefono: params.p_cliente_telefono,
            tipo_entrega: params.p_tipo_entrega,
            entrega_direccion: params.p_entrega_dir,
            entrega_zona: params.p_entrega_zona,
            productos: params.p_productos,
            importe: params.p_importe,
            forma_pago: params.p_forma_pago,
            observaciones: params.p_observaciones,
          }
          filas.set(nueva.id, nueva)
          return { data: nueva, error: null }
        })

        const { result, unmount } = renderHook(() => usePedidos())
        await waitFor(() => expect(result.current.cargando).toBe(false))

        let respuesta
        await act(async () => {
          respuesta = await result.current.editarPedido(objetivo.id, datos)
        })

        // Solo viaja el id del pedido y los 9 campos de datos, nunca los metadatos.
        expect(simulado.rpc).toHaveBeenCalledTimes(1)
        expect(Object.keys(simulado.rpc.mock.calls[0][1]).sort()).toEqual(PARAMETROS_PERMITIDOS)
        expect(simulado.rpc.mock.calls[0][1].p_pedido_id).toBe(objetivo.id)

        // Los metadatos del pedido editado se conservan, en la respuesta y en la lista.
        expect(respuesta.ok).toBe(true)
        const enLista = result.current.pedidos.find((p) => p.id === objetivo.id)
        for (const p of [respuesta.pedido, enLista]) {
          expect(p.id).toBe(objetivo.id)
          expect(p.folio).toBe(objetivo.folio)
          expect(p.fechaHora).toBe(objetivo.fechaHora)
          expect(p.estado).toBe(objetivo.estado)
          expect(p.negocioId).toBe(objetivo.negocioId)
        }

        // Los datos sí cambian (normalizados como lo hace el servicio) y el resto de la lista no.
        expect(enLista.cliente.nombre).toBe(datos.clienteNombre.trim())
        expect(enLista.productos).toBe(datos.productos.trim())
        expect(enLista.tipoEntrega).toBe(datos.tipoEntrega)
        expect(enLista.importe).toBe(datos.importe)
        expect(result.current.pedidos.map((p) => p.id)).toEqual(lista.map((p) => p.id))
        result.current.pedidos.forEach((p, i) => {
          if (p.id !== objetivo.id) expect(p).toEqual(lista[i])
        })
        unmount()
      }),
      { numRuns: 100 },
    )
  }, 120_000)
})

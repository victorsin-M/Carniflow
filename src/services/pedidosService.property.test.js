import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'

// mapearDesdeSQL es pura; se simula el cliente solo para no crear uno real.
vi.mock('./supabaseClient.js', () => ({ supabase: {} }))

import { mapearDesdeSQL } from './pedidosService.js'

const MIN = Date.UTC(2020, 0, 1)
const MAX = Date.UTC(2035, 0, 1)

const importePositivo = fc.double({ min: 0.01, max: 1_000_000, noNaN: true, noDefaultInfinity: true })

const filaSQL = fc.record({
  id: fc.uuid(),
  negocio_id: fc.uuid(),
  folio: fc.integer({ min: 1, max: 9_999_999 }),
  fecha_hora: fc.integer({ min: MIN, max: MAX }).map((ms) => new Date(ms).toISOString()),
  cliente_nombre: fc.string({ minLength: 1 }),
  cliente_telefono: fc.string(),
  tipo_entrega: fc.constantFrom('domicilio', 'tienda'),
  entrega_direccion: fc.string(),
  entrega_zona: fc.string(),
  productos: fc.string({ minLength: 1 }),
  // PostgREST puede entregar NUMERIC como número o como texto; NULL = Importe_Pendiente.
  importe: fc.oneof(
    fc.constant(null),
    importePositivo,
    importePositivo.map((n) => String(n)),
  ),
  forma_pago: fc.string({ minLength: 1 }),
  observaciones: fc.string(),
  estado: fc.constantFrom('pendiente', 'preparado'),
})

const CLAVES_PEDIDO = [
  'cliente', 'entrega', 'estado', 'fechaHora', 'folio', 'formaPago',
  'id', 'importe', 'negocioId', 'observaciones', 'productos', 'tipoEntrega',
].sort()

describe('Propiedad 14: mapeo de filas de PostgreSQL sin pérdida (Requisito 9.6)', () => {
  it('conserva todos los campos y tipos de cualquier fila válida', () => {
    fc.assert(
      fc.property(filaSQL, (row) => {
        const p = mapearDesdeSQL(row)

        expect(Object.keys(p).sort()).toEqual(CLAVES_PEDIDO)
        expect(p.id).toBe(row.id)
        expect(p.negocioId).toBe(row.negocio_id)
        expect(p.folio).toBe(row.folio)
        expect(p.fechaHora).toBe(row.fecha_hora)
        expect(Number.isNaN(Date.parse(p.fechaHora))).toBe(false)
        expect(p.cliente).toEqual({ nombre: row.cliente_nombre, telefono: row.cliente_telefono })
        expect(p.tipoEntrega).toBe(row.tipo_entrega)
        expect(p.entrega).toEqual({ direccion: row.entrega_direccion, zona: row.entrega_zona })
        expect(p.productos).toBe(row.productos)
        expect(p.formaPago).toBe(row.forma_pago)
        expect(p.observaciones).toBe(row.observaciones)
        expect(p.estado).toBe(row.estado)

        if (row.importe === null) {
          expect(p.importe).toBeNull()
        } else {
          expect(typeof p.importe).toBe('number')
          expect(p.importe).toBe(Number(row.importe))
          expect(p.importe).toBeGreaterThan(0)
        }
      }),
      { numRuns: 100 },
    )
  })

  it('no modifica la fila original', () => {
    fc.assert(
      fc.property(filaSQL, (row) => {
        const copia = structuredClone(row)
        mapearDesdeSQL(row)
        expect(row).toEqual(copia)
      }),
      { numRuns: 100 },
    )
  })
})
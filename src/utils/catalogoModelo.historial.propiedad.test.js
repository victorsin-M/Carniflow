import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import {
  crearEstadoInicial,
  crearProducto,
  cambiarPrecioProducto,
  cambiarEstadoProducto,
  consultarHistorial,
  ordenarHistorial,
  ESTADO_ACTIVO,
  ESTADO_INACTIVO,
} from './catalogoModelo.js'
import { centavosDePrecio } from './precio.js'

const ADMIN = { id: 'u-admin', negocioId: 'n1', rol: 'administrador' }
const EMPLEADO = { id: 'u-emp', negocioId: 'n1', rol: 'empleado' }
const OTRO = { id: 'u-otro', negocioId: 'n2', rol: 'administrador' }

const aTexto = (c) => `${c / 100n}.${String(c % 100n).padStart(2, '0')}`

const centavosArb = fc.bigInt({ min: 1n, max: 99999999n })
const precioInvalidoArb = fc.constantFrom('', 'abc', '-1.00', '1.234', '1,50', ' ', '1e3', null)
const actorArb = fc.constantFrom(EMPLEADO, OTRO, null)

const operacionArb = fc.oneof(
  { weight: 4, arbitrary: centavosArb.map((c) => ({ tipo: 'precio', c })) },
  { weight: 1, arbitrary: precioInvalidoArb.map((p) => ({ tipo: 'invalido', p })) },
  { weight: 1, arbitrary: fc.constant({ tipo: 'igual' }) },
  { weight: 1, arbitrary: fc.constant({ tipo: 'desactivar' }) },
  { weight: 1, arbitrary: fc.constant({ tipo: 'reactivar' }) },
  { weight: 2, arbitrary: fc.record({ tipo: fc.constant('intruso'), actor: actorArb, c: centavosArb }) },
)

const pasoArb = fc.record({ op: operacionArb, avance: fc.integer({ min: 0, max: 2 }) })

describe('Propiedad 8: el historial de precios preserva la cadena anterior/nuevo', () => {
  it('se cumple para secuencias arbitrarias de operaciones', () => {
    // **Validates: Requirements 12.9**
    fc.assert(
      fc.property(centavosArb, fc.array(pasoArb, { maxLength: 40 }), (cAlta, pasos) => {
        let ahora = 1
        let estado = crearEstadoInicial({
          categorias: [],
        })
        const alta = crearProducto(
          estado,
          ADMIN,
          { nombre: 'Lomo', unidadVenta: 'kilogramo', precio: aTexto(cAlta) },
          { ahora, id: 'p1' },
        )
        expect(alta.ok).toBe(true)
        estado = alta.estado
        let vigente = cAlta

        for (const { op, avance } of pasos) {
          ahora += avance
          const antes = estado
          let r
          let esperadoOk = false
          if (op.tipo === 'precio') {
            const activo = estado.productos[0].estado === ESTADO_ACTIVO
            r = cambiarPrecioProducto(estado, ADMIN, 'p1', aTexto(op.c), { ahora })
            esperadoOk = activo && op.c !== vigente
            if (esperadoOk) vigente = op.c
          } else if (op.tipo === 'invalido') {
            r = cambiarPrecioProducto(estado, ADMIN, 'p1', op.p, { ahora })
          } else if (op.tipo === 'igual') {
            r = cambiarPrecioProducto(estado, ADMIN, 'p1', aTexto(vigente), { ahora })
          } else if (op.tipo === 'desactivar') {
            r = cambiarEstadoProducto(estado, ADMIN, 'p1', ESTADO_INACTIVO, { ahora })
            expect(r.ok).toBe(true)
          } else if (op.tipo === 'reactivar') {
            r = cambiarEstadoProducto(estado, ADMIN, 'p1', ESTADO_ACTIVO, { ahora })
            expect(r.ok).toBe(true)
          } else {
            r = cambiarPrecioProducto(estado, op.actor, 'p1', aTexto(op.c), { ahora })
            expect(r.ok).toBe(false)
          }

          if (op.tipo === 'precio') expect(r.ok).toBe(esperadoOk)
          if (op.tipo === 'invalido' || op.tipo === 'igual') expect(r.ok).toBe(false)

          if (!r.ok) {
            // Rechazo: ni registros ni vigente cambian
            expect(r.estado).toBe(antes)
            expect(r.estado.registros).toHaveLength(antes.registros.length)
          }
          if (op.tipo === 'desactivar' || op.tipo === 'reactivar') {
            expect(r.estado.registros).toHaveLength(antes.registros.length)
          }
          estado = r.estado
          expect(centavosDePrecio(estado.productos[0].precioVigente)).toBe(vigente)
        }

        // Cadena en orden de secuencia (criterio definitivo de orden)
        const cronologico = [...estado.registros].sort((a, b) => a.secuencia - b.secuencia)
        expect(cronologico[0].precioAnterior).toBeNull()
        expect(centavosDePrecio(cronologico[0].precioNuevo)).toBe(cAlta)
        for (let i = 1; i < cronologico.length; i++) {
          expect(cronologico[i].precioAnterior).toBe(cronologico[i - 1].precioNuevo)
          expect(centavosDePrecio(cronologico[i].precioAnterior)).not.toBe(
            centavosDePrecio(cronologico[i].precioNuevo),
          )
        }
        const ultimo = cronologico[cronologico.length - 1]
        expect(centavosDePrecio(ultimo.precioNuevo)).toBe(vigente)
        expect(ultimo.precioNuevo).toBe(estado.productos[0].precioVigente)

        // Consulta: más reciente primero, ordenada por secuencia descendente
        const h = consultarHistorial(estado, ADMIN, 'p1')
        expect(h.ok).toBe(true)
        expect(h.registros.map((x) => x.secuencia)).toEqual(cronologico.map((x) => x.secuencia).reverse())
        for (let i = 0; i < h.registros.length - 1; i++) {
          expect(h.registros[i].precioAnterior).toBe(h.registros[i + 1].precioNuevo)
        }
        expect(h.registros[h.registros.length - 1].precioAnterior).toBeNull()
        const barajado = [...estado.registros].reverse()
        expect(ordenarHistorial(barajado)).toEqual(h.registros)
        expect(ordenarHistorial(h.registros)).toEqual(h.registros)

        // Sin float: todo precio es texto canónico y convertible a centavos BigInt
        for (const x of estado.registros) {
          expect(typeof x.precioNuevo).toBe('string')
          expect(typeof centavosDePrecio(x.precioNuevo)).toBe('bigint')
          if (x.precioAnterior !== null) expect(typeof centavosDePrecio(x.precioAnterior)).toBe('bigint')
        }
      }),
      { numRuns: 200 },
    )
  })
})

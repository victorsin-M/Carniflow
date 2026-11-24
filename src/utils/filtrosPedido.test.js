import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  FILTRO_TODOS,
  FILTROS_ESTADO,
  esFiltroEstadoValido,
  filtrarPorEstado,
} from './filtrosPedido.js'

const pedido = (id, estado) => ({
  id,
  folio: Number(id.replace(/\D/g, '')) || 1,
  cliente: { nombre: `Cliente ${id}`, telefono: '' },
  estado,
})

// Lista de ejemplo en el orden de la tabla (más reciente primero), con estados intercalados.
const P5 = pedido('p5', 'pendiente')
const P4 = pedido('p4', 'preparado')
const P3 = pedido('p3', 'pendiente')
const P2 = pedido('p2', 'preparado')
const P1 = pedido('p1', 'pendiente')
const LISTA = [P5, P4, P3, P2, P1]

const INVALIDOS = [
  undefined,
  null,
  'todos',
  'Todos',
  'Pendiente',
  'PREPARADO',
  'pendientes',
  'preparados',
  ' pendiente',
  'preparado ',
  0,
  false,
  {},
  [],
  ['pendiente'],
]

/** Congela la lista y cada pedido (en profundidad) para detectar cualquier mutación. */
function congelar(valor) {
  if (valor && typeof valor === 'object' && !Object.isFrozen(valor)) {
    Object.values(valor).forEach(congelar)
    Object.freeze(valor)
  }
  return valor
}

describe('valores del filtro de estado', () => {
  it('solo hay tres valores válidos: "" (Todos), "pendiente" y "preparado", en ese orden', () => {
    expect(FILTRO_TODOS).toBe('')
    expect([...FILTROS_ESTADO]).toEqual(['', 'pendiente', 'preparado'])
  })

  it('la lista de valores no se puede modificar', () => {
    expect(Object.isFrozen(FILTROS_ESTADO)).toBe(true)
    expect(() => FILTROS_ESTADO.push('otro')).toThrow()
  })

  it.each(['', 'pendiente', 'preparado'])('%j es válido', (filtro) => {
    expect(esFiltroEstadoValido(filtro)).toBe(true)
  })

  it.each(INVALIDOS.map((v) => [v]))('%j no es válido', (filtro) => {
    expect(esFiltroEstadoValido(filtro)).toBe(false)
  })
})

describe('filtrarPorEstado: ejemplos', () => {
  it('Todos devuelve la misma lista, sin copiarla', () => {
    const resultado = filtrarPorEstado(LISTA, '')
    expect(resultado).toBe(LISTA)
    expect(resultado).toEqual([P5, P4, P3, P2, P1])
  })

  it('Pendientes devuelve solo los pendientes, en el orden original', () => {
    expect(filtrarPorEstado(LISTA, 'pendiente')).toEqual([P5, P3, P1])
  })

  it('Preparados devuelve solo los preparados, en el orden original', () => {
    expect(filtrarPorEstado(LISTA, 'preparado')).toEqual([P4, P2])
  })

  it('devuelve los mismos objetos de pedido, no copias', () => {
    const resultado = filtrarPorEstado(LISTA, 'pendiente')
    expect(resultado[0]).toBe(P5)
    expect(resultado[1]).toBe(P3)
    expect(resultado[2]).toBe(P1)
  })

  it('con un estado filtrado devuelve un arreglo nuevo, aunque coincidan todos', () => {
    const soloPendientes = [P5, P3, P1]
    const resultado = filtrarPorEstado(soloPendientes, 'pendiente')
    expect(resultado).not.toBe(soloPendientes)
    expect(resultado).toEqual(soloPendientes)
  })

  it('si ningún pedido cumple el filtro devuelve una lista vacía', () => {
    expect(filtrarPorEstado([P5, P3, P1], 'preparado')).toEqual([])
    expect(filtrarPorEstado([P4, P2], 'pendiente')).toEqual([])
  })

  it.each(['', 'pendiente', 'preparado'])('una lista vacía con el filtro %j devuelve una lista vacía', (filtro) => {
    expect(filtrarPorEstado([], filtro)).toEqual([])
  })

  it('pedidos con un estado desconocido o sin estado solo aparecen con Todos', () => {
    const raro = { id: 'x', estado: 'cancelado' }
    const sinEstado = { id: 'y' }
    const lista = [P5, raro, sinEstado, null, P4]
    expect(filtrarPorEstado(lista, '')).toBe(lista)
    expect(filtrarPorEstado(lista, 'pendiente')).toEqual([P5])
    expect(filtrarPorEstado(lista, 'preparado')).toEqual([P4])
  })

  it('no muta la lista ni los pedidos (lista y pedidos congelados)', () => {
    const lista = congelar([pedido('p2', 'preparado'), pedido('p1', 'pendiente')])
    const antes = JSON.stringify(lista)
    for (const filtro of FILTROS_ESTADO) filtrarPorEstado(lista, filtro)
    expect(JSON.stringify(lista)).toBe(antes)
  })
})

describe('filtrarPorEstado: filtros inválidos (se comportan como Todos)', () => {
  it.each(INVALIDOS.map((v) => [v]))('con %j devuelve la misma lista completa', (filtro) => {
    const resultado = filtrarPorEstado(LISTA, filtro)
    expect(resultado).toBe(LISTA)
  })

  it('sin filtro (argumento omitido) devuelve la lista completa', () => {
    expect(filtrarPorEstado(LISTA)).toBe(LISTA)
  })
})

describe('filtrarPorEstado: entrada que no es un arreglo', () => {
  it.each([undefined, null, {}, 'pendiente', 3])('%j → []', (entrada) => {
    expect(filtrarPorEstado(entrada, 'pendiente')).toEqual([])
    expect(filtrarPorEstado(entrada, '')).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Propiedades (Propiedad 9 del diseño, restringida al filtro de estado)
// ---------------------------------------------------------------------------

const ESTADOS = ['pendiente', 'preparado']

/** Listas de pedidos con id único (objetos distintos) y estado arbitrario. */
const listaPedidos = fc
  .uniqueArray(fc.integer({ min: 1, max: 9999 }), { maxLength: 30 })
  .chain((folios) =>
    fc.tuple(
      fc.constant(folios),
      fc.array(fc.constantFrom(...ESTADOS), { minLength: folios.length, maxLength: folios.length }),
    ),
  )
  .map(([folios, estados]) => folios.map((f, i) => pedido(`id-${f}`, estados[i])))

const filtroValido = fc.constantFrom(...FILTROS_ESTADO)
const filtroEstado = fc.constantFrom(...ESTADOS)
const filtroInvalido = fc.oneof(
  fc.constantFrom(...INVALIDOS),
  fc.string().filter((s) => !FILTROS_ESTADO.includes(s)),
)

const OPCIONES = { numRuns: 100 }

describe('filtrarPorEstado: propiedades (100 casos cada una)', () => {
  it('cada pedido devuelto cumple el filtro y no falta ninguno que lo cumpla', () => {
    fc.assert(
      fc.property(listaPedidos, filtroEstado, (pedidos, filtro) => {
        const resultado = filtrarPorEstado(pedidos, filtro)
        expect(resultado.every((p) => p.estado === filtro)).toBe(true)
        expect(resultado).toHaveLength(pedidos.filter((p) => p.estado === filtro).length)
      }),
      OPCIONES,
    )
  })

  it('el resultado es una subsecuencia de la lista: conserva el orden relativo original', () => {
    fc.assert(
      fc.property(listaPedidos, filtroValido, (pedidos, filtro) => {
        const indices = filtrarPorEstado(pedidos, filtro).map((p) => pedidos.indexOf(p))
        expect(indices.every((i) => i >= 0)).toBe(true)
        indices.forEach((indice, k) => {
          if (k > 0) expect(indice).toBeGreaterThan(indices[k - 1])
        })
      }),
      OPCIONES,
    )
  })

  it('Pendientes y Preparados juntos, ordenados por su posición, reconstruyen la lista original', () => {
    fc.assert(
      fc.property(listaPedidos, (pedidos) => {
        const unidos = [
          ...filtrarPorEstado(pedidos, 'pendiente'),
          ...filtrarPorEstado(pedidos, 'preparado'),
        ].sort((a, b) => pedidos.indexOf(a) - pedidos.indexOf(b))
        expect(unidos).toEqual(pedidos)
        expect(unidos.every((p, i) => p === pedidos[i])).toBe(true)
      }),
      OPCIONES,
    )
  })

  it('Todos y cualquier filtro inválido devuelven la misma lista', () => {
    fc.assert(
      fc.property(listaPedidos, filtroInvalido, (pedidos, invalido) => {
        expect(filtrarPorEstado(pedidos, FILTRO_TODOS)).toBe(pedidos)
        expect(filtrarPorEstado(pedidos, invalido)).toBe(pedidos)
      }),
      OPCIONES,
    )
  })

  it('aplicar el mismo filtro dos veces da el mismo resultado (idempotencia)', () => {
    fc.assert(
      fc.property(listaPedidos, filtroValido, (pedidos, filtro) => {
        const una = filtrarPorEstado(pedidos, filtro)
        expect(filtrarPorEstado(una, filtro)).toEqual(una)
      }),
      OPCIONES,
    )
  })

  it('nunca muta la lista ni los pedidos', () => {
    fc.assert(
      fc.property(listaPedidos, fc.oneof(filtroValido, filtroInvalido), (pedidos, filtro) => {
        const antes = JSON.stringify(pedidos)
        congelar(pedidos)
        filtrarPorEstado(pedidos, filtro)
        expect(JSON.stringify(pedidos)).toBe(antes)
      }),
      OPCIONES,
    )
  })
})
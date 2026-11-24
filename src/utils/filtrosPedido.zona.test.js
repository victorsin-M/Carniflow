import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  FILTROS_ESTADO,
  FILTRO_ZONA_TODAS,
  ZONA_TIENDA,
  claveDeZona,
  esClaveZonaValida,
  filtrarPedidos,
  filtrarPorBusqueda,
  filtrarPorEstado,
  filtrarPorZona,
  opcionesDeZona,
  zonasDisponibles,
} from './filtrosPedido.js'

// Escapes Unicode para no depender de cómo guarde el editor el archivo.
const ENIE = '\u00f1'
const ENIE_DESC = 'n\u0303'

const domicilio = (id, zona, fechaHora = '2026-11-11T10:00:00Z', extra = {}) => ({
  id,
  folio: Number(id.replace(/\D/g, '')) || 1,
  fechaHora,
  cliente: { nombre: `Cliente ${id}`, telefono: '' },
  tipoEntrega: 'domicilio',
  entrega: { direccion: 'Calle 1', zona },
  estado: 'pendiente',
  ...extra,
})
const tienda = (id, fechaHora = '2026-11-11T10:00:00Z', extra = {}) => ({
  ...domicilio(id, '', fechaHora, extra),
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
})
const ids = (lista) => lista.map((p) => p.id)

function congelar(valor) {
  if (valor && typeof valor === 'object' && !Object.isFrozen(valor)) {
    Object.values(valor).forEach(congelar)
    Object.freeze(valor)
  }
  return valor
}

describe('claveDeZona y esClaveZonaValida', () => {
  it('Centro, centro, Céntro y " CENTRO  " comparten clave', () => {
    const claves = ['Centro', 'centro', 'Céntro', ' CENTRO  '].map((z) => claveDeZona(domicilio('p1', z)))
    expect(new Set(claves)).toEqual(new Set(['zona:centro']))
  })

  it('Peña y Pena son zonas distintas; la ñ descompuesta es la misma que la compuesta', () => {
    expect(claveDeZona(domicilio('p1', `Pe${ENIE}a`))).toBe(`zona:pe${ENIE}a`)
    expect(claveDeZona(domicilio('p2', `PE${ENIE_DESC.toUpperCase()}A`))).toBe(`zona:pe${ENIE}a`)
    expect(claveDeZona(domicilio('p3', 'Pena'))).toBe('zona:pena')
  })

  it('recoger en tienda usa la clave especial, aunque traiga texto de zona', () => {
    expect(claveDeZona(tienda('p1'))).toBe(ZONA_TIENDA)
    expect(claveDeZona({ ...tienda('p2'), entrega: { direccion: '', zona: 'Centro' } })).toBe(ZONA_TIENDA)
  })

  it('una zona escrita "Tienda" no se confunde con recoger en tienda', () => {
    expect(claveDeZona(domicilio('p1', 'Tienda'))).toBe('zona:tienda')
    expect(claveDeZona(domicilio('p1', 'Tienda'))).not.toBe(ZONA_TIENDA)
  })

  it.each([
    ['zona vacía', domicilio('p1', '')],
    ['zona de espacios', domicilio('p1', ' \t ')],
    ['zona nula', domicilio('p1', null)],
    ['sin entrega', { id: 'x', tipoEntrega: 'domicilio' }],
    ['pedido nulo', null],
  ])('%s → sin clave (solo aparece con "Todas")', (_caso, p) => {
    expect(claveDeZona(p)).toBeNull()
  })

  it.each(['', ZONA_TIENDA, 'zona:centro', `zona:pe${ENIE}a`, 'zona:tienda', 'zona:zona 2'])('%j es válida', (clave) => {
    expect(esClaveZonaValida(clave)).toBe(true)
  })

  it.each(['zona:', 'zona:Centro', 'zona: centro', 'zona:céntro', 'centro', 'Tienda', 'TIENDA', null, undefined, 7, {}])(
    '%j no es válida',
    (clave) => {
      expect(esClaveZonaValida(clave)).toBe(false)
    },
  )
})

describe('zonasDisponibles y opcionesDeZona', () => {
  const LISTA = [
    domicilio('p6', 'Norte', '2026-11-11T16:00:00Z'),
    tienda('p5', '2026-11-11T15:00:00Z'),
    domicilio('p4', 'Céntro', '2026-11-11T14:00:00Z'),
    domicilio('p3', `Pe${ENIE}a`, '2026-11-11T13:00:00Z'),
    domicilio('p2', 'Tienda', '2026-11-11T12:00:00Z'),
    domicilio('p1', 'centro', '2026-11-11T11:00:00Z'),
    domicilio('p0', '', '2026-11-11T10:00:00Z'),
    domicilio('p9', 'Pena', '2026-11-11T09:00:00Z'),
  ]

  it('agrupa variantes, usa la grafía del más reciente y ordena en español con Tienda al final', () => {
    expect(zonasDisponibles(LISTA)).toEqual([
      { clave: 'zona:centro', etiqueta: 'Céntro' },
      { clave: 'zona:norte', etiqueta: 'Norte' },
      { clave: 'zona:pena', etiqueta: 'Pena' },
      { clave: `zona:pe${ENIE}a`, etiqueta: `Pe${ENIE}a` },
      { clave: 'zona:tienda', etiqueta: 'Tienda' },
      { clave: ZONA_TIENDA, etiqueta: 'Tienda' },
    ])
  })

  it('la etiqueta sale del más reciente por fecha aunque la lista no esté ordenada', () => {
    const lista = [domicilio('a', 'centro', '2026-11-11T09:00:00Z'), domicilio('b', ' Centro ', '2026-11-11T18:00:00Z')]
    expect(zonasDisponibles(lista)).toEqual([{ clave: 'zona:centro', etiqueta: 'Centro' }])
    // Con fechas inválidas o iguales gana el primero de la lista.
    const sinFecha = [domicilio('a', 'CENTRO', 'x'), domicilio('b', 'centro', 'y')]
    expect(zonasDisponibles(sinFecha)[0].etiqueta).toBe('CENTRO')
  })

  it('orden natural de números: "Zona 2" antes que "Zona 10"', () => {
    const lista = [domicilio('a', 'Zona 10'), domicilio('b', 'Zona 2')]
    expect(zonasDisponibles(lista).map((z) => z.etiqueta)).toEqual(['Zona 2', 'Zona 10'])
  })

  it('sin pedidos con zona o con una entrada que no es arreglo devuelve []', () => {
    expect(zonasDisponibles([domicilio('a', ''), null])).toEqual([])
    expect(zonasDisponibles(undefined)).toEqual([])
  })

  it('una zona seleccionada que desapareció se mantiene como opción sin pedidos, en su posición', () => {
    const zonas = zonasDisponibles([domicilio('a', 'Norte'), tienda('b')])
    expect(opcionesDeZona(zonas, { clave: 'zona:centro', etiqueta: 'Céntro' })).toEqual([
      { clave: 'zona:centro', etiqueta: 'Céntro', sinPedidos: true },
      { clave: 'zona:norte', etiqueta: 'Norte' },
      { clave: ZONA_TIENDA, etiqueta: 'Tienda' },
    ])
    expect(opcionesDeZona([], { clave: ZONA_TIENDA })).toEqual([{ clave: ZONA_TIENDA, etiqueta: 'Tienda', sinPedidos: true }])
    // Sin etiqueta guardada se usa la clave normalizada.
    expect(opcionesDeZona([], { clave: 'zona:sur' })[0].etiqueta).toBe('sur')
  })

  it.each([null, { clave: '' }, { clave: 'Centro' }, { clave: 'zona:norte', etiqueta: 'Norte' }])(
    'con la selección %j devuelve las mismas zonas (misma referencia)',
    (seleccion) => {
      const zonas = zonasDisponibles([domicilio('a', 'Norte')])
      expect(opcionesDeZona(zonas, seleccion)).toBe(zonas)
    },
  )
})

describe('filtrarPorZona y filtrarPedidos', () => {
  const LISTA = [
    domicilio('p5', 'Centro', '2026-11-11T15:00:00Z', { cliente: { nombre: 'Ana López' } }),
    tienda('p4', '2026-11-11T14:00:00Z', { estado: 'preparado', cliente: { nombre: 'Ana Ruiz' } }),
    domicilio('p3', 'céntro ', '2026-11-11T13:00:00Z', { estado: 'preparado', cliente: { nombre: 'Luis Ana' } }),
    domicilio('p2', 'Tienda', '2026-11-11T12:00:00Z', { cliente: { nombre: 'Mariana' } }),
    domicilio('p1', '', '2026-11-11T11:00:00Z', { cliente: { nombre: 'Ana Sin Zona' } }),
  ]

  it('"Todas" o una clave inválida devuelven la misma lista', () => {
    for (const clave of [FILTRO_ZONA_TODAS, 'Centro', 'zona:Centro', null, undefined, 7]) {
      expect(filtrarPorZona(LISTA, clave)).toBe(LISTA)
    }
  })

  it('agrupa variantes, distingue Tienda de la zona "Tienda" y conserva orden y referencias', () => {
    const centro = filtrarPorZona(LISTA, 'zona:centro')
    expect(ids(centro)).toEqual(['p5', 'p3'])
    expect(centro[1]).toBe(LISTA[2])
    expect(ids(filtrarPorZona(LISTA, ZONA_TIENDA))).toEqual(['p4'])
    expect(ids(filtrarPorZona(LISTA, 'zona:tienda'))).toEqual(['p2'])
  })

  it('el pedido sin zona solo aparece con "Todas"; una zona desaparecida da []', () => {
    const conAlgunaZona = zonasDisponibles(LISTA).flatMap((z) => filtrarPorZona(LISTA, z.clave))
    expect(ids(conAlgunaZona)).not.toContain('p1')
    expect(filtrarPorZona(LISTA, 'zona:sur')).toEqual([])
    expect(filtrarPorZona(undefined, 'zona:centro')).toEqual([])
  })

  it('combina zona, estado y búsqueda; sin filtros devuelve la misma lista', () => {
    expect(filtrarPedidos(LISTA, {})).toBe(LISTA)
    expect(filtrarPedidos(LISTA)).toBe(LISTA)
    expect(ids(filtrarPedidos(LISTA, { zona: 'zona:centro', busqueda: 'ana' }))).toEqual(['p5', 'p3'])
    expect(ids(filtrarPedidos(LISTA, { zona: 'zona:centro', estado: 'preparado', busqueda: 'ana' }))).toEqual(['p3'])
    expect(ids(filtrarPedidos(LISTA, { zona: ZONA_TIENDA, estado: 'pendiente' }))).toEqual([])
  })

  it('no muta la lista ni los pedidos', () => {
    const lista = congelar(structuredClone(LISTA))
    const antes = JSON.stringify(lista)
    zonasDisponibles(lista)
    filtrarPorZona(lista, 'zona:centro')
    filtrarPedidos(lista, { zona: ZONA_TIENDA, estado: 'preparado', busqueda: 'ana' })
    opcionesDeZona(zonasDisponibles(lista), { clave: 'zona:sur', etiqueta: 'Sur' })
    expect(JSON.stringify(lista)).toBe(antes)
  })
})

// ---------------------------------------------------------------------------
// Propiedades (100 casos cada una)
// ---------------------------------------------------------------------------

const OPCIONES = { numRuns: 100 }
const ZONAS = ['Centro', 'centro', 'Céntro', ' CENTRO ', `Pe${ENIE}a`, `PE${ENIE_DESC.toUpperCase()}A`, 'Pena', 'Tienda', 'Norte', 'Zona 2', 'Zona 10', '', '  ']
const NOMBRES = ['Ana López', 'Luis', 'Mariana', `José Pe${ENIE}a`]

const listaPedidos = fc
  .uniqueArray(fc.integer({ min: 1, max: 9999 }), { maxLength: 20 })
  .chain((folios) =>
    fc.tuple(
      fc.constant(folios),
      fc.array(
        fc.record({
          tienda: fc.boolean(),
          zona: fc.constantFrom(...ZONAS),
          estado: fc.constantFrom('pendiente', 'preparado'),
          nombre: fc.constantFrom(...NOMBRES),
          minuto: fc.integer({ min: 0, max: 59 }),
        }),
        { minLength: folios.length, maxLength: folios.length },
      ),
    ),
  )
  .map(([folios, datos]) =>
    folios.map((f, i) => {
      const d = datos[i]
      const fecha = `2026-11-11T10:${String(d.minuto).padStart(2, '0')}:00Z`
      const base = d.tienda ? tienda(`id-${f}`, fecha) : domicilio(`id-${f}`, d.zona, fecha)
      return { ...base, folio: f, estado: d.estado, cliente: { nombre: d.nombre, telefono: '' } }
    }),
  )

// Oráculo independiente para el alfabeto de ZONAS: NFC, minúsculas, sin tildes en vocales.
const oraculoClave = (p) => {
  if (p.tipoEntrega === 'tienda') return 'TIENDA'
  const z = p.entrega.zona.normalize('NFC').toLowerCase().replace(/é/g, 'e').replace(/\s+/g, ' ').trim()
  return z === '' ? null : z
}

const claveArbitraria = (pedidos) =>
  fc.constantFrom(FILTRO_ZONA_TODAS, ZONA_TIENDA, 'zona:sur', ...zonasDisponibles(pedidos).map((z) => z.clave))

describe('Zona: propiedades (100 casos cada una)', () => {
  it('cada zona agrupa exactamente los pedidos que el oráculo considera de esa zona, en orden', () => {
    fc.assert(
      fc.property(listaPedidos, (pedidos) => {
        for (const { clave } of zonasDisponibles(pedidos)) {
          const grupo = filtrarPorZona(pedidos, clave)
          const muestra = oraculoClave(grupo[0])
          expect(grupo).toEqual(pedidos.filter((p) => oraculoClave(p) === muestra))
        }
      }),
      OPCIONES,
    )
  })

  it('las zonas reparten la lista: cada pedido con zona está en una sola, y sin zona en ninguna', () => {
    fc.assert(
      fc.property(listaPedidos, (pedidos) => {
        const zonas = zonasDisponibles(pedidos)
        expect(new Set(zonas.map((z) => z.clave)).size).toBe(zonas.length)
        const repartidos = zonas.flatMap((z) => filtrarPorZona(pedidos, z.clave))
        expect(repartidos).toHaveLength(pedidos.filter((p) => oraculoClave(p) !== null).length)
        expect(new Set(repartidos).size).toBe(repartidos.length)
      }),
      OPCIONES,
    )
  })

  it('opciones ordenadas (Tienda al final) y con la grafía del pedido más reciente de cada zona', () => {
    fc.assert(
      fc.property(listaPedidos, (pedidos) => {
        const zonas = zonasDisponibles(pedidos)
        const tiendaEn = zonas.findIndex((z) => z.clave === ZONA_TIENDA)
        if (tiendaEn !== -1) expect(tiendaEn).toBe(zonas.length - 1)
        const comparador = new Intl.Collator('es', { sensitivity: 'base', numeric: true })
        const escritas = zonas.filter((z) => z.clave !== ZONA_TIENDA)
        escritas.forEach((z, i) => {
          if (i > 0) expect(comparador.compare(escritas[i - 1].etiqueta, z.etiqueta)).toBeLessThanOrEqual(0)
          const grupo = filtrarPorZona(pedidos, z.clave)
          const masReciente = Math.max(...grupo.map((p) => Date.parse(p.fechaHora)))
          const candidatos = grupo.filter((p) => Date.parse(p.fechaHora) === masReciente)
          expect(z.etiqueta).toBe(candidatos[0].entrega.zona.trim())
        })
      }),
      OPCIONES,
    )
  })

  it('zona, estado y búsqueda en cualquier orden dan el mismo resultado, igual a su intersección', () => {
    fc.assert(
      fc.property(
        listaPedidos.chain((p) => fc.tuple(fc.constant(p), claveArbitraria(p))),
        fc.constantFrom(...FILTROS_ESTADO),
        fc.constantFrom('', 'ana', 'pe\u00f1a', '#7', 'zzz'),
        ([pedidos, zona], estado, busqueda) => {
          const z = (l) => filtrarPorZona(l, zona)
          const e = (l) => filtrarPorEstado(l, estado)
          const b = (l) => filtrarPorBusqueda(l, busqueda)
          const esperado = filtrarPedidos(pedidos, { zona, estado, busqueda })
          for (const orden of [[z, e, b], [z, b, e], [e, z, b], [e, b, z], [b, z, e], [b, e, z]]) {
            expect(orden.reduce((l, f) => f(l), pedidos)).toEqual(esperado)
          }
          const cumple = [z(pedidos), e(pedidos), b(pedidos)].map((l) => new Set(l))
          expect(esperado).toEqual(pedidos.filter((p) => cumple.every((s) => s.has(p))))
        },
      ),
      OPCIONES,
    )
  })

  it('nunca muta la lista ni los pedidos, y sin filtros devuelve la misma referencia', () => {
    fc.assert(
      fc.property(listaPedidos.chain((p) => fc.tuple(fc.constant(p), claveArbitraria(p))), ([pedidos, zona]) => {
        const antes = JSON.stringify(pedidos)
        congelar(pedidos)
        zonasDisponibles(pedidos)
        filtrarPedidos(pedidos, { zona, estado: 'preparado', busqueda: 'ana' })
        expect(JSON.stringify(pedidos)).toBe(antes)
        expect(filtrarPedidos(pedidos, { zona: FILTRO_ZONA_TODAS })).toBe(pedidos)
      }),
      OPCIONES,
    )
  })
})
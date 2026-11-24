import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  FILTROS_ESTADO,
  LONGITUD_MAXIMA_BUSQUEDA,
  analizarConsulta,
  coincideBusqueda,
  filtrarPorBusqueda,
  filtrarPorEstado,
  limitarConsulta,
  normalizarTexto,
} from './filtrosPedido.js'

// Las secuencias Unicode se escriben con escapes para que la prueba no dependa
// de cómo guarde el editor el archivo.
const N_COMPUESTA = '\u00f1' // ñ
const N_DESCOMPUESTA = 'n\u0303' // n + virgulilla combinante
const N_MAYUS_DESCOMPUESTA = 'N\u0303'

const pedido = (id, folio, nombre, estado = 'pendiente') => ({
  id,
  folio,
  cliente: { nombre, telefono: '' },
  estado,
})
const ids = (lista) => lista.map((p) => p.id)

/** Congela la lista y cada pedido (en profundidad) para detectar cualquier mutación. */
function congelar(valor) {
  if (valor && typeof valor === 'object' && !Object.isFrozen(valor)) {
    Object.values(valor).forEach(congelar)
    Object.freeze(valor)
  }
  return valor
}

describe('normalizarTexto', () => {
  it.each([
    ['Ana López', 'ana lopez'],
    ['JOSÉ', 'jose'],
    ['Müller', 'muller'],
    ['ÁÉÍÓÚ àèìòù âêîôû', 'aeiou aeiou aeiou'],
    ['Françoise', 'francoise'],
    ['İstanbul', 'istanbul'],
  ])('%j → %j', (entrada, esperado) => {
    expect(normalizarTexto(entrada)).toBe(esperado)
  })

  it('conserva la ñ distinta de la n, compuesta o descompuesta, en minúscula o mayúscula', () => {
    const esperado = `pe${N_COMPUESTA}a`
    expect(normalizarTexto(`Pe${N_COMPUESTA}a`)).toBe(esperado)
    expect(normalizarTexto(`Pe${N_DESCOMPUESTA}a`)).toBe(esperado)
    expect(normalizarTexto(`PE\u00d1A`)).toBe(esperado)
    expect(normalizarTexto(`PE${N_MAYUS_DESCOMPUESTA}A`)).toBe(esperado)
    expect(normalizarTexto('Pena')).toBe('pena')
    expect(normalizarTexto(`Pe${N_COMPUESTA}a`)).not.toBe(normalizarTexto('Pena'))
  })

  it('la ñ resultante es siempre el carácter compuesto U+00F1', () => {
    expect([...normalizarTexto(N_DESCOMPUESTA)].map((c) => c.codePointAt(0))).toEqual([0xf1])
  })

  it('otras marcas sobre la n sí se quitan (ń → n)', () => {
    expect(normalizarTexto('\u0144')).toBe('n')
    expect(normalizarTexto('n\u0301')).toBe('n')
  })

  it('quita espacios exteriores y reduce los interiores (tabuladores, saltos, no separables)', () => {
    expect(normalizarTexto('   Ana \t\n  \u00a0 López  ')).toBe('ana lopez')
    expect(normalizarTexto(' \t\n\u00a0 ')).toBe('')
  })

  it.each([undefined, null, 7, true, {}, ['ana'], () => 'ana'])('valor no textual %j → ""', (valor) => {
    expect(normalizarTexto(valor)).toBe('')
  })

  it('una cadena solo con marcas combinantes queda vacía', () => {
    expect(normalizarTexto('\u0301\u0308')).toBe('')
  })
})

describe('analizarConsulta', () => {
  it.each(['', '   ', '#', '  #  ', ' \t\u00a0', undefined, null, 7, {}])('%j es una consulta vacía', (consulta) => {
    expect(analizarConsulta(consulta)).toEqual({ tipo: 'vacia' })
  })

  it.each([
    ['7', '7'],
    ['07', '7'],
    ['0007', '7'],
    ['#7', '7'],
    ['#0007', '7'],
    ['  #12  ', '12'],
    ['12345', '12345'],
    ['000000000000000000000000000012', '12'],
    ['0', ''],
    ['000', ''],
    ['#0', ''],
  ])('%j es una consulta de folio con dígitos %j', (consulta, digitos) => {
    expect(analizarConsulta(consulta)).toEqual({ tipo: 'folio', folio: digitos })
  })

  it.each([
    ['##7', ['##7']],
    ['# 7', ['#', '7']],
    ['7a', ['7a']],
    ['-7', ['-7']],
    ['+7', ['+7']],
    ['7.0', ['7.0']],
    ['1e3', ['1e3']],
    ['\uff17', ['\uff17']],
    ['  Ana   LÓPEZ ', ['ana', 'lopez']],
  ])('%j se busca en el nombre como %j', (consulta, palabras) => {
    expect(analizarConsulta(consulta)).toEqual({ tipo: 'nombre', palabras })
  })
})

describe('coincideBusqueda y filtrarPorBusqueda: folio', () => {
  const FOLIOS = [7, 17, 70, 77, 700, 7000, 1234, 12345, 123456]
  const LISTA = FOLIOS.map((f) => pedido(`p${f}`, f, `Cliente ${f}`))

  it.each(['7', '07', '0007', '#7', '#0007', '  7  '])('%j encuentra solo el folio 7', (consulta) => {
    expect(ids(filtrarPorBusqueda(LISTA, consulta))).toEqual(['p7'])
  })

  it('folios de más de cuatro dígitos: valor exacto, sin coincidencias parciales', () => {
    expect(ids(filtrarPorBusqueda(LISTA, '12345'))).toEqual(['p12345'])
    expect(ids(filtrarPorBusqueda(LISTA, '#0012345'))).toEqual(['p12345'])
    expect(ids(filtrarPorBusqueda(LISTA, '1234'))).toEqual(['p1234'])
    expect(ids(filtrarPorBusqueda(LISTA, '123'))).toEqual([])
  })

  it.each(['0', '000', '#0', '#000'])('%j no coincide con ningún folio positivo', (consulta) => {
    expect(filtrarPorBusqueda(LISTA, consulta)).toEqual([])
  })

  it('una consulta enorme no pierde precisión ni lanza error', () => {
    expect(filtrarPorBusqueda(LISTA, '9'.repeat(40))).toEqual([])
    expect(filtrarPorBusqueda(LISTA, `${'0'.repeat(40)}7`).map((p) => p.id)).toEqual(['p7'])
    // El folio máximo seguro se encuentra; una consulta fuera del rango seguro no coincide.
    const grande = pedido('g', Number.MAX_SAFE_INTEGER, 'X')
    expect(ids(filtrarPorBusqueda([grande], '9007199254740991'))).toEqual(['g'])
    expect(ids(filtrarPorBusqueda([grande], '9007199254740992'))).toEqual([])
  })

  it('una consulta numérica no busca en el nombre', () => {
    const lista = [pedido('a', 1, 'Calle 7'), pedido('b', 7, 'Ana')]
    expect(ids(filtrarPorBusqueda(lista, '7'))).toEqual(['b'])
  })

  it.each([
    ['texto', '7'],
    ['decimal', 7.5],
    ['cero', 0],
    ['negativo', -7],
    ['NaN', Number.NaN],
    ['infinito', Number.POSITIVE_INFINITY],
    ['no seguro', 2 ** 53],
    ['nulo', null],
  ])('un folio inválido (%s) nunca coincide', (_caso, folio) => {
    expect(coincideBusqueda(pedido('x', folio, 'X'), String(folio).replace('-', ''))).toBe(false)
  })

  it.each(['##7', '7a', '-7', '1e3', '\uff17'])('%j no se trata como folio', (consulta) => {
    expect(filtrarPorBusqueda(LISTA, consulta)).toEqual([])
  })
})

describe('coincideBusqueda y filtrarPorBusqueda: nombre', () => {
  const ANA = pedido('ana', 1, 'Ana López')
  const MARIANA = pedido('mariana', 2, 'Mariana Ruiz')
  const PENA = pedido('pena', 3, `Jos\u00e9 Pe${N_COMPUESTA}a`)
  const PENA_DESC = pedido('pena-desc', 4, `JOSE PE${N_MAYUS_DESCOMPUESTA}A`)
  const PENA_SIN = pedido('pena-sin', 5, 'Luis Pena')
  const MULLER = pedido('muller', 6, 'Hans Müller')
  const LISTA = [ANA, MARIANA, PENA, PENA_DESC, PENA_SIN, MULLER]

  it('coincidencia parcial dentro del nombre, sin distinguir mayúsculas ni tildes', () => {
    expect(ids(filtrarPorBusqueda(LISTA, 'lo'))).toEqual(['ana'])
    expect(ids(filtrarPorBusqueda(LISTA, 'LÓPEZ'))).toEqual(['ana'])
    expect(ids(filtrarPorBusqueda(LISTA, 'ana'))).toEqual(['ana', 'mariana'])
    expect(ids(filtrarPorBusqueda(LISTA, 'muller'))).toEqual(['muller'])
    expect(ids(filtrarPorBusqueda(LISTA, 'MÜLLER'))).toEqual(['muller'])
  })

  it('varias palabras: deben aparecer todas, en cualquier orden', () => {
    expect(ids(filtrarPorBusqueda(LISTA, 'ana lopez'))).toEqual(['ana'])
    expect(ids(filtrarPorBusqueda(LISTA, 'lopez ana'))).toEqual(['ana'])
    expect(ids(filtrarPorBusqueda(LISTA, '  lopez    ANA  '))).toEqual(['ana'])
    expect(ids(filtrarPorBusqueda(LISTA, 'ana ruiz'))).toEqual(['mariana'])
    expect(ids(filtrarPorBusqueda(LISTA, 'ana perez'))).toEqual([])
  })

  it('una palabra repetida o contenida en otra no exige dos apariciones', () => {
    expect(ids(filtrarPorBusqueda(LISTA, 'ana ana'))).toEqual(['ana', 'mariana'])
    expect(ids(filtrarPorBusqueda(LISTA, 'ana an'))).toEqual(['ana', 'mariana'])
  })

  it('la ñ es distinta de la n en la consulta y en el nombre', () => {
    expect(ids(filtrarPorBusqueda(LISTA, `pe${N_COMPUESTA}a`))).toEqual(['pena', 'pena-desc'])
    expect(ids(filtrarPorBusqueda(LISTA, `PE${N_DESCOMPUESTA.toUpperCase()}A`))).toEqual(['pena', 'pena-desc'])
    expect(ids(filtrarPorBusqueda(LISTA, 'pena'))).toEqual(['pena-sin'])
    expect(ids(filtrarPorBusqueda(LISTA, 'jose pena'))).toEqual([])
  })

  it.each([
    ['sin cliente', { id: 'x', folio: 9, estado: 'pendiente' }],
    ['nombre nulo', pedido('x', 9, null)],
    ['nombre vacío', pedido('x', 9, '')],
    ['nombre numérico', pedido('x', 9, 123)],
    ['cliente no objeto', { id: 'x', folio: 9, cliente: 'Ana', estado: 'pendiente' }],
  ])('%s: no coincide con una búsqueda por nombre', (_caso, p) => {
    expect(coincideBusqueda(p, 'ana')).toBe(false)
  })

  it.each([null, undefined, 'Ana', 7])('un pedido inválido (%j) solo coincide con la consulta vacía', (p) => {
    expect(coincideBusqueda(p, 'ana')).toBe(false)
    expect(coincideBusqueda(p, '7')).toBe(false)
    expect(coincideBusqueda(p, '')).toBe(true)
  })
})

describe('filtrarPorBusqueda: lista, orden e inmutabilidad', () => {
  const LISTA = [
    pedido('p4', 4, 'Ana López'),
    pedido('p3', 3, 'Luis Pérez'),
    pedido('p2', 2, 'Ana Ruiz'),
    pedido('p1', 1, 'Sofía Ana'),
  ]

  it.each(['', '   ', '#', ' # ', undefined, null, 7, {}, ['ana']])(
    'con la consulta %j devuelve la misma lista, sin copiarla',
    (consulta) => {
      expect(filtrarPorBusqueda(LISTA, consulta)).toBe(LISTA)
    },
  )

  it('con consulta conserva el orden y devuelve los mismos objetos en un arreglo nuevo', () => {
    const resultado = filtrarPorBusqueda(LISTA, 'ana')
    expect(ids(resultado)).toEqual(['p4', 'p2', 'p1'])
    expect(resultado[0]).toBe(LISTA[0])
    expect(resultado[1]).toBe(LISTA[2])
    expect(resultado[2]).toBe(LISTA[3])
    expect(filtrarPorBusqueda(LISTA, 'a')).not.toBe(LISTA)
  })

  it('sin coincidencias devuelve una lista vacía; una lista vacía sigue vacía', () => {
    expect(filtrarPorBusqueda(LISTA, 'zzz')).toEqual([])
    expect(filtrarPorBusqueda([], 'ana')).toEqual([])
    expect(filtrarPorBusqueda([], '')).toEqual([])
  })

  it.each([undefined, null, {}, 'ana', 3])('entrada que no es un arreglo (%j) → []', (entrada) => {
    expect(filtrarPorBusqueda(entrada, 'ana')).toEqual([])
    expect(filtrarPorBusqueda(entrada, '')).toEqual([])
  })

  it('tolera elementos nulos: solo aparecen con la consulta vacía', () => {
    const lista = [LISTA[0], null, undefined, LISTA[2]]
    expect(filtrarPorBusqueda(lista, '')).toBe(lista)
    expect(ids(filtrarPorBusqueda(lista, 'ana'))).toEqual(['p4', 'p2'])
  })

  it('no muta la lista ni los pedidos (congelados)', () => {
    const lista = congelar(LISTA.map((p) => ({ ...p, cliente: { ...p.cliente } })))
    const antes = JSON.stringify(lista)
    for (const consulta of ['', 'ana', '4', '#0002', 'lopez ana', 'zzz']) filtrarPorBusqueda(lista, consulta)
    expect(JSON.stringify(lista)).toBe(antes)
  })
})

describe('limitarConsulta', () => {
  it('la longitud máxima es 50', () => {
    expect(LONGITUD_MAXIMA_BUSQUEDA).toBe(50)
  })

  it('hasta 50 caracteres devuelve el mismo texto, con sus espacios', () => {
    const texto = `  ${'a'.repeat(46)}  `
    expect(limitarConsulta(texto)).toBe(texto)
    expect(limitarConsulta('')).toBe('')
  })

  it('más de 50 recorta a 50', () => {
    expect(limitarConsulta('a'.repeat(80))).toBe('a'.repeat(50))
  })

  it('no parte un emoji (par sustituto) en el límite', () => {
    const texto = `${'a'.repeat(49)}\u{1F969}b` // 49 + 2 unidades del emoji + 1
    const recortado = limitarConsulta(texto)
    expect(recortado).toBe('a'.repeat(49))
    expect(recortado.length).toBe(49)
  })

  it('una ñ descompuesta en el límite puede quedar sin su marca, y la búsqueda sigue funcionando', () => {
    const texto = `${'a'.repeat(49)}${N_DESCOMPUESTA}`
    expect(limitarConsulta(texto)).toBe(`${'a'.repeat(49)}n`)
  })

  it.each([undefined, null, 7, {}, ['ana']])('valor no textual %j → ""', (valor) => {
    expect(limitarConsulta(valor)).toBe('')
  })
})

// ---------------------------------------------------------------------------
// Propiedades (100 casos cada una)
// ---------------------------------------------------------------------------

const OPCIONES = { numRuns: 100 }

// Palabras con tildes, diéresis, ñ (compuesta y descompuesta) y mayúsculas.
const PALABRAS = [
  'Ana', 'ana', 'LÓPEZ', 'lopez', `Pe${N_COMPUESTA}a`, `PE${N_MAYUS_DESCOMPUESTA}A`, 'Pena',
  'José', 'jose', 'Müller', 'MULLER', `${N_DESCOMPUESTA}and\u00fa`, 'María', 'Luis', 'Sofía', 'Ruiz',
]

const nombre = fc.array(fc.constantFrom(...PALABRAS), { minLength: 0, maxLength: 4 }).map((p) => p.join(' '))

const listaPedidos = fc
  .uniqueArray(fc.integer({ min: 1, max: 99999 }), { maxLength: 25 })
  .chain((folios) =>
    fc.tuple(
      fc.constant(folios),
      fc.array(nombre, { minLength: folios.length, maxLength: folios.length }),
      fc.array(fc.constantFrom('pendiente', 'preparado'), { minLength: folios.length, maxLength: folios.length }),
    ),
  )
  .map(([folios, nombres, estados]) => folios.map((f, i) => pedido(`id-${f}`, f, nombres[i], estados[i])))

const consultaFolio = fc
  .tuple(fc.boolean(), fc.nat({ max: 4 }), fc.integer({ min: 0, max: 99999 }))
  .map(([almohadilla, ceros, n]) => `${almohadilla ? '#' : ''}${'0'.repeat(ceros)}${n}`)

const consultaNombre = fc
  .array(fc.constantFrom(...PALABRAS, 'an', 'pe', 'ez', 'ñ', 'n'), { minLength: 1, maxLength: 3 })
  .map((p) => p.join(' '))

const consulta = fc.oneof(
  consultaFolio,
  consultaNombre,
  fc.string({ maxLength: 8 }),
  fc.constantFrom('', '  ', '#', ' # ', '0', '##7'),
)

// Oráculo independiente de la implementación: solo para el alfabeto de PALABRAS.
function oraculoNormalizar(texto) {
  return String(texto ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[áàâä]/g, 'a')
    .replace(/[éèêë]/g, 'e')
    .replace(/[íìîï]/g, 'i')
    .replace(/[óòôö]/g, 'o')
    .replace(/[úùûü]/g, 'u')
    .replace(/\s+/g, ' ')
    .trim()
}
function oraculoCoincide(p, q) {
  const texto = oraculoNormalizar(q)
  if (texto === '' || texto === '#') return true
  const folio = /^#?([0-9]+)$/.exec(texto)
  if (folio) return BigInt(folio[1]) === BigInt(p.folio) && p.folio > 0
  const n = oraculoNormalizar(p.cliente.nombre)
  return texto.split(' ').every((w) => n.includes(w))
}

/** Variante de una consulta de nombre: mayúsculas al azar, tildes en vocales, espacios y NFC/NFD. */
const varianteDe = (q) =>
  fc
    .tuple(
      fc.array(fc.boolean(), { minLength: q.length, maxLength: q.length }),
      fc.array(fc.boolean(), { minLength: q.length, maxLength: q.length }),
      fc.constantFrom('NFC', 'NFD'),
      fc.constantFrom('', ' ', '  \t'),
    )
    .map(([mayus, tilde, forma, relleno]) => {
      const ACENTO = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ü' }
      const cambiada = [...q.normalize('NFC')]
        .map((c, i) => {
          const base = tilde[i] && ACENTO[c] ? ACENTO[c] : c
          return mayus[i] ? base.toUpperCase() : base
        })
        .join('')
        .replace(/ /g, ` ${relleno}`)
      return `${relleno}${cambiada}${relleno}`.normalize(forma)
    })

describe('filtrarPorBusqueda: propiedades (100 casos cada una)', () => {
  it('coincide con un oráculo independiente: cada pedido devuelto cumple la consulta y no falta ninguno', () => {
    fc.assert(
      fc.property(listaPedidos, consulta, (pedidos, q) => {
        const esperado = pedidos.filter((p) => oraculoCoincide(p, q))
        expect(filtrarPorBusqueda(pedidos, q)).toEqual(esperado)
      }),
      OPCIONES,
    )
  })

  it('el resultado es una subsecuencia de la lista con las mismas referencias', () => {
    fc.assert(
      fc.property(listaPedidos, consulta, (pedidos, q) => {
        const indices = filtrarPorBusqueda(pedidos, q).map((p) => pedidos.indexOf(p))
        expect(indices.every((i) => i >= 0)).toBe(true)
        indices.forEach((indice, k) => {
          if (k > 0) expect(indice).toBeGreaterThan(indices[k - 1])
        })
      }),
      OPCIONES,
    )
  })

  it('una consulta de folio devuelve exactamente los pedidos con ese valor numérico', () => {
    fc.assert(
      fc.property(listaPedidos, consultaFolio, (pedidos, q) => {
        const digitos = q.replace('#', '').replace(/^0+/, '')
        const esperado = digitos === '' ? [] : pedidos.filter((p) => String(p.folio) === digitos)
        expect(filtrarPorBusqueda(pedidos, q)).toEqual(esperado)
        expect(filtrarPorBusqueda(pedidos, q).length).toBeLessThanOrEqual(1)
      }),
      OPCIONES,
    )
  })

  it('mayúsculas, tildes, diéresis, espacios y forma Unicode de la consulta no cambian el resultado', () => {
    fc.assert(
      fc.property(
        listaPedidos,
        consultaNombre.chain((q) => fc.tuple(fc.constant(q), varianteDe(q))),
        (pedidos, [q, variante]) => {
          expect(filtrarPorBusqueda(pedidos, variante)).toEqual(filtrarPorBusqueda(pedidos, q))
        },
      ),
      OPCIONES,
    )
  })

  it('la forma Unicode de los nombres (NFC o NFD) no cambia el resultado', () => {
    fc.assert(
      fc.property(listaPedidos, consulta, (pedidos, q) => {
        const descompuestos = pedidos.map((p) => ({ ...p, cliente: { ...p.cliente, nombre: p.cliente.nombre.normalize('NFD') } }))
        const compuestos = pedidos.map((p) => ({ ...p, cliente: { ...p.cliente, nombre: p.cliente.nombre.normalize('NFC') } }))
        expect(ids(filtrarPorBusqueda(descompuestos, q))).toEqual(ids(filtrarPorBusqueda(compuestos, q)))
      }),
      OPCIONES,
    )
  })

  it('el orden de las palabras de la consulta no cambia el resultado', () => {
    fc.assert(
      fc.property(
        listaPedidos,
        fc
          .array(fc.constantFrom(...PALABRAS, 'an', 'ez'), { minLength: 1, maxLength: 4 })
          .chain((p) => fc.tuple(fc.constant(p), fc.shuffledSubarray(p, { minLength: p.length, maxLength: p.length }))),
        (pedidos, [palabras, desordenadas]) => {
          expect(filtrarPorBusqueda(pedidos, desordenadas.join(' '))).toEqual(
            filtrarPorBusqueda(pedidos, palabras.join(' ')),
          )
        },
      ),
      OPCIONES,
    )
  })

  it('la ñ nunca coincide con una n ni al revés', () => {
    fc.assert(
      fc.property(listaPedidos, (pedidos) => {
        const conEnie = filtrarPorBusqueda(pedidos, `pe${N_COMPUESTA}a`)
        expect(conEnie.every((p) => normalizarTexto(p.cliente.nombre).includes(`pe${N_COMPUESTA}a`))).toBe(true)
        const sinEnie = filtrarPorBusqueda(pedidos, 'pena')
        expect(sinEnie.every((p) => normalizarTexto(p.cliente.nombre).includes('pena'))).toBe(true)
      }),
      OPCIONES,
    )
  })

  it('aplicar la misma búsqueda dos veces da el mismo resultado (idempotencia)', () => {
    fc.assert(
      fc.property(listaPedidos, consulta, (pedidos, q) => {
        const una = filtrarPorBusqueda(pedidos, q)
        expect(filtrarPorBusqueda(una, q)).toEqual(una)
      }),
      OPCIONES,
    )
  })

  it('nunca muta la lista ni los pedidos', () => {
    fc.assert(
      fc.property(listaPedidos, consulta, (pedidos, q) => {
        const antes = JSON.stringify(pedidos)
        congelar(pedidos)
        filtrarPorBusqueda(pedidos, q)
        expect(JSON.stringify(pedidos)).toBe(antes)
      }),
      OPCIONES,
    )
  })

  it('búsqueda y filtro de estado en cualquier orden dan el mismo resultado', () => {
    fc.assert(
      fc.property(listaPedidos, consulta, fc.constantFrom(...FILTROS_ESTADO), (pedidos, q, estado) => {
        const busquedaPrimero = filtrarPorEstado(filtrarPorBusqueda(pedidos, q), estado)
        const estadoPrimero = filtrarPorBusqueda(filtrarPorEstado(pedidos, estado), q)
        expect(busquedaPrimero).toEqual(estadoPrimero)
        expect(busquedaPrimero.every((p, i) => p === estadoPrimero[i])).toBe(true)
        // Y es exactamente la intersección de ambos filtros, en el orden original.
        const porBusqueda = new Set(filtrarPorBusqueda(pedidos, q))
        const porEstado = new Set(filtrarPorEstado(pedidos, estado))
        expect(busquedaPrimero).toEqual(pedidos.filter((p) => porBusqueda.has(p) && porEstado.has(p)))
      }),
      OPCIONES,
    )
  })

  it('consulta vacía y Todos devuelven la misma referencia en cualquier orden', () => {
    fc.assert(
      fc.property(listaPedidos, fc.constantFrom('', '  ', '#', undefined), (pedidos, vacia) => {
        expect(filtrarPorEstado(filtrarPorBusqueda(pedidos, vacia), '')).toBe(pedidos)
        expect(filtrarPorBusqueda(filtrarPorEstado(pedidos, ''), vacia)).toBe(pedidos)
      }),
      OPCIONES,
    )
  })
})

describe('normalizarTexto y limitarConsulta: propiedades (100 casos cada una)', () => {
  it('normalizarTexto es idempotente y no deja marcas combinantes, espacios dobles ni exteriores', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.fullUnicodeString(), nombre), (texto) => {
        const una = normalizarTexto(texto)
        expect(normalizarTexto(una)).toBe(una)
        expect(/\p{M}/u.test(una)).toBe(false)
        expect(/\s{2,}/.test(una)).toBe(false)
        expect(una).toBe(una.trim())
      }),
      OPCIONES,
    )
  })

  it('NFC y NFD del mismo texto se normalizan igual', () => {
    fc.assert(
      fc.property(fc.oneof(fc.fullUnicodeString(), nombre), (texto) => {
        expect(normalizarTexto(texto.normalize('NFD'))).toBe(normalizarTexto(texto.normalize('NFC')))
      }),
      OPCIONES,
    )
  })

  it('limitarConsulta: prefijo de hasta 50 unidades, sin sustituto alto suelto al final, idempotente', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 80 }), fc.fullUnicodeString({ maxLength: 80 })), (texto) => {
        const recortado = limitarConsulta(texto)
        expect(recortado.length).toBeLessThanOrEqual(LONGITUD_MAXIMA_BUSQUEDA)
        expect(texto.startsWith(recortado)).toBe(true)
        if (texto.length <= LONGITUD_MAXIMA_BUSQUEDA) expect(recortado).toBe(texto)
        else expect(recortado.length).toBeGreaterThanOrEqual(LONGITUD_MAXIMA_BUSQUEDA - 1)
        const ultimo = recortado.charCodeAt(recortado.length - 1)
        if (texto.length > LONGITUD_MAXIMA_BUSQUEDA) expect(ultimo >= 0xd800 && ultimo <= 0xdbff).toBe(false)
        expect(limitarConsulta(recortado)).toBe(recortado)
      }),
      OPCIONES,
    )
  })
})
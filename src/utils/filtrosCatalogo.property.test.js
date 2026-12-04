import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import { normalizarTexto } from './filtrosPedido.js'
import { CASOS_NORMALIZACION_CATALOGO } from './casosNormalizacionCatalogo.js'

// Equivalencia JS = SQL de la normalización de texto del catálogo.
//
// IMPORTANTE: la equivalencia NO es Unicode universal. Solo se afirma para el
// dominio del catálogo: letras latinas del español (a-z, vocales con tilde, grave,
// diéresis o circunflejo, ã, õ, ç, ñ, en minúscula y mayúscula, también con la
// marca combinante en lugar del carácter compuesto), dígitos y espacios (espacio,
// tabulador, salto de línea, U+00A0). Fuera de ese dominio (otros alfabetos, otras
// letras latinas con marcas, espacios Unicode raros) normalizarTexto quita todas las
// marcas y la función SQL solo traduce su tabla, así que pueden diferir.
//
// No hay PostgreSQL en las pruebas: `normalizarTextoSql` es una réplica literal de
// public.normalizar_texto_catalogo (supabase/migrations/006_catalogo.sql). La
// comparación con la función real se hace con la sección V9 de
// supabase/diagnosticos/006_verificacion_posterior.sql.

// Misma tabla de translate que 006 (origen y destino, posición a posición).
const TRANSLATE_ORIGEN = 'áàäâãéèëêíìïîóòöôõúùüûçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÇÑ'
const TRANSLATE_DESTINO = 'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuucñ'

function translate(texto, origen, destino) {
  const mapa = new Map()
  const o = [...origen]
  const d = [...destino]
  o.forEach((c, i) => {
    if (!mapa.has(c) && i < d.length) mapa.set(c, d[i])
  })
  return [...texto].map((c) => (mapa.has(c) ? mapa.get(c) : c)).join('')
}

// btrim(regexp_replace(translate(normalize(lower(t), NFC), ...), '[[:space:]\u00a0]+', ' ', 'g'))
function normalizarTextoSql(texto) {
  const traducido = translate(texto.toLowerCase().normalize('NFC'), TRANSLATE_ORIGEN, TRANSLATE_DESTINO)
  return traducido.replace(/[ \t\n\v\f\r\u00a0]+/g, ' ').replace(/^ +| +$/g, '')
}

// Feature: catalogo-de-productos, Property 3
describe('Normalización de texto del catálogo: JS coincide con SQL (dominio acotado)', () => {
  it('la tabla de translate tiene origen y destino de igual longitud', () => {
    expect([...TRANSLATE_ORIGEN].length).toBe([...TRANSLATE_DESTINO].length)
  })

  describe.each(CASOS_NORMALIZACION_CATALOGO.map((c) => [JSON.stringify(c.entrada), c]))(
    'caso compartido %s',
    (_nombre, caso) => {
      it('normalizarTexto da el resultado esperado', () => {
        expect(normalizarTexto(caso.entrada)).toBe(caso.esperado)
      })
      it('la réplica de la función SQL da el resultado esperado', () => {
        expect(normalizarTextoSql(caso.entrada)).toBe(caso.esperado)
      })
    },
  )

  // Piezas del dominio: letras, dígitos, espacios y formas descompuestas.
  const piezas = [
    ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    ...'áàäâãéèëêíìïîóòöôõúùüûçñ',
    ...'ÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÇÑ',
    'n\u0303',
    'N\u0303',
    'a\u0301',
    'E\u0301',
    'u\u0308',
    'U\u0308',
    ' ',
    '  ',
    '\t',
    '\n',
    '\u00a0',
  ]
  const textoDelDominio = fc
    .array(fc.constantFrom(...piezas), { maxLength: 30 })
    .map((a) => a.join(''))

  it('para todo texto del dominio, normalizarTexto es igual a la réplica SQL', () => {
    fc.assert(
      fc.property(textoDelDominio, (texto) => {
        expect(normalizarTexto(texto)).toBe(normalizarTextoSql(texto))
      }),
      { numRuns: 300 },
    )
  })

  it('el resultado no tiene espacios exteriores ni dobles', () => {
    fc.assert(
      fc.property(textoDelDominio, (texto) => {
        const r = normalizarTexto(texto)
        expect(r).toBe(r.trim())
        expect(r).not.toMatch(/\s{2,}|[^\S ]/)
      }),
      { numRuns: 100 },
    )
  })
})

import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import { validarPrecioTexto } from './precio'

// Property 1: Validación de precio coincide con las reglas del Requisito 8.
// Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.9

const MAXIMO_CENTAVOS = 999999999n
const esDigito = (c) => c >= '0' && c <= '9'

/** Oráculo independiente: recorta espacios a mano, revisa carácter por carácter y compara en BigInt. */
function oraculoAcepta(texto) {
  let ini = 0
  let fin = texto.length
  while (ini < fin && texto[ini] === ' ') ini++
  while (fin > ini && texto[fin - 1] === ' ') fin--
  const t = texto.slice(ini, fin)
  const partes = t.split('.')
  if (partes.length > 2) return false
  const [enteros, decimales = ''] = partes
  if (enteros.length < 1 || enteros.length > 8) return false
  if (partes.length === 2 && (decimales.length < 1 || decimales.length > 2)) return false
  for (const c of enteros + decimales) if (!esDigito(c)) return false
  const centavos = BigInt(enteros) * 100n + BigInt(decimales.padEnd(2, '0'))
  return centavos > 0n && centavos <= MAXIMO_CENTAVOS
}

const digitos = (min, max) =>
  fc.array(fc.constantFrom(...'0123456789'), { minLength: min, maxLength: max }).map((a) => a.join(''))
const espacios = fc.array(fc.constant(' '), { maxLength: 3 }).map((a) => a.join(''))

const textoFormatoValido = fc
  .tuple(espacios, digitos(1, 8), fc.option(digitos(1, 2), { nil: null }), espacios)
  .map(([a, e, d, b]) => `${a}${e}${d === null ? '' : `.${d}`}${b}`)

const textoInvalido = fc.oneof(
  fc.tuple(digitos(1, 8), digitos(3, 6)).map(([e, d]) => `${e}.${d}`),
  fc.tuple(fc.constantFrom('-', '+'), digitos(1, 8)).map(([s, e]) => `${s}${e}`),
  fc.tuple(digitos(1, 3), digitos(3, 3)).map(([a, b]) => `${a},${b}`),
  fc.tuple(digitos(1, 3), digitos(1, 2)).map(([a, b]) => `${a},${b}`),
  fc.tuple(digitos(1, 3), fc.constantFrom('e', 'E'), digitos(1, 2)).map((p) => p.join('')),
  fc.constantFrom('NaN', 'Infinity', '-Infinity', '', ' ', '   ', '.', '.5', '5.', '1 2', '1..5', '0x10', '1_000'),
  fc.string({ minLength: 1, maxLength: 8 }),
  digitos(9, 12),
  fc.tuple(digitos(9, 12), digitos(1, 2)).map(([e, d]) => `${e}.${d}`),
)

describe('validarPrecioTexto (propiedad)', () => {
  it('coincide con el oráculo de cadenas/BigInt sobre textos válidos e inválidos', () => {
    fc.assert(
      fc.property(fc.oneof(textoFormatoValido, textoInvalido), (texto) => {
        expect(validarPrecioTexto(texto).ok).toBe(oraculoAcepta(texto))
      }),
      { numRuns: 500 },
    )
  })

  it('nunca acepta ni redondea un texto con 3 o más decimales', () => {
    fc.assert(
      fc.property(espacios, digitos(1, 8), digitos(3, 6), (esp, e, d) => {
        const texto = `${esp}${e}.${d}${esp}`
        expect(validarPrecioTexto(texto).ok).toBe(false)
        expect(validarPrecioTexto(texto, { permitirCero: true }).ok).toBe(false)
      }),
      { numRuns: 200 },
    )
  })

  it('acepta los extremos exactos y rechaza 0.00 y el máximo más un centavo', () => {
    expect(validarPrecioTexto('9999999.99').ok).toBe(true)
    expect(validarPrecioTexto('0.01').ok).toBe(true)
    expect(validarPrecioTexto('0.00').ok).toBe(false)
    expect(validarPrecioTexto('10000000.00').ok).toBe(false)
    expect(validarPrecioTexto('10.005').ok).toBe(false)
  })
})

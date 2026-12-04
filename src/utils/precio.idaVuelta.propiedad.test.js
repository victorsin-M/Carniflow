import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import {
  normalizarPrecioTexto,
  formatearPrecio,
  centavosDePrecio,
  compararPrecios,
  PRECIO_MAXIMO_CENTAVOS,
} from './precio.js'

// Texto válido: 1 a 8 dígitos enteros (con ceros a la izquierda posibles), 0 a 2 decimales,
// con espacios opcionales alrededor; el valor queda en 0.00 a 9,999,999.99.
const digitos = (min, max) =>
  fc.array(fc.constantFrom(...'0123456789'), { minLength: min, maxLength: max }).map((a) => a.join(''))

const textoValido = fc
  .record({
    enteros: digitos(1, 8),
    decimales: fc.option(digitos(1, 2), { nil: null }),
    izq: fc.constantFrom('', ' ', '  '),
    der: fc.constantFrom('', ' ', '  '),
  })
  .map(({ enteros, decimales, izq, der }) =>
    `${izq}${enteros}${decimales === null ? '' : `.${decimales}`}${der}`,
  )
  .filter((t) => {
    const c = centavosDePrecio(t.trim())
    return c !== null && c <= PRECIO_MAXIMO_CENTAVOS
  })

const sinFormato = (texto) => texto.replace(/[$,]/g, '').replace(/\s*\/\s*\w+$/, '')

describe('Propiedad 2: ida y vuelta del precio', () => {
  // **Validates: Requirements 4.2, 8.7, 8.8**
  it('normalizar → servidor (N.NN) → formatear → quitar formato conserva los centavos', () => {
    fc.assert(
      fc.property(
        textoValido,
        fc.constantFrom(undefined, 'kilogramo', 'pieza', 'paquete'),
        (texto, unidad) => {
          const capturado = centavosDePrecio(texto.trim())
          const normalizado = normalizarPrecioTexto(texto)
          expect(normalizado).toMatch(/^[0-9]+\.[0-9]{2}$/)
          const servidor = normalizado // precio_vigente::text de NUMERIC(10,2)
          const mostrado = formatearPrecio(servidor, unidad)
          const vuelta = sinFormato(mostrado)
          expect(centavosDePrecio(vuelta)).toBe(capturado)
          expect(vuelta).toBe(servidor)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('normalizarPrecioTexto es idempotente', () => {
    fc.assert(
      fc.property(textoValido, (texto) => {
        const una = normalizarPrecioTexto(texto)
        expect(normalizarPrecioTexto(una)).toBe(una)
      }),
      { numRuns: 200 },
    )
  })

  it('compararPrecios coincide con la comparación de centavos BigInt', () => {
    fc.assert(
      fc.property(textoValido, textoValido, (a, b) => {
        const ca = centavosDePrecio(a.trim())
        const cb = centavosDePrecio(b.trim())
        const esperado = ca === cb ? 0 : ca < cb ? -1 : 1
        expect(compararPrecios(a, b)).toBe(esperado)
        expect(compararPrecios(normalizarPrecioTexto(a), b)).toBe(esperado)
      }),
      { numRuns: 200 },
    )
  })
})

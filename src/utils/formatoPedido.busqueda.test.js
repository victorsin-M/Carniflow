import { describe, expect, it } from 'vitest'
import { MENSAJES_LISTA, PAUSA_ANUNCIO_RESULTADOS_MS, textoAnuncioResultados } from './formatoPedido.js'

describe('textoAnuncioResultados', () => {
  it.each([
    [1, '1 pedido encontrado.'],
    [2, '2 pedidos encontrados.'],
    [27, '27 pedidos encontrados.'],
    [1000, '1000 pedidos encontrados.'],
  ])('%i → %j', (cantidad, esperado) => {
    expect(textoAnuncioResultados(cantidad)).toBe(esperado)
  })

  it.each([0, -1, 1.5, Number.NaN, null, undefined, '3'])('%j → "" (sin anuncio)', (cantidad) => {
    expect(textoAnuncioResultados(cantidad)).toBe('')
  })

  it('la pausa es corta y positiva', () => {
    expect(PAUSA_ANUNCIO_RESULTADOS_MS).toBeGreaterThan(0)
    expect(PAUSA_ANUNCIO_RESULTADOS_MS).toBeLessThanOrEqual(1000)
  })
})

describe('mensajes de búsqueda sin coincidencias', () => {
  it('son distintos entre sí y de los mensajes de estado', () => {
    const textos = [
      MENSAJES_LISTA.sinPedidos,
      MENSAJES_LISTA.sinPendientes,
      MENSAJES_LISTA.sinPreparados,
      MENSAJES_LISTA.sinCoincidenciasBusqueda,
      MENSAJES_LISTA.sinPendientesBusqueda,
      MENSAJES_LISTA.sinPreparadosBusqueda,
    ]
    expect(textos.every((t) => typeof t === 'string' && t.length > 0)).toBe(true)
    expect(new Set(textos).size).toBe(textos.length)
  })
})
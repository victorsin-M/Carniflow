import { describe, expect, it } from 'vitest'
import {
  MENSAJES_PRECIO,
  PATRON_PRECIO,
  centavosDePrecio,
  compararPrecios,
  formatearPrecio,
  normalizarPrecioTexto,
  preciosIguales,
  validarPrecioTexto,
} from './precio.js'

describe('validarPrecioTexto', () => {
  it.each(['0.01', '9999999.99', '1', '189.50', ' 12.5 ', '12.5', '0010.5', '9999999'])(
    'acepta %j',
    (texto) => {
      expect(validarPrecioTexto(texto)).toEqual({ ok: true })
    },
  )

  it.each([
    ['', 'vacio'],
    ['   ', 'vacio'],
    ['10.005', 'decimales'],
    ['0.001', 'decimales'],
    ['-1', 'negativo'],
    ['-0.50', 'negativo'],
    ['NaN', 'noNumerico'],
    ['Infinity', 'noNumerico'],
    ['-Infinity', 'noNumerico'],
    ['1e3', 'noNumerico'],
    ['1,000.00', 'noNumerico'],
    ['+5', 'noNumerico'],
    ['abc', 'noNumerico'],
    ['1 2', 'noNumerico'],
    ['.5', 'noNumerico'],
    ['5.', 'noNumerico'],
    ['10000000.00', 'maximo'],
    ['99999999.99', 'maximo'],
    ['123456789', 'maximo'],
    ['0.00', 'cero'],
    ['0', 'cero'],
  ])('rechaza %j con el motivo %s', (texto, motivo) => {
    expect(validarPrecioTexto(texto)).toEqual({ ok: false, mensaje: MENSAJES_PRECIO[motivo] })
  })

  it('rechaza valores que no son texto', () => {
    expect(validarPrecioTexto(null).ok).toBe(false)
    expect(validarPrecioTexto(undefined).ok).toBe(false)
    expect(validarPrecioTexto(12.5).ok).toBe(false)
  })

  it('0.00 solo se acepta con permitirCero', () => {
    expect(validarPrecioTexto('0.00', { permitirCero: true })).toEqual({ ok: true })
    expect(validarPrecioTexto('0.00').ok).toBe(false)
  })

  it('el cero permitido no relaja el máximo ni el formato', () => {
    expect(validarPrecioTexto('10000000.00', { permitirCero: true }).ok).toBe(false)
    expect(validarPrecioTexto('-0.00', { permitirCero: true }).ok).toBe(false)
  })

  it('recorta solo espacios, igual que btrim de PostgreSQL', () => {
    expect(validarPrecioTexto('\t5').ok).toBe(false)
    expect(validarPrecioTexto('5\n').ok).toBe(false)
  })

  it('usa el mismo patrón que la migración 006', () => {
    expect(PATRON_PRECIO.source).toBe('^[0-9]{1,8}(\\.[0-9]{1,2})?$')
  })
})

describe('normalizarPrecioTexto', () => {
  it.each([
    ['189.5', '189.50'],
    [' 12.5 ', '12.50'],
    ['7', '7.00'],
    ['0.01', '0.01'],
    ['0010.5', '10.50'],
    ['000', '0.00'],
    ['9999999.99', '9999999.99'],
  ])('%j → %j', (entrada, esperado) => {
    expect(normalizarPrecioTexto(entrada)).toBe(esperado)
  })

  it('lanza TypeError si el formato no es válido', () => {
    expect(() => normalizarPrecioTexto('1e3')).toThrow(TypeError)
    expect(() => normalizarPrecioTexto('.5')).toThrow(TypeError)
    expect(() => normalizarPrecioTexto(null)).toThrow(TypeError)
  })
})

describe('comparación sin punto flotante', () => {
  it('centavosDePrecio devuelve BigInt exacto o null', () => {
    expect(centavosDePrecio('9999999.99')).toBe(999999999n)
    expect(centavosDePrecio(' 0.1 ')).toBe(10n)
    expect(centavosDePrecio('10.005')).toBeNull()
    expect(centavosDePrecio('')).toBeNull()
  })

  it('compara 0.1 + 0.2 contra 0.30 como valores exactos', () => {
    expect(compararPrecios('0.30', '0.3')).toBe(0)
    expect(compararPrecios('0.10', '0.2')).toBe(-1)
    expect(compararPrecios('9999999.99', '9999999.98')).toBe(1)
  })

  it('devuelve null si algún precio no es válido', () => {
    expect(compararPrecios('1e3', '1000')).toBeNull()
    expect(compararPrecios('5', undefined)).toBeNull()
  })

  it('preciosIguales ignora los ceros finales y acepta números', () => {
    expect(preciosIguales('12.5', '12.50')).toBe(true)
    expect(preciosIguales(12.5, '12.50')).toBe(true)
    expect(preciosIguales('12.5', '12.51')).toBe(false)
    expect(preciosIguales('x', 'x')).toBe(false)
  })
})

describe('formatearPrecio', () => {
  it.each([
    ['189.5', 'kilogramo', '$189.50 / kg'],
    ['1250', 'pieza', '$1,250.00 / pieza'],
    ['320.00', 'paquete', '$320.00 / paquete'],
    ['1234.5', undefined, '$1,234.50'],
    ['9999999.99', undefined, '$9,999,999.99'],
    ['0.01', undefined, '$0.01'],
    ['0.00', undefined, '$0.00'],
    ['100', undefined, '$100.00'],
    ['1000000', undefined, '$1,000,000.00'],
    [189.5, 'kilogramo', '$189.50 / kg'],
    [1234, undefined, '$1,234.00'],
  ])('%j (%s) → %s', (precio, unidad, esperado) => {
    expect(formatearPrecio(precio, unidad)).toBe(esperado)
  })

  it('ignora una unidad desconocida', () => {
    expect(formatearPrecio('10', 'litro')).toBe('$10.00')
  })

  it.each(['', 'abc', '10.005', '1e3', null, undefined, NaN, Infinity, 1e21])(
    'muestra "—" para %j',
    (precio) => {
      expect(formatearPrecio(precio, 'pieza')).toBe('—')
    },
  )
})

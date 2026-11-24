import { describe, expect, it } from 'vitest'
import {
  etiquetaEstado,
  formatearFolio,
  formatearHora,
  textoZona,
} from './formatoPedido.js'

describe('formatearFolio', () => {
  it.each([
    [1, '#0001'],
    [42, '#0042'],
    [9999, '#9999'],
    [12345, '#12345'],
  ])('%s → %s', (folio, esperado) => {
    expect(formatearFolio(folio)).toBe(esperado)
  })

  it.each([0, -3, 1.5, null, undefined, 'abc'])('valor inválido %s → "—"', (folio) => {
    expect(formatearFolio(folio)).toBe('—')
  })
})

describe('formatearHora', () => {
  it('muestra HH:MM de 24 horas en la zona indicada', () => {
    expect(formatearHora('2026-11-11T15:05:00Z', 'America/Mexico_City')).toBe('09:05')
    expect(formatearHora('2026-11-11T23:45:00Z', 'America/Mexico_City')).toBe('17:45')
  })

  it.each(['', null, undefined, 'no-es-fecha'])('fecha inválida %s → "—"', (fecha) => {
    expect(formatearHora(fecha)).toBe('—')
  })
})

describe('textoZona', () => {
  it('recoger en tienda muestra "Tienda" aunque llegue una zona', () => {
    expect(textoZona({ tipoEntrega: 'tienda', entrega: { zona: 'Centro' } })).toBe('Tienda')
  })

  it('a domicilio muestra la zona', () => {
    expect(textoZona({ tipoEntrega: 'domicilio', entrega: { zona: ' Centro ' } })).toBe('Centro')
  })

  it('a domicilio sin zona muestra "—"', () => {
    expect(textoZona({ tipoEntrega: 'domicilio', entrega: { zona: '' } })).toBe('—')
  })
})

describe('etiquetaEstado', () => {
  it('traduce los estados válidos', () => {
    expect(etiquetaEstado('pendiente')).toBe('Pendiente')
    expect(etiquetaEstado('preparado')).toBe('Preparado')
  })

  it('estado desconocido no rompe la interfaz', () => {
    expect(etiquetaEstado('otro')).toBe('Desconocido')
  })
})
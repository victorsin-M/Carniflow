import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  FORMAS_PAGO,
  camposDesdePedido,
  importeATexto,
  interpretarImporte,
  prepararDatosPedido,
  sinCambios,
  validarPedido,
} from './validacionPedido.js'

const PEDIDO = {
  id: 'p1',
  negocioId: 'n1',
  folio: 1,
  fechaHora: '2026-11-11T16:00:00Z',
  cliente: { nombre: 'Ana López', telefono: '5550001111' },
  tipoEntrega: 'domicilio',
  entrega: { direccion: 'Calle 1 #23', zona: 'Centro' },
  productos: '2 kg arrachera',
  importe: 1500.5,
  formaPago: 'Efectivo',
  observaciones: 'Sin grasa',
  estado: 'pendiente',
}

describe('importeATexto', () => {
  it.each([
    [null, ''],
    [undefined, ''],
    [150, '150'],
    [1500.5, '1500.5'],
    [150.25, '150.25'],
    [0.1, '0.1'],
    [9999999.99, '9999999.99'],
    ['150.50', '150.5'],
  ])('%s → "%s"', (importe, texto) => {
    expect(importeATexto(importe)).toBe(texto)
  })

  it('el texto generado vuelve a interpretarse como el mismo importe', () => {
    for (const n of [150, 1500.5, 150.25, 0.01, 9999999.99]) {
      expect(interpretarImporte(importeATexto(n))).toEqual({ valido: true, valor: n })
    }
  })
})

describe('camposDesdePedido', () => {
  it('precarga los 9 campos editables y nada más', () => {
    expect(camposDesdePedido(PEDIDO)).toEqual({
      clienteNombre: 'Ana López',
      clienteTelefono: '5550001111',
      tipoEntrega: 'domicilio',
      direccion: 'Calle 1 #23',
      zona: 'Centro',
      productos: '2 kg arrachera',
      importe: '1500.5',
      formaPago: 'Efectivo',
      observaciones: 'Sin grasa',
    })
  })

  it('un importe pendiente queda vacío', () => {
    expect(camposDesdePedido({ ...PEDIDO, importe: null }).importe).toBe('')
  })

  it('un pedido válido produce un formulario válido', () => {
    expect(validarPedido(camposDesdePedido(PEDIDO))).toEqual({})
  })
})

describe('sinCambios', () => {
  const preparar = (cambios = {}) => prepararDatosPedido({ ...camposDesdePedido(PEDIDO), ...cambios })

  it('sin modificar nada → true', () => {
    expect(sinCambios(preparar(), PEDIDO)).toBe(true)
  })

  it('espacios extra y el mismo importe con coma → sigue sin cambios', () => {
    expect(sinCambios(preparar({ clienteNombre: '  Ana López  ', importe: '1500,50' }), PEDIDO)).toBe(true)
  })

  it.each([
    ['nombre', { clienteNombre: 'Ana María' }],
    ['teléfono', { clienteTelefono: '' }],
    ['tipo de entrega', { tipoEntrega: 'tienda' }],
    ['dirección', { direccion: 'Calle 2' }],
    ['zona', { zona: 'Norte' }],
    ['productos', { productos: '3 kg' }],
    ['importe', { importe: '1500.51' }],
    ['importe a pendiente', { importe: '' }],
    ['forma de pago', { formaPago: 'Tarjeta' }],
    ['observaciones', { observaciones: '' }],
  ])('cambiar %s → false', (_campo, cambio) => {
    expect(sinCambios(preparar(cambio), PEDIDO)).toBe(false)
  })
})

// Pedidos guardados válidos: textos ya recortados, sin caracteres de control.
const textoLimpio = (min) =>
  fc
    .stringMatching(/^[A-Za-zÁÉÍÓÚáéíóúÑñ0-9 .,#-]{0,30}$/)
    .map((s) => s.trim())
    .filter((s) => s.length >= min)

const pedidoValido = fc
  .record({
    tipoEntrega: fc.constantFrom('domicilio', 'tienda'),
    nombre: textoLimpio(1),
    telefono: textoLimpio(0),
    direccion: textoLimpio(1),
    zona: textoLimpio(1),
    productos: textoLimpio(1),
    centavos: fc.option(fc.integer({ min: 1, max: 999_999_999 }), { nil: null }),
    formaPago: fc.constantFrom(...FORMAS_PAGO),
    observaciones: textoLimpio(0),
    folio: fc.integer({ min: 1, max: 99_999 }),
  })
  .map((r) => ({
    id: `id-${r.folio}`,
    negocioId: 'n1',
    folio: r.folio,
    fechaHora: '2026-11-11T16:00:00Z',
    cliente: { nombre: r.nombre, telefono: r.telefono },
    tipoEntrega: r.tipoEntrega,
    entrega:
      r.tipoEntrega === 'tienda' ? { direccion: '', zona: '' } : { direccion: r.direccion, zona: r.zona },
    productos: r.productos,
    importe: r.centavos === null ? null : r.centavos / 100,
    formaPago: r.formaPago,
    observaciones: r.observaciones,
    estado: 'pendiente',
  }))

describe('Propiedad: precargar y volver a preparar conserva los datos del pedido', () => {
  it('para cualquier pedido válido, el formulario precargado es válido y no tiene cambios', () => {
    fc.assert(
      fc.property(pedidoValido, (pedido) => {
        const campos = camposDesdePedido(pedido)
        expect(validarPedido(campos)).toEqual({})

        const datos = prepararDatosPedido(campos)
        expect(datos).toEqual({
          clienteNombre: pedido.cliente.nombre,
          clienteTelefono: pedido.cliente.telefono,
          tipoEntrega: pedido.tipoEntrega,
          direccion: pedido.entrega.direccion,
          zona: pedido.entrega.zona,
          productos: pedido.productos,
          importe: pedido.importe,
          formaPago: pedido.formaPago,
          observaciones: pedido.observaciones,
        })
        expect(sinCambios(datos, pedido)).toBe(true)
      }),
      { numRuns: 100 },
    )
  })
})
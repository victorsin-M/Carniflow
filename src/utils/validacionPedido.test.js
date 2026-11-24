import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  CAMPOS_INICIALES,
  FORMAS_PAGO,
  MENSAJES_VALIDACION,
  interpretarImporte,
  prepararDatosPedido,
  validarCampo,
  validarPedido,
} from './validacionPedido.js'

const VALIDO = {
  ...CAMPOS_INICIALES,
  clienteNombre: 'Ana López',
  tipoEntrega: 'tienda',
  productos: '2 kg arrachera',
  formaPago: 'Efectivo',
}

describe('validarPedido — ejemplos', () => {
  it('un formulario vacío marca los campos siempre obligatorios', () => {
    expect(validarPedido(CAMPOS_INICIALES)).toEqual({
      clienteNombre: MENSAJES_VALIDACION.clienteNombre,
      tipoEntrega: MENSAJES_VALIDACION.tipoEntrega,
      productos: MENSAJES_VALIDACION.productos,
      formaPago: MENSAJES_VALIDACION.formaPago,
    })
  })

  it('un formulario válido para recoger en tienda no tiene errores', () => {
    expect(validarPedido(VALIDO)).toEqual({})
  })

  it('solo espacios cuenta como vacío', () => {
    expect(validarPedido({ ...VALIDO, clienteNombre: '   ', productos: '\n\t' })).toEqual({
      clienteNombre: MENSAJES_VALIDACION.clienteNombre,
      productos: MENSAJES_VALIDACION.productos,
    })
  })

  it('a domicilio exige dirección y zona', () => {
    expect(validarPedido({ ...VALIDO, tipoEntrega: 'domicilio' })).toEqual({
      direccion: MENSAJES_VALIDACION.direccion,
      zona: MENSAJES_VALIDACION.zona,
    })
  })

  it('rechaza tipos de entrega y formas de pago fuera de las opciones', () => {
    const errores = validarPedido({ ...VALIDO, tipoEntrega: 'dron', formaPago: 'Bitcoin' })
    expect(errores.tipoEntrega).toBe(MENSAJES_VALIDACION.tipoEntrega)
    expect(errores.formaPago).toBe(MENSAJES_VALIDACION.formaPago)
  })

  it('acepta las tres formas de pago', () => {
    expect(FORMAS_PAGO).toEqual(['Efectivo', 'Tarjeta', 'Transferencia'])
    for (const formaPago of FORMAS_PAGO) expect(validarPedido({ ...VALIDO, formaPago })).toEqual({})
  })

  it('teléfono y observaciones nunca producen error', () => {
    expect(validarCampo('clienteTelefono', VALIDO)).toBe('')
    expect(validarCampo('observaciones', VALIDO)).toBe('')
  })
})

describe('interpretarImporte — ejemplos', () => {
  it.each([
    ['', null],
    ['   ', null],
    ['150', 150],
    ['150.5', 150.5],
    ['150,5', 150.5],
    ['150.50', 150.5],
    ['1500,50', 1500.5],
    [' 99,99 ', 99.99],
    ['0,01', 0.01],
    ['9999999,99', 9999999.99],
  ])('"%s" → %s', (texto, valor) => {
    expect(interpretarImporte(texto)).toEqual({ valido: true, valor })
  })

  it.each([
    ['0', MENSAJES_VALIDACION.importe],
    ['0,00', MENSAJES_VALIDACION.importe],
    ['-5', MENSAJES_VALIDACION.importe],
    ['1,500', MENSAJES_VALIDACION.importeFormato],
    ['1.500,00', MENSAJES_VALIDACION.importeFormato],
    ['1,500.00', MENSAJES_VALIDACION.importeFormato],
    ['1 500', MENSAJES_VALIDACION.importeFormato],
    ['10.555', MENSAJES_VALIDACION.importeFormato],
    ['abc', MENSAJES_VALIDACION.importeFormato],
    ['$150', MENSAJES_VALIDACION.importeFormato],
    ['1e3', MENSAJES_VALIDACION.importeFormato],
    ['NaN', MENSAJES_VALIDACION.importeFormato],
    ['10000000', MENSAJES_VALIDACION.importeFormato],
    ['.5', MENSAJES_VALIDACION.importeFormato],
  ])('"%s" se rechaza', (texto, error) => {
    expect(interpretarImporte(texto)).toEqual({ valido: false, error })
  })
})

describe('Propiedad 6: rechazo de importes no válidos (Requisito 2.4)', () => {
  const entero = fc.integer({ min: 0, max: 9_999_999 }).map(String)
  const invalidos = fc.oneof(
    fc.integer({ min: 1, max: 9_999_999 }).map((n) => `-${n}`),
    fc.constantFrom('0', '0.0', '0,0', '0.00', '0,00', '00'),
    // Tres o más decimales (incluye "1,500": separador de miles ambiguo).
    fc.tuple(entero, fc.constantFrom('.', ','), fc.stringMatching(/^\d{3,6}$/)).map(
      ([e, s, d]) => `${e}${s}${d}`,
    ),
    // Separador de miles combinado con decimales.
    fc.tuple(fc.integer({ min: 1, max: 999 }), fc.stringMatching(/^\d{3}$/), fc.stringMatching(/^\d{2}$/))
      .chain(([a, b, c]) => fc.constantFrom(`${a}.${b},${c}`, `${a},${b}.${c}`)),
    // Texto con al menos una letra o símbolo no numérico.
    fc.string({ minLength: 1 }).filter((s) => /[^\d.,\s-]/.test(s)),
  )

  it('cualquier importe no válido produce error y bloquea el guardado', () => {
    fc.assert(
      fc.property(invalidos, (texto) => {
        expect(interpretarImporte(texto).valido).toBe(false)
        expect(validarCampo('importe', { importe: texto })).not.toBe('')
        expect(() => prepararDatosPedido({ ...VALIDO, importe: texto })).toThrow()
      }),
      { numRuns: 100 },
    )
  })

  it('cualquier importe válido con punto o coma se convierte sin pérdida', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 999_999_999 }),
        fc.constantFrom('.', ','),
        (centavos, separador) => {
          const enteros = Math.floor(centavos / 100)
          const decimales = String(centavos % 100).padStart(2, '0')
          const texto = `${enteros}${separador}${decimales}`
          expect(interpretarImporte(texto)).toEqual({ valido: true, valor: centavos / 100 })
        },
      ),
      { numRuns: 100 },
    )
  })

  it('el importe vacío siempre es válido y se guarda como null', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\s*$/), (texto) => {
        expect(interpretarImporte(texto)).toEqual({ valido: true, valor: null })
        expect(prepararDatosPedido({ ...VALIDO, importe: texto }).importe).toBeNull()
      }),
      { numRuns: 100 },
    )
  })
})

describe('Propiedad 1: dirección y zona según el tipo de entrega (Requisitos 2.2, 2.3)', () => {
  const formulario = fc.record({
    clienteNombre: fc.string(),
    clienteTelefono: fc.string(),
    tipoEntrega: fc.constantFrom('domicilio', 'tienda'),
    direccion: fc.oneof(fc.constant(''), fc.constant('  '), fc.string()),
    zona: fc.oneof(fc.constant(''), fc.constant('  '), fc.string()),
    productos: fc.string(),
    importe: fc.constant(''),
    formaPago: fc.constantFrom('', ...FORMAS_PAGO),
    observaciones: fc.string(),
  })

  it('dirección y zona son obligatorias si y solo si la entrega es a domicilio', () => {
    fc.assert(
      fc.property(formulario, (campos) => {
        const errores = validarPedido(campos)
        const aDomicilio = campos.tipoEntrega === 'domicilio'
        expect(Boolean(errores.direccion)).toBe(aDomicilio && campos.direccion.trim() === '')
        expect(Boolean(errores.zona)).toBe(aDomicilio && campos.zona.trim() === '')
      }),
      { numRuns: 100 },
    )
  })

  it('al recoger en tienda, los datos enviados no llevan dirección ni zona', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (direccion, zona) => {
        const datos = prepararDatosPedido({ ...VALIDO, tipoEntrega: 'tienda', direccion, zona })
        expect(datos.direccion).toBe('')
        expect(datos.zona).toBe('')
      }),
      { numRuns: 100 },
    )
  })
})

describe('prepararDatosPedido', () => {
  it('recorta espacios y convierte el importe', () => {
    expect(
      prepararDatosPedido({
        clienteNombre: '  Ana López ',
        clienteTelefono: ' 555 000 1111 ',
        tipoEntrega: 'domicilio',
        direccion: ' Calle 1 #23 ',
        zona: ' Centro ',
        productos: ' 2 kg arrachera ',
        importe: ' 1500,5 ',
        formaPago: 'Tarjeta',
        observaciones: ' Sin grasa ',
      }),
    ).toEqual({
      clienteNombre: 'Ana López',
      clienteTelefono: '555 000 1111',
      tipoEntrega: 'domicilio',
      direccion: 'Calle 1 #23',
      zona: 'Centro',
      productos: '2 kg arrachera',
      importe: 1500.5,
      formaPago: 'Tarjeta',
      observaciones: 'Sin grasa',
    })
  })

  it('se niega a preparar un formulario inválido', () => {
    expect(() => prepararDatosPedido(CAMPOS_INICIALES)).toThrow()
  })
})
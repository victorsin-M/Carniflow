import { describe, expect, it } from 'vitest'
import {
  coincideBusquedaProducto,
  filtrarCatalogo,
  filtrarPorCategoria,
  filtrarPorEstadoProducto,
  normalizarSku,
  normalizarTexto,
  opcionesCategoria,
  ordenarProductos,
  validarSku,
} from './filtrosCatalogo.js'
import { normalizarTexto as normalizarPedidos } from './filtrosPedido.js'

const p = (id, nombre, extra = {}) => ({ id, nombre, sku: null, categoriaId: null, estado: 'activo', ...extra })

const lista = [
  p('1', 'Bistec de Res', { sku: 'RES-001', categoriaId: 'c1' }),
  p('2', 'Piña en Almíbar', { sku: 'PIN_2', categoriaId: 'c2', estado: 'inactivo' }),
  p('3', 'Pina Colada', { categoriaId: 'c2' }),
  p('4', 'Chuleta Ahumada', { sku: 'chu-9' }),
]
const ids = (xs) => xs.map((x) => x.id)

describe('normalizarTexto reexportada', () => {
  it('es la misma función de filtrosPedido', () => {
    expect(normalizarTexto).toBe(normalizarPedidos)
  })
})

describe('coincideBusquedaProducto', () => {
  it('acepta palabras en cualquier orden', () => {
    expect(coincideBusquedaProducto(lista[0], 'res bistec')).toBe(true)
    expect(coincideBusquedaProducto(lista[0], 'bistec cerdo')).toBe(false)
  })
  it('ignora mayúsculas, tildes y espacios repetidos', () => {
    expect(coincideBusquedaProducto(lista[1], '  ALMIBAR   pina ')).toBe(false) // piña ≠ pina
    expect(coincideBusquedaProducto(lista[3], 'AHUMADA  chuleta')).toBe(true)
    expect(coincideBusquedaProducto(p('9', 'Café Molido'), 'cafe')).toBe(true)
  })
  it('distingue ñ de n', () => {
    expect(coincideBusquedaProducto(lista[1], 'piña')).toBe(true)
    expect(coincideBusquedaProducto(lista[2], 'piña')).toBe(false)
    expect(coincideBusquedaProducto(lista[2], 'pina')).toBe(true)
  })
  it('busca por SKU, sin distinguir mayúsculas', () => {
    expect(coincideBusquedaProducto(lista[0], 'res-001')).toBe(true)
    expect(coincideBusquedaProducto(lista[3], 'CHU-9')).toBe(true)
    expect(coincideBusquedaProducto(lista[2], 'chu-9')).toBe(false)
  })
  it('consulta vacía coincide siempre', () => {
    expect(coincideBusquedaProducto(lista[0], '   ')).toBe(true)
  })
})

describe('filtrarPorCategoria', () => {
  it("'' devuelve la misma lista", () => {
    expect(filtrarPorCategoria(lista, '')).toBe(lista)
  })
  it('filtra por id', () => {
    expect(ids(filtrarPorCategoria(lista, 'c2'))).toEqual(['2', '3'])
  })
  it("'sin-categoria' deja solo los productos sin categoría", () => {
    expect(ids(filtrarPorCategoria(lista, 'sin-categoria'))).toEqual(['4'])
  })
})

describe('filtrarPorEstadoProducto', () => {
  it('filtra activos e inactivos y trata lo inválido como todos', () => {
    expect(ids(filtrarPorEstadoProducto(lista, 'inactivo'))).toEqual(['2'])
    expect(ids(filtrarPorEstadoProducto(lista, 'activo'))).toEqual(['1', '3', '4'])
    expect(filtrarPorEstadoProducto(lista, '')).toBe(lista)
    expect(filtrarPorEstadoProducto(lista, 'xyz')).toBe(lista)
  })
})

describe('filtrarCatalogo', () => {
  it('sin filtros devuelve la misma lista', () => {
    expect(filtrarCatalogo(lista, {})).toBe(lista)
  })
  it('combina búsqueda, categoría y estado', () => {
    expect(ids(filtrarCatalogo(lista, { busqueda: 'pina', categoriaId: 'c2' }))).toEqual(['3'])
    expect(ids(filtrarCatalogo(lista, { busqueda: 'piña', categoriaId: 'c2', estado: 'activo' }))).toEqual([])
    expect(ids(filtrarCatalogo(lista, { categoriaId: 'c2', estado: 'inactivo' }))).toEqual(['2'])
    expect(ids(filtrarCatalogo(lista, { busqueda: 'chu', categoriaId: 'sin-categoria' }))).toEqual(['4'])
  })
  it('ignora el estado si no es administrador', () => {
    expect(ids(filtrarCatalogo(lista, { estado: 'inactivo', esAdministrador: false }))).toEqual(['1', '2', '3', '4'])
  })
})

describe('ordenarProductos', () => {
  it('ordena por nombre ignorando mayúsculas y tildes, sin mutar', () => {
    const entrada = [p('a', 'zanahoria'), p('b', 'Ángel'), p('c', 'bistec'), p('d', 'ARRACHERA')]
    const copia = [...entrada]
    expect(ids(ordenarProductos(entrada))).toEqual(['b', 'd', 'c', 'a'])
    expect(entrada).toEqual(copia)
  })
  it('desempata por id de forma estable', () => {
    const xs = [p('3', 'Lomo'), p('1', 'lomo'), p('2', 'LOMO')]
    expect(ids(ordenarProductos(xs))).toEqual(['1', '2', '3'])
    expect(ids(ordenarProductos([...xs].reverse()))).toEqual(['1', '2', '3'])
  })
  it('pone la ñ después de la n', () => {
    expect(ids(ordenarProductos([p('1', 'Ñame'), p('2', 'Nopal'), p('3', 'Oreja')]))).toEqual(['2', '1', '3'])
  })
})

describe('opcionesCategoria', () => {
  it('añade Todas al inicio y Sin categoría al final, con las categorías ordenadas', () => {
    const opciones = opcionesCategoria([
      { id: 'b', nombre: 'Res' },
      { id: 'a', nombre: 'Cerdo' },
    ])
    expect(opciones).toEqual([
      { valor: '', etiqueta: 'Todas las categorías' },
      { valor: 'a', etiqueta: 'Cerdo' },
      { valor: 'b', etiqueta: 'Res' },
      { valor: 'sin-categoria', etiqueta: 'Sin categoría' },
    ])
  })
  it('sin categorías ofrece solo las dos opciones fijas', () => {
    expect(opcionesCategoria(null)).toHaveLength(2)
  })
})

describe('SKU', () => {
  it('acepta vacío, solo espacios y formatos válidos', () => {
    for (const v of ['', '   ', null, undefined, 'A-1_b', ' res-001 ', 'x'.repeat(40)]) {
      expect(validarSku(v).ok).toBe(true)
    }
  })
  it('rechaza formatos inválidos con mensaje', () => {
    for (const v of ['a b', 'ñu', 'x'.repeat(41), 'a.b', 'é']) {
      const r = validarSku(v)
      expect(r.ok).toBe(false)
      expect(r.mensaje).toMatch(/1 a 40/)
    }
  })
  it('recorta solo espacios U+0020 como btrim de SQL (tabuladores y saltos no se recortan)', () => {
    expect(validarSku('\tabc').ok).toBe(false)
    expect(validarSku('abc\n').ok).toBe(false)
    expect(validarSku('  abc  ').ok).toBe(true)
    expect(normalizarSku('\tAbC ')).toBe('\tabc')
  })
  it('normalizarSku aplica trim y minúsculas', () => {
    expect(normalizarSku('  AbC-1 ')).toBe('abc-1')
    expect(normalizarSku(null)).toBe('')
  })
})

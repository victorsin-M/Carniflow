import { describe, it, expect } from 'vitest'
import {
  aplicarCambioEstado,
  aplicarCambioPrecio,
  cambiarEstadoProducto,
  cambiarPrecioProducto,
  consultarHistorial,
  crearEstadoInicial,
  crearProducto,
  editarProducto,
  ordenarHistorial,
  productosVisibles,
  puedeActivarNombre,
} from './catalogoModelo.js'

const ADMIN = { id: 'u-admin', negocioId: 'n1', rol: 'administrador' }
const EMPLEADO = { id: 'u-emp', negocioId: 'n1', rol: 'empleado' }
const ADMIN_N2 = { id: 'u-admin2', negocioId: 'n2', rol: 'administrador' }

function congelar(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o)
    Object.values(o).forEach(congelar)
  }
  return o
}

const base = () =>
  crearEstadoInicial({
    categorias: [
      { id: 'c1', negocioId: 'n1', nombre: 'Res' },
      { id: 'c2', negocioId: 'n2', nombre: 'Cerdo' },
    ],
  })

const datos = (extra = {}) => ({ nombre: 'Arrachera', unidadVenta: 'kilogramo', precio: '189.5', ...extra })

/** Crea productos con el administrador y devuelve el estado final. */
function conProductos(...lista) {
  let estado = base()
  lista.forEach((d, i) => {
    const r = crearProducto(estado, ADMIN, d, { ahora: i + 1 })
    expect(r.ok).toBe(true)
    estado = r.estado
  })
  return estado
}

describe('crearProducto', () => {
  it('crea el producto activo y su primer registro con precioAnterior null', () => {
    const r = crearProducto(congelar(base()), ADMIN, datos({ sku: ' ARR-1 ', categoriaId: 'c1' }), { ahora: 5 })
    expect(r.ok).toBe(true)
    expect(r.producto).toMatchObject({
      nombre: 'Arrachera',
      sku: 'ARR-1',
      estado: 'activo',
      precioVigente: '189.50',
      negocioId: 'n1',
      categoriaId: 'c1',
      creadoPor: 'u-admin',
    })
    expect(r.estado.registros).toHaveLength(1)
    expect(r.estado.registros[0]).toMatchObject({
      productoId: r.producto.id,
      precioAnterior: null,
      precioNuevo: '189.50',
      cambiadoPor: 'u-admin',
    })
  })

  it('SKU vacío o solo espacios equivale a sin SKU', () => {
    expect(crearProducto(base(), ADMIN, datos({ sku: '   ' })).producto.sku).toBeNull()
  })

  it.each([
    ['nombre vacío', { nombre: '   ' }, 'CF105'],
    ['nombre de más de 100 caracteres', { nombre: 'a'.repeat(101) }, 'CF105'],
    ['descripción de más de 500 caracteres', { descripcion: 'x'.repeat(501) }, 'CF110'],
    ['SKU con caracteres no permitidos', { sku: 'AB 12' }, 'CF108'],
    ['SKU de más de 40 caracteres', { sku: 'A'.repeat(41) }, 'CF108'],
    ['unidad desconocida', { unidadVenta: 'litro' }, 'CF111'],
    ['categoría inexistente', { categoriaId: 'nada' }, 'CF104'],
    ['categoría de otro negocio (igual que inexistente)', { categoriaId: 'c2' }, 'CF104'],
  ])('rechaza %s', (_n, extra, codigo) => {
    const estado = congelar(base())
    const r = crearProducto(estado, ADMIN, datos(extra))
    expect(r).toEqual({ ok: false, codigo, estado })
  })
})

describe('permisos y negocios', () => {
  it('el empleado recibe CF102 en todas las escrituras y en el historial', () => {
    const estado = congelar(conProductos(datos()))
    const id = estado.productos[0].id
    expect(crearProducto(estado, EMPLEADO, datos({ nombre: 'Otro' })).codigo).toBe('CF102')
    expect(editarProducto(estado, EMPLEADO, id, { nombre: 'X' }).codigo).toBe('CF102')
    expect(cambiarPrecioProducto(estado, EMPLEADO, id, '10').codigo).toBe('CF102')
    expect(cambiarEstadoProducto(estado, EMPLEADO, id, 'inactivo').codigo).toBe('CF102')
    expect(consultarHistorial(estado, EMPLEADO, id).codigo).toBe('CF102')
  })

  it('sin sesión o sin membresía recibe CF101', () => {
    const estado = conProductos(datos())
    const id = estado.productos[0].id
    expect(crearProducto(estado, null, datos()).codigo).toBe('CF101')
    expect(cambiarEstadoProducto(estado, { id: 'u', negocioId: null, rol: 'administrador' }, id, 'inactivo').codigo).toBe('CF101')
  })

  it('un producto de otro negocio responde CF103 igual que uno inexistente', () => {
    const estado = congelar(conProductos(datos()))
    const id = estado.productos[0].id
    const ajeno = [
      editarProducto(estado, ADMIN_N2, id, { nombre: 'X' }),
      cambiarPrecioProducto(estado, ADMIN_N2, id, '10'),
      cambiarEstadoProducto(estado, ADMIN_N2, id, 'inactivo'),
      consultarHistorial(estado, ADMIN_N2, id),
    ]
    const inexistente = [
      editarProducto(estado, ADMIN_N2, 'no-existe', { nombre: 'X' }),
      cambiarPrecioProducto(estado, ADMIN_N2, 'no-existe', '10'),
      cambiarEstadoProducto(estado, ADMIN_N2, 'no-existe', 'inactivo'),
      consultarHistorial(estado, ADMIN_N2, 'no-existe'),
    ]
    expect(ajeno).toEqual(inexistente)
    ajeno.forEach((r) => expect(r.codigo).toBe('CF103'))
  })

  it('la lectura: empleado ve solo activos, administrador ve todos, otro negocio nada', () => {
    let estado = conProductos(datos(), datos({ nombre: 'Costilla' }))
    estado = cambiarEstadoProducto(estado, ADMIN, estado.productos[1].id, 'inactivo').estado
    expect(productosVisibles(estado, EMPLEADO).map((p) => p.nombre)).toEqual(['Arrachera'])
    expect(productosVisibles(estado, ADMIN)).toHaveLength(2)
    expect(productosVisibles(estado, ADMIN_N2)).toEqual([])
  })
})

describe('unicidad de nombre', () => {
  it('rechaza (CF106) un nombre activo repetido sin distinguir mayúsculas, tildes ni espacios', () => {
    const estado = congelar(conProductos(datos({ nombre: 'Chuleta Ahumada' })))
    const r = crearProducto(estado, ADMIN, datos({ nombre: '  chuleta   AHÚMADA ' }))
    expect(r).toEqual({ ok: false, codigo: 'CF106', estado })
  })

  it('el mismo nombre en otro negocio es válido', () => {
    const estado = conProductos(datos())
    expect(crearProducto(estado, ADMIN_N2, datos()).ok).toBe(true)
  })

  it('ñ y n son nombres distintos', () => {
    const estado = conProductos(datos({ nombre: 'Peña' }))
    expect(crearProducto(estado, ADMIN, datos({ nombre: 'Pena' })).ok).toBe(true)
  })

  it('un nombre de producto inactivo se puede reutilizar', () => {
    let estado = conProductos(datos())
    estado = cambiarEstadoProducto(estado, ADMIN, estado.productos[0].id, 'inactivo').estado
    expect(crearProducto(estado, ADMIN, datos()).ok).toBe(true)
  })

  it('puedeActivarNombre ignora inactivos y al propio producto', () => {
    const productos = [
      { id: 'a', nombre: 'Lomo', estado: 'activo' },
      { id: 'b', nombre: 'Pierna', estado: 'inactivo' },
    ]
    expect(puedeActivarNombre(productos, 'LOMO', 'x')).toBe(false)
    expect(puedeActivarNombre(productos, 'lomo', 'a')).toBe(true)
    expect(puedeActivarNombre(productos, 'Pierna', 'x')).toBe(true)
  })

  it('editar: un activo no puede tomar el nombre de otro activo (CF106), pero sí conservar el suyo', () => {
    const estado = conProductos(datos(), datos({ nombre: 'Costilla' }))
    const [a, b] = estado.productos
    expect(editarProducto(estado, ADMIN, b.id, { nombre: 'ARRACHERA' }).codigo).toBe('CF106')
    expect(editarProducto(estado, ADMIN, a.id, { nombre: 'arrachera', descripcion: 'fina' }).ok).toBe(true)
  })

  it('editar un producto inactivo al nombre de un activo se permite', () => {
    let estado = conProductos(datos(), datos({ nombre: 'Costilla' }))
    const b = estado.productos[1]
    estado = cambiarEstadoProducto(estado, ADMIN, b.id, 'inactivo').estado
    const r = editarProducto(estado, ADMIN, b.id, { nombre: 'Arrachera' })
    expect(r.ok).toBe(true)
    expect(r.producto.nombre).toBe('Arrachera')
  })
})

describe('SKU', () => {
  it('es único por negocio sin distinguir mayúsculas, incluso contra productos inactivos', () => {
    let estado = conProductos(datos({ sku: 'Abc-1' }))
    estado = cambiarEstadoProducto(estado, ADMIN, estado.productos[0].id, 'inactivo').estado
    const r = crearProducto(estado, ADMIN, datos({ nombre: 'Otro', sku: 'aBC-1' }))
    expect(r.codigo).toBe('CF109')
  })

  it('el mismo SKU en otro negocio es válido y varios productos sin SKU conviven', () => {
    let estado = conProductos(datos({ sku: 'X1' }), datos({ nombre: 'B' }), datos({ nombre: 'C' }))
    expect(crearProducto(estado, ADMIN_N2, datos({ sku: 'X1' })).ok).toBe(true)
    estado = crearProducto(estado, ADMIN, datos({ nombre: 'D' })).estado
    expect(estado.productos).toHaveLength(4)
  })

  it('editar: conservar el propio SKU es válido, tomar el de otro es CF109, quitarlo es válido', () => {
    const estado = conProductos(datos({ sku: 'A1' }), datos({ nombre: 'B', sku: 'B1' }))
    const [a, b] = estado.productos
    expect(editarProducto(estado, ADMIN, a.id, { nombre: 'Arrachera', sku: 'a1' }).ok).toBe(true)
    expect(editarProducto(estado, ADMIN, a.id, { nombre: 'Arrachera', sku: 'B1' }).codigo).toBe('CF109')
    expect(editarProducto(estado, ADMIN, b.id, { nombre: 'B', sku: '  ' }).producto.sku).toBeNull()
    expect(editarProducto(estado, ADMIN, b.id, { nombre: 'B', sku: 'no valido' }).codigo).toBe('CF108')
  })

  it('editar no cambia unidad, precio ni estado y no crea registros', () => {
    const estado = conProductos(datos())
    const r = editarProducto(congelar(estado), ADMIN, estado.productos[0].id, { nombre: 'Nueva', categoriaId: 'c1' })
    expect(r.producto).toMatchObject({ unidadVenta: 'kilogramo', precioVigente: '189.50', estado: 'activo', categoriaId: 'c1' })
    expect(r.estado.registros).toHaveLength(1)
    expect(editarProducto(estado, ADMIN, estado.productos[0].id, { nombre: 'N', categoriaId: 'c2' }).codigo).toBe('CF104')
  })
})

describe('validación de precios', () => {
  it.each(['0', '0.00', '-1', '10.005', '1,000', '1e3', 'abc', '', ' ', '.5', '5.', '100000000', '10000000'])(
    'el alta rechaza %j con CF113',
    (precio) => {
      expect(crearProducto(base(), ADMIN, datos({ precio })).codigo).toBe('CF113')
    },
  )

  it('acepta el máximo y el mínimo y normaliza a dos decimales', () => {
    expect(crearProducto(base(), ADMIN, datos({ precio: '9999999.99' })).producto.precioVigente).toBe('9999999.99')
    expect(crearProducto(base(), ADMIN, datos({ precio: '0.01' })).producto.precioVigente).toBe('0.01')
    expect(crearProducto(base(), ADMIN, datos({ precio: ' 007.5 ' })).producto.precioVigente).toBe('7.50')
  })

  it('un precio numérico (no texto) no es válido', () => {
    expect(crearProducto(base(), ADMIN, datos({ precio: 10 })).codigo).toBe('CF113')
  })

  it('cambiar precio: inválido CF113, igual al vigente CF115 (incluso "189.5" = "189.50"), motivo largo CF116', () => {
    const estado = congelar(conProductos(datos()))
    const id = estado.productos[0].id
    expect(cambiarPrecioProducto(estado, ADMIN, id, '0').codigo).toBe('CF113')
    expect(cambiarPrecioProducto(estado, ADMIN, id, '1.999').codigo).toBe('CF113')
    expect(cambiarPrecioProducto(estado, ADMIN, id, '189.5').codigo).toBe('CF115')
    expect(cambiarPrecioProducto(estado, ADMIN, id, '200', { motivo: 'm'.repeat(201) }).codigo).toBe('CF116')
  })

  it('un precio inválido sobre un producto inexistente responde CF113 antes que CF103 (orden del SQL)', () => {
    expect(cambiarPrecioProducto(conProductos(datos()), ADMIN, 'x', 'abc').codigo).toBe('CF113')
  })

  it('cambiar precio de un producto inactivo es CF117', () => {
    let estado = conProductos(datos())
    const id = estado.productos[0].id
    estado = cambiarEstadoProducto(estado, ADMIN, id, 'inactivo').estado
    expect(cambiarPrecioProducto(estado, ADMIN, id, '10').codigo).toBe('CF117')
  })
})

describe('historial de precios', () => {
  it('cada cambio registra anterior = vigente previo, motivo recortado y autor', () => {
    let estado = conProductos(datos())
    const id = estado.productos[0].id
    estado = cambiarPrecioProducto(congelar(estado), ADMIN, id, '200', { ahora: 10, motivo: '  Alza  ' }).estado
    estado = cambiarPrecioProducto(estado, ADMIN, id, '150.25', { ahora: 20 }).estado
    const h = consultarHistorial(estado, ADMIN, id).registros
    expect(h.map((r) => [r.precioAnterior, r.precioNuevo])).toEqual([
      ['200.00', '150.25'],
      ['189.50', '200.00'],
      [null, '189.50'],
    ])
    expect(h[1].motivo).toBe('Alza')
    expect(h[1].cambiadoPor).toBe('u-admin')
    expect(estado.productos[0].precioVigente).toBe('150.25')
    expect(estado.productos[0].actualizadoEn).toBe(20)
  })

  it('un cambio rechazado no deja registro ni modifica el producto', () => {
    const estado = conProductos(datos())
    const r = cambiarPrecioProducto(estado, ADMIN, estado.productos[0].id, '189.50')
    expect(r.estado).toBe(estado)
    expect(r.estado.registros).toHaveLength(1)
  })

  it('un producto activo del historial de otro producto no se mezcla', () => {
    let estado = conProductos(datos(), datos({ nombre: 'B' }))
    estado = cambiarPrecioProducto(estado, ADMIN, estado.productos[1].id, '5').estado
    expect(consultarHistorial(estado, ADMIN, estado.productos[0].id).registros).toHaveLength(1)
  })

  it('ordenarHistorial: secuencia descendente como criterio definitivo (aunque la fecha discrepe), sin mutar', () => {
    const regs = congelar([
      { id: 'a', cambiadoEn: 9, secuencia: 1 },
      { id: 'b', cambiadoEn: 5, secuencia: 2 },
      { id: 'c', cambiadoEn: 5, secuencia: 4 },
      { id: 'd', cambiadoEn: 1, secuencia: '3' },
    ])
    expect(ordenarHistorial(regs).map((r) => r.id)).toEqual(['c', 'd', 'b', 'a'])
    expect(regs.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('aplicarCambioPrecio devuelve historial nuevo sin mutar el recibido', () => {
    const producto = congelar({ id: 'p', negocioId: 'n1', estado: 'activo', precioVigente: '10.00' })
    const historial = congelar([])
    const r = aplicarCambioPrecio(historial, producto, '12', { ahora: 3 })
    expect(r.ok).toBe(true)
    expect(r.historial).toHaveLength(1)
    expect(r.registro).toMatchObject({ precioAnterior: '10.00', precioNuevo: '12.00' })
    expect(historial).toHaveLength(0)
  })
})

describe('cambio de estado y reactivación', () => {
  it('es idempotente: repetir el cambio da el mismo producto y no toca actualizadoEn', () => {
    const estado = conProductos(datos())
    const id = estado.productos[0].id
    const uno = cambiarEstadoProducto(congelar(estado), ADMIN, id, 'inactivo', { ahora: 50 })
    const dos = cambiarEstadoProducto(uno.estado, ADMIN, id, 'inactivo', { ahora: 99 })
    expect(dos.ok).toBe(true)
    expect(dos.producto).toEqual(uno.producto)
    expect(dos.producto.actualizadoEn).toBe(50)
    expect(dos.estado).toBe(uno.estado)
    // También al pedir 'activo' sobre un producto ya activo.
    const ya = cambiarEstadoProducto(estado, ADMIN, id, 'activo', { ahora: 7 })
    expect(ya.ok).toBe(true)
    expect(ya.producto).toBe(estado.productos[0])
  })

  it('estado inválido es CF118', () => {
    const estado = conProductos(datos())
    expect(cambiarEstadoProducto(estado, ADMIN, estado.productos[0].id, 'borrado').codigo).toBe('CF118')
    expect(cambiarEstadoProducto(estado, ADMIN, estado.productos[0].id, null).codigo).toBe('CF118')
  })

  it('reactivar con el nombre ocupado por un activo es CF107; sin conflicto reactiva', () => {
    let estado = conProductos(datos())
    const viejo = estado.productos[0].id
    estado = cambiarEstadoProducto(estado, ADMIN, viejo, 'inactivo').estado
    estado = crearProducto(estado, ADMIN, datos({ nombre: 'ARRACHERA' })).estado
    const bloqueada = cambiarEstadoProducto(congelar(estado), ADMIN, viejo, 'activo')
    expect(bloqueada).toEqual({ ok: false, codigo: 'CF107', estado })

    const nuevo = estado.productos[1].id
    estado = cambiarEstadoProducto(estado, ADMIN, nuevo, 'inactivo').estado
    const ok = cambiarEstadoProducto(estado, ADMIN, viejo, 'activo', { ahora: 77 })
    expect(ok.ok).toBe(true)
    expect(ok.producto).toMatchObject({ estado: 'activo', actualizadoEn: 77 })
  })

  it('un inactivo editado al nombre de un activo no se puede reactivar (CF107)', () => {
    let estado = conProductos(datos(), datos({ nombre: 'Costilla' }))
    const b = estado.productos[1].id
    estado = cambiarEstadoProducto(estado, ADMIN, b, 'inactivo').estado
    estado = editarProducto(estado, ADMIN, b, { nombre: 'Arrachera' }).estado
    expect(cambiarEstadoProducto(estado, ADMIN, b, 'activo').codigo).toBe('CF107')
  })

  it('reactivar un producto con precio 0.00 es CF114 (aplicarCambioEstado)', () => {
    const producto = congelar({ id: 'p', nombre: 'X', estado: 'inactivo', precioVigente: '0.00' })
    const r = aplicarCambioEstado(producto, 'activo', { productos: [producto] })
    expect(r).toEqual({ ok: false, codigo: 'CF114', producto })
    expect(aplicarCambioEstado(producto, 'inactivo').ok).toBe(true)
  })

  it('desactivar y reactivar conserva precio y no crea registros', () => {
    let estado = conProductos(datos())
    const id = estado.productos[0].id
    estado = cambiarEstadoProducto(estado, ADMIN, id, 'inactivo').estado
    estado = cambiarEstadoProducto(estado, ADMIN, id, 'activo').estado
    expect(estado.productos[0].precioVigente).toBe('189.50')
    expect(estado.registros).toHaveLength(1)
  })
})
